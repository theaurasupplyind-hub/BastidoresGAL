// Cálculos del prototipo: filtros de fecha + filtros propios de cada pestaña
// alimentan KPIs, gráficos, listas y tablas exactas. Todo puro y O(n) sobre el
// dataset simulado (≈1.900 facturas), igual que debería correr en la app.

import {
  addDays,
  cuantil,
  dayKey,
  diffDays,
  endOfDay,
  fmtDayShort,
  fmtMonthShort,
  lunesDe,
  media,
  norm,
  pctChange,
  startOfDay,
} from './format';
import {
  CATEGORIA_COLOR,
  CATEGORIA_LABEL,
  CATEGORIAS,
  METODO_COLOR,
  METODO_LABEL,
  type Categoria,
  type Dataset,
  type Factura,
  type MetodoPago,
} from './data';

const PALETA_TOP10 = ['#2563eb', '#e67e22', '#16a34a', '#dc2626', '#7c3aed', '#0d9488', '#d97706', '#d81b60', '#64748b', '#9333ea'];

export interface DateRange {
  start: Date;
  end: Date;
}

export type Granularidad = 'dia' | 'semana' | 'mes';
export type GranUser = 'auto' | 'semana' | 'mes';

function confirmadasEn(facturas: Factura[], range: DateRange): Factura[] {
  const a = range.start.getTime();
  const b = range.end.getTime();
  return facturas.filter((f) => f.estado === 'confirmada' && f.fecha.getTime() >= a && f.fecha.getTime() <= b);
}

export function rangoPrevio(range: DateRange, inicioDataset: Date): DateRange | null {
  const dias = diffDays(range.start, range.end) + 1;
  const prevEnd = endOfDay(addDays(range.start, -1));
  const prevStart = startOfDay(addDays(prevEnd, -(dias - 1)));
  if (prevStart.getTime() < startOfDay(inicioDataset).getTime()) return null;
  return { start: prevStart, end: prevEnd };
}

// ── Agrupación temporal (barras / sparklines) ──────────────────────────────

export interface Bucket {
  key: string;
  label: string;
  start: Date;
  total: number;
  count: number;
  unidades: number;
  ticket: number;
}

export function granularidadAuto(desde: Date, hasta: Date): Granularidad {
  const dias = diffDays(desde, hasta) + 1;
  if (dias <= 31) return 'dia';
  if (dias <= 182) return 'semana';
  return 'mes';
}

function bucketKey(d: Date, g: Granularidad): string {
  if (g === 'mes') return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (g === 'semana') return dayKey(lunesDe(d));
  return dayKey(d);
}

function bucketsVacios(desde: Date, hasta: Date, g: Granularidad): Bucket[] {
  const out: Bucket[] = [];
  let c = startOfDay(desde);
  if (g === 'mes') c = new Date(c.getFullYear(), c.getMonth(), 1);
  else if (g === 'semana') c = lunesDe(c);
  while (c.getTime() <= hasta.getTime()) {
    const label =
      g === 'mes'
        ? fmtMonthShort(c)
        : g === 'semana'
          ? `sem ${fmtDayShort(c)}`
          : fmtDayShort(c);
    out.push({ key: bucketKey(c, g), label, start: new Date(c), total: 0, count: 0, unidades: 0, ticket: 0 });
    if (g === 'dia') c = addDays(c, 1);
    else if (g === 'semana') c = addDays(c, 7);
    else c = new Date(c.getFullYear(), c.getMonth() + 1, 1);
  }
  return out;
}

function bucketsDeFacturas(facturas: Factura[], range: DateRange, g: Granularidad): Bucket[] {
  const buckets = bucketsVacios(range.start, range.end, g);
  const map = new Map(buckets.map((b) => [b.key, b]));
  for (const f of facturas) {
    const b = map.get(bucketKey(f.fecha, g));
    if (!b) continue;
    b.total += f.total;
    b.count += 1;
    b.unidades += f.unidades;
  }
  for (const b of buckets) b.ticket = b.count ? b.total / b.count : 0;
  return buckets;
}

// ── Ventas ─────────────────────────────────────────────────────────────────

export interface ClienteRank {
  nombre: string;
  total: number;
  unidades: number;
  facturas: number;
}

export interface ProductoRank {
  producto: string;
  categoria: Categoria;
  color: string;
  total: number;
  unidades: number;
  participacion: number;
}

export interface VentasResult {
  total: number;
  prevTotal: number | null;
  cantidad: number;
  unidades: number;
  ticket: number;
  clientesActivos: number;
  deltaTotal: number | null;
  deltaCantidad: number | null;
  deltaUnidades: number | null;
  deltaTicket: number | null;
  deltaClientes: number | null;
  buckets: Bucket[];
  spark: number[];
  sparkTicket: number[];
  sparkCount: number[];
  granularidad: Granularidad;
  granularidadSpark: Granularidad;
  mejorBucket: Bucket | null;
  topClientes: ClienteRank[];
  topProductos: ProductoRank[];
  sinDatos: boolean;
}

