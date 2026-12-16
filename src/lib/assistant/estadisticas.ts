/**
 * Estadísticas para el asistente.
 *
 * Reutiliza exactamente los mismos cálculos que la pantalla de Estadísticas:
 * `utils/demanda.ts`, `utils/cicloCompra.ts`, `utils/pagos.ts` y las funciones
 * puras de `utils/facturas.ts`. Devuelve resúmenes compactos para el modelo.
 */
import { api } from '$lib/api/client';
import type { Factura, Pago } from '$lib/types';
import { dateKey, parseFecha } from '$lib/types';
import { cacheStore } from '$lib/stores/cacheStore.svelte';
import {
  baseAgrupada,
  clasificarTipoPedido,
  construirMapaAlias,
  diasDemoraEntrega,
  diaEntregaFactura,
  esItemProducto,
  facturasActivas,
  mediana,
  percentil,
  resolverProducto,
  TIPOS_PEDIDO,
  type TipoPedido,
} from '$lib/utils/facturas';
import { construirDemanda } from '$lib/utils/demanda';
import { construirCiclo, type CicloPeriodo, type CicloEstado } from '$lib/utils/cicloCompra';
import {
  buildMetodoResumen,
  computeClientePagoStats,
  filterPagos,
  normalizeTexto,
  type PagoFilterOptions,
} from '$lib/utils/pagos';

const MIN = 60_000;
const fmtDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;

function cached<T>(key: string, fetcher: () => Promise<T>, ttl = 5 * MIN): Promise<T> {
  return cacheStore.fetch(key, fetcher, ttl);
}

async function loadFacturas(): Promise<Factura[]> {
  return cached('facturas', () => api.listFacturas({ limit: 2000 }) as unknown as Promise<Factura[]>, 5 * MIN);
}

async function loadFacturasRecurrencia(): Promise<Factura[]> {
  return cached(
    'facturas:recurrencia',
    () => api.listFacturas({ limit: 20000, with_items: false }) as unknown as Promise<Factura[]>,
    5 * MIN,
  );
}

async function loadEntregas(): Promise<Factura[]> {
  return cached(
    'entregas-anual-v1',
    () => api.listFacturas({ limit: 3000, with_items: true }) as unknown as Promise<Factura[]>,
    5 * MIN,
  );
}

async function loadDemandaFacturas(): Promise<Factura[]> {
  return cached(
    'demanda-hw-v1',
    () => api.listFacturas({ limit: 3000, with_items: true }) as unknown as Promise<Factura[]>,
    5 * MIN,
  );
}

async function loadAliasMap(): Promise<Map<string, string>> {
  try {
    const aliases = await cached(
      'productos:alias',
      () => api.listProductAliases().catch(() => []) as unknown as Promise<Array<{ alias_norm: string; descripcion: string }>>,
      30 * MIN,
    );
    return construirMapaAlias(aliases as any);
  } catch {
    return new Map();
  }
}

async function loadPagos(): Promise<Pago[]> {
  return cached(
    'pagos:historial',
    () => api.listPagos(20000) as unknown as Promise<Pago[]>,
    2 * MIN,
  );
}

