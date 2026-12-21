import type { Factura } from '$lib/types';
import {
  facturasActivas,
  fechaOrigenFactura,
  clasificarTipoPedido,
  esItemProducto,
  resolverProducto,
  TIPOS_PEDIDO,
  type TipoPedido,
} from './facturas';

// ── Curva de demanda: serie semanal + pronóstico Holt-Winters ───────────────
// Cohorte por fecha de origen (created_at ?? fecha). Se excluyen las NO_CONFIRMADO
// (facturasActivas) y la semana en curso (incompleta: sesgaría a la baja).
// El método se elige por backtest: se entrena hasta 12 semanas atrás y se compara
// Holt-Winters vs estacional-naive vs promedio; se usa el de menor MAPE.

export const DEMANDA_HORIZONTE = 12; // semanas
const MAX_SEMANAS_ENTRENO = 156; // 3 años: más historia que eso es otro taller
const PERIODO_ESTACIONAL = 52; // semanas por año

export interface SemanaHist {
  key: string; // lunes yyyy-mm-dd
  label: string;
  pedidos: number;
  unidades: number;
  porTipo: Record<TipoPedido, number>;
}

export interface SemanaFc extends SemanaHist {
  pedidosLow: number;
  pedidosHigh: number;
  alto: boolean; // supera media histórica + 1 desvío → semana para prepararse
}

/** Pronóstico por producto exacto (descripción canónica vía alias de fusiones). */
export interface ProductoDemanda {
  key: string;
  producto: string; // descripción canónica
  hist: number[]; // unidades por semana, alineado con histWeeks
  fc: number[]; // pronóstico próximas DEMANDA_HORIZONTE semanas
  unidadesHist12: number; // últimas 12 semanas reales
  forecast12: number;
  forecast4: number;
  deltaPct: number | null; // forecast12 vs unidadesHist12
  participacionPct: number; // sobre el total pronosticado de productos elegibles
  semanasActivas: number;
}