export function computeVentas(
  ds: Dataset,
  range: DateRange,
  prevRange: DateRange | null,
  granUser: GranUser,
): VentasResult {
  const facs = confirmadasEn(ds.facturas, range);
  const prev = prevRange ? confirmadasEn(ds.facturas, prevRange) : null;

  const total = facs.reduce((s, f) => s + f.total, 0);
  const cantidad = facs.length;
  const unidades = facs.reduce((s, f) => s + f.unidades, 0);
  const ticket = cantidad ? total / cantidad : 0;
  const clientesSet = new Set(facs.map((f) => f.clienteId));

  let prevTotal: number | null = null;
  let prevCantidad: number | null = null;
  let prevUnidades: number | null = null;
  let prevTicket: number | null = null;
  let prevClientes: number | null = null;
  if (prev) {
    prevTotal = prev.reduce((s, f) => s + f.total, 0);
    prevCantidad = prev.length;
    prevUnidades = prev.reduce((s, f) => s + f.unidades, 0);
    prevTicket = prevCantidad ? prevTotal / prevCantidad : 0;
    prevClientes = new Set(prev.map((f) => f.clienteId)).size;
  }

  const granularidad = granUser === 'auto' ? granularidadAuto(range.start, range.end) : granUser;
  const buckets = bucketsDeFacturas(facs, range, granularidad);
  const sparkGran = granularidadAuto(range.start, range.end);
  const sparkBuckets = sparkGran === granularidad ? buckets : bucketsDeFacturas(facs, range, sparkGran);
  const mejorBucket = buckets.reduce<Bucket | null>((a, b) => (b.total > (a?.total ?? -1) ? b : a), null);

  const clientesMap = new Map<number, ClienteRank>();
  for (const f of facs) {
    let c = clientesMap.get(f.clienteId);
    if (!c) {
      c = { nombre: f.clienteNombre, total: 0, unidades: 0, facturas: 0 };
      clientesMap.set(f.clienteId, c);
    }
    c.total += f.total;
    c.unidades += f.unidades;
    c.facturas += 1;
  }
  const topClientes = [...clientesMap.values()].sort((a, b) => b.total - a.total || b.facturas - a.facturas);

  const productosMap = new Map<string, ProductoRank>();
  for (const f of facs) {
    for (const it of f.items) {
      let p = productosMap.get(it.producto);
      if (!p) {
        p = {
          producto: it.producto,
          categoria: it.categoria,
          color: CATEGORIA_COLOR[it.categoria],
          total: 0,
          unidades: 0,
          participacion: 0,
        };
        productosMap.set(it.producto, p);
      }
      p.total += it.cantidad * it.precio;
      p.unidades += it.cantidad;
    }
  }
  const topProductos = [...productosMap.values()].sort((a, b) => b.total - a.total);
  for (const p of topProductos) p.participacion = total > 0 ? (p.total / total) * 100 : 0;

  return {
    total,
    prevTotal,
    cantidad,
    unidades,
    ticket,
    clientesActivos: clientesSet.size,
    deltaTotal: prev ? pctChange(total, prevTotal) : null,
    deltaCantidad: prev ? pctChange(cantidad, prevCantidad) : null,
    deltaUnidades: prev ? pctChange(unidades, prevUnidades) : null,
    deltaTicket: prev ? pctChange(ticket, prevTicket) : null,
    deltaClientes: prev ? pctChange(clientesSet.size, prevClientes) : null,
    buckets,
    spark: sparkBuckets.map((b) => b.total),
    sparkTicket: sparkBuckets.map((b) => b.ticket),
    sparkCount: sparkBuckets.map((b) => b.count),
    granularidad,
    granularidadSpark: sparkGran,
    mejorBucket,
    topClientes,
    topProductos,
    sinDatos: facs.length === 0,
  };
}

// ── Entregas ───────────────────────────────────────────────────────────────

export interface EntregaRow {
  id: number;
  numero: string;
  cliente: string;
  fecha: Date;
  entregado: Date;
  dias: number;
  itemsN: number;
  unidades: number;
  total: number;
}

export interface EntregaBucket {
  label: string;
  color: string;
  n: number;
  pct: number;
}

export interface ProductoDemora {
  producto: string;
  categoria: Categoria;
  color: string;
  facturas: number;
  unidades: number;
  prom: number;
  med: number;
  p90: number;
}

export interface TipoDemora {
  key: Categoria;
  label: string;
  color: string;
  facturas: number;
  prom: number;
  med: number;
}

export interface EntregasResult {
  n: number;
  prom: number | null;
  med: number | null;
  p90: number | null;
  prevProm: number | null;
  deltaProm: number | null;
  pctLe7: number;
  prevPctLe7: number | null;
  deltaPctLe7Pp: number | null;
  le7: number;
  le15: number;
  gt30: number;
  pendientes: number;
  buckets: EntregaBucket[];
  productos: ProductoDemora[];
  tipos: TipoDemora[];
  rows: EntregaRow[];
  sinDatos: boolean;
}

function statsDias(dias: number[]): { prom: number | null; med: number | null; p90: number | null; le7: number; le15: number; gt30: number; pctLe7: number } {
  if (!dias.length) return { prom: null, med: null, p90: null, le7: 0, le15: 0, gt30: 0, pctLe7: 0 };
  const ord = [...dias].sort((a, b) => a - b);
  const le7 = dias.filter((d) => d <= 7).length;
  return {
    prom: media(dias),
    med: cuantil(ord, 0.5),
    p90: cuantil(ord, 0.9),
    le7,
    le15: dias.filter((d) => d <= 15).length,
    gt30: dias.filter((d) => d > 30).length,
    pctLe7: (le7 / dias.length) * 100,
  };
}

function filasEntrega(facturas: Factura[], range: DateRange): EntregaRow[] {
  const out: EntregaRow[] = [];
  for (const f of facturas) {
    if (f.estado !== 'confirmada') continue;
    if (f.fecha.getTime() < range.start.getTime() || f.fecha.getTime() > range.end.getTime()) continue;
    if (!f.entregadoAt) continue;
    const dias = Math.round(((f.entregadoAt.getTime() - f.fecha.getTime()) / 86_400_000) * 10) / 10;
    if (dias < 0) continue;
    out.push({
      id: f.id,
      numero: f.numero,
      cliente: f.clienteNombre,
      fecha: f.fecha,
      entregado: f.entregadoAt,
      dias,
      itemsN: f.items.length,
      unidades: f.unidades,
      total: f.total,
    });
  }
  return out;
}

