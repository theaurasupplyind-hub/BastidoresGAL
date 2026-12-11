import type { Factura } from '$lib/types';
import { parseFecha } from '$lib/types';
import { facturasActivas, mediana, percentil } from './facturas';

// ── Ciclo de compra de clientes ─────────────────────────────────────────────
// "Compra" = ocasión: día único con ≥1 factura (misma definición que
// Recurrencia). El ciclo típico de cada cliente es la MEDIANA de sus propios
// intervalos entre compras consecutivas (robusta frente a gaps larguísimos);
// si tiene menos de 2 intervalos se cae a la mediana global (marcado como
// fuente 'global'). Estado según días desde la última compra contra ese
// típico: al día <0,8× · por vencer 0,8–1,5× · vencido >1,5×.

export type CicloPeriodo = '6m' | '12m' | '24m' | 'all';
export type CicloEstado = 'al-dia' | 'por-vencer' | 'vencido' | 'sin-ciclo';
export type CicloFiltro = 'todos' | CicloEstado;

export interface CicloCliente {
  clienteId: number;
  nombre: string;
  activoPeriodo: boolean;
  comprasPeriodo: number; // ocasiones en el período
  facturasPeriodo: number;
  facturacionPeriodo: number;
  primera: number; // ms
  ultima: number; // ms
  diasDesdeUltima: number;
  gapsPropios: number; // intervalos propios usados para el típico
  tipico: number | null; // días (mediana propia o global)
  tipicoFuente: 'propio' | 'global' | 'sin-ciclo';
  ratio: number | null; // diasDesdeUltima / tipico
  proximaEsperada: number | null; // ms
  estado: CicloEstado;
}

export interface CicloBucket { label: string; n: number; pct: number; }
export interface CicloSegmento { key: string; label: string; clientes: number; pct: number; }
export interface CicloEvo { key: string; label: string; n: number; mediana: number; }

export interface CicloData {
  periodo: CicloPeriodo;
  facturasSinCliente: number;
  sinFecha: number;
  clientesActivosPeriodo: number;
  clientesConCiclo: number; // con típico definido (propio o global)
  intervalosN: number;
  intervaloMediana: number | null;
  intervaloPromedio: number | null;
  p10: number | null;
  p90: number | null;
  pctLe30: number;
  buckets: CicloBucket[];
  segmentos: CicloSegmento[];
  evolucion: CicloEvo[];
  clientes: CicloCliente[]; // universo accionable, ordenado por ratio desc.
  porVencerN: number;
  vencidosN: number;
  facturacionPorVencer: number;
  facturacionVencidos: number;
  interpretacion: string;
}

const DIA_MS = 86400000;
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const BUCKET_DEFS: { label: string; max: number }[] = [
  { label: '0–7 días', max: 7 },
  { label: '8–14 días', max: 14 },
  { label: '15–30 días', max: 30 },
  { label: '31–60 días', max: 60 },
  { label: '61–90 días', max: 90 },
  { label: '91–180 días', max: 180 },
  { label: '>180 días', max: Number.POSITIVE_INFINITY },
];
const SEGMENTO_DEFS: { key: string; label: string; max: number }[] = [
  { key: 'semanal', label: 'Semanal', max: 10 },
  { key: 'quincenal', label: 'Quincenal', max: 20 },
  { key: 'mensual', label: 'Mensual', max: 45 },
  { key: 'bimestral', label: 'Bimestral', max: 75 },
  { key: 'trimestral', label: 'Trimestral+', max: Number.POSITIVE_INFINITY },
];

function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
}

function truncDiaMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function fmtMoney(n: number): string {
  return '$' + Math.round(n).toLocaleString('es-AR');
}

interface BaseCliente {
  id: number;
  nombre: string;
  dias: number[]; // ocasiones (ms de día), ordenadas
  facturasPorDia: Map<number, number>;
  totalPorDia: Map<number, number>;
}