export interface DemandaData {
  histWeeks: SemanaHist[];
  fcWeeks: SemanaFc[];
  semanasHist: number;
  facturasUsadas: number;
  sinFecha: number;
  metodoPedidos: string;
  metodoUnidades: string;
  mapePedidos: number | null;
  pedidosProximas12: number;
  unidadesProximas12: number;
  promPedidosSemanal: number; // media histórica (entreno)
  promUnidadesSemanal: number;
  deltaPedidosPct: number | null; // vs últimas 12 semanas históricas
  deltaUnidadesPct: number | null;
  picoLabel: string;
  picoPedidos: number;
  porTipo12: Record<TipoPedido, number>;
  porTipo4: Record<TipoPedido, number>;
  productos: ProductoDemanda[]; // top 50 por forecast12 desc.
  productosElegibles: number; // total con historia suficiente para pronosticar
  interpretacion: string;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function truncDia(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

/** Lunes de la semana de `d` (hora local). */
export function lunesDe(d: Date): Date {
  const c = truncDia(d);
  const desdeLunes = (c.getDay() + 6) % 7;
  c.setDate(c.getDate() - desdeLunes);
  return c;
}

function keyDe(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function labelDe(d: Date): string {
  return `${d.getDate()} ${MESES[d.getMonth()]}`;
}

function vacioPorTipo(): Record<TipoPedido, number> {
  return { entelado: 0, sin_tela: 0, pintura: 0, rollo: 0, tapacanto: 0, otros: 0 };
}

function media(vals: number[]): number {
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
}

function desvio(vals: number[], m?: number): number {
  if (vals.length < 2) return 0;
  const mu = m ?? media(vals);
  return Math.sqrt(vals.reduce((s, v) => s + (v - mu) ** 2, 0) / vals.length);
}

// ── Holt-Winters aditivo (nivel + tendencia + estacionalidad) ───────────────

interface HwResult { forecast: number[]; rmse: number; }

export function holtWinters(y: number[], horizon: number, periodo: number): HwResult {
  const n = y.length;
  const cap = Math.max(...y) * 3 + 10;
  // Estacionalidad activa con al menos un cuarto de segunda temporada:
  // exigir 2 temporadas completas dejaría el backtest sin poder evaluarla.
  const m = periodo > 0 && n >= periodo + 13 ? periodo : 0;
  // Parámetros conservadores: con series semanales cortas/ruidosas, un α alto
  // persigue el ruido del último tramo y dispara la tendencia. La estacionalidad
  // se suaviza al pronosticar (ventana circular ±2 sem): el ciclo anual es
  // lento, los índices vecinos se parecen y cada uno tiene 1-2 observaciones.
  const alpha = 0.15, beta = 0.04, gamma = 0.1, phi = 0.92; // phi: tendencia amortiguada
  let level: number, trend: number;
  const residuals: number[] = [];

  if (m > 0) {
    const primera = media(y.slice(0, m));
    // Tendencia inicial por pares de igual índice estacional (año contra año):
    // insesgada aunque la segunda temporada esté incompleta, a diferencia de
    // comparar medias de temporadas enteras/parciales.
    const pares = Math.min(m, n - m);
    trend = media(Array.from({ length: pares }, (_, i) => y[i + m] - y[i])) / m;
    // El nivel "media del primer año" corresponde al centro de esa primera
    // temporada, no a cada punto: hay que destrendar cada observación antes
    // de calcular su índice estacional, y ubicar el nivel inicial al final
    // de la primera temporada (t = m-1). Sin esto, los índices nacen sesgados
    // por la tendencia y con γ bajo casi no se corrigen en 2 años de historia.
    const centro = (m - 1) / 2;
    level = primera + trend * centro;
    const season = y.slice(0, m).map((v, i) => v - (primera + trend * (i - centro)));
    for (let t = m; t < n; t++) {
      const s = season[t % m];
      residuals.push(y[t] - (level + trend + s));
      const prevLevel = level;
      level = alpha * (y[t] - s) + (1 - alpha) * (level + trend);
      trend = beta * (level - prevLevel) + (1 - beta) * trend;
      season[t % m] = gamma * (y[t] - level) + (1 - gamma) * s;
    }
    const seasonSuave = (idx: number): number => {
      const w = [1, 2, 3, 2, 1];
      let s = 0;
      for (let k = -2; k <= 2; k++) s += w[k + 2] * season[(idx + k + m) % m];
      return s / 9;
    };
    let acumTrend = 0;
    const forecast = Array.from({ length: horizon }, (_, i) => {
      acumTrend += phi ** (i + 1);
      return Math.max(0, Math.min(cap, level + acumTrend * trend + seasonSuave((n + i) % m)));
    });
    return { forecast, rmse: rmseDe(residuals, y) };
  }

  // Holt (sin estacionalidad)
  level = y[0];
  const diffs = Math.min(10, n - 1);
  trend = diffs > 0 ? (y[diffs] - y[0]) / diffs : 0;
  for (let t = 1; t < n; t++) {
    residuals.push(y[t] - (level + trend));
    const prevLevel = level;
    level = alpha * y[t] + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }
  let acumTrend = 0;
  const forecast = Array.from({ length: horizon }, (_, i) => {
    acumTrend += phi ** (i + 1);
    return Math.max(0, Math.min(cap, level + acumTrend * trend));
  });
  return { forecast, rmse: rmseDe(residuals, y) };
}

function rmseDe(residuals: number[], y: number[]): number {
  if (residuals.length) return Math.sqrt(media(residuals.map((r) => r * r)));
  return desvio(y);
}

function estacionalNaive(y: number[], horizon: number, periodo: number): number[] {
  const n = y.length;
  if (periodo <= 0 || n < periodo) return new Array(horizon).fill(media(y));
  return Array.from({ length: horizon }, (_, i) => Math.max(0, y[n - periodo + (i % periodo)]));
}

function promedioMovil(y: number[], horizon: number): number[] {
  const ultimas = y.slice(-Math.min(52, y.length));
  return new Array(horizon).fill(Math.max(0, media(ultimas)));
}

interface SerieFc {
  values: number[];
  low: number[];
  high: number[];
  metodo: string;
  mape: number | null;
}

/** Elige método por backtest (holdout de las últimas 12 semanas) y pronostica. */
export function forecastSerie(yIn: number[], horizon: number, periodo = PERIODO_ESTACIONAL): SerieFc {
  const y = yIn.filter((v) => Number.isFinite(v));
  const n = y.length;
  if (n === 0) {
    const zeros = new Array(horizon).fill(0);
    return { values: zeros, low: zeros, high: zeros, metodo: 'Sin historia', mape: null };
  }

  const candidatos = (train: number[], h: number): { nombre: string; fc: number[] }[] => [
    { nombre: 'Holt-Winters', fc: holtWinters(train, h, periodo).forecast },
    ...(periodo > 0 && train.length >= periodo
      ? [{ nombre: 'Estacional (año anterior)', fc: estacionalNaive(train, h, periodo) }]
      : []),
    { nombre: 'Promedio últimas 52 sem', fc: promedioMovil(train, h) },
  ];

  let metodo = 'Holt-Winters';
  let mape: number | null = null;
  let rmseBanda = desvio(y);
  const holdout = Math.min(12, Math.floor(n / 3));

  if (n >= 48 && holdout >= 4) {
    // Backtest de 2 folds cuando hay historia: las últimas 2×holdout semanas.
    // Un solo fold elige el método según la fase estacional que tocó justo ahí
    // (ej. un tramo plano favorece al promedio aunque venga un pico estacional).
    const fines = n >= 96 ? [n, n - holdout] : [n];
    const folds = fines
      .filter((end) => end - holdout >= 36)
      .map((end) => ({ train: y.slice(0, end - holdout), real: y.slice(end - holdout, end) }));
    const nombres = candidatos(y, holdout).map((c) => c.nombre);
    let mejor: { nombre: string; mape: number; rmse: number } | null = null;
    let hwRes: { nombre: string; mape: number; rmse: number } | null = null;
    for (const nombre of nombres) {
      const errs: number[] = [];
      const preds: number[] = [];
      const reales: number[] = [];
      for (const fold of folds) {
        const c = candidatos(fold.train, fold.real.length).find((x) => x.nombre === nombre);
        if (!c) continue;
        c.fc.forEach((f, i) => { errs.push(f - fold.real[i]); preds.push(f); reales.push(fold.real[i]); });
      }
      if (!errs.length) continue;
      const mapeC = mapeDe(preds, reales);
      const rmseC = Math.sqrt(media(errs.map((e) => e * e)));
      const resC = { nombre, mape: mapeC, rmse: rmseC };
      if (nombre === 'Holt-Winters') hwRes = resC;
      if (!mejor || mapeC < mejor.mape - 1e-9) mejor = resC;
    }
    // Se prefiere Holt-Winters (captura tendencia + estacionalidad, que un
    // promedio plano no ve venir en un cambio de fase) salvo que el backtest
    // lo muestre claramente peor (>30% más error que la mejor alternativa).
    if (mejor && hwRes && mejor.nombre !== 'Holt-Winters' && hwRes.mape <= mejor.mape * 1.3) {
      mejor = hwRes;
    }
    if (mejor) {
      metodo = mejor.nombre;
      mape = mejor.mape;
      rmseBanda = mejor.rmse;
    }
  } else if (n < 16) {
    metodo = 'Promedio (historia corta)';
  }

  const elegido =
    candidatos(y, horizon).find((c) => c.nombre === metodo) ??
    { nombre: 'Promedio últimas 52 sem', fc: promedioMovil(y, horizon) };
  if (metodo === 'Holt-Winters') {
    rmseBanda = holtWinters(y, horizon, periodo).rmse || rmseBanda;
  }
  metodo = elegido.nombre === 'Promedio últimas 52 sem' && metodo === 'Promedio (historia corta)'
    ? metodo
    : elegido.nombre;

  const values = elegido.fc.map((v) => Math.max(0, v));
  const low: number[] = [];
  const high: number[] = [];
  values.forEach((v, i) => {
    const ancho = rmseBanda * Math.sqrt(i + 1); // la incertidumbre crece con el horizonte
    low.push(Math.max(0, v - ancho));
    high.push(v + ancho);
  });
  return { values, low, high, metodo, mape };
}

function mapeDe(pred: number[], real: number[]): number {
  let suma = 0, cuenta = 0;
  for (let i = 0; i < real.length; i++) {
    if (real[i] > 0) { suma += Math.abs(pred[i] - real[i]) / real[i]; cuenta++; }
  }
  return cuenta ? suma / cuenta * 100 : 0;
}

// ── Construcción de la demanda ──────────────────────────────────────────────

export function construirDemanda(
  facturas: Factura[],
  now: Date = new Date(),
  aliasMap?: Map<string, string>,
): DemandaData {
  const activas = facturasActivas(facturas);
  const lunesActual = lunesDe(now);
  const alias = aliasMap ?? new Map<string, string>();

  let sinFecha = 0;
  const porSemana = new Map<string, SemanaHist & { lunes: Date }>();
  const porProducto = new Map<string, { display: string; porSemana: Map<string, number> }>();
  let minLunes: Date | null = null;

  for (const f of activas) {
    const origen = fechaOrigenFactura(f);
    if (!origen) { sinFecha++; continue; }
    const lunes = lunesDe(origen);
    if (lunes.getTime() >= lunesActual.getTime()) continue; // semana en curso: incompleta
    if (!minLunes || lunes.getTime() < minLunes.getTime()) minLunes = lunes;
    const key = keyDe(lunes);
    let agg = porSemana.get(key);
    if (!agg) {
      agg = { key, label: labelDe(lunes), pedidos: 0, unidades: 0, porTipo: vacioPorTipo(), lunes };
      porSemana.set(key, agg);
    }
    agg.pedidos++;
    for (const it of f.items || []) {
      if (!esItemProducto(it)) continue;
      const cant = Number(it.cantidad) || 0;
      agg.unidades += cant;
      agg.porTipo[clasificarTipoPedido(it.descripcion)] += cant;
      const resuelto = resolverProducto(it.descripcion, alias);
      let pg = porProducto.get(resuelto.key);
      if (!pg) {
        pg = { display: resuelto.descripcion, porSemana: new Map() };
        porProducto.set(resuelto.key, pg);
      }
      pg.porSemana.set(key, (pg.porSemana.get(key) || 0) + cant);
    }
  }

  const vacio = (promP: number, promU: number): DemandaData => ({
    histWeeks: [], fcWeeks: [], semanasHist: 0, facturasUsadas: activas.length, sinFecha,
    metodoPedidos: '—', metodoUnidades: '—', mapePedidos: null,
    pedidosProximas12: 0, unidadesProximas12: 0,
    promPedidosSemanal: promP, promUnidadesSemanal: promU,
    deltaPedidosPct: null, deltaUnidadesPct: null,
    picoLabel: '—', picoPedidos: 0,
    porTipo12: vacioPorTipo(), porTipo4: vacioPorTipo(),
    productos: [], productosElegibles: 0,
    interpretacion: 'Sin semanas completas en el historial para proyectar.',
  });

  if (!minLunes) return vacio(0, 0);

  // Todas las semanas desde la primera factura, con ceros rellenos.
  const histWeeks: SemanaHist[] = [];
  for (let d = new Date(minLunes); d.getTime() < lunesActual.getTime(); d.setDate(d.getDate() + 7)) {
    const key = keyDe(d);
    const agg = porSemana.get(key);
    histWeeks.push(agg
      ? { key: agg.key, label: agg.label, pedidos: agg.pedidos, unidades: agg.unidades, porTipo: agg.porTipo }
      : { key, label: labelDe(d), pedidos: 0, unidades: 0, porTipo: vacioPorTipo() });
  }

  // Entreno: últimas MAX_SEMANAS_ENTRENO semanas completas.
  const entreno = histWeeks.slice(-MAX_SEMANAS_ENTRENO);
  const seriePedidos = entreno.map((w) => w.pedidos);
  const serieUnidades = entreno.map((w) => w.unidades);
  const promP = media(seriePedidos);
  const promU = media(serieUnidades);
  const desvioP = desvio(seriePedidos, promP);

  const fcPedidos = forecastSerie(seriePedidos, DEMANDA_HORIZONTE);
  const fcUnidades = forecastSerie(serieUnidades, DEMANDA_HORIZONTE);

  const porTipo12 = vacioPorTipo();
  const porTipo4 = vacioPorTipo();
  const fcPorTipo = {} as Record<TipoPedido, number[]>;
  for (const t of TIPOS_PEDIDO) {
    const serie = entreno.map((w) => w.porTipo[t.key]);
    const fc = forecastSerie(serie, DEMANDA_HORIZONTE);
    fcPorTipo[t.key] = fc.values;
    fc.values.forEach((v, i) => {
      porTipo12[t.key] += v;
      if (i < 4) porTipo4[t.key] += v;
    });
  }

  // ── Pronóstico por producto exacto ──
  // Elegible: ≥10 unidades en su span (desde su primer semana), ≥3 semanas con
  // venta y ≥8 semanas de span. Por debajo de eso, pronosticar es inventar:
  // el producto esporádico queda fuera del ranking (no del total por tipo).
  const productoRows: ProductoDemanda[] = [];
  for (const [pkey, pg] of porProducto) {
    const hist = histWeeks.map((w) => pg.porSemana.get(w.key) || 0);
    const serieEntreno = hist.slice(-MAX_SEMANAS_ENTRENO);
    const firstIdx = serieEntreno.findIndex((v) => v > 0);
    if (firstIdx < 0) continue;
    const span = serieEntreno.slice(firstIdx);
    const totalSpan = span.reduce((a, b) => a + b, 0);
    const semanasActivas = span.filter((v) => v > 0).length;
    if (totalSpan < 10 || semanasActivas < 3 || span.length < 8) continue;
    const fc = forecastSerie(span, DEMANDA_HORIZONTE);
    const forecast12 = fc.values.reduce((a, b) => a + b, 0);
    const forecast4 = fc.values.slice(0, 4).reduce((a, b) => a + b, 0);
    const unidadesHist12 = hist.slice(-12).reduce((a, b) => a + b, 0);
    productoRows.push({
      key: pkey,
      producto: pg.display,
      hist,
      fc: fc.values,
      unidadesHist12,
      forecast12,
      forecast4,
      deltaPct: unidadesHist12 > 0 ? ((forecast12 - unidadesHist12) / unidadesHist12) * 100 : null,
      participacionPct: 0,
      semanasActivas,
    });
  }
  productoRows.sort((a, b) => b.forecast12 - a.forecast12);
  const totalFcProductos = productoRows.reduce((s, p) => s + p.forecast12, 0);
  for (const p of productoRows) {
    p.participacionPct = totalFcProductos > 0 ? (p.forecast12 / totalFcProductos) * 100 : 0;
  }
  const productosElegibles = productoRows.length;
  const productos = productoRows.slice(0, 50);

  const fcWeeks: SemanaFc[] = fcPedidos.values.map((v, i) => {
    const lunes = new Date(lunesActual);
    lunes.setDate(lunes.getDate() + i * 7);
    const porTipo = vacioPorTipo();
    for (const t of TIPOS_PEDIDO) porTipo[t.key] = fcPorTipo[t.key][i] ?? 0;
    return {
      key: keyDe(lunes), label: labelDe(lunes),
      pedidos: v, pedidosLow: fcPedidos.low[i], pedidosHigh: fcPedidos.high[i],
      unidades: fcUnidades.values[i] ?? 0,
      porTipo, alto: v > promP + desvioP,
    };
  });

  const pedidos12 = fcWeeks.reduce((s, w) => s + w.pedidos, 0);
  const unidades12 = fcWeeks.reduce((s, w) => s + w.unidades, 0);
  const ultimas12 = histWeeks.slice(-12);
  const pedidosUlt12 = ultimas12.reduce((s, w) => s + w.pedidos, 0);
  const unidadesUlt12 = ultimas12.reduce((s, w) => s + w.unidades, 0);
  const deltaPedidosPct = pedidosUlt12 > 0 ? ((pedidos12 - pedidosUlt12) / pedidosUlt12) * 100 : null;
  const deltaUnidadesPct = unidadesUlt12 > 0 ? ((unidades12 - unidadesUlt12) / unidadesUlt12) * 100 : null;

  const pico = fcWeeks.reduce((a, w) => (w.pedidos > (a?.pedidos ?? -1) ? w : a), fcWeeks[0]);
  const tipoDominante = TIPOS_PEDIDO.reduce(
    (a, t) => (porTipo4[t.key] > a.v ? { label: t.label, v: porTipo4[t.key] } : a),
    { label: TIPOS_PEDIDO[0].label, v: -1 },
  );

  const fmtPct = (v: number | null) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
  const interpretacion =
    `Se esperan ~${Math.round(pedidos12)} pedidos (${Math.round(unidades12)} unidades) en las próximas ${DEMANDA_HORIZONTE} semanas, ` +
    `${fmtPct(deltaPedidosPct)} vs las últimas 12 semanas. ` +
    `Pico estimado: semana del ${pico?.label ?? '—'} (~${Math.round(pico?.pedidos ?? 0)} pedidos). ` +
    `En las próximas 4 semanas manda ${tipoDominante.label} (~${Math.round(tipoDominante.v)} unidades): prepará material para eso.` +
    (productos[0]
      ? ` Producto que más se va a mover: ${productos[0].producto} (~${Math.round(productos[0].forecast12)} unidades en ${DEMANDA_HORIZONTE} sem).`
      : '');

  return {
    histWeeks, fcWeeks,
    semanasHist: histWeeks.length,
    facturasUsadas: activas.length, sinFecha,
    metodoPedidos: fcPedidos.metodo, metodoUnidades: fcUnidades.metodo,
    mapePedidos: fcPedidos.mape,
    pedidosProximas12: pedidos12, unidadesProximas12: unidades12,
    promPedidosSemanal: promP, promUnidadesSemanal: promU,
    deltaPedidosPct, deltaUnidadesPct,
    picoLabel: pico?.label ?? '—', picoPedidos: pico?.pedidos ?? 0,
    porTipo12, porTipo4, productos, productosElegibles, interpretacion,
  };
}