export function computeEntregas(
  ds: Dataset,
  range: DateRange,
  prevRange: DateRange | null,
  opts: { search: string; minN: number; sort: 'prom' | 'facturas' },
): EntregasResult {
  const rows = filasEntrega(ds.facturas, range);
  rows.sort((a, b) => b.fecha.getTime() - a.fecha.getTime());

  const dias = rows.map((r) => r.dias);
  const st = statsDias(dias);

  const confirmadas = confirmadasEn(ds.facturas, range);
  const pendientes = confirmadas.filter((f) => !f.entregadoAt).length;

  const prevRows = prevRange ? filasEntrega(ds.facturas, prevRange) : [];
  const prevSt = statsDias(prevRows.map((r) => r.dias));

  const total = rows.length || 1;
  const bucketDefs: { label: string; color: string; test: (d: number) => boolean }[] = [
    { label: '≤ 7 días', color: '#16a34a', test: (d) => d <= 7 },
    { label: '8 – 15 días', color: '#2563eb', test: (d) => d > 7 && d <= 15 },
    { label: '16 – 30 días', color: '#d97706', test: (d) => d > 15 && d <= 30 },
    { label: '> 30 días', color: '#dc2626', test: (d) => d > 30 },
  ];
  const buckets: EntregaBucket[] = bucketDefs.map((b) => {
    const n = rows.filter((r) => b.test(r.dias)).length;
    return { label: b.label, color: b.color, n, pct: rows.length ? (n / total) * 100 : 0 };
  });

  // Productos: cada ítem hereda los días de entrega de su factura.
  const prodAcc = new Map<string, { producto: string; categoria: Categoria; dias: number[]; facturas: Set<number>; unidades: number }>();
  const tipoAcc = new Map<Categoria, { dias: number[]; facturas: Set<number> }>();
  for (const r of rows) {
    const f = ds.facturas[r.id - 1];
    // ds.facturas está en orden de id ascendente desde 1.
    const factura = f && f.id === r.id ? f : ds.facturas.find((x) => x.id === r.id);
    if (!factura) continue;
    for (const it of factura.items) {
      let p = prodAcc.get(it.producto);
      if (!p) {
        p = { producto: it.producto, categoria: it.categoria, dias: [], facturas: new Set(), unidades: 0 };
        prodAcc.set(it.producto, p);
      }
      if (!p.facturas.has(r.id)) p.dias.push(r.dias);
      p.facturas.add(r.id);
      p.unidades += it.cantidad;

      let t = tipoAcc.get(it.categoria);
      if (!t) {
        t = { dias: [], facturas: new Set() };
        tipoAcc.set(it.categoria, t);
      }
      if (!t.facturas.has(r.id)) t.dias.push(r.dias);
      t.facturas.add(r.id);
    }
  }

  const q = norm(opts.search);
  const productos: ProductoDemora[] = [];
  for (const p of prodAcc.values()) {
    if (p.facturas.size < opts.minN) continue;
    if (q && !norm(p.producto).includes(q)) continue;
    const ord = [...p.dias].sort((a, b) => a - b);
    productos.push({
      producto: p.producto,
      categoria: p.categoria,
      color: CATEGORIA_COLOR[p.categoria],
      facturas: p.facturas.size,
      unidades: p.unidades,
      prom: media(p.dias),
      med: cuantil(ord, 0.5) ?? 0,
      p90: cuantil(ord, 0.9) ?? 0,
    });
  }
  productos.sort((a, b) =>
    opts.sort === 'prom'
      ? b.prom - a.prom || b.facturas - a.facturas
      : b.facturas - a.facturas || b.prom - a.prom,
  );

  const tipos: TipoDemora[] = [...tipoAcc.entries()]
    .map(([key, t]) => {
      const ord = [...t.dias].sort((a, b) => a - b);
      return {
        key,
        label: CATEGORIA_LABEL[key],
        color: CATEGORIA_COLOR[key],
        facturas: t.facturas.size,
        prom: media(t.dias),
        med: cuantil(ord, 0.5) ?? 0,
      };
    })
    .sort((a, b) => b.prom - a.prom);

  return {
    n: rows.length,
    prom: st.prom,
    med: st.med,
    p90: st.p90,
    prevProm: prevSt.prom,
    deltaProm: st.prom != null && prevSt.prom != null ? st.prom - prevSt.prom : null,
    pctLe7: st.pctLe7,
    prevPctLe7: prevRows.length ? prevSt.pctLe7 : null,
    deltaPctLe7Pp: prevRows.length ? st.pctLe7 - prevSt.pctLe7 : null,
    le7: st.le7,
    le15: st.le15,
    gt30: st.gt30,
    pendientes,
    buckets,
    productos,
    tipos,
    rows,
    sinDatos: rows.length === 0,
  };
}

// ── Formas de pago ─────────────────────────────────────────────────────────

export interface MetodoResumen {
  metodo: MetodoPago;
  label: string;
  color: string;
  count: number;
  pct: number;
  total: number;
  pctMonto: number;
}

export interface ClientePagoRow {
  cliente: string;
  total: number;
  count: number;
  ultimo: Date;
}

export interface PagosResult {
  total: number;
  prevTotal: number | null;
  count: number;
  clientes: number;
  promedio: number;
  deltaTotal: number | null;
  deltaCount: number | null;
  deltaClientes: number | null;
  deltaPromedio: number | null;
  metodos: MetodoResumen[];
  metodoPrincipal: MetodoResumen | null;
  clientesRows: ClientePagoRow[];
  totalClientesFiltrados: number;
  buckets: Bucket[];
  spark: number[];
  sinDatos: boolean;
}