export function construirCiclo(facturas: Factura[], periodo: CicloPeriodo = '12m', now: Date = new Date()): CicloData {
  const activas = facturasActivas(facturas);
  const hoyMs = truncDiaMs(now.getTime());
  const periodoStart = periodo === 'all' ? null : truncDiaMs(addMonths(now, periodo === '6m' ? -6 : periodo === '12m' ? -12 : -24).getTime());
  const inPeriodo = (ms: number) => periodoStart == null || ms >= periodoStart;
  const etiquetaPeriodo = periodo === '6m' ? 'últimos 6 meses' : periodo === '12m' ? 'últimos 12 meses' : periodo === '24m' ? 'últimos 24 meses' : 'toda la historia';

  const clientes = new Map<number, BaseCliente>();
  let facturasSinCliente = 0;
  let sinFecha = 0;
  for (const f of activas) {
    if (f.cliente_id == null) { facturasSinCliente++; continue; }
    if (!f.fecha) { sinFecha++; continue; }
    const d = parseFecha(f.fecha);
    if (isNaN(d.getTime())) { sinFecha++; continue; }
    d.setHours(0, 0, 0, 0);
    const ms = d.getTime();
    if (ms > hoyMs) continue; // fecha futura: anomalía, no es una compra cerrada
    let g = clientes.get(f.cliente_id);
    if (!g) {
      g = { id: f.cliente_id, nombre: f.cliente_nombre || `Cliente ${f.cliente_id}`, dias: [], facturasPorDia: new Map(), totalPorDia: new Map() };
      clientes.set(f.cliente_id, g);
    }
    if (f.cliente_nombre) g.nombre = f.cliente_nombre;
    if (!g.facturasPorDia.has(ms)) g.dias.push(ms);
    g.facturasPorDia.set(ms, (g.facturasPorDia.get(ms) || 0) + 1);
    g.totalPorDia.set(ms, (g.totalPorDia.get(ms) || 0) + (f.total || 0));
  }

  // Pasada 1: bases por cliente + intervalos del período (distribución/evolución).
  interface BaseCalc {
    base: BaseCliente;
    diasPeriodo: number[];
    gapsPeriodo: number[]; // ambos extremos dentro del período
    gapsRecientes: number[]; // cierran dentro del período (para el típico propio)
    gapsTodos: number[];
  }
  const bases: BaseCalc[] = [];
  const intervalosPeriodo: number[] = [];
  const evoMap = new Map<string, number[]>();

  for (const base of clientes.values()) {
    base.dias.sort((a, b) => a - b);
    const diasPeriodo: number[] = [];
    const gapsPeriodo: number[] = [];
    const gapsRecientes: number[] = [];
    const gapsTodos: number[] = [];
    for (let i = 0; i < base.dias.length; i++) {
      const ms = base.dias[i];
      if (inPeriodo(ms)) diasPeriodo.push(ms);
      if (i === 0) continue;
      const gap = Math.round((ms - base.dias[i - 1]) / DIA_MS);
      gapsTodos.push(gap);
      if (inPeriodo(ms)) {
        gapsRecientes.push(gap);
        if (inPeriodo(base.dias[i - 1])) {
          gapsPeriodo.push(gap);
          intervalosPeriodo.push(gap);
          const d = new Date(ms);
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          let arr = evoMap.get(key);
          if (!arr) { arr = []; evoMap.set(key, arr); }
          arr.push(gap);
        }
      }
    }
    bases.push({ base, diasPeriodo, gapsPeriodo, gapsRecientes, gapsTodos });
  }

  const globalMediana = mediana(intervalosPeriodo);
  const globalPromedio = intervalosPeriodo.length
    ? intervalosPeriodo.reduce((a, b) => a + b, 0) / intervalosPeriodo.length
    : null;

  const buckets: CicloBucket[] = BUCKET_DEFS.map((def) => ({ label: def.label, n: 0, pct: 0 }));
  let le30 = 0;
  for (const gap of intervalosPeriodo) {
    if (gap <= 30) le30++;
    const idx = BUCKET_DEFS.findIndex((def) => gap <= def.max);
    if (idx >= 0) buckets[idx].n++;
  }
  for (const b of buckets) b.pct = intervalosPeriodo.length ? (b.n / intervalosPeriodo.length) * 100 : 0;

  const evolucion: CicloEvo[] = [...evoMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, arr]) => {
      const [y, m] = key.split('-');
      return { key, label: `${MESES[parseInt(m, 10) - 1]} ${y.slice(2)}`, n: arr.length, mediana: mediana(arr) ?? 0 };
    });

  // Pasada 2: fila por cliente con típico + estado.
  const filas: CicloCliente[] = [];
  let activosPeriodo = 0;
  const segCounts = new Map<string, number>();
  segCounts.set('sin-ciclo', 0);
  for (const s of SEGMENTO_DEFS) segCounts.set(s.key, 0);

  for (const calc of bases) {
    const { base } = calc;
    const activoPeriodo = calc.diasPeriodo.length > 0;
    if (activoPeriodo) activosPeriodo++;

    // Típico propio: intervalos que cerraron en el período; si el cliente no
    // compró en el período, sus últimos intervalos (es el vencido a reactivar).
    const propios = activoPeriodo ? calc.gapsRecientes : calc.gapsTodos.slice(-6);
    let tipico: number | null = null;
    let fuente: CicloCliente['tipicoFuente'] = 'sin-ciclo';
    if (propios.length >= 1) {
      tipico = mediana(propios);
      fuente = 'propio';
    } else if (globalMediana != null) {
      tipico = globalMediana;
      fuente = 'global';
    }

    if (activoPeriodo) {
      const segKey = tipico == null || (fuente === 'global' && propios.length === 0)
        ? 'sin-ciclo'
        : (SEGMENTO_DEFS.find((s) => tipico! <= s.max)?.key ?? 'trimestral');
      segCounts.set(segKey, (segCounts.get(segKey) || 0) + 1);
    }

    // Universo accionable: activos en el período, o inactivos pero con ciclo propio.
    if (!activoPeriodo && propios.length === 0) continue;

    const ultima = base.dias[base.dias.length - 1];
    const diasDesde = Math.max(0, Math.round((hoyMs - ultima) / DIA_MS));
    const ratio = tipico != null && tipico > 0 ? diasDesde / tipico : null;
    const estado: CicloEstado = tipico == null || ratio == null
      ? 'sin-ciclo'
      : ratio >= 1.5 ? 'vencido' : ratio >= 0.8 ? 'por-vencer' : 'al-dia';

    let facturasPeriodo = 0;
    let facturacionPeriodo = 0;
    for (const ms of calc.diasPeriodo) {
      facturasPeriodo += base.facturasPorDia.get(ms) || 0;
      facturacionPeriodo += base.totalPorDia.get(ms) || 0;
    }

    filas.push({
      clienteId: base.id,
      nombre: base.nombre,
      activoPeriodo,
      comprasPeriodo: calc.diasPeriodo.length,
      facturasPeriodo,
      facturacionPeriodo,
      primera: base.dias[0],
      ultima,
      diasDesdeUltima: diasDesde,
      gapsPropios: propios.length,
      tipico,
      tipicoFuente: fuente,
      ratio,
      proximaEsperada: tipico != null ? ultima + Math.round(tipico) * DIA_MS : null,
      estado,
    });
  }

  const segmentos: CicloSegmento[] = [
    ...SEGMENTO_DEFS.map((s) => ({ key: s.key, label: s.label, clientes: segCounts.get(s.key) || 0, pct: 0 })),
    { key: 'sin-ciclo', label: 'Sin ciclo / única', clientes: segCounts.get('sin-ciclo') || 0, pct: 0 },
  ];
  for (const s of segmentos) s.pct = activosPeriodo > 0 ? (s.clientes / activosPeriodo) * 100 : 0;

  filas.sort((a, b) =>
    (b.ratio ?? -1) - (a.ratio ?? -1) ||
    b.diasDesdeUltima - a.diasDesdeUltima ||
    b.facturacionPeriodo - a.facturacionPeriodo,
  );

  const porVencer = filas.filter((f) => f.estado === 'por-vencer');
  const vencidos = filas.filter((f) => f.estado === 'vencido');
  const masVencido = vencidos[0] ?? null;

  const interpretacion = activosPeriodo === 0
    ? 'Sin clientes con compras identificadas en el período seleccionado.'
    : `En los ${etiquetaPeriodo}, el intervalo típico entre compras fue de ${globalMediana != null ? `${Math.round(globalMediana)} días` : '—'} (mediana de ${intervalosPeriodo.length} intervalos). ` +
      `Hay ${porVencer.length} cliente${porVencer.length === 1 ? '' : 's'} por vencer y ${vencidos.length} vencido${vencidos.length === 1 ? '' : 's'} según su propio ciclo${masVencido ? `; el más atrasado es ${masVencido.nombre} (hace ${masVencido.diasDesdeUltima} días, ciclo ~${Math.round(masVencido.tipico ?? 0)}d)` : ''}. ` +
      `La facturación del período de los vencidos fue ${fmtMoney(vencidos.reduce((s, f) => s + f.facturacionPeriodo, 0))}.`;

  return {
    periodo,
    facturasSinCliente,
    sinFecha,
    clientesActivosPeriodo: activosPeriodo,
    clientesConCiclo: filas.filter((f) => f.tipico != null).length,
    intervalosN: intervalosPeriodo.length,
    intervaloMediana: globalMediana,
    intervaloPromedio: globalPromedio,
    p10: percentil(intervalosPeriodo, 10),
    p90: percentil(intervalosPeriodo, 90),
    pctLe30: intervalosPeriodo.length ? (le30 / intervalosPeriodo.length) * 100 : 0,
    buckets, segmentos, evolucion,
    clientes: filas,
    porVencerN: porVencer.length,
    vencidosN: vencidos.length,
    facturacionPorVencer: porVencer.reduce((s, f) => s + f.facturacionPeriodo, 0),
    facturacionVencidos: vencidos.reduce((s, f) => s + f.facturacionPeriodo, 0),
    interpretacion,
  };
}