function parseDateInput(value: string | undefined): Date | null {
  if (!value) return null;
  const clean = value.trim();
  if (!clean) return null;
  if (clean.includes('/')) {
    const [d, m, y] = clean.split('/').map(Number);
    if (d && m && y) return new Date(y, m - 1, d);
  }
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(clean)) {
    const [y, m, d] = clean.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const parsed = parseFecha(clean);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function defaultRange(desde?: string, hasta?: string): { start: Date; end: Date } {
  const now = new Date();
  const start = parseDateInput(desde) ?? new Date(now.getFullYear() - 1, now.getMonth(), 1);
  const end = parseDateInput(hasta) ?? now;
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

function fechaKeyFromFactura(fecha: string): string | null {
  if (!fecha) return null;
  const d = parseFecha(fecha);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function sumarUnidades(f: Factura): number {
  return (f.items || [])
    .filter(esItemProducto)
    .reduce((s, it) => s + (Number(it.cantidad) || 0), 0);
}

/* ------------------------------------------------------------------ */
/* Ventas + recurrencia                                                */
/* ------------------------------------------------------------------ */

const REC_GAP_DIAS = 90;

function computeRecurrencia(
  facturas: Factura[],
  periodo: '6m' | '12m' | '24m' | 'all',
  countMode: 'ocasiones' | 'facturas' = 'ocasiones',
  now = new Date(),
) {
  const activas = facturasActivas(facturas);
  const periodEnd = now.getTime();
  let periodStart: number | null = null;
  if (periodo === '6m') periodStart = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate()).getTime();
  else if (periodo === '12m') periodStart = new Date(now.getFullYear(), now.getMonth() - 12, now.getDate()).getTime();
  else if (periodo === '24m') periodStart = new Date(now.getFullYear(), now.getMonth() - 24, now.getDate()).getTime();
  const inPeriod = (t: number) => periodStart == null || (t >= periodStart && t <= periodEnd);
  const dayMs = (fecha: string): number => {
    const d = parseFecha(fecha);
    if (isNaN(d.getTime())) return NaN;
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };

  type Grupo = { nombre: string; facturas: { date: number; total: number }[] };
  const clients = new Map<number, Grupo>();
  let facturasSinCliente = 0;
  for (const f of activas) {
    if (f.cliente_id == null) { facturasSinCliente++; continue; }
    const date = dayMs(f.fecha);
    if (!Number.isFinite(date)) continue;
    const g = clients.get(f.cliente_id) || {
      nombre: f.cliente_nombre || `Cliente ${f.cliente_id}`,
      facturas: [],
    };
    if (f.cliente_nombre) g.nombre = f.cliente_nombre;
    g.facturas.push({ date, total: Number(f.total) || 0 });
    clients.set(f.cliente_id, g);
  }

  let activos = 0, recurrentes = 0, unicos = 0;
  let totalCompras = 0, totalFacturasPeriodo = 0, totalOcasionesPeriodo = 0, totalFacturacion = 0;
  let facturacionRecurrentes = 0, nuevos = 0, facturacionNuevos = 0, recuperados = 0;
  const intervalos: number[] = [];
  const segCounts = [0, 0, 0, 0, 0];
  const topRows: Array<{
    cliente: string; compras: number; facturas: number; facturacion: number; ticket_prom: number; dias_prom: number | null;
  }> = [];
  const last12Start = new Date(now.getFullYear(), now.getMonth() - 12, now.getDate()).getTime();

  for (const g of clients.values()) {
    const all = [...new Set(g.facturas.map((x) => x.date))].sort((a, b) => a - b);
    const periodFacturas = g.facturas.filter((x) => inPeriod(x.date));
    if (periodFacturas.length === 0) continue;
    const days = [...new Set(periodFacturas.map((x) => x.date))].sort((a, b) => a - b);
    const invoices = periodFacturas.length;
    const occasions = days.length;
    const facturacion = periodFacturas.reduce((s, x) => s + x.total, 0);
    const compras = countMode === 'ocasiones' ? occasions : invoices;

    activos++;
    if (compras >= 2) { recurrentes++; facturacionRecurrentes += facturacion; } else unicos++;
    totalCompras += compras;
    totalFacturasPeriodo += invoices;
    totalOcasionesPeriodo += occasions;
    totalFacturacion += facturacion;

    if (compras === 1) segCounts[0]++;
    else if (compras === 2) segCounts[1]++;
    else if (compras <= 5) segCounts[2]++;
    else if (compras <= 11) segCounts[3]++;
    else segCounts[4]++;

    let diasProm: number | null = null;
    if (days.length >= 2) {
      let sum = 0;
      for (let i = 1; i < days.length; i++) {
        const gap = (days[i] - days[i - 1]) / 864e5;
        sum += gap;
        intervalos.push(gap);
      }
      diasProm = sum / (days.length - 1);
    }

    const firstEver = all[0];
    if (periodStart != null && firstEver != null && inPeriod(firstEver)) {
      nuevos++;
      facturacionNuevos += facturacion;
    }
    if (periodStart != null) {
      const before = all.filter((t) => t < periodStart);
      if (before.length > 0 && days.length > 0 && (days[0] - before[before.length - 1]) / 864e5 > REC_GAP_DIAS) {
        recuperados++;
      }
    }
    if (days.length > 0) {
      topRows.push({
        cliente: g.nombre,
        compras,
        facturas: invoices,
        facturacion,
        ticket_prom: invoices > 0 ? facturacion / invoices : 0,
        dias_prom: diasProm,
      });
    }
  }

  const intervaloPromedio = intervalos.length > 0 ? intervalos.reduce((a, b) => a + b, 0) / intervalos.length : null;
  const segLabels = ['1 compra', '2 compras', '3 a 5', '6 a 11', '12 o más'];
  const segmentos = segCounts.map((c, i) => ({
    label: segLabels[i],
    clientes: c,
    pct: activos > 0 ? r1((c / activos) * 100) : 0,
  }));
  const topRecurrentes = topRows
    .filter((row) => row.compras >= 2)
    .sort((a, b) => b.compras - a.compras || b.facturacion - a.facturacion)
    .slice(0, 10)
    .map((row) => ({
      ...row,
      facturacion: r2(row.facturacion),
      ticket_prom: r2(row.ticket_prom),
      dias_prom: row.dias_prom != null ? r1(row.dias_prom) : null,
    }));

  return {
    periodo: periodo === 'all' ? 'toda la historia' : `últimos ${periodo === '6m' ? 6 : periodo === '12m' ? 12 : 24} meses`,
    clientes_activos: activos,
    recurrentes,
    unicos,
    tasa_recurrencia_pct: activos > 0 ? r1((recurrentes / activos) * 100) : 0,
    tasa_unica_pct: activos > 0 ? r1((unicos / activos) * 100) : 0,
    compras_promedio: activos > 0 ? r2(totalCompras / activos) : 0,
    facturas_periodo: totalFacturasPeriodo,
    ocasiones_periodo: totalOcasionesPeriodo,
    facturacion_total: r2(totalFacturacion),
    facturacion_recurrentes: r2(facturacionRecurrentes),
    pct_facturacion_recurrentes: totalFacturacion > 0 ? r1((facturacionRecurrentes / totalFacturacion) * 100) : 0,
    nuevos: periodo === 'all' ? null : nuevos,
    facturacion_nuevos: periodo === 'all' ? null : r2(facturacionNuevos),
    recuperados: periodo === 'all' ? null : recuperados,
    intervalo_promedio_dias: intervaloPromedio != null ? r1(intervaloPromedio) : null,
    intervalos_count: intervalos.length,
    facturas_sin_cliente: facturasSinCliente,
    segmentos,
    top_recurrentes: topRecurrentes,
  };
}

export interface EstadisticasVentasOptions {
  desde?: string;
  hasta?: string;
  top?: number;
  incluir_recurrencia?: boolean;
  recurrencia_periodo?: '6m' | '12m' | '24m' | 'all';
  recurrencia_modo?: 'ocasiones' | 'facturas';
}

export async function getEstadisticasVentas(opts: EstadisticasVentasOptions = {}) {
  const now = new Date();
  const { start, end } = defaultRange(opts.desde, opts.hasta);
  const top = Math.max(1, Math.min(50, Math.trunc(opts.top ?? 10)));
  const raw = await loadFacturas();
  const activas = facturasActivas(raw);
  const aliasMap = await loadAliasMap();
  const current = activas.filter((f) => {
    const d = parseFecha(f.fecha);
    return !isNaN(d.getTime()) && d >= start && d <= end;
  });

  const total = current.reduce((s, f) => s + (Number(f.total) || 0), 0);
  const count = current.length;
  const unidades = current.reduce((s, f) => s + sumarUnidades(f), 0);
  const clientesActivos = new Set(
    current.map((f) => f.cliente_id).filter((id): id is number => id != null),
  ).size;

  const clientesMap = new Map<string, { cliente: string; total: number; unidades: number }>();
  const productosMap = new Map<string, { producto: string; total: number; unidades: number }>();
  const mensual = new Map<string, { total: number; count: number }>();

  for (const f of current) {
    const cliente = f.cliente_nombre || 'Desconocido';
    const cg = clientesMap.get(cliente) || { cliente, total: 0, unidades: 0 };
    cg.total += Number(f.total) || 0;
    cg.unidades += sumarUnidades(f);
    clientesMap.set(cliente, cg);

    for (const it of f.items || []) {
      if (!esItemProducto(it)) continue;
      const resuelto = resolverProducto(it.descripcion, aliasMap);
      const pg = productosMap.get(resuelto.key) || { producto: resuelto.descripcion, total: 0, unidades: 0 };
      pg.total += Number(it.total) || 0;
      pg.unidades += Number(it.cantidad) || 0;
      productosMap.set(resuelto.key, pg);
    }

    const key = fechaKeyFromFactura(f.fecha);
    if (key) {
      const mg = mensual.get(key) || { total: 0, count: 0 };
      mg.total += Number(f.total) || 0;
      mg.count += 1;
      mensual.set(key, mg);
    }
  }

  const monthlySorted = [...mensual.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const porMes = monthlySorted.slice(-24).map(([key, v], idx, arr) => {
    const prev = idx > 0 ? arr[idx - 1][1].total : 0;
    return {
      mes: key,
      total: r2(v.total),
      cantidad: v.count,
      ticket_promedio: v.count ? r2(v.total / v.count) : 0,
      variacion_pct: prev > 0 ? r1(((v.total - prev) / prev) * 100) : null,
    };
  });

  const topClientes = [...clientesMap.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, top)
    .map((row) => ({ ...row, total: r2(row.total) }));
  const topProductos = [...productosMap.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, top)
    .map((row) => ({ ...row, total: r2(row.total) }));

  // Proyección del mes en curso (misma lógica que la pantalla).
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const diasTranscurridos = now.getDate();
  const diasTotales = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const ventasActuales = activas
    .filter((f) => fechaKeyFromFactura(f.fecha) === monthKey)
    .reduce((s, f) => s + (Number(f.total) || 0), 0);
  const promedioDiario = diasTranscurridos > 0 ? ventasActuales / diasTranscurridos : 0;

  let recurrencia: unknown = undefined;
  if (opts.incluir_recurrencia !== false) {
    const recRaw = await loadFacturasRecurrencia();
    recurrencia = computeRecurrencia(
      recRaw,
      opts.recurrencia_periodo ?? '12m',
      opts.recurrencia_modo ?? 'ocasiones',
      now,
    );
  }

  return {
    periodo: { desde: fmtDay(start), hasta: fmtDay(end) },
    kpis: {
      ventas_brutas: r2(total),
      cantidad_ventas: count,
      ticket_promedio: count > 0 ? r2(total / count) : 0,
      unidades_vendidas: unidades,
      clientes_activos: clientesActivos,
    },
    por_mes: porMes,
    proyeccion_mes_actual: {
      mes: monthKey,
      ventas_actuales: r2(ventasActuales),
      dias_transcurridos: diasTranscurridos,
      dias_totales: diasTotales,
      promedio_diario: r2(promedioDiario),
      proyeccion_total_mes: Math.round(promedioDiario * diasTotales),
    },
    top_clientes: topClientes,
    top_productos: topProductos,
    recurrencia,
    topes: {
      facturas_cargadas: raw.length,
      limite_facturas: 2000,
      truncado: raw.length >= 2000,
      nota: raw.length >= 2000
        ? 'Se alcanzó el tope de 2000 facturas más recientes: el período largo puede estar incompleto.'
        : undefined,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Tiempos de entrega                                                  */
/* ------------------------------------------------------------------ */

export interface EstadisticasEntregasOptions {
  desde?: string;
  hasta?: string;
  min_facturas?: number;
  top?: number;
  orden?: 'prom' | 'facturas';
}

function readTiposOverrides(): Record<string, TipoPedido | '__quitar'> {
  try {
    if (typeof localStorage === 'undefined') return {};
    return JSON.parse(localStorage.getItem('ent_tipos_overrides_v1') || '{}');
  } catch {
    return {};
  }
}

export async function getEstadisticasEntregas(opts: EstadisticasEntregasOptions = {}) {
  const { start, end } = defaultRange(opts.desde, opts.hasta);
  const minN = Math.max(1, Math.trunc(opts.min_facturas ?? 3));
  const top = Math.max(1, Math.min(50, Math.trunc(opts.top ?? 15)));
  const orden = opts.orden === 'facturas' ? 'facturas' : 'prom';

  const raw = await loadEntregas();
  const base = facturasActivas(raw);
  const aliasMap = await loadAliasMap();
  const overrides = readTiposOverrides();

  const vals: number[] = [];
  const mMap = new Map<string, number[]>();
  const pMap = new Map<string, { producto: string; facturas: Set<number>; unidades: number; dias: number[] }>();
  const tMap = new Map<TipoPedido, { facturas: Set<number>; solo: number; unidades: number; dias: number[] }>();
  const rows: Array<{ numero: string; cliente: string; dias: number; fecha: string; entregado_at: string | null }> = [];
  let pendientes = 0;
  let invalidas = 0;

  for (const f of base) {
    const isEnt = (f.estado_entrega || 'PENDIENTE') === 'ENTREGADO';
    if (!isEnt) {
      const fd = parseFecha(f.fecha);
      if (!isNaN(fd.getTime()) && fd >= start && fd <= end) pendientes++;
      continue;
    }
    const dEnt = diaEntregaFactura(f);
    if (!dEnt) { invalidas++; continue; }
    if (dEnt < start || dEnt > end) continue;
    const dias = diasDemoraEntrega(f);
    if (dias === null) { invalidas++; continue; }
    vals.push(dias);
    const mKey = `${dEnt.getFullYear()}-${String(dEnt.getMonth() + 1).padStart(2, '0')}`;
    const marr = mMap.get(mKey) || [];
    marr.push(dias);
    mMap.set(mKey, marr);

    const items = (f.items || []).filter(esItemProducto);
    const tiposEnFactura = new Set<TipoPedido>();
    for (const it of items) {
      const resuelto = resolverProducto(it.descripcion, aliasMap);
      const pg = pMap.get(resuelto.key) || {
        producto: resuelto.descripcion,
        facturas: new Set<number>(),
        unidades: 0,
        dias: [],
      };
      pg.facturas.add(f.id);
      pg.unidades += Number(it.cantidad) || 0;
      pg.dias.push(dias);
      pMap.set(resuelto.key, pg);

      const bg = baseAgrupada(it.descripcion);
      const ov = overrides[bg.key];
      if (ov === '__quitar') continue;
      const tipo = (ov ?? clasificarTipoPedido(it.descripcion)) as TipoPedido;
      tiposEnFactura.add(tipo);
      const tm = tMap.get(tipo) || { facturas: new Set<number>(), solo: 0, unidades: 0, dias: [] };
      tm.facturas.add(f.id);
      tm.unidades += Number(it.cantidad) || 0;
      tm.dias.push(dias);
      tMap.set(tipo, tm);
    }
    if (tiposEnFactura.size === 1) {
      const unico = [...tiposEnFactura][0];
      const tm = tMap.get(unico);
      if (tm) tm.solo++;
    }
    rows.push({
      numero: f.numero_factura || f.numero_presupuesto || `#${f.id}`,
      cliente: f.cliente_nombre || 'Desconocido',
      dias,
      fecha: f.fecha || '',
      entregado_at: f.entregado_at ?? null,
    });
  }

  rows.sort((a, b) => b.dias - a.dias);
  const prom = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const med = mediana(vals);
  const p90v = percentil(vals, 90);
  const le7 = vals.filter((v) => v <= 7).length;
  const le15 = vals.filter((v) => v <= 15).length;
  const gt30 = vals.filter((v) => v > 30).length;

  const bCounts = [0, 0, 0, 0, 0, 0];
  for (const v of vals) {
    if (v <= 3) bCounts[0]++;
    else if (v <= 7) bCounts[1]++;
    else if (v <= 15) bCounts[2]++;
    else if (v <= 30) bCounts[3]++;
    else if (v <= 60) bCounts[4]++;
    else bCounts[5]++;
  }
  const bucketLabels = ['0–3 días', '4–7 días', '8–15 días', '16–30 días', '31–60 días', '60+ días'];
  const buckets = bucketLabels.map((label, i) => ({
    label,
    n: bCounts[i],
    pct: vals.length ? r1((bCounts[i] / vals.length) * 100) : 0,
  }));

  const porMes = [...mMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([mes, arr]) => ({
      mes,
      n: arr.length,
      promedio_dias: arr.length ? r1(arr.reduce((a, b) => a + b, 0) / arr.length) : null,
      mediana_dias: mediana(arr),
    }));

  const productos = [...pMap.entries()]
    .filter(([, g]) => g.facturas.size >= minN)
    .map(([, g]) => ({
      producto: g.producto,
      facturas: g.facturas.size,
      unidades: g.unidades,
      promedio_dias: g.dias.length ? r1(g.dias.reduce((a, b) => a + b, 0) / g.dias.length) : null,
      mediana_dias: mediana(g.dias),
      p90_dias: percentil(g.dias, 90),
    }))
    .sort((a, b) => (orden === 'prom' ? (b.promedio_dias ?? 0) - (a.promedio_dias ?? 0) : b.facturas - a.facturas))
    .slice(0, top);

  const porTipo = TIPOS_PEDIDO.map((t) => {
    const g = tMap.get(t.key);
    return {
      tipo: t.key,
      label: t.label,
      facturas: g?.facturas.size ?? 0,
      facturas_exclusivas: g?.solo ?? 0,
      unidades: g?.unidades ?? 0,
      promedio_dias: g && g.dias.length ? r1(g.dias.reduce((a, b) => a + b, 0) / g.dias.length) : null,
      mediana_dias: g ? mediana(g.dias) : null,
      p90_dias: g ? percentil(g.dias, 90) : null,
    };
  });

  return {
    periodo: { desde: fmtDay(start), hasta: fmtDay(end) },
    kpis: {
      entregas: vals.length,
      promedio_dias: prom != null ? r1(prom) : null,
      mediana_dias: med,
      p90_dias: p90v,
      pct_entrega_le7: vals.length ? r1((le7 / vals.length) * 100) : 0,
      pct_entrega_le15: vals.length ? r1((le15 / vals.length) * 100) : 0,
      pct_entrega_gt30: vals.length ? r1((gt30 / vals.length) * 100) : 0,
      pendientes,
      invalidas,
    },
    distribucion: buckets,
    por_mes: porMes,
    por_tipo: porTipo,
    por_producto: productos,
    facturas_mas_lentas: rows.slice(0, 10),
    topes: {
      facturas_cargadas: raw.length,
      limite_facturas: 3000,
      truncado: raw.length >= 3000,
      nota: raw.length >= 3000
        ? 'Se alcanzó el tope de 3000 facturas: el histórico puede estar recortado.'
        : undefined,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Formas de pago                                                      */
/* ------------------------------------------------------------------ */

export interface EstadisticasFormasPagoOptions {
  periodo?: '12m' | '24m' | 'all';
  cliente?: string;
  top?: number;
  metodo?: string;
  destino?: '' | 'PROVIDER' | 'EMPLOYEE' | 'NONE';
}

export async function getEstadisticasFormasPago(opts: EstadisticasFormasPagoOptions = {}) {
  const now = new Date();
  const periodo = opts.periodo === '24m' || opts.periodo === 'all' ? opts.periodo : '12m';
  const top = Math.max(1, Math.min(100, Math.trunc(opts.top ?? 20)));
  const raw = await loadPagos();
  let pagos = raw;
  if (periodo !== 'all') {
    const months = periodo === '24m' ? 24 : 12;
    const since = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
    const sinceKey = dateKey(fmtDay(since));
    pagos = pagos.filter((p) => dateKey(p.date) >= sinceKey);
  }
  const filter: PagoFilterOptions = {};
  if (opts.metodo) filter.metodo = opts.metodo;
  if (opts.destino) filter.destino = opts.destino;
  if (opts.metodo || opts.destino) {
    pagos = filterPagos(pagos, filter);
  }

  const total = pagos.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const clientes = new Set(pagos.map((p) => normalizeTexto(p.extra_client_name || 'Desconocido'))).size;
  const metodos = buildMetodoResumen(pagos).map((m) => ({
    metodo: m.metodo,
    pagos: m.count,
    total: r2(m.total),
    pct_pagos: r1(m.pctCount),
    pct_total: r1(m.pctTotal),
  }));

  const q = normalizeTexto(opts.cliente);
  const clienteStats = computeClientePagoStats(pagos)
    .filter((row) => !q || normalizeTexto(row.cliente).includes(q))
    .sort((a, b) => b.total - a.total || b.count - a.count)
    .slice(0, top)
    .map((row) => ({
      cliente: row.cliente,
      pagos: row.count,
      total: r2(row.total),
      promedio: r2(row.promedio),
      ultimo_pago: row.ultimo,
      metodo_preferido: row.preferido,
      preferido_pct: r1(row.preferidoPct),
      mixto: row.mixto,
      metodos: row.metodos.slice(0, 3).map((m) => ({
        metodo: m.metodo,
        pagos: m.count,
        total: r2(m.total),
        pct_pagos: r1(m.pctCount),
      })),
    }));

  return {
    periodo: periodo === 'all' ? 'toda la historia' : `últimos ${periodo === '12m' ? 12 : 24} meses`,
    kpis: {
      pagos: pagos.length,
      monto_total: r2(total),
      ticket_promedio: pagos.length ? r2(total / pagos.length) : 0,
      clientes,
    },
    metodos,
    clientes: clienteStats,
    topes: {
      pagos_cargados: raw.length,
      limite_pagos: 20000,
      truncado: raw.length >= 20000,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Pronóstico de demanda                                               */
/* ------------------------------------------------------------------ */

export interface PronosticoDemandaOptions {
  ventana?: '6m' | '12m' | '24m' | 'all';
  top?: number;
}

export async function getPronosticoDemanda(opts: PronosticoDemandaOptions = {}) {
  const top = Math.max(1, Math.min(50, Math.trunc(opts.top ?? 15)));
  const ventana = opts.ventana ?? '12m';
  const raw = await loadDemandaFacturas();
  const base = facturasActivas(raw);
  const aliasMap = await loadAliasMap();
  const data = construirDemanda(base, new Date(), aliasMap);
  const n = ventana === '6m' ? 26 : ventana === '12m' ? 52 : ventana === '24m' ? 104 : Number.POSITIVE_INFINITY;
  const histWeeks = data.histWeeks.slice(-n);

  return {
    resumen: {
      semanas_hist: data.semanasHist,
      facturas_usadas: data.facturasUsadas,
      sin_fecha: data.sinFecha,
      metodo_pedidos: data.metodoPedidos,
      metodo_unidades: data.metodoUnidades,
      mape_pedidos: data.mapePedidos != null ? r1(data.mapePedidos) : null,
      pedidos_proximas_12_sem: Math.round(data.pedidosProximas12),
      unidades_proximas_12_sem: Math.round(data.unidadesProximas12),
      promedio_pedidos_semanal: r2(data.promPedidosSemanal),
      promedio_unidades_semanal: r2(data.promUnidadesSemanal),
      delta_pedidos_pct: data.deltaPedidosPct != null ? r1(data.deltaPedidosPct) : null,
      delta_unidades_pct: data.deltaUnidadesPct != null ? r1(data.deltaUnidadesPct) : null,
      pico: { semana: data.picoLabel, pedidos: r1(data.picoPedidos) },
      por_tipo_12_sem: data.porTipo12,
      por_tipo_4_sem: data.porTipo4,
      productos_elegibles: data.productosElegibles,
      interpretacion: data.interpretacion,
    },
    historial_semanas: histWeeks.map((w) => ({
      semana: w.key,
      label: w.label,
      pedidos: w.pedidos,
      unidades: w.unidades,
    })),
    pronostico_semanas: data.fcWeeks.map((w) => ({
      semana: w.key,
      label: w.label,
      pedidos: r1(w.pedidos),
      pedidos_rango: [r1(w.pedidosLow), r1(w.pedidosHigh)],
      unidades: r1(w.unidades),
      alto: w.alto,
    })),
    top_productos: data.productos.slice(0, top).map((p) => ({
      producto: p.producto,
      unidades_hist_12: p.unidadesHist12,
      forecast_4_sem: r1(p.forecast4),
      forecast_12_sem: r1(p.forecast12),
      delta_pct: p.deltaPct != null ? r1(p.deltaPct) : null,
      participacion_pct: r1(p.participacionPct),
      semanas_activas: p.semanasActivas,
    })),
    topes: {
      facturas_cargadas: raw.length,
      limite_facturas: 3000,
      truncado: raw.length >= 3000,
      nota: raw.length >= 3000
        ? 'Se alcanzó el tope de 3000 facturas: la historia puede estar recortada.'
        : undefined,
      aviso: 'El pronóstico es una estimación estadística (Holt-Winters/backtest), no un dato real.',
    },
  };
}

/* ------------------------------------------------------------------ */
/* Ciclo de compra                                                     */
/* ------------------------------------------------------------------ */

export interface CicloCompraOptions {
  periodo?: CicloPeriodo;
  estado?: CicloEstado | 'todos';
  cliente?: string;
  top?: number;
}

export async function getCicloCompra(opts: CicloCompraOptions = {}) {
  const periodo: CicloPeriodo =
    opts.periodo === '6m' || opts.periodo === '24m' || opts.periodo === 'all' ? opts.periodo : '12m';
  const top = Math.max(1, Math.min(100, Math.trunc(opts.top ?? 20)));
  const raw = await loadFacturasRecurrencia();
  const activas = facturasActivas(raw);
  const data = construirCiclo(activas, periodo, new Date());
  const q = normalizeTexto(opts.cliente);
  const estado = opts.estado && opts.estado !== 'todos' ? opts.estado : null;

  const filtrados = data.clientes.filter((c) => {
    if (estado && c.estado !== estado) return false;
    if (q && !normalizeTexto(c.nombre).includes(q)) return false;
    return true;
  });

  return {
    periodo: data.periodo,
    resumen: {
      clientes_activos_periodo: data.clientesActivosPeriodo,
      clientes_con_ciclo: data.clientesConCiclo,
      intervalos_n: data.intervalosN,
      intervalo_mediana_dias: data.intervaloMediana != null ? r1(data.intervaloMediana) : null,
      intervalo_promedio_dias: data.intervaloPromedio != null ? r1(data.intervaloPromedio) : null,
      p10_dias: data.p10,
      p90_dias: data.p90,
      pct_intervalos_le30: r1(data.pctLe30),
      por_vencer: data.porVencerN,
      vencidos: data.vencidosN,
      facturacion_por_vencer: r2(data.facturacionPorVencer),
      facturacion_vencidos: r2(data.facturacionVencidos),
      facturas_sin_cliente: data.facturasSinCliente,
      sin_fecha: data.sinFecha,
      interpretacion: data.interpretacion,
    },
    buckets: data.buckets.map((b) => ({ label: b.label, n: b.n, pct: r1(b.pct) })),
    segmentos: data.segmentos.map((s) => ({ label: s.label, clientes: s.clientes, pct: r1(s.pct) })),
    evolucion: data.evolucion.map((e) => ({
      mes: e.key,
      label: e.label,
      n: e.n,
      mediana_dias: r1(e.mediana),
    })),
    clientes_total: filtrados.length,
    clientes: filtrados.slice(0, top).map((c) => ({
      cliente: c.nombre,
      estado: c.estado,
      dias_desde_ultima: c.diasDesdeUltima,
      ciclo_tipico_dias: c.tipico != null ? Math.round(c.tipico) : null,
      ratio: c.ratio != null ? r2(c.ratio) : null,
      proxima_esperada: c.proximaEsperada != null ? fmtDay(new Date(c.proximaEsperada)) : null,
      compras_periodo: c.comprasPeriodo,
      facturas_periodo: c.facturasPeriodo,
      facturacion_periodo: r2(c.facturacionPeriodo),
      activo_periodo: c.activoPeriodo,
    })),
    topes: {
      facturas_cargadas: raw.length,
      limite_facturas: 20000,
      truncado: raw.length >= 20000,
    },
  };
}