export function computePagos(
  ds: Dataset,
  range: DateRange,
  prevRange: DateRange | null,
  opts: { search: string; sort: 'total' | 'pagos' | 'ultimo' },
): PagosResult {
  const enRango = (r: DateRange) =>
    ds.pagos.filter((p) => p.fecha.getTime() >= r.start.getTime() && p.fecha.getTime() <= r.end.getTime());
  const pagos = enRango(range);
  const prev = prevRange ? enRango(prevRange) : null;

  const total = pagos.reduce((s, p) => s + p.monto, 0);
  const count = pagos.length;
  const clientes = new Set(pagos.map((p) => p.clienteId)).size;
  const promedio = count ? total / count : 0;

  let prevTotal: number | null = null;
  let prevCount: number | null = null;
  let prevClientes: number | null = null;
  let prevPromedio: number | null = null;
  if (prev) {
    prevTotal = prev.reduce((s, p) => s + p.monto, 0);
    prevCount = prev.length;
    prevClientes = new Set(prev.map((p) => p.clienteId)).size;
    prevPromedio = prevCount ? prevTotal / prevCount : 0;
  }

  const mMap = new Map<MetodoPago, { count: number; total: number }>();
  for (const p of pagos) {
    const m = mMap.get(p.metodo) ?? { count: 0, total: 0 };
    m.count++;
    m.total += p.monto;
    mMap.set(p.metodo, m);
  }
  const metodos: MetodoResumen[] = [...mMap.entries()]
    .map(([metodo, v]) => ({
      metodo,
      label: METODO_LABEL[metodo],
      color: METODO_COLOR[metodo],
      count: v.count,
      pct: count ? (v.count / count) * 100 : 0,
      total: v.total,
      pctMonto: total ? (v.total / total) * 100 : 0,
    }))
    .sort((a, b) => b.count - a.count);
  const metodoPrincipal = metodos[0] ?? null;

  const cMap = new Map<number, ClientePagoRow>();
  for (const p of pagos) {
    let c = cMap.get(p.clienteId);
    if (!c) {
      c = { cliente: p.clienteNombre, total: 0, count: 0, ultimo: p.fecha };
      cMap.set(p.clienteId, c);
    }
    c.total += p.monto;
    c.count += 1;
    if (p.fecha.getTime() > c.ultimo.getTime()) c.ultimo = p.fecha;
  }
  const q = norm(opts.search);
  const clientesRows = [...cMap.values()]
    .filter((c) => !q || norm(c.cliente).includes(q))
    .sort((a, b) => {
      if (opts.sort === 'pagos') return b.count - a.count || b.total - a.total;
      if (opts.sort === 'ultimo') return b.ultimo.getTime() - a.ultimo.getTime() || b.total - a.total;
      return b.total - a.total || b.count - a.count;
    });

  const g = granularidadAuto(range.start, range.end);
  const buckets = bucketsVacios(range.start, range.end, g);
  const bMap = new Map(buckets.map((b) => [b.key, b]));
  for (const p of pagos) {
    const b = bMap.get(bucketKey(p.fecha, g));
    if (!b) continue;
    b.total += p.monto;
    b.count += 1;
  }

  return {
    total,
    prevTotal,
    count,
    clientes,
    promedio,
    deltaTotal: prev ? pctChange(total, prevTotal) : null,
    deltaCount: prev ? pctChange(count, prevCount) : null,
    deltaClientes: prev ? pctChange(clientes, prevClientes) : null,
    deltaPromedio: prev ? pctChange(promedio, prevPromedio) : null,
    metodos,
    metodoPrincipal,
    clientesRows,
    totalClientesFiltrados: clientesRows.length,
    buckets,
    spark: buckets.map((b) => b.total),
    sinDatos: pagos.length === 0,
  };
}

// ── Curva de demanda ───────────────────────────────────────────────────────

export type DemVentana = '6m' | '12m' | '24m';

export interface SemanaDem {
  key: string;
  start: Date;
  label: string;
  pedidos: number;
  unidades: number;
}

export type AccionPlan = 'mas' | 'normal' | 'menos';

export interface SemanaFc {
  key: string;
  start: Date;
  label: string;
  pedidos: number;
  unidades: number;
  low: number;
  high: number;
  accion: AccionPlan;
}

export interface ProductoDemandaRow {
  producto: string;
  categoria: Categoria;
  color: string;
  unidadesPeriodo: number;
  forecast12: number;
  deltaPct: number | null;
  participacion: number;
}

export interface TipoDemandaRow {
  key: Categoria;
  label: string;
  color: string;
  unidades: number;
  pct: number;
}

export interface DemandaTipoSerie {
  key: Categoria;
  label: string;
  color: string;
  hist: number[];
  fc: number[];
  hist4: number;
  fc4: number;
  fc12: number;
  pct12: number;
}

export interface DemandaProductoSerie {
  producto: string;
  categoria: Categoria;
  color: string;
  hist: number[];
  fc: number[];
  hist4: number;
  hist12: number;
  fc4: number;
  fc12: number;
  pct12: number;
  deltaPct: number | null;
}

export interface DemandaResult {
  hist: SemanaDem[];
  fc: SemanaFc[];
  labels: string[];
  histValues: (number | null)[];
  fcValues: (number | null)[];
  pedidos12: number;
  unidades12: number;
  last12Pedidos: number;
  semanasHist: number;
  ventanaSemanas: number;
  deltaPedidosPct: number | null;
  deltaUnidadesPct: number | null;
  promPedidosSemana: number;
  promUnidadesSemana: number;
  picoLabel: string;
  picoPedidos: number;
  errorPct: number | null;
  productos: ProductoDemandaRow[];
  totalProductos: number;
  tipos4: TipoDemandaRow[];
  totalTipos4: number;
  tiposSeries: DemandaTipoSerie[];
  topProductosSeries: DemandaProductoSerie[];
  sinDatos: boolean;
  /** Plan de producción por semana: qué semanas empujar y cuáles frenar. */
  semanasMas: SemanaFc[];
  semanasMenos: SemanaFc[];
  promedioUnidadesSemana: number;
  maxUnidadesSemana: number;
}

interface Proyeccion {
  values: number[];
  low: number[];
  high: number[];
  rmse: number;
}

function proyectar(yIn: number[], h: number): Proyeccion {
  const zeros = () => ({
    values: new Array(h).fill(0),
    low: new Array(h).fill(0),
    high: new Array(h).fill(0),
    rmse: 0,
  });
  const y = yIn.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0));
  const n = y.length;
  if (!n) return zeros();
  const meanAll = media(y);
  if (meanAll <= 0) return zeros();

  const k = Math.min(n, 12);
  const ys = y.slice(-k);
  if (k < 2) {
    const v = Math.max(0, meanAll);
    return {
      values: new Array(h).fill(v),
      low: new Array(h).fill(v * 0.85),
      high: new Array(h).fill(v * 1.15),
      rmse: v * 0.15,
    };
  }

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < k; i++) {
    sumX += i;
    sumY += ys[i];
    sumXY += i * ys[i];
    sumXX += i * i;
  }
  const denom = k * sumXX - sumX * sumX;
  const meanY = sumY / k;
  let b = denom !== 0 ? (k * sumXY - sumX * sumY) / denom : 0;
  const maxSlope = Math.max(0.2, meanY * 0.07);
  b = Math.max(-maxSlope, Math.min(maxSlope, b));
  const a = meanY - b * ((k - 1) / 2);

  // Tendencia amortiguada (como Holt-Winters con phi): el pronóstico se
  // aplana a medida que se aleja en el horizonte, sin dispararse con pocas
  // semanas de historia.
  const phi = 0.8;
  const lastFit = a + b * (k - 1);
  const raw: number[] = [];
  let accum = 0;
  let pow = 1;
  for (let i = 0; i < h; i++) {
    pow *= phi;
    accum += pow;
    raw.push(Math.max(0, lastFit + b * accum));
  }

  // Estacionalidad anual suavizada si hay al menos un año de historia.
  if (n >= 52) {
    const fases: number[][] = Array.from({ length: 52 }, () => []);
    for (let j = 0; j < n; j++) fases[j % 52].push(y[j]);
    for (let i = 0; i < h; i++) {
      const idx = (n + i) % 52;
      const vals: number[] = [];
      for (let d = -2; d <= 2; d++) vals.push(...fases[(idx + d + 52) % 52]);
      const factor = vals.length ? media(vals) / meanAll : 1;
      raw[i] = Math.max(0, raw[i] * Math.max(0.55, Math.min(1.6, factor)));
    }
  }

  let sq = 0;
  for (let i = 0; i < k; i++) {
    const r = ys[i] - (a + b * i);
    sq += r * r;
  }
  const rmse = Math.sqrt(sq / k) || meanY * 0.15;
  const low = raw.map((v, i) => Math.max(0, v - rmse * Math.sqrt(i + 1)));
  const high = raw.map((v, i) => v + rmse * Math.sqrt(i + 1));
  return { values: raw, low, high, rmse };
}

export function computeDemanda(
  ds: Dataset,
  range: DateRange,
  opts: { ventana: DemVentana; search: string },
): DemandaResult {
  const fin = endOfDay(range.end);
  const nSemanas = opts.ventana === '6m' ? 26 : opts.ventana === '12m' ? 52 : 104;

  // El plan de producción se arma con la ventana de historia elegida (6/12/24
  // meses) que termina en la fecha de corte del rango ("Hasta"). Usar solo el
  // rango visible (ej. 30 días) daría una tendencia sin estacionalidad y
  // recomendaciones poco confiables.
  const nextWeek = lunesDe(fin);
  const lastComplete = addDays(nextWeek, -7);
  let firstHist = addDays(lastComplete, -(nSemanas - 1) * 7);
  const earliest = lunesDe(ds.inicio);
  if (firstHist.getTime() < earliest.getTime()) firstHist = earliest;
  const hist: SemanaDem[] = [];
  for (let c = new Date(firstHist); c.getTime() <= lastComplete.getTime(); c = addDays(c, 7)) {
    hist.push({
      key: dayKey(c),
      start: new Date(c),
      label: fmtDayShort(c),
      pedidos: 0,
      unidades: 0,
    });
  }
  const wMap = new Map(hist.map((w) => [w.key, w]));
  const prodAcc = new Map<string, { producto: string; categoria: Categoria; unidades: number; porSemana: Map<string, number> }>();
  const tipoAcc = new Map<Categoria, Map<string, number>>();

  const facs = ds.facturas.filter((f) => f.estado === 'confirmada' && f.fecha.getTime() <= fin.getTime());
  for (const f of facs) {
    const k = dayKey(lunesDe(f.fecha));
    const w = wMap.get(k);
    if (!w) continue;
    w.pedidos += 1;
    w.unidades += f.unidades;
    for (const it of f.items) {
      let p = prodAcc.get(it.producto);
      if (!p) {
        p = { producto: it.producto, categoria: it.categoria, unidades: 0, porSemana: new Map() };
        prodAcc.set(it.producto, p);
      }
      p.unidades += it.cantidad;
      p.porSemana.set(k, (p.porSemana.get(k) || 0) + it.cantidad);

      let tm = tipoAcc.get(it.categoria);
      if (!tm) {
        tm = new Map();
        tipoAcc.set(it.categoria, tm);
      }
      tm.set(k, (tm.get(k) || 0) + it.cantidad);
    }
  }

  const yP = hist.map((w) => w.pedidos);
  const yU = hist.map((w) => w.unidades);
  const proyP = proyectar(yP, 12);
  const proyU = proyectar(yU, 12);

  const baseStart = nextWeek;
  const fc: SemanaFc[] = Array.from({ length: 12 }, (_, i) => {
    const start = addDays(baseStart, i * 7);
    return {
      key: dayKey(start),
      start,
      label: fmtDayShort(start),
      pedidos: proyP.values[i],
      unidades: proyU.values[i],
      low: proyP.low[i],
      high: proyP.high[i],
      accion: 'normal' as AccionPlan,
    };
  });

  // Plan de producción: las 3 semanas con más unidades pronosticadas pasan a
  // "producir más" y las 3 con menos a "no conviene producir de más".
  const totalUnidadesFc = fc.reduce((s, w) => s + w.unidades, 0);
  const promedioUnidadesSemana = totalUnidadesFc / Math.max(1, fc.length);
  const maxUnidadesSemana = Math.max(...fc.map((w) => w.unidades), 0);
  if (totalUnidadesFc > 0) {
    const orden = [...fc.keys()].sort((a, b) => fc[b].unidades - fc[a].unidades);
    const nMarcar = Math.min(3, Math.floor(fc.length / 2));
    for (let k = 0; k < nMarcar; k++) {
      const alto = orden[k];
      const bajo = orden[orden.length - 1 - k];
      if (alto !== bajo && fc[alto].unidades > 0) fc[alto].accion = 'mas';
      if (alto !== bajo && fc[bajo].unidades > 0) fc[bajo].accion = 'menos';
    }
  }
  const semanasMas = fc.filter((w) => w.accion === 'mas').sort((a, b) => b.unidades - a.unidades);
  const semanasMenos = fc.filter((w) => w.accion === 'menos').sort((a, b) => a.start.getTime() - b.start.getTime());

  const labels = [...hist.map((w) => w.label), ...fc.map((w) => w.label)];
  const histValues: (number | null)[] = [...hist.map((w) => w.pedidos), ...new Array(12).fill(null)];
  const fcValues: (number | null)[] = [
    ...new Array(Math.max(0, hist.length - 1)).fill(null),
    ...(hist.length ? [hist[hist.length - 1].pedidos] : []),
    ...fc.map((w) => w.pedidos),
  ];

  const pedidos12 = fc.reduce((s, w) => s + w.pedidos, 0);
  const unidades12 = fc.reduce((s, w) => s + w.unidades, 0);
  const ultimas12 = hist.slice(-12);
  const last12RawPedidos = ultimas12.reduce((s, w) => s + w.pedidos, 0);
  const last12RawUnidades = ultimas12.reduce((s, w) => s + w.unidades, 0);
  // Si el rango aporta menos de 12 semanas, comparamos contra el equivalente
  // a 12 semanas (promedio semanal × 12) para no inflar la variación.
  const last12Pedidos =
    ultimas12.length >= 12 ? last12RawPedidos : hist.length ? media(hist.map((w) => w.pedidos)) * 12 : 0;
  const last12Unidades =
    ultimas12.length >= 12 ? last12RawUnidades : hist.length ? media(hist.map((w) => w.unidades)) * 12 : 0;

  let pico = fc[0];
  for (const w of fc) if (w.pedidos > pico.pedidos) pico = w;
  const promFc = media(fc.map((w) => w.pedidos));

  const q = norm(opts.search);
  const allProductos: ProductoDemandaRow[] = [];

  // Reparto del pronóstico total de unidades entre productos: el peso de cada
  // uno combina su promedio de las últimas 12 semanas con el de las últimas 4
  // (suavizado y acotado a ±20%), así el mix suma exactamente el total
  // pronosticado y ningún producto se dispara por ruido de pocas semanas.
  const crudos: {
    p: { producto: string; categoria: Categoria; unidades: number; porSemana: Map<string, number> };
    weight: number;
    base12: number;
  }[] = [];
  const seriesPorProducto = new Map<string, number[]>();
  let sumWeights = 0;
  for (const p of prodAcc.values()) {
    const serie = hist.map((w) => p.porSemana.get(w.key) || 0);
    seriesPorProducto.set(p.producto, serie);
    const baseSerie = serie.slice(-12);
    const baseAvg = media(baseSerie);
    const recentAvg = serie.length ? media(serie.slice(-4)) : 0;
    let factor = baseAvg > 0 ? 0.5 + 0.5 * (recentAvg / baseAvg) : 1;
    factor = Math.max(0.8, Math.min(1.2, factor));
    const weight = baseAvg * factor;
    if (weight <= 0 || unidades12 <= 0) continue;
    crudos.push({ p, weight, base12: baseAvg * 12 });
    sumWeights += weight;
  }
  if (sumWeights > 0) {
    for (const c of crudos) {
      const forecast12 = (c.weight / sumWeights) * unidades12;
      allProductos.push({
        producto: c.p.producto,
        categoria: c.p.categoria,
        color: CATEGORIA_COLOR[c.p.categoria],
        unidadesPeriodo: c.p.unidades,
        forecast12,
        deltaPct: c.base12 > 0 ? ((forecast12 - c.base12) / c.base12) * 100 : null,
        participacion: (c.weight / sumWeights) * 100,
      });
    }
  }
  const allSorted = allProductos.filter((p) => p.forecast12 > 0).sort((a, b) => b.forecast12 - a.forecast12);
  const productos = allSorted.filter((p) => !q || norm(p.producto).includes(q));

  // ── Unidades por tipo de pedido (cada tipo se proyecta por separado) ──
  const tiposBase: DemandaTipoSerie[] = CATEGORIAS.map((cat) => {
    const serie = hist.map((w) => tipoAcc.get(cat.key)?.get(w.key) || 0);
    const proy = proyectar(serie, 12);
    return {
      key: cat.key,
      label: cat.label,
      color: cat.color,
      hist: serie,
      fc: proy.values,
      hist4: serie.slice(-4).reduce((s, v) => s + v, 0),
      fc4: proy.values.slice(0, 4).reduce((s, v) => s + v, 0),
      fc12: proy.values.reduce((s, v) => s + v, 0),
      pct12: 0,
    };
  });
  const totalTipo12 = tiposBase.reduce((s, t) => s + t.fc12, 0);
  for (const t of tiposBase) t.pct12 = totalTipo12 > 0 ? (t.fc12 / totalTipo12) * 100 : 0;
  const tiposSeries = [...tiposBase].sort((a, b) => b.fc12 - a.fc12);
  const totalTipos4 = tiposSeries.reduce((s, t) => s + t.fc4, 0);
  const tipos4: TipoDemandaRow[] = tiposSeries
    .filter((t) => t.fc4 > 0)
    .map((t) => ({
      key: t.key,
      label: t.label,
      color: t.color,
      unidades: t.fc4,
      pct: totalTipos4 > 0 ? (t.fc4 / totalTipos4) * 100 : 0,
    }));

  // ── Top 10 productos: historia + pronóstico semanal ──
  const topProductosSeries: DemandaProductoSerie[] = allSorted.slice(0, 10).map((p, idx) => {
    const serie = seriesPorProducto.get(p.producto) ?? new Array(hist.length).fill(0);
    const shape = proyectar(serie, 12).values;
    const shapeSum = shape.reduce((s, v) => s + v, 0);
    const fcWeek =
      shapeSum > 0
        ? shape.map((v) => (p.forecast12 * v) / shapeSum)
        : new Array(12).fill(p.forecast12 / 12);
    const hist12Serie = serie.slice(-12);
    const hist12Sum = hist12Serie.reduce((s, v) => s + v, 0);
    const base12 = hist12Serie.length >= 12 ? hist12Sum : hist.length ? (serie.reduce((s, v) => s + v, 0) / hist.length) * 12 : 0;
    return {
      producto: p.producto,
      categoria: p.categoria,
      color: PALETA_TOP10[idx % PALETA_TOP10.length],
      hist: serie,
      fc: fcWeek,
      hist4: serie.slice(-4).reduce((s, v) => s + v, 0),
      hist12: hist12Sum,
      fc4: fcWeek.slice(0, 4).reduce((s, v) => s + v, 0),
      fc12: p.forecast12,
      pct12: p.participacion,
      deltaPct: base12 > 0 ? ((p.forecast12 - base12) / base12) * 100 : null,
    };
  });

  return {
    hist,
    fc,
    labels,
    histValues,
    fcValues,
    pedidos12,
    unidades12,
    last12Pedidos,
    semanasHist: hist.length,
    ventanaSemanas: nSemanas,
    deltaPedidosPct: last12Pedidos > 0 ? ((pedidos12 - last12Pedidos) / last12Pedidos) * 100 : null,
    deltaUnidadesPct: last12Unidades > 0 ? ((unidades12 - last12Unidades) / last12Unidades) * 100 : null,
    promPedidosSemana: pedidos12 / 12,
    promUnidadesSemana: unidades12 / 12,
    picoLabel: pico.label,
    picoPedidos: pico.pedidos,
    errorPct: promFc > 0 ? Math.max(1, Math.min(99, (proyP.rmse / promFc) * 100)) : null,
    productos,
    totalProductos: allSorted.length,
    tipos4,
    totalTipos4,
    tiposSeries,
    topProductosSeries,
    sinDatos: facs.length === 0 || hist.length === 0,
    semanasMas,
    semanasMenos,
    promedioUnidadesSemana,
    maxUnidadesSemana,
  };
}

// ── Ciclo de compra ────────────────────────────────────────────────────────

export type EstadoCiclo = 'al-dia' | 'por-vencer' | 'vencido' | 'unica';

export interface CicloClienteRow {
  clienteId: number;
  cliente: string;
  compras: number; // ocasiones (días distintos) dentro del período
  ocasionesHist: number;
  ciclo: number | null; // mediana de intervalos propios (días)
  ultima: Date;
  diasDesde: number;
  ratio: number | null; // díasDesde / ciclo
  estado: EstadoCiclo;
  facturado: number;
}

export interface CicloBucket {
  label: string;
  color: string;
  n: number;
  pct: number;
}

export interface CicloResult {
  intervaloMediana: number | null;
  intervaloPromedio: number | null;
  deltaMedianaDias: number | null;
  p10: number | null;
  p90: number | null;
  pctLe30: number;
  intervalosN: number;
  counts: Record<EstadoCiclo, number>;
  activos: number;
  clientesConCiclo: number;
  facturadoPorVencer: number;
  facturadoVencido: number;
  facturadoActivos: number;
  buckets: CicloBucket[];
  clientes: CicloClienteRow[];
  sinDatos: boolean;
}

interface ClienteHist {
  nombre: string;
  dias: Set<number>;
  totalEnRango: number;
  diasEnRango: Set<number>;
}

function agruparCompras(facturas: Factura[], limite: Date): Map<number, ClienteHist> {
  const map = new Map<number, ClienteHist>();
  const lim = limite.getTime();
  for (const f of facturas) {
    if (f.estado !== 'confirmada' || f.fecha.getTime() > lim) continue;
    let c = map.get(f.clienteId);
    if (!c) {
      c = { nombre: f.clienteNombre, dias: new Set(), totalEnRango: 0, diasEnRango: new Set() };
      map.set(f.clienteId, c);
    }
    c.dias.add(startOfDay(f.fecha).getTime());
  }
  return map;
}

function intervalosCerradosEn(
  facturas: Factura[],
  range: DateRange,
): { intervalos: number[]; porCliente: Map<number, number[]> } {
  const map = agruparCompras(facturas, range.end);
  const inicioMs = startOfDay(range.start).getTime();
  const finMs = endOfDay(range.end).getTime();
  const intervalos: number[] = [];
  const porCliente = new Map<number, number[]>();
  for (const [id, c] of map) {
    const dias = [...c.dias].sort((a, b) => a - b);
    const propios: number[] = [];
    for (let i = 1; i < dias.length; i++) {
      const diff = Math.round((dias[i] - dias[i - 1]) / 86_400_000);
      if (diff <= 0) continue;
      propios.push(diff);
      if (dias[i] >= inicioMs && dias[i] <= finMs) intervalos.push(diff);
    }
    if (propios.length) porCliente.set(id, propios);
  }
  return { intervalos, porCliente };
}

export function computeCiclo(ds: Dataset, range: DateRange, prevRange: DateRange | null): CicloResult {
  const inicioMs = startOfDay(range.start).getTime();
  const finMs = endOfDay(range.end).getTime();

  const hist = agruparCompras(ds.facturas, range.end);
  // Facturado por cliente dentro del período (solo confirmadas).
  for (const f of ds.facturas) {
    if (f.estado !== 'confirmada') continue;
    if (f.fecha.getTime() < inicioMs || f.fecha.getTime() > finMs) continue;
    const c = hist.get(f.clienteId);
    if (!c) continue;
    c.totalEnRango += f.total;
    c.diasEnRango.add(startOfDay(f.fecha).getTime());
  }

  const periodo = intervalosCerradosEn(ds.facturas, range);
  const intervalosOrd = [...periodo.intervalos].sort((a, b) => a - b);
  const intervaloMediana = cuantil(intervalosOrd, 0.5);
  const intervaloPromedio = periodo.intervalos.length ? media(periodo.intervalos) : null;
  const p10 = cuantil(intervalosOrd, 0.1);
  const p90 = cuantil(intervalosOrd, 0.9);
  const pctLe30 = periodo.intervalos.length
    ? (periodo.intervalos.filter((d) => d <= 30).length / periodo.intervalos.length) * 100
    : 0;

  let deltaMedianaDias: number | null = null;
  if (prevRange) {
    const prev = intervalosCerradosEn(ds.facturas, prevRange);
    const prevOrd = [...prev.intervalos].sort((a, b) => a - b);
    const prevMed = cuantil(prevOrd, 0.5);
    if (intervaloMediana != null && prevMed != null) deltaMedianaDias = intervaloMediana - prevMed;
  }

  const counts: Record<EstadoCiclo, number> = { 'al-dia': 0, 'por-vencer': 0, vencido: 0, unica: 0 };
  let clientesConCiclo = 0;
  let facturadoPorVencer = 0;
  let facturadoVencido = 0;
  let facturadoActivos = 0;
  const clientes: CicloClienteRow[] = [];

  for (const [id, c] of hist) {
    if (c.diasEnRango.size === 0) continue; // activo en el período
    const dias = [...c.dias].sort((a, b) => a - b);
    const propios = periodo.porCliente.get(id);
    let ciclo: number | null = null;
    if (propios && propios.length) {
      const ord = [...propios].sort((a, b) => a - b);
      ciclo = cuantil(ord, 0.5);
    }
    const ultimaMs = dias[dias.length - 1];
    const ultima = new Date(ultimaMs);
    const diasDesde = Math.max(0, Math.round((startOfDay(range.end).getTime() - ultimaMs) / 86_400_000));
    let estado: EstadoCiclo;
    let ratio: number | null = null;
    if (ciclo == null || ciclo <= 0) {
      estado = 'unica';
    } else {
      ratio = diasDesde / ciclo;
      estado = ratio > 1.5 ? 'vencido' : ratio >= 0.8 ? 'por-vencer' : 'al-dia';
      clientesConCiclo++;
    }
    counts[estado]++;
    facturadoActivos += c.totalEnRango;
    if (estado === 'por-vencer') facturadoPorVencer += c.totalEnRango;
    if (estado === 'vencido') facturadoVencido += c.totalEnRango;
    clientes.push({
      clienteId: id,
      cliente: c.nombre,
      compras: c.diasEnRango.size,
      ocasionesHist: dias.length,
      ciclo,
      ultima,
      diasDesde,
      ratio,
      estado,
      facturado: c.totalEnRango,
    });
  }

  clientes.sort((a, b) => {
    if (a.estado === 'unica' && b.estado !== 'unica') return 1;
    if (b.estado === 'unica' && a.estado !== 'unica') return -1;
    return (b.ratio ?? -1) - (a.ratio ?? -1) || b.diasDesde - a.diasDesde;
  });

  const bucketDefs: { label: string; color: string; test: (d: number) => boolean }[] = [
    { label: '≤ 15 días', color: '#2563eb', test: (d) => d <= 15 },
    { label: '16 – 30 días', color: '#0d9488', test: (d) => d > 15 && d <= 30 },
    { label: '31 – 60 días', color: '#d97706', test: (d) => d > 30 && d <= 60 },
    { label: '61 – 90 días', color: '#ea580c', test: (d) => d > 60 && d <= 90 },
    { label: '> 90 días', color: '#dc2626', test: (d) => d > 90 },
  ];
  const totalInt = periodo.intervalos.length || 1;
  const buckets = bucketDefs.map((b) => {
    const n = periodo.intervalos.filter((d) => b.test(d)).length;
    return { label: b.label, color: b.color, n, pct: periodo.intervalos.length ? (n / totalInt) * 100 : 0 };
  });

  return {
    intervaloMediana,
    intervaloPromedio,
    deltaMedianaDias,
    p10,
    p90,
    pctLe30,
    intervalosN: periodo.intervalos.length,
    counts,
    activos: clientes.length,
    clientesConCiclo,
    facturadoPorVencer,
    facturadoVencido,
    facturadoActivos,
    buckets,
    clientes,
    sinDatos: clientes.length === 0,
  };
}
