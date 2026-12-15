<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { api } from '$lib/api/client';
  import { cacheStore } from '$lib/stores/cacheStore.svelte';
  import { facturasActivas, diasDemoraEntrega, diaEntregaFactura, mediana, percentil, clasificarTipoPedido, baseAgrupada, TIPOS_PEDIDO, construirMapaAlias, resolverProducto, esItemProducto } from '$lib/utils/facturas';
  import type { TipoPedido } from '$lib/utils/facturas';
  import { dateKey, formatEntregadoAt } from '$lib/types';
  import type { Factura, Cliente, Pago } from '$lib/types';
  import {
    buildMetodoResumen,
    computeClientePagoStats,
    formatFechaPago,
    metodoStat,
    normalizeTexto,
  } from '$lib/utils/pagos';
  import { construirDemanda, DEMANDA_HORIZONTE } from '$lib/utils/demanda';
  import type { DemandaData } from '$lib/utils/demanda';
  import { construirCiclo } from '$lib/utils/cicloCompra';
  import type { CicloPeriodo, CicloFiltro, CicloEstado } from '$lib/utils/cicloCompra';
  import Modal from '$lib/components/Modal.svelte';
  import RevisarDuplicadoModal from '$lib/components/RevisarDuplicadoModal.svelte';
  import { appStore } from '$lib/stores/appStore.svelte';
  import { buscarCandidatosDuplicado, clientesConNombreParecido, normalizarTelefono, parKey } from '$lib/utils/duplicadosClientes';
  import type { ClienteCandidato } from '$lib/utils/duplicadosClientes';
  import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineController, LineElement, PointElement, DoughnutController, ArcElement } from 'chart.js';
  import ChartDataLabels from 'chartjs-plugin-datalabels';
  Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineController, LineElement, PointElement, DoughnutController, ArcElement, ChartDataLabels);

  const monthSectionPlugin = {
    id: 'monthSection',
    afterDraw(chart: Chart) {
      const sections = chart.options.plugins?.monthSection?.sections;
      if (!sections?.length) return;
      const { ctx, data, chartArea: { top, bottom }, scales: { x } } = chart;
      if (!x) return;
      ctx.save();
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#2c3e50';
      ctx.textAlign = 'center';
      for (const sec of sections) {
        const { label, start, end } = sec;
        if (start == null || end == null || !label) continue;
        const x1 = x.getPixelForValue(start);
        const lastIdx = Math.min(end, (data?.labels?.length || 1) - 1);
        const x2 = x.getPixelForValue(lastIdx);
        const w = (x2 || x1) - x1;
        if (w > 0) {
          ctx.fillStyle = '#f0f1f5';
          ctx.fillRect(x1 - 4, top - 26, w + 8, 22);
          ctx.fillStyle = '#2c3e50';
        }
        ctx.fillText(label, x1 + w / 2, top - 10);
        if (end < (data?.labels?.length || 0) - 1) {
          ctx.strokeStyle = '#e0e0e0';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x2, top - 26);
          ctx.lineTo(x2, bottom);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }
  };
  Chart.register(monthSectionPlugin);

  // Línea vertical "HOY" en el chart de demanda: índice del último punto histórico.
  const demandaHoyPlugin = {
    id: 'demandaHoy',
    afterDraw(chart: Chart) {
      const idx = chart.options.plugins?.demandaHoy?.index;
      if (idx == null) return;
      const { ctx, chartArea: { top, bottom }, scales: { x } } = chart;
      if (!x) return;
      const px = x.getPixelForValue(idx);
      ctx.save();
      ctx.strokeStyle = '#e67e22';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(px, bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#e67e22';
      ctx.textAlign = 'center';
      ctx.fillText('HOY', px, top - 6);
      ctx.restore();
    },
  };
  Chart.register(demandaHoyPlugin);

  let loading = $state(false);
  type EstTab = 'ventas' | 'entregas' | 'formas-pago' | 'demanda' | 'ciclo';
  let activeTab = $state<EstTab>('ventas');

  let startDate = $state('');
  let endDate = $state('');
  let viewType = $state('Mensual');

  let facturas = $state<Factura[]>([]);
  let facturasRec = $state<Factura[]>([]);
  let filteredFacturas = $state<Factura[]>([]);
  // Alias de productos fusionados: texto histórico → descripción canónica.
  let aliasMap = new Map<string, string>();

  let kpis = $state<{ label: string; value: string; change: string; arrow: string; color: string }[]>([]);
  let kpiDefs = $state<{ current: number; previous: number }[]>([{ current: 0, previous: 0 }, { current: 0, previous: 0 }, { current: 0, previous: 0 }, { current: 0, previous: 0 }]);

  interface ChartBar { label: string; value: number; }
  let chartData = $state<ChartBar[]>([]);
  let chartSections = $state<{ label: string; start: number; end: number }[]>([]);
  let chartTitle = $state('');

  let topClientes = $state<{ cliente: string; total: number; unidades: number }[]>([]);
  let topProductos = $state<{ producto: string; total: number; unidades: number }[]>([]);

  // ── Tiempos de entrega (tab Entregas) ──
  // Nota perf: el dataset crudo vive en $state.raw (sin proxy profundo) y el
  // cálculo es single-pass O(n). La key de caché NO empieza con 'facturas' para
  // que los invalidate('facturas') del resto de la app no la borren.
  interface EntregaRow { id: number; numero: string; cliente: string; fecha: string; entregado: string; dias: number | null; itemsN: number; valida: boolean; }
  interface ProdDemora { producto: string; display: string; facturas: number; unidades: number; prom: number; med: number | null; p90: number | null; }
  interface TipoDemoraDetalle { key: string; display: string; facturas: number; unidades: number; prom: number | null; med: number | null; quitado: boolean; manual: boolean; auto: TipoPedido; }
  interface TipoDemora { key: TipoPedido; label: string; hint: string; facturas: number; solo: number; unidades: number; prom: number | null; med: number | null; p90: number | null; detalle: TipoDemoraDetalle[]; }
  interface MesEntrega { key: string; label: string; n: number; prom: number | null; med: number | null; }
  const ENTREGAS_CACHE_KEY = 'entregas-anual-v1';
  const ENTREGAS_LIMIT = 3000;
  let entregasCache = $state.raw<Factura[]>([]);
  let entregasLoaded = $state(false);
  let entregasLoading = $state(false);
  let entregasError = $state('');
  let entregasTruncada = $state(false);
  let entregasRows = $state<EntregaRow[]>([]);
  let entregasKpi = $state({ n: 0, prom: null as number | null, med: null as number | null, p90: null as number | null, le7: 0, le15: 0, gt30: 0, pendientes: 0, invalidas: 0, pctLe7: 0 });
  let entregasBuckets = $state<{ label: string; n: number; pct: number }[]>([]);
  let entregasMensual = $state<MesEntrega[]>([]);
  let entregasProductos = $state<ProdDemora[]>([]);
  let entregasTipos = $state<TipoDemora[]>([]);
  let tiposExpand = $state<Record<string, boolean>>({});
  // Ajustes manuales por subgrupo: base-key → tipo destino o '__quitar' (excluir).
  // Persisten en localStorage de esta máquina.
  const TIPOS_OV_KEY = 'ent_tipos_overrides_v1';
  function loadTiposOverrides(): Record<string, TipoPedido | '__quitar'> {
    try { return JSON.parse(localStorage.getItem(TIPOS_OV_KEY) || '{}'); } catch { return {}; }
  }
  let tiposOverrides = $state<Record<string, TipoPedido | '__quitar'>>(loadTiposOverrides());
  function saveTiposOverrides() {
    try { localStorage.setItem(TIPOS_OV_KEY, JSON.stringify(tiposOverrides)); } catch {}
  }
  function moverSubgrupo(key: string, v: string, auto: TipoPedido) {
    if (v === auto) delete tiposOverrides[key];
    else tiposOverrides[key] = v as TipoPedido | '__quitar';
    saveTiposOverrides();
    buildEntregasView();
  }
  function revertirSubgrupo(key: string) {
    delete tiposOverrides[key];
    saveTiposOverrides();
    buildEntregasView();
  }
  let entregasMinN = $state(3);
  let entregasSort = $state<'prom' | 'facturas'>('prom');
  let entregasMinNTimer: ReturnType<typeof setTimeout> | null = null;

  // ── Curva de demanda (tab Demanda) ──
  // Pronóstico Holt-Winters (elegido por backtest en utils/demanda) sobre la
  // serie semanal de pedidos y unidades por tipo. Reusa entregasCache si ya
  // está cargada (mismo fetch con items); si no, carga lazy su propio dataset.
  const DEMANDA_LIMIT = 3000;
  const DEMANDA_CACHE_KEY = 'demanda-hw-v1';
  type DemandaVentana = '6m' | '12m' | '24m' | 'all';
  let demandaCache = $state.raw<Factura[]>([]);
  let demandaData = $state<DemandaData | null>(null);
  let demandaLoaded = $state(false);
  let demandaLoading = $state(false);
  let demandaError = $state('');
  let demandaTruncada = $state(false);
  let demandaVentana = $state<DemandaVentana>('12m');
  let demandaCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let demandaTiposCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let demandaProdCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let demandaChart: Chart | null = null;
  let demandaTiposChart: Chart | null = null;
  let demandaProdChart: Chart | null = null;
  const DEMANDA_PROD_COLORES = ['#4361ee', '#e67e22', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#c0392b', '#2e86c1', '#7d3c98', '#b7950b'];
  const DEMANDA_TIPO_COLORES: Record<string, string> = {
    entelado: '#4361ee', sin_tela: '#e67e22', pintura: '#8e44ad', rollo: '#27ae60', otros: '#95a5a6',
  };

  // ── Ciclo de compra (tab Ciclo) ──
  // Se deriva de facturasRec (ya cargado, sin items): el cálculo vive en
  // utils/cicloCompra. "Compra" = ocasión (día único), típico = mediana de
  // los intervalos propios del cliente.
  let cicloPeriodo = $state<CicloPeriodo>('12m');
  let cicloQuery = $state('');
  let cicloFiltro = $state<CicloFiltro | 'tel-igual' | 'nombre-parecido'>('todos');
  let cicloCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let cicloSegCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let cicloEvoCanvas = $state<HTMLCanvasElement | undefined>(undefined);
  let cicloChart: Chart | null = null;
  let cicloSegChart: Chart | null = null;
  let cicloEvoChart: Chart | null = null;
  let cicloData = $derived.by(() => construirCiclo(facturasRec, cicloPeriodo));
  let cicloClientesVis = $derived.by(() => {
    const q = normalizeTexto(cicloQuery);
    return cicloData.clientes.filter((c) => {
      const okFiltro = cicloFiltro === 'todos'
        ? true
        : cicloFiltro === 'tel-igual'
          ? clientesTelefonoDuplicado.has(c.clienteId)
          : cicloFiltro === 'nombre-parecido'
            ? clientesNombreParecido.has(c.clienteId)
            : c.estado === cicloFiltro;
      return okFiltro && (!q || normalizeTexto(c.nombre).includes(q));
    });
  });
  const CICLO_ESTADO_LABEL: Record<CicloEstado, string> = {
    'al-dia': 'Al día', 'por-vencer': 'Por vencer', vencido: 'Vencido', 'sin-ciclo': 'Única compra',
  };
  const CICLO_SEG_COLORES = ['#4361ee', '#e67e22', '#27ae60', '#8e44ad', '#d4ac0d', '#95a5a6'];
  // Modal metodológico (botón ⓘ de cada tab nuevo)
  let infoModal = $state<'demanda' | 'ciclo' | null>(null);

  function fmtNum(v: number): string {
    return Math.round(v).toLocaleString('es-AR');
  }
  function fmtDelta(v: number | null): string {
    return v == null ? '—' : `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(1)}%`;
  }
  let demandaPorTipo4Txt = $derived(
    demandaData
      ? TIPOS_PEDIDO.map((t) => `${t.label} ~${fmtNum(demandaData!.porTipo4[t.key])}`).join(' · ')
      : '',
  );
  function demandaHistVisible(): DemandaData['histWeeks'] {
    if (!demandaData) return [];
    const n = demandaVentana === '6m' ? 26 : demandaVentana === '12m' ? 52 : demandaVentana === '24m' ? 104 : Number.POSITIVE_INFINITY;
    return demandaData.histWeeks.slice(-n);
  }

  // ── Formas de pago (tab Pagos) ──
  // Se comparte la misma clave que la pantalla de historial para no descargar
  // los pagos dos veces.
  const PAGOS_CACHE_KEY = 'pagos:historial';
  const PAGOS_LIMIT = 20000;
  type PagoPeriodo = '12m' | '24m' | 'all';
  let pagosCache = $state.raw<Pago[]>([]);
  let pagosLoaded = $state(false);
  let pagosLoading = $state(false);
  let pagosError = $state('');
  let pagoPeriodo = $state<PagoPeriodo>('12m');
  let pagoQuery = $state('');
  let pagoSort = $state<'total' | 'pagos' | 'ultimo'>('total');

  let pagosPeriodo = $derived.by(() => {
    if (pagoPeriodo === 'all') return pagosCache;
    const months = pagoPeriodo === '12m' ? 12 : 24;
    const now = new Date();
    const since = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
    const sinceKey = dateKey(toLocalDateStr(since));
    return pagosCache.filter((p) => dateKey(p.date) >= sinceKey);
  });

  let pagosTotalesPeriodo = $derived(
    pagosPeriodo.reduce((s, p) => s + (Number(p.amount) || 0), 0)
  );
  let pagosClientesPeriodo = $derived(
    new Set(pagosPeriodo.map((p) => normalizeTexto(p.extra_client_name || 'Desconocido'))).size
  );
  let pagosPromedioPeriodo = $derived(
    pagosPeriodo.length ? pagosTotalesPeriodo / pagosPeriodo.length : 0
  );
  let metodosPeriodo = $derived(buildMetodoResumen(pagosPeriodo));

  let clientesPagoStats = $derived.by(() => {
    const stats = computeClientePagoStats(pagosPeriodo);
    const q = normalizeTexto(pagoQuery);
    const filtrados = q ? stats.filter((s) => normalizeTexto(s.cliente).includes(q)) : stats;
    filtrados.sort((a, b) => {
      if (pagoSort === 'pagos') return b.count - a.count || b.total - a.total;
      if (pagoSort === 'ultimo') return b.ultimoKey - a.ultimoKey || b.count - a.count;
      return b.total - a.total || b.count - a.count;
    });
    return filtrados;
  });

  let clientes = $state<Cliente[]>([]);
  let totalClientes = $state(0);
  let clientesActivos = $state(0);

  // ── Posibles clientes duplicados (tab Ciclo de compra) ──
  // Cada cliente con una sola compra queda "En duda": puede ser el mismo
  // cliente escrito distinto. El usuario revisa la factura, ve los candidatos
  // (mismo teléfono / nombre parecido) y decide fusionar o descartar.
  const DUPLICADOS_DESCARTADOS_KEY = 'ciclo_duplicados_descartados_v1';
  function cargarDescartados(): Set<string> {
    try {
      if (typeof localStorage === 'undefined') return new Set();
      return new Set<string>(JSON.parse(localStorage.getItem(DUPLICADOS_DESCARTADOS_KEY) || '[]'));
    } catch { return new Set(); }
  }
  let duplicadosDescartados = $state<Set<string>>(cargarDescartados());
  function guardarDescartados() {
    try { localStorage.setItem(DUPLICADOS_DESCARTADOS_KEY, JSON.stringify([...duplicadosDescartados])); } catch {}
  }
  let duplicadoClienteId = $state<number | null>(null);
  let clientesDuplicadosBase: Cliente[] = $derived.by(() => {
    const list: Cliente[] = [...clientes];
    const ids = new Set(list.map(c => c.id));
    const phoneById = new Map<number, string>();
    for (const f of facturasRec) {
      if (f.cliente_id != null && f.cliente_telefono && !phoneById.has(f.cliente_id)) {
        phoneById.set(f.cliente_id, f.cliente_telefono);
      }
    }
    for (const c of cicloData.clientes) {
      if (ids.has(c.clienteId)) continue;
      ids.add(c.clienteId);
      list.push({
        id: c.clienteId,
        nombre: c.nombre,
        domicilio: '',
        telefono: phoneById.get(c.clienteId) ?? '',
        taller: '',
        estudiante: '',
      });
    }
    return list;
  });
  let clientesTelefonoDuplicado: Set<number> = $derived.by(() => {
    const groups = new Map<string, number[]>();
    for (const c of clientesDuplicadosBase) {
      const tel = normalizarTelefono(c.telefono);
      if (!tel) continue;
      const arr = groups.get(tel);
      if (arr) arr.push(c.id);
      else groups.set(tel, [c.id]);
    }
    const ids = new Set<number>();
    for (const arr of groups.values()) {
      if (arr.length > 1) for (const id of arr) ids.add(id);
    }
    return ids;
  });
  let clientesNombreParecido: Set<number> = $derived.by(() => clientesConNombreParecido(clientesDuplicadosBase));
  let duplicadoCliente: Cliente | null = $derived.by(() =>
    duplicadoClienteId == null
      ? null
      : clientesDuplicadosBase.find(c => c.id === duplicadoClienteId) ?? null
  );
  let duplicadoFacturas: Factura[] = $derived.by(() =>
    duplicadoClienteId == null
      ? []
      : facturasRec
          .filter(f => f.cliente_id === duplicadoClienteId)
          .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.id - a.id)
  );
  let duplicadoCandidatos: ClienteCandidato[] = $derived.by(() =>
    duplicadoCliente
      ? buscarCandidatosDuplicado(duplicadoCliente, clientesDuplicadosBase, duplicadosDescartados)
      : []
  );
  function abrirRevisarDuplicado(clienteId: number) {
    duplicadoClienteId = clienteId;
  }
  function descartarDuplicado(candidateId: number) {
    if (duplicadoClienteId == null) return;
    const next = new Set(duplicadosDescartados);
    next.add(parKey(duplicadoClienteId, candidateId));
    duplicadosDescartados = next;
    guardarDescartados();
  }
  async function fusionarDuplicado(sourceId: number, targetId: number, keepName: string) {
    try {
      await api.mergeClients([sourceId], targetId);
      appStore.showToast(`Clientes fusionados en "${keepName}"`, 'success');
      duplicadoClienteId = null;
      cacheStore.invalidate('facturas');
      cacheStore.invalidate('clientes');
      await loadData();
    } catch (e: any) {
      const raw = e?.message || String(e);
      appStore.showToast(raw.length > 500 ? raw.slice(0, 500) : raw, 'error');
    }
  }

  // ── Recurrencia de clientes ──
  type RecPeriod = '6m' | '12m' | '24m' | 'all';
  type RecCountMode = 'ocasiones' | 'facturas';

  let recPeriod = $state<RecPeriod>('12m');
  let recCountMode = $state<RecCountMode>('ocasiones');

  const REC_GAP_DIAS = 90;

  interface RecSegmento { label: string; clientes: number; pct: number; }
  interface RecTopRow {
    cliente: string;
    compras: number;
    facturas: number;
    facturacion: number;
    ticketProm: number;
    primera: number;
    ultima: number;
    diasProm: number | null;
  }
  interface RecAltaRow {
    cliente: string;
    compras: number;
    facturacion: number;
    ultima: number;
    diasProm: number | null;
  }
  interface RecurrenciaData {
    periodoLabel: string;
    totalFacturasPeriodo: number;
    totalOcasionesPeriodo: number;
    totalFacturacion: number;
    facturasSinCliente: number;
    activos: number;
    recurrentes: number;
    unicos: number;
    tasaRecurrencia: number;
    tasaUnica: number;
    comprasPromedio: number;
    totalCompras: number;
    facturacionRecurrentes: number;
    pctFacturacionRecurrentes: number;
    nuevos: number;
    facturacionNuevos: number;
    pctFacturacionNuevos: number;
    nuevosAplica: boolean;
    recuperados: number;
    recuperadosAplica: boolean;
    intervaloPromedio: number | null;
    intervalosCount: number;
    segmentos: RecSegmento[];
    topRecurrentes: RecTopRow[];
    altaFrecuencia: RecAltaRow[];
    interpretacion: string;
  }

  let recurrencia = $state<RecurrenciaData>({
    periodoLabel: '', totalFacturasPeriodo: 0, totalOcasionesPeriodo: 0, totalFacturacion: 0,
    facturasSinCliente: 0, activos: 0, recurrentes: 0, unicos: 0, tasaRecurrencia: 0, tasaUnica: 0,
    comprasPromedio: 0, totalCompras: 0, facturacionRecurrentes: 0, pctFacturacionRecurrentes: 0,
    nuevos: 0, facturacionNuevos: 0, pctFacturacionNuevos: 0, nuevosAplica: true,
    recuperados: 0, recuperadosAplica: true, intervaloPromedio: null, intervalosCount: 0,
    segmentos: [], topRecurrentes: [], altaFrecuencia: [], interpretacion: '',
  });

  let globalVentasTotal = $state(0);
  let globalUnidadesTotal = $state(0);
  let globalCantidad = $derived(facturas.length);
  let globalTicketProm = $derived(facturas.length > 0 ? Math.round(globalVentasTotal / facturas.length) : 0);

  interface MonthlyRow {
    label: string;
    sortKey: string;
    total: number;
    count: number;
    avg: number;
    prevTotal: number;
    change: number;
  }
  let monthlyTable = $state<MonthlyRow[]>([]);

  let forecastDiasTranscurridos = $state(0);
  let forecastDiasTotales = $state(0);
  let forecastPromedioDiario = $state(0);
  let forecastProyeccion = $state(0);
  let forecastVentasActuales = $state(0);

  let metaMensual = $state(0);
  let metaInputValue = $state('');
  let metaEditable = $state(false);

  const STORAGE_PREFIX = 'est_meta_';

  function getMetaKey(): string {
    const now = new Date();
    return `${STORAGE_PREFIX}${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  function loadMeta() {
    const key = getMetaKey();
    const stored = localStorage.getItem(key);
    if (stored) {
      metaMensual = parseFloat(stored) || 0;
    } else {
      metaMensual = Math.round(forecastProyeccion * 1.1);
    }
    metaInputValue = metaMensual > 0 ? metaMensual.toString() : '';
  }

  function saveMeta() {
    const val = parseFloat(metaInputValue) || 0;
    metaMensual = val;
    localStorage.setItem(getMetaKey(), String(val));
    metaEditable = false;
  }

  function startEditMeta() {
    metaInputValue = metaMensual > 0 ? metaMensual.toString() : '';
    metaEditable = true;
  }

  let metaPorcentaje = $derived(metaMensual > 0 ? Math.min((forecastVentasActuales / metaMensual) * 100, 100) : 0);
  let metaRestante = $derived(Math.max(metaMensual - forecastVentasActuales, 0));

  function toLocalDateStr(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getDefaultDates(): { start: string; end: string } {
    const now = new Date();
    const end = toLocalDateStr(now);
    const start = toLocalDateStr(new Date(now.getFullYear() - 1, now.getMonth(), 1));
    return { start, end };
  }

  function parseDate(s: string): Date {
    if (!s) return new Date();
    if (s.includes('/')) {
      const p = s.split('/');
      if (p.length === 3) {
        const d = new Date(+p[2], +p[1] - 1, +p[0]);
        if (!isNaN(d.getTime())) return d;
      }
    }
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) {
      const p = s.split('-');
      const d = new Date(+p[0], +p[1] - 1, +p[2]);
      if (!isNaN(d.getTime())) return d;
    }
    const d = new Date(s);
    return isNaN(d.getTime()) ? new Date() : d;
  }

  function formatCurrency(n: number): string {
    return '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  function getWeekNumber(d: Date): number {
    const start = new Date(d.getFullYear(), 0, 1);
    return Math.ceil(((+d - +start) / 86400000 + start.getDay() + 1) / 7);
  }

  function getWeekOfMonth(d: Date): number {
    const start = new Date(d.getFullYear(), d.getMonth(), 1);
    return Math.ceil((d.getDate() + start.getDay()) / 7);
  }

  function monthName(d: Date): string {
    return ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][d.getMonth()];
  }

  function fullMonthName(d: Date): string {
    return ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'][d.getMonth()];
  }

  function groupKey(d: Date): string {
    if (viewType === 'Diario') return `${d.getDate()}/${d.getMonth()+1}`;
    if (viewType === 'Semanal') return `S${getWeekNumber(d)} ${monthName(d)}`;
    if (viewType === 'Mensual') return `${monthName(d)} ${String(d.getFullYear()).slice(2)}`;
    return String(d.getFullYear());
  }

  function groupSortKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function setPreset(p: string) {
    const now = new Date();
    const end = toLocalDateStr(now);
    let start: string;
    if (p === '7days') start = toLocalDateStr(new Date(now.getTime() - 7 * 864e5));
    else if (p === 'month') start = toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
    else if (p === '3months') start = toLocalDateStr(new Date(now.getFullYear(), now.getMonth() - 2, 1));
    else start = toLocalDateStr(new Date(now.getFullYear(), 0, 1));
    startDate = start; endDate = end; applyFilters();
  }

  let rangeDays = $derived(startDate && endDate
    ? Math.round((parseDate(endDate).getTime() - parseDate(startDate).getTime()) / 864e5) + 1
    : 0);

  async function loadAliases() {
    try {
      const aliases = await cacheStore.fetch(
        'productos:alias',
        () => api.listProductAliases().catch(() => []),
        1800000,
      );
      aliasMap = construirMapaAlias(aliases);
    } catch {
      aliasMap = new Map();
    }
  }

  async function loadData() {
    loading = true;
    try {
      cacheStore.invalidate('facturas');
      await loadAliases();
      facturas = facturasActivas(await cacheStore.fetch('facturas', () => api.listFacturas({ limit: 2000 }), 300000));
      facturasRec = facturasActivas(await cacheStore.fetch('facturas:recurrencia', () => api.listFacturas({ limit: 20000, with_items: false }), 300000));
      clientes = await cacheStore.fetch('clientes', () => api.listClientes(), 1800000);
      totalClientes = clientes.length;
      globalVentasTotal = facturas.reduce((s, f) => s + (f.total || 0), 0);
      globalUnidadesTotal = facturas.reduce((s, f) => s + (f.items || []).filter(esItemProducto).reduce((si, it) => si + (it.cantidad || 0), 0), 0);
      computeMonthlyTable();
      computeForecast();
      loadMeta();
      applyFilters();
    } catch (e) {
      console.error(e);
    } finally {
      loading = false;
    }
  }

  function applyFilters() {
    if (!facturas.length) {
      filteredFacturas = [];
      clientesActivos = 0;
      return;
    }

    const s = parseDate(startDate);
    const e = parseDate(endDate);
    e.setHours(23, 59, 59);

    filteredFacturas = facturas.filter(f => {
      const fd = parseDate(f.fecha);
      return fd >= s && fd <= e;
    });

    computeKpis(filteredFacturas);
    computeChart(filteredFacturas);
    computeTopClientes(filteredFacturas);
    computeTopProductos(filteredFacturas);
    clientesActivos = new Set(
      filteredFacturas.map(f => f.cliente_id).filter((x): x is number => x != null)
    ).size;
    // En tab entregas el dataset ya está en memoria: solo refiltrar (sin fetch).
    if (activeTab === 'entregas' && entregasLoaded) buildEntregasView();
  }

  async function switchTab(t: EstTab) {
    activeTab = t;
    if (t === 'entregas') {
      if (!entregasLoaded && !entregasLoading) await loadEntregas();
      else if (entregasLoaded) buildEntregasView();
    }
    if (t === 'formas-pago' && !pagosLoaded && !pagosLoading) {
      await loadPagos();
    }
    if (t === 'demanda') {
      if (!demandaLoaded && !demandaLoading) await loadDemanda();
      else if (demandaLoaded) buildDemandaView();
    }
  }

  async function loadPagos(force = false) {
    if (pagosLoading) return;
    pagosLoading = true;
    pagosError = '';
    try {
      if (force) cacheStore.invalidate(PAGOS_CACHE_KEY);
      pagosCache = await cacheStore.fetch(
        PAGOS_CACHE_KEY,
        () => api.listPagos(PAGOS_LIMIT),
        120000
      );
      pagosLoaded = true;
    } catch (e: any) {
      pagosError = e?.message || 'Error al cargar pagos';
    } finally {
      pagosLoading = false;
    }
  }

  async function loadEntregas(force = false) {
    if (entregasLoading) return;
    entregasLoading = true;
    entregasError = '';
    try {
      if (force) cacheStore.invalidate(ENTREGAS_CACHE_KEY);
      // 3000 con items (antes 10000): suficiente para el anual y no cuelga Render.
      // Sin filtro de fechas en backend: la cohorte es por entregado_at y se filtra en cliente.
      const all = await cacheStore.fetch(ENTREGAS_CACHE_KEY, () => api.listFacturas({ limit: ENTREGAS_LIMIT, with_items: true }), 300000);
      entregasCache = facturasActivas(all);
      entregasTruncada = all.length >= ENTREGAS_LIMIT;
      entregasLoaded = true;
      if (aliasMap.size === 0) await loadAliases();
      buildEntregasView();
    } catch (e) {
      console.error('Error cargando entregas:', e);
      entregasError = (e as Error)?.message || 'Error al cargar entregas';
    } finally {
      entregasLoading = false;
    }
  }

  async function loadDemanda(force = false) {
    if (demandaLoading) return;
    demandaLoading = true;
    demandaError = '';
    try {
      if (!force && entregasLoaded && entregasCache.length) {
        // Mismo dataset con items que Entregas: no duplicar el fetch pesado.
        demandaCache = entregasCache;
        demandaTruncada = entregasTruncada;
      } else {
        if (force) cacheStore.invalidate(DEMANDA_CACHE_KEY);
        const all = await cacheStore.fetch(DEMANDA_CACHE_KEY, () => api.listFacturas({ limit: DEMANDA_LIMIT, with_items: true }), 300000);
        demandaCache = facturasActivas(all);
        demandaTruncada = all.length >= DEMANDA_LIMIT;
      }
      demandaLoaded = true;
      if (aliasMap.size === 0) await loadAliases(); // para resolver productos fusionados a su nombre canónico
      buildDemandaView();
    } catch (e: any) {
      console.error('Error cargando demanda:', e);
      demandaError = e?.message || 'Error al cargar la curva de demanda';
    } finally {
      demandaLoading = false;
    }
  }

  function buildDemandaView() {
    const base = demandaCache.length ? demandaCache : facturas;
    demandaData = construirDemanda(base, new Date(), aliasMap);
  }

  function onMinNInput() {
    if (entregasMinNTimer) clearTimeout(entregasMinNTimer);
    entregasMinNTimer = setTimeout(() => { if (entregasLoaded) buildEntregasView(); }, 400);
  }

  function setEntregasSort(s: 'prom' | 'facturas') {
    if (entregasSort === s) return;
    entregasSort = s;
    if (entregasLoaded) buildEntregasView();
  }

  // Single-pass O(n): una sola recorrida calcula filas + mensual + productos.
  // Sin base.find() (era O(n²)) y sin re-parsear la misma factura 3 veces.
  function buildEntregasView() {
    const base = entregasCache.length ? entregasCache : facturas;
    const s = parseDate(startDate);
    const e = parseDate(endDate);
    e.setHours(23, 59, 59);
    s.setHours(0, 0, 0, 0);

    const rows: EntregaRow[] = [];
    const vals: number[] = [];
    const mMap = new Map<string, number[]>();
    const pMap = new Map<string, { display: string; facturas: Set<number>; unidades: number; dias: number[] }>();
    const tMap = new Map<TipoPedido, { facturas: Set<number>; solo: number; unidades: number; dias: number[]; det: Map<string, { display: string; facturas: Set<number>; unidades: number; dias: number[]; quitado?: boolean; auto?: TipoPedido }> }>();
    let pendientes = 0;
    let invalidas = 0;

    for (const f of base) {
      const isEnt = (f.estado_entrega || 'PENDIENTE') === 'ENTREGADO';
      if (!isEnt) {
        const fd = parseDate(f.fecha);
        if (fd >= s && fd <= e) pendientes++;
        continue;
      }
      // Cohorte por fecha de ENTREGA real
      const dEnt = diaEntregaFactura(f);
      if (!dEnt) { invalidas++; continue; }
      if (dEnt < s || dEnt > e) continue;
      const dias = diasDemoraEntrega(f);
      if (dias === null) { invalidas++; continue; }
      vals.push(dias);
      const mKey = `${dEnt.getFullYear()}-${String(dEnt.getMonth() + 1).padStart(2, '0')}`;
      let marr = mMap.get(mKey);
      if (!marr) { marr = []; mMap.set(mKey, marr); }
      marr.push(dias);
      const items = (f.items || []).filter(esItemProducto);
      const tiposEnFactura = new Set<TipoPedido>();
      for (const it of items) {
        const resuelto = resolverProducto(it.descripcion, aliasMap);
        const key = resuelto.key;
        let g = pMap.get(key);
        if (!g) { g = { display: resuelto.descripcion, facturas: new Set(), unidades: 0, dias: [] }; pMap.set(key, g); }
        g.facturas.add(f.id);
        g.unidades += it.cantidad || 0;
        g.dias.push(dias);
        // Tipo híbrido por item (variante detectada + fallback keywords),
        // con override manual por subgrupo (mover de grupo o quitar del cálculo)
        const bg = baseAgrupada(it.descripcion);
        const ov = tiposOverrides[bg.key];
        const auto = clasificarTipoPedido(it.descripcion);
        if (ov === '__quitar') {
          // Quitado: no suma a ningún promedio, pero queda visible para restaurar
          let tm0 = tMap.get(auto);
          if (!tm0) { tm0 = { facturas: new Set(), solo: 0, unidades: 0, dias: [], det: new Map() }; tMap.set(auto, tm0); }
          let dd0 = tm0.det.get(bg.key);
          if (!dd0) {
            const nd0 = { display: bg.display, facturas: new Set<number>(), unidades: 0, dias: [] as number[], quitado: true as boolean, auto };
            tm0.det.set(bg.key, nd0);
            dd0 = nd0;
          }
          dd0.quitado = true;
          dd0.facturas.add(f.id);
          dd0.unidades += it.cantidad || 0;
        } else {
          const tipo = ov ?? auto;
          tiposEnFactura.add(tipo);
          let tm = tMap.get(tipo);
          if (!tm) { tm = { facturas: new Set(), solo: 0, unidades: 0, dias: [], det: new Map() }; tMap.set(tipo, tm); }
          tm.facturas.add(f.id);
          tm.unidades += it.cantidad || 0;
          tm.dias.push(dias);
          // Coincidencia: sub-grupo sin medidas ("Bastidor 50x70 Lienzo Profesional" → "Lienzo Profesional")
          let dd = tm.det.get(bg.key);
          if (!dd) {
            const nd = { display: bg.display, facturas: new Set<number>(), unidades: 0, dias: [] as number[], quitado: false as boolean, auto };
            tm.det.set(bg.key, nd);
            dd = nd;
          }
          dd.facturas.add(f.id);
          dd.unidades += it.cantidad || 0;
          dd.dias.push(dias);
        }
      }
      // Factura exclusiva de un solo tipo → no contaminada por mixtas
      if (tiposEnFactura.size === 1) {
        const unico = [...tiposEnFactura][0];
        if (unico !== undefined) {
          const tmU = tMap.get(unico);
          if (tmU) tmU.solo++;
        }
      }
      rows.push({
        id: f.id,
        numero: f.numero_factura || f.numero_presupuesto || `#${f.id}`,
        cliente: f.cliente_nombre || 'Desconocido',
        fecha: f.fecha || '',
        entregado: formatEntregadoAt(f.entregado_at) || '',
        dias,
        itemsN: items.length,
        valida: true,
      });
    }
    rows.sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1));
    entregasRows = rows;
    const prom = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const med = mediana(vals);
    const p90v = percentil(vals, 90);
    const le7 = vals.filter(v => v <= 7).length;
    const le15 = vals.filter(v => v <= 15).length;
    const gt30 = vals.filter(v => v > 30).length;
    entregasKpi = {
      n: vals.length, prom, med, p90: p90v, le7, le15, gt30,
      pendientes, invalidas,
      pctLe7: vals.length ? (le7 / vals.length) * 100 : 0,
    };

    // Histograma en una pasada sobre vals ya calculado (6 buckets chicos)
    const bCounts = [0, 0, 0, 0, 0, 0];
    for (const v of vals) {
      if (v <= 3) bCounts[0]++;
      else if (v <= 7) bCounts[1]++;
      else if (v <= 15) bCounts[2]++;
      else if (v <= 30) bCounts[3]++;
      else if (v <= 60) bCounts[4]++;
      else bCounts[5]++;
    }
    const bLabels = ['0–3 días', '4–7 días', '8–15 días', '16–30 días', '31–60 días', '60+ días'];
    entregasBuckets = bLabels.map((label, i) => ({ label, n: bCounts[i], pct: vals.length ? (bCounts[i] / vals.length) * 100 : 0 }));

    entregasMensual = Array.from(mMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, arr]) => {
        const [y, m] = key.split('-');
        const d = new Date(parseInt(y), parseInt(m) - 1, 1);
        return {
          key,
          label: `${monthName(d)} ${y.slice(2)}`,
          n: arr.length,
          prom: arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null,
          med: mediana(arr),
        };
      });

    const minN = Math.max(1, entregasMinN || 1);
    const prods: ProdDemora[] = [];
    for (const [producto, g] of pMap) {
      if (g.facturas.size < minN) continue;
      const promP = g.dias.reduce((a, b) => a + b, 0) / g.dias.length;
      prods.push({ producto, display: g.display, facturas: g.facturas.size, unidades: g.unidades, prom: promP, med: mediana(g.dias), p90: percentil(g.dias, 90) });
    }
    prods.sort((a, b) => entregasSort === 'prom' ? b.prom - a.prom : b.facturas - a.facturas);
    entregasProductos = prods.slice(0, 50);

    // Promedio por tipo (orden fijo: entelado, sin tela, pintura, rollo, otros)
    entregasTipos = TIPOS_PEDIDO.map(t => {
      const g = tMap.get(t.key);
      if (!g || g.facturas.size === 0) {
        return { key: t.key, label: t.label, hint: t.hint, facturas: 0, solo: 0, unidades: 0, prom: null, med: null, p90: null, detalle: [] };
      }
      const detalle: TipoDemoraDetalle[] = [...g.det.entries()]
        .map(([key, d]) => ({
          key, display: d.display, facturas: d.facturas.size, unidades: d.unidades,
          prom: d.dias.length ? d.dias.reduce((a, b) => a + b, 0) / d.dias.length : null,
          med: mediana(d.dias),
          quitado: d.quitado === true,
          manual: (tiposOverrides[key] ?? null) !== null && tiposOverrides[key] !== '__quitar',
          auto: d.auto ?? 'otros' as TipoPedido,
        }))
        .sort((a, b) => Number(a.quitado) - Number(b.quitado) || b.facturas - a.facturas)
        .slice(0, 30);
      return {
        key: t.key, label: t.label, hint: t.hint,
        facturas: g.facturas.size, solo: g.solo, unidades: g.unidades,
        prom: g.dias.reduce((a, b) => a + b, 0) / g.dias.length,
        med: mediana(g.dias), p90: percentil(g.dias, 90),
        detalle,
      };
    });
  }

  function computeKpis(current: Factura[]) {
    const total = current.reduce((s, f) => s + (f.total || 0), 0);
    const cant = current.length;
    const prom = cant > 0 ? total / cant : 0;
    const units = current.reduce((s, f) => s + (f.items || []).filter(esItemProducto).reduce((si, it) => si + (it.cantidad || 0), 0), 0);

    const labels = ['Ventas brutas', 'Cantidad de ventas', 'Ticket promedio', 'Unidades vendidas'];
    const formatters = [
      (v: number) => formatCurrency(v),
      (v: number) => String(v),
      (v: number) => formatCurrency(v),
      (v: number) => String(v),
    ];

    const rawKpis = [total, cant, prom, units];
    kpiDefs = [{ current: total, previous: 0 }, { current: cant, previous: 0 }, { current: prom, previous: 0 }, { current: units, previous: 0 }];

    kpis = rawKpis.map((k, i) => ({
      label: labels[i],
      value: formatters[i](k),
      change: '',
      arrow: '—',
      color: '#888',
    }));
  }

  function computeChart(current: Factura[]) {
    if (viewType === 'Semanal') {
      const monthMap = new Map<string, Map<number, { total: number }>>();
      for (const f of current) {
        const d = parseDate(f.fecha);
        const monthKey = d.toISOString().slice(0, 7);
        const week = getWeekOfMonth(d);
        let weeks = monthMap.get(monthKey);
        if (!weeks) { weeks = new Map(); monthMap.set(monthKey, weeks); }
        const g = weeks.get(week) || { total: 0 };
        g.total += f.total || 0;
        weeks.set(week, g);
      }
      const sortedMonths = Array.from(monthMap.keys()).sort();
      const labels: string[] = [];
      const values: number[] = [];
      const sections: { label: string; start: number; end: number }[] = [];
      let idx = 0;
      for (const monthKey of sortedMonths) {
        const weeks = monthMap.get(monthKey)!;
        const sortedWeeks = Array.from(weeks.keys()).sort((a, b) => a - b);
        const d = new Date(parseInt(monthKey), parseInt(monthKey.slice(5)) - 1, 1);
        sections.push({ label: fullMonthName(d), start: idx, end: idx + sortedWeeks.length - 1 });
        for (const week of sortedWeeks) {
          const w = weeks.get(week)!;
          labels.push(`S${week}`);
          values.push(w.total);
          idx++;
        }
      }
      chartData = labels.map((l, i) => ({ label: l, value: values[i] }));
      chartTitle = 'Evolución semanal';
      chartSections = sections;
      return;
    }

    const groups = new Map<string, { total: number; sortKey: string }>();
    for (const f of current) {
      const d = parseDate(f.fecha);
      const key = groupKey(d);
      const sk = groupSortKey(d);
      const g = groups.get(key) || { total: 0, sortKey: sk };
      g.total += f.total || 0;
      groups.set(key, g);
    }

    const sorted = Array.from(groups.entries())
      .map(([label, g]) => ({ label, value: g.total, sortKey: g.sortKey }))
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    chartData = sorted.map(s => ({ label: s.label, value: s.value }));
    chartTitle = `Evolución ${viewType.toLowerCase()}`;
    chartSections = [];
  }

  function computeTopClientes(current: Factura[]) {
    const agg = new Map<string, { total: number; units: number }>();
    for (const f of current) {
      const name = f.cliente_nombre || 'Desconocido';
      const g = agg.get(name) || { total: 0, units: 0 };
      g.total += f.total || 0;
      g.units += (f.items || []).filter(esItemProducto).reduce((s, it) => s + (it.cantidad || 0), 0);
      agg.set(name, g);
    }
    topClientes = Array.from(agg.entries())
      .map(([cliente, v]) => ({ cliente, total: v.total, unidades: v.units }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 50);
  }

  function computeTopProductos(current: Factura[]) {
    const agg = new Map<string, { descripcion: string; total: number; units: number }>();
    for (const f of current) {
      for (const it of (f.items || [])) {
        if (!esItemProducto(it)) continue;
        const resuelto = resolverProducto(it.descripcion, aliasMap);
        const g = agg.get(resuelto.key) || { descripcion: resuelto.descripcion, total: 0, units: 0 };
        g.total += it.total || 0;
        g.units += it.cantidad || 0;
        agg.set(resuelto.key, g);
      }
    }
    topProductos = Array.from(agg.values())
      .map(v => ({ producto: v.descripcion, total: v.total, unidades: v.units }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 50);
  }

  function formatFechaMs(ms: number): string {
    if (!ms) return '—';
    const d = new Date(ms);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  }

  function toDayMs(fecha: string): number {
    const d = parseDate(fecha);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function addMonths(d: Date, n: number): Date {
    return new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
  }

  function buildInterpretacion(r: Omit<RecurrenciaData, 'interpretacion'>): string {
    if (r.activos === 0) return 'No hay compras con cliente identificado en el período seleccionado.';
    const parts: string[] = [];
    parts.push(`Durante el período analizado (${r.periodoLabel}) hubo ${r.activos} clientes activos.`);
    parts.push(`${r.recurrentes} realizaron dos o más compras, por lo que la tasa de recurrencia fue del ${r.tasaRecurrencia.toFixed(1)}%.`);
    parts.push(`Los clientes recurrentes representaron el ${r.pctFacturacionRecurrentes.toFixed(1)}% de la facturación (${formatCurrency(r.facturacionRecurrentes)} de ${formatCurrency(r.totalFacturacion)}).`);
    parts.push(`${r.unicos} clientes (${r.tasaUnica.toFixed(1)}%) compraron una sola vez.`);
    if (r.nuevosAplica) parts.push(`Se sumaron ${r.nuevos} clientes nuevos, que generaron ${formatCurrency(r.facturacionNuevos)} (${r.pctFacturacionNuevos.toFixed(1)}% de la facturación).`);
    if (r.recuperadosAplica) parts.push(`Se recuperaron ${r.recuperados} clientes (más de ${REC_GAP_DIAS} días sin comprar).`);
    if (r.intervaloPromedio != null) parts.push(`El intervalo promedio entre compras consecutivas fue de ${r.intervaloPromedio.toFixed(1)} días (sobre ${r.intervalosCount} intervalos).`);
    if (r.facturasSinCliente > 0) parts.push(`Se omitieron ${r.facturasSinCliente} facturas sin cliente identificado.`);
    return parts.join(' ');
  }

  function computeRecurrencia() {
    const now = new Date();
    const periodEnd = now.getTime();
    let periodStart: number | null = null;
    if (recPeriod === '6m') periodStart = addMonths(now, -6).getTime();
    else if (recPeriod === '12m') periodStart = addMonths(now, -12).getTime();
    else if (recPeriod === '24m') periodStart = addMonths(now, -24).getTime();

    const inPeriod = (t: number) => periodStart == null || (t >= periodStart && t <= periodEnd);

    const clients = new Map<number, { nombre: string; facturas: { date: number; total: number }[] }>();
    let facturasSinCliente = 0;
    for (const f of facturasRec) {
      if (f.cliente_id == null) { facturasSinCliente++; continue; }
      const g = clients.get(f.cliente_id) || { nombre: f.cliente_nombre || `Cliente ${f.cliente_id}`, facturas: [] };
      if (f.cliente_nombre) g.nombre = f.cliente_nombre;
      g.facturas.push({ date: toDayMs(f.fecha), total: f.total || 0 });
      clients.set(f.cliente_id, g);
    }

    let activos = 0, recurrentes = 0, unicos = 0;
    let totalCompras = 0, totalFacturasPeriodo = 0, totalOcasionesPeriodo = 0, totalFacturacion = 0;
    let facturacionRecurrentes = 0, nuevos = 0, facturacionNuevos = 0, recuperados = 0;
    const intervalos: number[] = [];
    const segCounts = [0, 0, 0, 0, 0];
    const topRows: RecTopRow[] = [];
    const altaRows: RecAltaRow[] = [];
    const last12Start = addMonths(now, -12).getTime();

    for (const g of clients.values()) {
      const all = [...new Set(g.facturas.map(x => x.date))].sort((a, b) => a - b);
      const periodFacturas = g.facturas.filter(x => inPeriod(x.date));
      if (periodFacturas.length === 0) continue;

      const days = [...new Set(periodFacturas.map(x => x.date))].sort((a, b) => a - b);
      const invoices = periodFacturas.length;
      const occasions = days.length;
      const facturacion = periodFacturas.reduce((s, x) => s + x.total, 0);
      const compras = recCountMode === 'ocasiones' ? occasions : invoices;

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
      if (periodStart != null && firstEver != null && inPeriod(firstEver)) { nuevos++; facturacionNuevos += facturacion; }

      if (periodStart != null) {
        const before = all.filter(t => t < periodStart);
        if (before.length > 0 && days.length > 0 && (days[0] - before[before.length - 1]) / 864e5 > REC_GAP_DIAS) recuperados++;
      }

      topRows.push({
        cliente: g.nombre, compras, facturas: invoices, facturacion,
        ticketProm: invoices > 0 ? facturacion / invoices : 0,
        primera: days[0], ultima: days[days.length - 1], diasProm,
      });

      const last12days = all.filter(t => t >= last12Start);
      const last12Facturas = g.facturas.filter(x => x.date >= last12Start);
      const compras12 = recCountMode === 'ocasiones' ? last12days.length : last12Facturas.length;
      if (compras12 >= 6) {
        let dp: number | null = null;
        if (last12days.length >= 2) {
          let s = 0;
          for (let i = 1; i < last12days.length; i++) s += (last12days[i] - last12days[i - 1]) / 864e5;
          dp = s / (last12days.length - 1);
        }
        altaRows.push({
          cliente: g.nombre,
          compras: compras12,
          facturacion: last12Facturas.reduce((s, x) => s + x.total, 0),
          ultima: last12days[last12days.length - 1] ?? 0,
          diasProm: dp,
        });
      }
    }

    const intervaloPromedio = intervalos.length > 0 ? intervalos.reduce((a, b) => a + b, 0) / intervalos.length : null;

    const segLabels = ['1 compra', '2 compras', '3 a 5', '6 a 11', '12 o más'];
    const segmentos = segCounts.map((c, i) => ({ label: segLabels[i], clientes: c, pct: activos > 0 ? (c / activos) * 100 : 0 }));

    const topRecurrentes = topRows
      .filter(r => r.compras >= 2)
      .sort((a, b) => b.compras - a.compras || b.facturacion - a.facturacion)
      .slice(0, 10);

    const altaFrecuencia = altaRows
      .sort((a, b) => b.compras - a.compras || b.facturacion - a.facturacion)
      .slice(0, 20);

    const periodoLabel = periodStart != null ? `${formatFechaMs(periodStart)} – ${formatFechaMs(periodEnd)}` : 'Toda la historia';

    const base: Omit<RecurrenciaData, 'interpretacion'> = {
      periodoLabel,
      totalFacturasPeriodo,
      totalOcasionesPeriodo,
      totalFacturacion,
      facturasSinCliente,
      activos,
      recurrentes,
      unicos,
      tasaRecurrencia: activos > 0 ? (recurrentes / activos) * 100 : 0,
      tasaUnica: activos > 0 ? (unicos / activos) * 100 : 0,
      comprasPromedio: activos > 0 ? totalCompras / activos : 0,
      totalCompras,
      facturacionRecurrentes,
      pctFacturacionRecurrentes: totalFacturacion > 0 ? (facturacionRecurrentes / totalFacturacion) * 100 : 0,
      nuevos,
      facturacionNuevos,
      pctFacturacionNuevos: totalFacturacion > 0 ? (facturacionNuevos / totalFacturacion) * 100 : 0,
      nuevosAplica: recPeriod !== 'all',
      recuperados,
      recuperadosAplica: recPeriod !== 'all',
      intervaloPromedio,
      intervalosCount: intervalos.length,
      segmentos,
      topRecurrentes,
      altaFrecuencia,
    };

    recurrencia = { ...base, interpretacion: buildInterpretacion(base) };
  }

  function fechaToKey(s: string): string | null {
    if (!s) return null;
    if (s.includes('/')) {
      const p = s.split('/');
      if (p.length === 3) {
        const y = p[2], m = p[1].padStart(2, '0');
        return `${y}-${m}`;
      }
    }
    if (s.length >= 7 && s.includes('-')) {
      return s.slice(0, 7);
    }
    return null;
  }

  function computeMonthlyTable() {
    if (!facturas.length) { monthlyTable = []; return; }

    const agg = new Map<string, { total: number; count: number }>();
    for (const f of facturas) {
      const key = fechaToKey(f.fecha);
      if (!key) continue;
      const g = agg.get(key) || { total: 0, count: 0 };
      g.total += f.total || 0;
      g.count += 1;
      agg.set(key, g);
    }

    const sorted = Array.from(agg.entries()).sort((a, b) => b[0].localeCompare(a[0]));

    monthlyTable = sorted.map(([key, v], i) => {
      const [y, m] = key.split('-');
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      const label = `${monthName(d)} ${y.slice(2)}`;
      const avg = v.count > 0 ? v.total / v.count : 0;
      const prev = i < sorted.length - 1 ? sorted[i + 1][1].total : 0;
      const change = prev > 0 ? ((v.total - prev) / prev) * 100 : (v.total > 0 ? 100 : 0);
      return { label, sortKey: key, total: v.total, count: v.count, avg, prevTotal: prev, change };
    });
  }

  function computeForecast() {
    if (!facturas.length) return;

    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    forecastDiasTranscurridos = now.getDate();
    forecastDiasTotales = new Date(year, month + 1, 0).getDate();

    forecastVentasActuales = facturas
      .filter(f => fechaToKey(f.fecha) === monthKey)
      .reduce((s, f) => s + (f.total || 0), 0);

    forecastPromedioDiario = forecastDiasTranscurridos > 0
      ? forecastVentasActuales / forecastDiasTranscurridos
      : 0;

    forecastProyeccion = Math.round(forecastPromedioDiario * forecastDiasTotales);
  }

  let monthlyTableSum = $derived(monthlyTable.reduce((s, r) => s + r.total, 0));

  let canvasEl = $state<HTMLCanvasElement | undefined>(undefined);
  let chartInstance: Chart | null = null;

  function buildChart() {
    if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
    if (!canvasEl || chartData.length === 0) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    const isLine = viewType === 'Diario';

    const grad = ctx.createLinearGradient(0, 0, 0, 300);
    grad.addColorStop(0, '#4361ee');
    grad.addColorStop(1, isLine ? '#a0b4ff' : '#7c94f5');

    const dataset: any = {
      label: '',
      data: chartData.map(d => d.value),
    };
    if (isLine) {
      dataset.borderColor = '#4361ee';
      dataset.backgroundColor = grad;
      dataset.fill = true;
      dataset.tension = 0.3;
      dataset.pointRadius = 3;
      dataset.pointBackgroundColor = '#4361ee';
      dataset.pointBorderColor = '#fff';
      dataset.pointBorderWidth = 2;
      dataset.pointHoverRadius = 5;
    } else {
      dataset.backgroundColor = grad;
      dataset.borderRadius = 6;
      dataset.borderSkipped = false;
      dataset.maxBarThickness = 48;
    }

    chartInstance = new Chart(canvasEl, {
      type: isLine ? 'line' : 'bar',
      data: { labels: chartData.map(d => d.label), datasets: [dataset] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 800, easing: 'easeOutQuart' },
        layout: { padding: { bottom: 10, top: chartSections.length > 0 ? 36 : 10 } },
        plugins: {
          monthSection: { sections: chartSections },
          legend: { display: false },
          tooltip: {
            backgroundColor: '#2c3e50',
            padding: 10,
            cornerRadius: 8,
            titleFont: { size: 12, weight: 600 },
            bodyFont: { size: 12 },
            displayColors: false,
            callbacks: { label: (ctx: any) => '$' + ctx.parsed.y.toLocaleString('es-AR') }
          },
          // display:false equivale a `false` (desactiva el plugin) pero es tipado.
          datalabels: isLine ? { display: false } : {
            anchor: 'end',
            align: 'top',
            color: '#2c3e50',
            font: { size: 10, weight: 600 },
            formatter: (v: number) => { if (v <= 0) return ''; if (v >= 1000000) return '$' + (v / 1000000).toFixed(1) + 'M'; if (v >= 1000) return '$' + (v / 1000).toFixed(0) + 'k'; return '$' + v; }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: '#f0f1f5' },
            ticks: { color: '#999', font: { size: 11 }, callback: (val: any) => '$' + Number(val).toLocaleString('es-AR') }
          },
          x: {
            grid: { display: false },
            ticks: { color: '#666', font: { size: 11, weight: 600 }, maxRotation: 45, autoSkip: true, maxTicksLimit: isLine ? 15 : 30 }
          }
        }
      }
    });
  }

  $effect(() => { chartData; canvasEl; buildChart(); });

  function buildDemandaCharts() {
    if (demandaChart) { demandaChart.destroy(); demandaChart = null; }
    if (demandaTiposChart) { demandaTiposChart.destroy(); demandaTiposChart = null; }
    if (demandaProdChart) { demandaProdChart.destroy(); demandaProdChart = null; }
    if (!demandaData || demandaData.fcWeeks.length === 0) return;

    const hist = demandaHistVisible();
    const fc = demandaData.fcWeeks;
    const histN = hist.length;
    const labels = [...hist.map((w) => w.label), ...fc.map((w) => w.label)];
    const nulls = (n: number) => Array<null>(n).fill(null);
    const tooltipFmt = (prefix: string) => (ctx: any) => {
      if (ctx.parsed.y == null) return '';
      return `${prefix} ${Math.round(ctx.parsed.y).toLocaleString('es-AR')}`;
    };
    const escalas = {
      y: { beginAtZero: true, grid: { color: '#f0f1f5' }, ticks: { color: '#999', font: { size: 11 } } },
      x: { grid: { display: false }, ticks: { color: '#666', font: { size: 11 }, maxRotation: 45, autoSkip: true, maxTicksLimit: 20 } },
    };

    // ── Chart principal: pedidos (barras históricas + línea pronosticada con banda) ──
    if (demandaCanvas) {
      const grad = demandaCanvas.getContext('2d')?.createLinearGradient(0, 0, 0, 300);
      if (grad) { grad.addColorStop(0, '#4361ee'); grad.addColorStop(1, '#7c94f5'); }
      const ultimoHist = histN > 0 ? hist[histN - 1].pedidos : null;
      const datasets: any[] = [
        {
          type: 'bar', label: 'Pedidos', order: 2,
          data: [...hist.map((w) => w.pedidos), ...nulls(fc.length)],
          backgroundColor: grad ?? '#4361ee', borderRadius: 4, borderSkipped: false, maxBarThickness: 28,
        },
        {
          type: 'line', label: 'Pronóstico', order: 1,
          data: [...nulls(Math.max(0, histN - 1)), ...(histN > 0 ? [ultimoHist] : []), ...fc.map((w) => w.pedidos)],
          borderColor: '#e67e22', backgroundColor: 'transparent', tension: 0.3,
          borderDash: [6, 4], pointRadius: 3, pointBackgroundColor: '#e67e22',
          pointBorderColor: '#fff', pointBorderWidth: 2, pointHoverRadius: 5, spanGaps: false,
        },
        {
          type: 'line', label: 'Banda alta', order: 1,
          data: [...nulls(histN), ...fc.map((w) => w.pedidosHigh)],
          borderColor: 'transparent', backgroundColor: 'rgba(230,126,34,0.14)', pointRadius: 0, fill: '+1', spanGaps: false,
        },
        {
          type: 'line', label: 'Banda baja', order: 1,
          data: [...nulls(histN), ...fc.map((w) => w.pedidosLow)],
          borderColor: 'transparent', pointRadius: 0, fill: false, spanGaps: false,
        },
      ];
      demandaChart = new Chart(demandaCanvas, {
        type: 'bar',
        data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 700, easing: 'easeOutQuart' },
          layout: { padding: { top: 22 } },
          interaction: { mode: 'index', intersect: false },
          plugins: {
            demandaHoy: { index: Math.max(0, histN - 1) },
            legend: { display: true, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
            tooltip: {
              backgroundColor: '#2c3e50', padding: 10, cornerRadius: 8, displayColors: true,
              callbacks: { label: tooltipFmt('') },
            },
            datalabels: { display: false },
          },
          scales: escalas as any,
        },
      });
    }

    // ── Chart por tipo: unidades/semana (histórico sólido + pronóstico punteado) ──
    if (demandaTiposCanvas && histN > 0) {
      const datasets: any[] = [];
      for (const t of TIPOS_PEDIDO) {
        const color = DEMANDA_TIPO_COLORES[t.key];
        const ultimo = hist[histN - 1].porTipo[t.key];
        datasets.push({
          type: 'line', label: t.label, order: 2,
          data: [...hist.map((w) => w.porTipo[t.key]), ...nulls(fc.length)],
          borderColor: color, backgroundColor: 'transparent', tension: 0.3,
          pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false,
        });
        datasets.push({
          type: 'line', label: `${t.label} (proy.)`, order: 1,
          data: [...nulls(Math.max(0, histN - 1)), ultimo, ...fc.map((w) => w.porTipo[t.key])],
          borderColor: color, backgroundColor: 'transparent', tension: 0.3,
          borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false,
        });
      }
      demandaTiposChart = new Chart(demandaTiposCanvas, {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 700, easing: 'easeOutQuart' },
          layout: { padding: { top: 22 } },
          interaction: { mode: 'index', intersect: false },
          plugins: {
            demandaHoy: { index: Math.max(0, histN - 1) },
            legend: { display: true, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
            tooltip: {
              backgroundColor: '#2c3e50', padding: 10, cornerRadius: 8,
              callbacks: { label: tooltipFmt('') },
            },
            datalabels: { display: false },
          },
          scales: escalas as any,
        },
      });
    }

    // ── Chart por producto exacto: top 10 por unidades pronosticadas ──
    if (demandaProdCanvas && histN > 0) {
      const topProds = demandaData.productos.slice(0, 10);
      if (topProds.length > 0) {
        const offset = demandaData.histWeeks.length - histN;
        const datasets: any[] = [];
        topProds.forEach((p, i) => {
          const color = DEMANDA_PROD_COLORES[i % DEMANDA_PROD_COLORES.length];
          const histP = p.hist.slice(offset);
          const ultimo = histP.length ? histP[histP.length - 1] : 0;
          datasets.push({
            type: 'line', label: p.producto, order: 2,
            data: [...histP, ...nulls(fc.length)],
            borderColor: color, backgroundColor: 'transparent', tension: 0.3,
            pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false,
          });
          datasets.push({
            type: 'line', label: `${p.producto} (proy.)`, order: 1,
            data: [...nulls(Math.max(0, histN - 1)), ultimo, ...p.fc],
            borderColor: color, backgroundColor: 'transparent', tension: 0.3,
            borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, spanGaps: false,
          });
        });
        demandaProdChart = new Chart(demandaProdCanvas, {
          type: 'line',
          data: { labels, datasets },
          options: {
            responsive: true, maintainAspectRatio: false,
            animation: { duration: 700, easing: 'easeOutQuart' },
            layout: { padding: { top: 22 } },
            interaction: { mode: 'index', intersect: false },
            plugins: {
              demandaHoy: { index: Math.max(0, histN - 1) },
              legend: { display: true, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
              tooltip: {
                backgroundColor: '#2c3e50', padding: 10, cornerRadius: 8,
                callbacks: { label: tooltipFmt('') },
              },
              datalabels: { display: false },
            },
            scales: escalas as any,
          },
        });
      }
    }
  }

  $effect(() => {
    if (activeTab !== 'demanda' || !demandaData) return;
    demandaVentana;
    void tick().then(() => buildDemandaCharts());
  });

  function buildCicloCharts() {
    if (cicloChart) { cicloChart.destroy(); cicloChart = null; }
    if (cicloSegChart) { cicloSegChart.destroy(); cicloSegChart = null; }
    if (cicloEvoChart) { cicloEvoChart.destroy(); cicloEvoChart = null; }
    const data = cicloData;
    if (!data) return;
    const tooltipBase = {
      backgroundColor: '#2c3e50', padding: 10, cornerRadius: 8,
      titleFont: { size: 12, weight: 600 }, bodyFont: { size: 12 },
    };
    const escalas = {
      y: { beginAtZero: true, grid: { color: '#f0f1f5' }, ticks: { color: '#999', font: { size: 11 } } },
      x: { grid: { display: false }, ticks: { color: '#666', font: { size: 11 }, maxRotation: 45, autoSkip: true, maxTicksLimit: 20 } },
    };

    if (cicloCanvas) {
      const grad = cicloCanvas.getContext('2d')?.createLinearGradient(0, 0, 0, 300);
      if (grad) { grad.addColorStop(0, '#4361ee'); grad.addColorStop(1, '#7c94f5'); }
      cicloChart = new Chart(cicloCanvas, {
        type: 'bar',
        data: {
          labels: data.buckets.map((b) => b.label),
          datasets: [{
            label: 'Intervalos', data: data.buckets.map((b) => b.n),
            backgroundColor: grad ?? '#4361ee', borderRadius: 6, borderSkipped: false, maxBarThickness: 56,
          }],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 700, easing: 'easeOutQuart' },
          layout: { padding: { top: 22 } },
          plugins: {
            legend: { display: false },
            tooltip: { ...tooltipBase, displayColors: false, callbacks: { label: (ctx: any) => { const b = data.buckets[ctx.dataIndex]; return b ? `${b.n} intervalos (${b.pct.toFixed(1)}%)` : ''; } } },
            datalabels: {
              anchor: 'end', align: 'top',
              formatter: (v: number, ctx: any) => { const b = data.buckets[ctx.dataIndex]; return b && b.n > 0 ? `${b.n}` : ''; },
              color: '#2c3e50', font: { size: 11, weight: 600 },
            },
          },
          scales: escalas as any,
        },
      });
    }

    if (cicloSegCanvas) {
      cicloSegChart = new Chart(cicloSegCanvas, {
        type: 'doughnut',
        data: {
          labels: data.segmentos.map((s) => s.label),
          datasets: [{
            data: data.segmentos.map((s) => s.clientes),
            backgroundColor: CICLO_SEG_COLORES,
            borderColor: '#fff', borderWidth: 2,
          }],
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '55%',
          animation: { duration: 700, easing: 'easeOutQuart' },
          plugins: {
            legend: { display: true, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
            tooltip: { ...tooltipBase, callbacks: { label: (ctx: any) => { const s = data.segmentos[ctx.dataIndex]; return s ? `${s.clientes} clientes (${s.pct.toFixed(1)}%)` : ''; } } },
            datalabels: { display: false },
          },
        },
      });
    }

    if (cicloEvoCanvas && data.evolucion.length > 0) {
      const gradEvo = cicloEvoCanvas.getContext('2d')?.createLinearGradient(0, 0, 0, 300);
      if (gradEvo) { gradEvo.addColorStop(0, 'rgba(67,97,238,0.35)'); gradEvo.addColorStop(1, 'rgba(67,97,238,0.02)'); }
      cicloEvoChart = new Chart(cicloEvoCanvas, {
        type: 'line',
        data: {
          labels: data.evolucion.map((e) => e.label),
          datasets: [{
            label: 'Intervalo típico (mediana, días)', data: data.evolucion.map((e) => e.mediana),
            borderColor: '#4361ee', backgroundColor: gradEvo ?? 'transparent', fill: true, tension: 0.3,
            pointRadius: 3, pointBackgroundColor: '#4361ee', pointBorderColor: '#fff', pointBorderWidth: 2, pointHoverRadius: 5,
          }],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 700, easing: 'easeOutQuart' },
          plugins: {
            legend: { display: false },
            tooltip: { ...tooltipBase, displayColors: false, callbacks: { label: (ctx: any) => { const e = data.evolucion[ctx.dataIndex]; return e ? `${Math.round(e.mediana)} días típicos · ${e.n} intervalos` : ''; } } },
            datalabels: { display: false },
          },
          scales: escalas as any,
        },
      });
    }
  }

  $effect(() => {
    if (activeTab !== 'ciclo') return;
    cicloData;
    void tick().then(() => buildCicloCharts());
  });

  $effect(() => {
    facturasRec;
    recPeriod;
    recCountMode;
    computeRecurrencia();
  });

  onDestroy(() => {
    if (chartInstance) chartInstance.destroy();
    if (demandaChart) demandaChart.destroy();
    if (demandaTiposChart) demandaTiposChart.destroy();
    if (demandaProdChart) demandaProdChart.destroy();
    if (cicloChart) cicloChart.destroy();
    if (cicloSegChart) cicloSegChart.destroy();
    if (cicloEvoChart) cicloEvoChart.destroy();
  });

  onMount(() => {
    const d = getDefaultDates();
    startDate = d.start;
    endDate = d.end;
    loadData();
  });
</script>

<div class="estadisticas">
  {#if activeTab !== 'formas-pago' && activeTab !== 'demanda' && activeTab !== 'ciclo'}
  <div class="est-toolbar">
    <div class="preset-row">
      <button class="preset-btn" onclick={() => setPreset('7days')} class:preset-active={rangeDays === 7}>7d</button>
      <button class="preset-btn" onclick={() => setPreset('month')} class:preset-active={rangeDays >= 28 && rangeDays <= 31}>Mes</button>
      <button class="preset-btn" onclick={() => setPreset('3months')} class:preset-active={rangeDays >= 85 && rangeDays <= 95}>3 meses</button>
      <button class="preset-btn" onclick={() => setPreset('year')} class:preset-active={rangeDays >= 360}>Año</button>
    </div>
    <div class="filter-group">
      <input type="date" bind:value={startDate} aria-label="Desde" />
    </div>
    <div class="filter-group">
      <input type="date" bind:value={endDate} aria-label="Hasta" />
    </div>
    <div class="filter-group">
      <select bind:value={viewType}>
        <option value="Diario">Diario</option>
        <option value="Semanal">Semanal</option>
        <option value="Mensual">Mensual</option>
        <option value="Anual">Anual</option>
      </select>
    </div>
    <button class="btn btn-sm btn-primary" onclick={applyFilters}>Aplicar</button>
    {#if rangeDays > 0}
      <span class="range-info">{rangeDays}d &middot; {chartData.length}b</span>
    {/if}
    <button class="btn btn-sm btn-icon" onclick={loadData} disabled={loading} title="Refrescar">
      {loading ? '⏳' : '🔄'}
    </button>
  </div>
  {/if}

  <div class="est-tabs" role="tablist" aria-label="Secciones de estadísticas">
    <button role="tab" aria-selected={activeTab === 'ventas'} class="est-tab" class:active={activeTab === 'ventas'} onclick={() => switchTab('ventas')}>📊 Ventas</button>
    <button role="tab" aria-selected={activeTab === 'entregas'} class="est-tab" class:active={activeTab === 'entregas'} onclick={() => switchTab('entregas')}>🚚 Tiempos de entrega</button>
    <button role="tab" aria-selected={activeTab === 'formas-pago'} class="est-tab" class:active={activeTab === 'formas-pago'} onclick={() => switchTab('formas-pago')}>💳 Formas de pago</button>
    <button role="tab" aria-selected={activeTab === 'demanda'} class="est-tab" class:active={activeTab === 'demanda'} onclick={() => switchTab('demanda')}>📈 Curva de demanda</button>
    <button role="tab" aria-selected={activeTab === 'ciclo'} class="est-tab" class:active={activeTab === 'ciclo'} onclick={() => switchTab('ciclo')}>🔁 Ciclo de compra</button>
    {#if rangeDays > 0 && activeTab !== 'formas-pago' && activeTab !== 'demanda' && activeTab !== 'ciclo'}
      <span class="range-info">{rangeDays}d · cohorte por entrega real</span>
    {/if}
  </div>

  {#if activeTab === 'ventas'}
  <div class="est-kpis">
    {#if kpis.length > 0}
      <div class="kpi-card">
        <span class="kpi-label">Ventas brutas</span>
        <span class="kpi-value">{kpis[0].value}</span>
        <span class="kpi-sub">Global: {formatCurrency(globalVentasTotal)} &middot; Tabla: {formatCurrency(monthlyTableSum)}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Cantidad de ventas</span>
        <span class="kpi-value">{kpis[1].value}</span>
        <span class="kpi-sub">Global: {globalCantidad}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Ticket promedio</span>
        <span class="kpi-value">{kpis[2].value}</span>
        <span class="kpi-sub">Global: {formatCurrency(globalTicketProm)}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Unidades vendidas</span>
        <span class="kpi-value">{kpis[3].value}</span>
        <span class="kpi-sub">Global: {globalUnidadesTotal}</span>
      </div>
    {/if}
    <div class="kpi-card">
      <span class="kpi-label">Clientes</span>
      <span class="kpi-value">{totalClientes}</span>
      <span class="kpi-sub">Activos en período: {clientesActivos}</span>
    </div>
    <div class="kpi-card kpi-card-forecast">
      <span class="kpi-label">Pronóstico del mes</span>
      <span class="kpi-value">{formatCurrency(forecastProyeccion)}</span>
      <span class="kpi-sub">
        Prom. diario: {formatCurrency(forecastPromedioDiario)}
        &middot; Día {forecastDiasTranscurridos}/{forecastDiasTotales}
      </span>
    </div>
  </div>

  <div class="est-meta">
    <div class="meta-left">
      <div class="meta-header">
        <span class="meta-title">Meta mensual: {fullMonthName(new Date())}</span>
        {#if metaEditable}
          <div class="meta-edit-group">
            <span class="meta-currency">$</span>
            <input
              type="number"
              class="meta-input"
              bind:value={metaInputValue}
              placeholder="Ingresar meta..."
              onkeydown={(e: KeyboardEvent) => { if (e.key === 'Enter') saveMeta(); if (e.key === 'Escape') { metaEditable = false; metaInputValue = metaMensual > 0 ? String(metaMensual) : ''; } }}
            />
            <button class="meta-btn meta-btn-save" onclick={saveMeta}>✓</button>
            <button class="meta-btn meta-btn-cancel" onclick={() => { metaEditable = false; metaInputValue = metaMensual > 0 ? String(metaMensual) : ''; }}>✕</button>
          </div>
        {:else}
          <div class="meta-display-group">
            <span class="meta-amount">{formatCurrency(metaMensual > 0 ? metaMensual : (forecastProyeccion > 0 ? Math.round(forecastProyeccion * 1.1) : 0))}</span>
            <button class="meta-btn meta-btn-edit" onclick={startEditMeta} title="Editar meta">✏️</button>
          </div>
        {/if}
      </div>
      {#if metaMensual > 0}
        <div class="meta-progress-wrap">
          <div class="meta-progress-bar">
            <div class="meta-progress-fill" style="width: {metaPorcentaje}%"></div>
          </div>
          <span class="meta-progress-text">{metaPorcentaje.toFixed(1)}%</span>
        </div>
        <div class="meta-stats">
          <span>Ventas actuales: <strong>{formatCurrency(forecastVentasActuales)}</strong></span>
          <span>Faltante: <strong class="meta-restante">{formatCurrency(metaRestante)}</strong></span>
        </div>
      {/if}
    </div>
    <div class="meta-right">
      <span class="meta-helper-text">
        {metaMensual === 0
          ? 'Definí una meta para hacer seguimiento mensual.'
          : metaPorcentaje >= 100
            ? '¡Meta alcanzada!'
            : `Te faltan ${formatCurrency(metaRestante)} para llegar a la meta.`}
      </span>
    </div>
  </div>

  <div class="est-body">
    <div class="est-main">
      <div class="est-chart-container">
        <h3>{chartTitle}</h3>
        {#if chartData.length === 0}
          <div class="chart-empty">Sin datos para el período</div>
        {:else}
          <div class="chart-wrap">
            <canvas bind:this={canvasEl}></canvas>
          </div>
        {/if}
      </div>

      <div class="est-monthly">
        <h3>Análisis mensual</h3>
        {#if monthlyTable.length === 0}
          <div class="chart-empty">Sin datos</div>
        {:else}
          <div class="est-table-wrap monthly-wrap">
            <table class="est-table">
              <thead>
                <tr>
                  <th>Mes</th>
                  <th class="td-r">Ventas</th>
                  <th class="td-r"># Ventas</th>
                  <th class="td-r">Ticket prom.</th>
                  <th class="td-r">Δ vs anterior</th>
                </tr>
              </thead>
              <tbody>
                {#each monthlyTable as row}
                  <tr>
                    <td class="monthly-month">{row.label}</td>
                    <td class="td-r">{formatCurrency(row.total)}</td>
                    <td class="td-r">{row.count}</td>
                    <td class="td-r">{formatCurrency(row.avg)}</td>
                    <td class="td-r" style="color: {row.change > 0 ? '#27ae60' : row.change < 0 ? '#e74c3c' : '#888'}">
                      {row.change > 0 ? '+' : ''}{row.change.toFixed(1)}%
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>

      <div class="est-tables-row">
        <div class="est-table-section">
          <h3>Top Clientes</h3>
          <div class="est-table-wrap">
            <table class="est-table">
              <thead>
                <tr><th>Cliente</th><th class="td-r">Total</th><th class="td-r">Unid.</th></tr>
              </thead>
              <tbody>
                {#each topClientes.slice(0, 10) as c}
                  <tr>
                    <td>{c.cliente}</td>
                    <td class="td-r">{formatCurrency(c.total)}</td>
                    <td class="td-r">{c.unidades}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
        <div class="est-table-section">
          <h3>Top Productos</h3>
          <div class="est-table-wrap">
            <table class="est-table">
              <thead>
                <tr><th>Producto</th><th class="td-r">Total</th><th class="td-r">Unid.</th></tr>
              </thead>
              <tbody>
                {#each topProductos.slice(0, 10) as p}
                  <tr>
                    <td>{p.producto}</td>
                    <td class="td-r">{formatCurrency(p.total)}</td>
                    <td class="td-r">{p.unidades}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="est-recurrencia">
        <div class="rec-head">
          <h3>Recurrencia de clientes</h3>
          <div class="rec-controls">
            <div class="rec-seg" role="group" aria-label="Período de análisis">
              <button class:active={recPeriod === '6m'} onclick={() => recPeriod = '6m'}>6m</button>
              <button class:active={recPeriod === '12m'} onclick={() => recPeriod = '12m'}>12m</button>
              <button class:active={recPeriod === '24m'} onclick={() => recPeriod = '24m'}>24m</button>
              <button class:active={recPeriod === 'all'} onclick={() => recPeriod = 'all'}>Toda</button>
            </div>
            <div class="rec-seg" role="group" aria-label="Modo de conteo">
              <button class:active={recCountMode === 'ocasiones'} onclick={() => recCountMode = 'ocasiones'} title="Cuenta días únicos de compra">Ocasiones</button>
              <button class:active={recCountMode === 'facturas'} onclick={() => recCountMode = 'facturas'} title="Cuenta cada factura">Facturas</button>
            </div>
          </div>
        </div>

        <div class="rec-periodo">
          Período analizado: <strong>{recurrencia.periodoLabel}</strong>
          &middot; {recurrencia.totalFacturasPeriodo} facturas
          &middot; {recurrencia.totalOcasionesPeriodo} ocasiones de compra
          {#if recurrencia.facturasSinCliente > 0}
            &middot; <span class="rec-warn">{recurrencia.facturasSinCliente} facturas sin cliente identificado (omitidas)</span>
          {/if}
        </div>

        <div class="rec-kpis">
          <div class="rec-kpi">
            <span class="rec-kpi-label">Clientes activos</span>
            <span class="rec-kpi-value">{recurrencia.activos}</span>
            <span class="rec-kpi-sub">únicos con ≥1 compra</span>
          </div>
          <div class="rec-kpi">
            <span class="rec-kpi-label">Clientes recurrentes</span>
            <span class="rec-kpi-value">{recurrencia.recurrentes}</span>
            <span class="rec-kpi-sub">≥2 compras</span>
          </div>
          <div class="rec-kpi">
            <span class="rec-kpi-label">Tasa de recurrencia</span>
            <span class="rec-kpi-value">{recurrencia.tasaRecurrencia.toFixed(1)}%</span>
            <span class="rec-kpi-sub">{recurrencia.recurrentes} / {recurrencia.activos}</span>
          </div>
          <div class="rec-kpi">
            <span class="rec-kpi-label">Compras prom. / cliente</span>
            <span class="rec-kpi-value">{recurrencia.comprasPromedio.toFixed(2)}</span>
            <span class="rec-kpi-sub">{recurrencia.totalCompras} / {recurrencia.activos}</span>
          </div>
          <div class="rec-kpi">
            <span class="rec-kpi-label">% facturación recurrentes</span>
            <span class="rec-kpi-value">{recurrencia.pctFacturacionRecurrentes.toFixed(1)}%</span>
            <span class="rec-kpi-sub">{formatCurrency(recurrencia.facturacionRecurrentes)} de {formatCurrency(recurrencia.totalFacturacion)}</span>
          </div>
        </div>

        <div class="rec-grid">
          <div class="rec-block">
            <h4>Distribución por cantidad de compras</h4>
            <table class="est-table">
              <thead><tr><th>Segmento</th><th class="td-r">Clientes</th><th class="td-r">% de activos</th></tr></thead>
              <tbody>
                {#each recurrencia.segmentos as s}
                  <tr>
                    <td>{s.label}</td>
                    <td class="td-r">{s.clientes}</td>
                    <td class="td-r">{s.pct.toFixed(1)}%</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          <div class="rec-block">
            <h4>Nuevos vs recurrentes</h4>
            <table class="est-table">
              <tbody>
                <tr><td>Clientes nuevos</td><td class="td-r">{recurrencia.nuevosAplica ? recurrencia.nuevos : '—'}</td></tr>
                <tr><td>Facturación de nuevos</td><td class="td-r">{recurrencia.nuevosAplica ? formatCurrency(recurrencia.facturacionNuevos) : '—'}</td></tr>
                <tr><td>% de facturación</td><td class="td-r">{recurrencia.nuevosAplica ? recurrencia.pctFacturacionNuevos.toFixed(1) + '%' : '—'}</td></tr>
                <tr><td>Clientes recuperados</td><td class="td-r">{recurrencia.recuperadosAplica ? recurrencia.recuperados : '—'}</td></tr>
              </tbody>
            </table>
            {#if !recurrencia.nuevosAplica}
              <p class="rec-note">Con "Toda la historia" no hay historia previa fuera del período: nuevos y recuperados no aplican.</p>
            {/if}
          </div>

          <div class="rec-block">
            <h4>Intervalo promedio entre compras</h4>
            <div class="rec-big">{recurrencia.intervaloPromedio != null ? recurrencia.intervaloPromedio.toFixed(1) + ' días' : '—'}</div>
            <p class="rec-note">Promedio de {recurrencia.intervalosCount} intervalos consecutivos (clientes con ≥2 compras en el período).</p>
          </div>

          <div class="rec-block">
            <h4>Facturación de clientes recurrentes</h4>
            <div class="rec-big">{formatCurrency(recurrencia.facturacionRecurrentes)}</div>
            <p class="rec-note">{recurrencia.pctFacturacionRecurrentes.toFixed(1)}% de {formatCurrency(recurrencia.totalFacturacion)} facturado en el período.</p>
          </div>
        </div>

        <div class="rec-block">
          <h4>Top 10 clientes recurrentes</h4>
          {#if recurrencia.topRecurrentes.length === 0}
            <div class="chart-empty">Sin clientes con 2 o más compras en el período</div>
          {:else}
            <div class="est-table-wrap">
              <table class="est-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th class="td-r">Compras</th>
                    <th class="td-r">Facturación</th>
                    <th class="td-r">Ticket prom.</th>
                    <th class="td-r">Primera compra</th>
                    <th class="td-r">Última compra</th>
                    <th class="td-r">Días prom.</th>
                  </tr>
                </thead>
                <tbody>
                  {#each recurrencia.topRecurrentes as r}
                    <tr>
                      <td>{r.cliente}</td>
                      <td class="td-r">{r.compras}</td>
                      <td class="td-r">{formatCurrency(r.facturacion)}</td>
                      <td class="td-r">{formatCurrency(r.ticketProm)}</td>
                      <td class="td-r">{formatFechaMs(r.primera)}</td>
                      <td class="td-r">{formatFechaMs(r.ultima)}</td>
                      <td class="td-r">{r.diasProm != null ? r.diasProm.toFixed(1) : '—'}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>

        <div class="rec-block">
          <h4>Clientes de alta frecuencia (≥6 compras en 12 meses)</h4>
          {#if recurrencia.altaFrecuencia.length === 0}
            <div class="chart-empty">Sin clientes con 6 o más compras en los últimos 12 meses</div>
          {:else}
            <div class="est-table-wrap">
              <table class="est-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th class="td-r">Compras</th>
                    <th class="td-r">Facturación</th>
                    <th class="td-r">Última compra</th>
                    <th class="td-r">Días prom.</th>
                  </tr>
                </thead>
                <tbody>
                  {#each recurrencia.altaFrecuencia as r}
                    <tr>
                      <td>{r.cliente}</td>
                      <td class="td-r">{r.compras}</td>
                      <td class="td-r">{formatCurrency(r.facturacion)}</td>
                      <td class="td-r">{formatFechaMs(r.ultima)}</td>
                      <td class="td-r">{r.diasProm != null ? r.diasProm.toFixed(1) : '—'}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>

        <div class="rec-interpretacion">
          <strong>Interpretación:</strong> {recurrencia.interpretacion}
        </div>
      </div>
    </div>
  </div>
  {:else if activeTab === 'entregas'}
  <!-- ── TAB ENTREGAS: reemplaza la pantalla ── -->
  <div class="ent-kpis">
    <div class="kpi-card kpi-main" title="Suma de todas las demoras dividida por la cantidad de entregas">
      <span class="kpi-label">Promedio de entrega</span>
      <span class="kpi-value">{entregasKpi.prom != null ? entregasKpi.prom.toFixed(1) + ' d' : '—'}</span>
      <span class="kpi-sub">{entregasKpi.n} entregadas · media aritmética</span>
    </div>
    <div class="kpi-card" title="Si ordenás todas las demoras de menor a mayor, es el valor del medio: la mitad de los pedidos se entregó en menos tiempo que este">
      <span class="kpi-label">Pedido típico (mediana)</span>
      <span class="kpi-value">{entregasKpi.med != null ? entregasKpi.med.toFixed(1) + ' d' : '—'}</span>
      <span class="kpi-sub">la mitad tardó menos que esto</span>
    </div>
    <div class="kpi-card" title="Solo 1 de cada 10 pedidos tarda más que este valor">
      <span class="kpi-label">Peor 10% (más de)</span>
      <span class="kpi-value">{entregasKpi.p90 != null ? entregasKpi.p90.toFixed(0) + ' d' : '—'}</span>
      <span class="kpi-sub">9 de cada 10 se entregan antes</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Entregadas ≤ 7 días</span>
      <span class="kpi-value">{entregasKpi.pctLe7.toFixed(1)}%</span>
      <span class="kpi-sub">{entregasKpi.le7} de {entregasKpi.n} · ≤15d: {entregasKpi.le15}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Lentas &gt; 30 días</span>
      <span class="kpi-value">{entregasKpi.gt30}</span>
      <span class="kpi-sub">Pendientes: {entregasKpi.pendientes} · Inválidas: {entregasKpi.invalidas}</span>
    </div>
  </div>
  <p class="rec-note">Cómo leerlo: <strong>Promedio</strong> = media de todas las demoras (es la cifra de referencia). <strong>Pedido típico</strong> = la mitad de los pedidos se entregó en menos tiempo que ese valor (no lo mueven los casos extremos). <strong>Peor 10%</strong> = solo 1 de cada 10 pedidos tarda más que eso.</p>

  {#if entregasLoading}
    <div class="chart-empty">Cargando tiempos de entrega…</div>
  {:else if entregasError && !entregasLoaded}
    <div class="chart-empty">⚠️ {entregasError} <button class="btn btn-sm btn-primary" onclick={() => loadEntregas(true)}>Reintentar</button></div>
  {:else if !entregasLoaded}
    <div class="chart-empty">Cargando…</div>
  {:else}
  {#if entregasTruncada}
    <p class="rec-note">⚠️ Se alcanzó el tope de {ENTREGAS_LIMIT} facturas: el anual puede estar incompleto. Achicá el rango de fechas.</p>
  {/if}
  <div class="ent-grid">
    <div class="est-monthly">
      <h3>Distribución de demoras</h3>
      {#if entregasBuckets.length === 0 || entregasKpi.n === 0}
        <div class="chart-empty">Sin entregas en el período</div>
      {:else}
        <div class="bucket-list">
          {#each entregasBuckets as b}
            <div class="bucket-row">
              <span class="bucket-label">{b.label}</span>
              <div class="bucket-bar"><div class="bucket-fill" style="width: {b.pct}%"></div></div>
              <span class="bucket-n">{b.n} · {b.pct.toFixed(1)}%</span>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <div class="est-monthly">
      <h3>Promedio mensual (por fecha de entrega)</h3>
      {#if entregasMensual.length === 0}
        <div class="chart-empty">Sin datos</div>
      {:else}
        <div class="est-table-wrap">
          <table class="est-table">
            <thead><tr><th>Mes</th><th class="td-r">Entregadas</th><th class="td-r" title="Media aritmética del mes">Promedio</th><th class="td-r" title="La mitad de los pedidos del mes se entregó en menos tiempo que este valor">Típico</th></tr></thead>
            <tbody>
              {#each entregasMensual as m}
                <tr>
                  <td class="monthly-month">{m.label}</td>
                  <td class="td-r">{m.n}</td>
                  <td class="td-r">{m.prom != null ? m.prom.toFixed(1) + ' d' : '—'}</td>
                  <td class="td-r">{m.med != null ? m.med.toFixed(1) + ' d' : '—'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  </div>

  <div class="est-monthly">
    <div class="rec-head">
      <h3>Promedio por tipo de pedido</h3>
    </div>
    <p class="rec-note">Cada item se clasifica por su variante (lienzo/lona/doble/sin tela…) y si no hay variante por palabras clave (rollo, pintura, bastidor). Una factura mixta suma su demora a cada tipo presente; <strong>Solo</strong> = facturas exclusivas de ese tipo. ▸ en <strong>cada tipo despliega sus subgrupos sin medidas (ej. Lienzo Profesional, Doble 4cm). En <strong>Ajuste</strong> podés mover un subgrupo a otro grupo o quitarlo del cálculo (↩ vuelve al automático); los cambios se guardan en esta máquina.</p>
    {#if entregasTipos.every(t => t.facturas === 0)}
      <div class="chart-empty">Sin entregas en el período</div>
    {:else}
      <div class="est-table-wrap">
        <table class="est-table">
          <thead><tr><th>Tipo</th><th class="td-r">Facturas</th><th class="td-r" title="Facturas que traen solo este tipo">Solo</th><th class="td-r">Unid.</th><th class="td-r" title="Media aritmética: la cifra de referencia">Promedio</th><th class="td-r" title="La mitad de los pedidos de este tipo se entregó en menos tiempo">Típico</th><th class="td-r" title="Solo 1 de cada 10 pedidos de este tipo tarda más que esto">Peor 10%</th><th>Ajuste</th></tr></thead>
          <tbody>
            {#each entregasTipos as t}
              <tr>
                <td title={t.hint}>
                  {#if t.detalle.length > 0}
                    <button class="mini-toggle" onclick={() => tiposExpand[t.key] = !tiposExpand[t.key]} title="Ver subgrupos">{tiposExpand[t.key] ? '▾' : '▸'}</button>
                  {/if}
                  {t.label}
                </td>
                <td class="td-r">{t.facturas}</td>
                <td class="td-r">{t.solo}</td>
                <td class="td-r">{t.unidades}</td>
                <td class="td-r"><strong>{t.prom != null ? t.prom.toFixed(1) + ' d' : '—'}</strong></td>
                <td class="td-r">{t.med != null ? t.med.toFixed(1) + ' d' : '—'}</td>
                <td class="td-r">{t.p90 != null ? t.p90.toFixed(0) + ' d' : '—'}</td>
                <td></td>
              </tr>
              {#if tiposExpand[t.key] && t.detalle.length > 0}
                {#each t.detalle as d}
                  <tr class="tipo-detalle-row">
                    <td class="tipo-sub">↳ {d.display}{#if d.manual} <span class="man-tag">manual</span>{/if}{#if d.quitado} <span class="man-tag quit">quitado</span>{/if}</td>
                    <td class="td-r">{d.facturas}</td>
                    <td class="td-r"></td>
                    <td class="td-r">{d.unidades}</td>
                    <td class="td-r">{d.prom != null ? d.prom.toFixed(1) + ' d' : '—'}</td>
                    <td class="td-r">{d.med != null ? d.med.toFixed(1) + ' d' : '—'}</td>
                    <td class="td-r"></td>
                    <td>
                      <div class="ajuste-ctl">
                        <select class="mini-sel" value={tiposOverrides[d.key] ?? d.auto} onchange={(e) => moverSubgrupo(d.key, e.currentTarget.value, d.auto)} title="Mover subgrupo a otro grupo">
                          {#each TIPOS_PEDIDO as opt}
                            <option value={opt.key}>{opt.label}</option>
                          {/each}
                          <option value="__quitar">Quitar del cálculo</option>
                        </select>
                        {#if (tiposOverrides[d.key] ?? null) !== null}
                          <button class="mini-toggle" onclick={() => revertirSubgrupo(d.key)} title="Volver a clasificación automática">↩</button>
                        {/if}
                      </div>
                    </td>
                  </tr>
                {/each}
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>

  <div class="est-monthly">
    <div class="rec-head">
      <h3>Promedio por producto (hereda demora de su factura)</h3>
      <div class="rec-controls">
        <label class="mini-label">Mín. facturas <input type="number" min="1" max="20" bind:value={entregasMinN} oninput={onMinNInput} onchange={() => buildEntregasView()} class="mini-input" /></label>
        <div class="rec-seg" role="group" aria-label="Orden">
          <button class:active={entregasSort === 'prom'} onclick={() => setEntregasSort('prom')}>Más lentos</button>
          <button class:active={entregasSort === 'facturas'} onclick={() => setEntregasSort('facturas')}>Más vendidos</button>
        </div>
        <button class="btn btn-sm btn-icon" onclick={() => loadEntregas(true)} title="Recargar entregas">🔄</button>
      </div>
    </div>
    <p class="rec-note">Origen = <code>created_at</code> (o <code>fecha</code> si falta) → entrega = <code>entregado_at</code> (UTC→AR, truncado a día). Se excluyen pendientes, negativos y &gt;365d. <strong>Promedio</strong> ordena la tabla por defecto; <strong>Típico</strong> = mediana (mitad por debajo); <strong>Peor 10%</strong> = solo 1 de cada 10 tarda más.</p>
    {#if entregasProductos.length === 0}
      <div class="chart-empty">Sin productos con ≥{entregasMinN} facturas entregadas en el período</div>
    {:else}
      <div class="est-table-wrap">
        <table class="est-table">
          <thead><tr><th>Producto</th><th class="td-r">Facturas</th><th class="td-r">Unid.</th><th class="td-r" title="Media aritmética: la cifra de referencia">Promedio</th><th class="td-r" title="La mitad de los pedidos de este producto se entregó en menos tiempo">Típico</th><th class="td-r" title="Solo 1 de cada 10 pedidos de este producto tarda más que esto">Peor 10%</th></tr></thead>
          <tbody>
            {#each entregasProductos as p}
              <tr>
                <td>{p.display}</td>
                <td class="td-r">{p.facturas}</td>
                <td class="td-r">{p.unidades}</td>
                <td class="td-r"><strong>{p.prom.toFixed(1)} d</strong></td>
                <td class="td-r">{p.med != null ? p.med.toFixed(1) + ' d' : '—'}</td>
                <td class="td-r">{p.p90 != null ? p.p90.toFixed(0) + ' d' : '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>

  <div class="est-monthly">
    <h3>Detalle por factura ({entregasRows.length})</h3>
    {#if entregasRows.length === 0}
      <div class="chart-empty">Sin entregas en el período</div>
    {:else}
      <div class="est-table-wrap ent-detalle">
        <table class="est-table">
          <thead><tr><th>Factura</th><th>Cliente</th><th class="td-r">Creada</th><th class="td-r">Entregada</th><th class="td-r">Demora</th></tr></thead>
          <tbody>
            {#each entregasRows.slice(0, 200) as r}
              <tr>
                <td>{r.numero}</td>
                <td>{r.cliente}</td>
                <td class="td-r">{r.fecha}</td>
                <td class="td-r">{r.entregado}</td>
                <td class="td-r">{r.valida && r.dias !== null ? r.dias + ' d' : '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
        {#if entregasRows.length > 200}
          <p class="rec-note">Mostrando 200 de {entregasRows.length} (las más lentas primero).</p>
        {/if}
      </div>
    {/if}
  </div>
  {/if}
  {:else if activeTab === 'demanda'}
  <!-- ── TAB CURVA DE DEMANDA ── -->
  <div class="fp-toolbar">
    <div class="rec-seg" role="group" aria-label="Ventana histórica">
      <button class:active={demandaVentana === '6m'} onclick={() => (demandaVentana = '6m')}>6 meses</button>
      <button class:active={demandaVentana === '12m'} onclick={() => (demandaVentana = '12m')}>12 meses</button>
      <button class:active={demandaVentana === '24m'} onclick={() => (demandaVentana = '24m')}>24 meses</button>
      <button class:active={demandaVentana === 'all'} onclick={() => (demandaVentana = 'all')}>Toda</button>
    </div>
    <span class="range-info">Pronóstico: próximas {DEMANDA_HORIZONTE} semanas · por semana (lunes)</span>
    <button class="est-info-btn" onclick={() => (infoModal = 'demanda')} title="Cómo se calcula" aria-label="Cómo se calcula la curva de demanda">ⓘ Cómo se calcula</button>
    <button class="btn btn-sm btn-icon" onclick={() => loadDemanda(true)} title="Recargar demanda" disabled={demandaLoading}>🔄</button>
  </div>

  {#if demandaLoading && !demandaLoaded}
    <div class="chart-empty">Cargando curva de demanda…</div>
  {:else if demandaError && !demandaLoaded}
    <div class="chart-empty">⚠️ {demandaError} <button class="btn btn-sm btn-primary" onclick={() => loadDemanda(true)}>Reintentar</button></div>
  {:else if !demandaData}
    <div class="chart-empty">Cargando…</div>
  {:else if demandaData.semanasHist === 0}
    <div class="chart-empty">Sin historial suficiente para proyectar (hacen falta pedidos en semanas anteriores a la actual).</div>
  {:else}
  {#if demandaTruncada}
    <p class="rec-note">⚠️ Se alcanzó el tope de {DEMANDA_LIMIT} facturas: la historia puede estar recortada a los pedidos más recientes.</p>
  {/if}
  <div class="ent-kpis">
    <div class="kpi-card kpi-main" title="Suma del pronóstico de pedidos de las próximas semanas">
      <span class="kpi-label">Pedidos próximos {DEMANDA_HORIZONTE} sem</span>
      <span class="kpi-value">~{fmtNum(demandaData.pedidosProximas12)}</span>
      <span class="kpi-sub">prom. {fmtNum(demandaData.pedidosProximas12 / DEMANDA_HORIZONTE)}/sem</span>
    </div>
    <div class="kpi-card" title="Unidades (ítems de producto) pronosticadas por semana">
      <span class="kpi-label">Unidades/semana (proy.)</span>
      <span class="kpi-value">~{fmtNum(demandaData.unidadesProximas12 / DEMANDA_HORIZONTE)}</span>
      <span class="kpi-sub">{fmtNum(demandaData.unidadesProximas12)} en {DEMANDA_HORIZONTE} sem · hist. {fmtNum(demandaData.promUnidadesSemanal)}/sem</span>
    </div>
    <div class="kpi-card" title="Pronóstico vs las últimas 12 semanas ya ocurridas">
      <span class="kpi-label">Δ pedidos vs últ. 12 sem</span>
      <span class="kpi-value">{fmtDelta(demandaData.deltaPedidosPct)}</span>
      <span class="kpi-sub">unidades {fmtDelta(demandaData.deltaUnidadesPct)}</span>
    </div>
    <div class="kpi-card" title="Semana con mayor cantidad de pedidos pronosticada">
      <span class="kpi-label">Semana pico</span>
      <span class="kpi-value">{demandaData.picoLabel}</span>
      <span class="kpi-sub">~{fmtNum(demandaData.picoPedidos)} pedidos</span>
    </div>
    <div class="kpi-card" title="Error promedio del backtest: se entrenó hasta 12 semanas atrás y se comparó el pronóstico contra lo que realmente pasó. Menor es mejor.">
      <span class="kpi-label">Precisión estimada</span>
      <span class="kpi-value">{demandaData.mapePedidos != null ? demandaData.mapePedidos.toFixed(0) + '% err' : '—'}</span>
      <span class="kpi-sub">{demandaData.metodoPedidos}</span>
    </div>
  </div>

  <div class="rec-interpretacion"><strong>Qué se viene:</strong> {demandaData.interpretacion}</div>

  <div class="est-chart-container">
    <h3>Pedidos por semana — historia y pronóstico</h3>
    <p class="rec-note">Barras = pedidos reales por semana. Línea punteada naranja = pronóstico ({demandaData.metodoPedidos.toLowerCase()}); la banda es el rango probable según el error histórico. La semana en curso no entra al cálculo (está incompleta).</p>
    <div class="chart-wrap">
      <canvas bind:this={demandaCanvas}></canvas>
    </div>
  </div>

  <div class="est-chart-container">
    <h3>Unidades por tipo de pedido</h3>
    <p class="rec-note">Lo que hay que preparar en el taller: cada tipo se pronostica por separado ({demandaData.metodoUnidades.toLowerCase()} en el total). Línea sólida = historia, punteada = próximas {DEMANDA_HORIZONTE} semanas. Próximas 4 semanas: {demandaPorTipo4Txt}.</p>
    <div class="chart-wrap">
      <canvas bind:this={demandaTiposCanvas}></canvas>
    </div>
  </div>

  <div class="est-chart-container">
    <h3>Productos que más se van a mover (top 10)</h3>
    <p class="rec-note">Producto exacto (descripción canónica, fusiones unificadas), no categoría. Cada producto con historia suficiente (≥10 unidades y ≥3 semanas con venta) se pronostica por separado: sólido = historia, punteado = próximas {DEMANDA_HORIZONTE} semanas. Elegibles: {demandaData.productosElegibles}.</p>
    <div class="chart-wrap">
      {#if demandaData.productos.length > 0}
        <canvas bind:this={demandaProdCanvas}></canvas>
      {:else}
        <div class="chart-empty">Ningún producto tiene historia suficiente para pronosticar (mínimo 10 unidades en ≥3 semanas).</div>
      {/if}
    </div>
  </div>

  <div class="est-monthly">
    <h3>Forecast por producto — qué preparar</h3>
    <p class="rec-note">Ranking por unidades proyectadas en {DEMANDA_HORIZONTE} semanas. Δ% contra las últimas 12 semanas reales. La participación es sobre el total proyectado de productos elegibles.</p>
    {#if demandaData.productos.length === 0}
      <div class="chart-empty">Sin productos elegibles para pronosticar</div>
    {:else}
    <div class="est-table-wrap">
      <table class="est-table dem-table">
        <thead>
          <tr>
            <th>Producto</th><th class="td-r">Hist. últ. 12 sem</th><th class="td-r">Proyectado 12 sem</th>
            <th class="td-r">Δ%</th><th class="td-r">Proyectado 4 sem</th><th class="td-r">Participación</th>
          </tr>
        </thead>
        <tbody>
          {#each demandaData.productos.slice(0, 20) as p, i}
            <tr class:dem-alto={i === 0} title={i === 0 ? 'El producto que más se va a mover' : undefined}>
              <td class="monthly-month">{p.producto}</td>
              <td class="td-r">{fmtNum(p.unidadesHist12)}</td>
              <td class="td-r"><strong>~{fmtNum(p.forecast12)}</strong></td>
              <td class="td-r" style="color: {p.deltaPct == null ? '#888' : p.deltaPct > 0 ? '#27ae60' : p.deltaPct < 0 ? '#e74c3c' : '#888'}">{fmtDelta(p.deltaPct)}</td>
              <td class="td-r">~{fmtNum(p.forecast4)}</td>
              <td class="td-r">{p.participacionPct.toFixed(1)}%</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {/if}
  </div>

  <div class="est-monthly">
    <h3>Semana a semana (pronóstico)</h3>
    <p class="rec-note">Filas en naranja = pedido por encima del promedio histórico + 1 desvío: semanas para tener material y manos listas. Cohorte por fecha de creación del pedido; se excluyen las no confirmadas{#if demandaData.sinFecha > 0} y {demandaData.sinFecha} sin fecha identificable{/if}.</p>
    <div class="est-table-wrap">
      <table class="est-table dem-table">
        <thead>
          <tr>
            <th>Semana</th><th class="td-r">Pedidos est.</th><th class="td-r">Rango probable</th><th class="td-r">Unidades</th>
            <th class="td-r">Entelado</th><th class="td-r">Sin tela</th><th class="td-r">Pintura</th><th class="td-r">Rollo</th><th class="td-r">Otros</th>
          </tr>
        </thead>
        <tbody>
          {#each demandaData.fcWeeks as w}
            <tr class:dem-alto={w.alto} title={w.alto ? 'Por encima del promedio histórico' : undefined}>
              <td class="monthly-month">{w.label}</td>
              <td class="td-r">~{fmtNum(w.pedidos)}</td>
              <td class="td-r">{fmtNum(w.pedidosLow)} – {fmtNum(w.pedidosHigh)}</td>
              <td class="td-r">{fmtNum(w.unidades)}</td>
              <td class="td-r">{fmtNum(w.porTipo.entelado)}</td>
              <td class="td-r">{fmtNum(w.porTipo.sin_tela)}</td>
              <td class="td-r">{fmtNum(w.porTipo.pintura)}</td>
              <td class="td-r">{fmtNum(w.porTipo.rollo)}</td>
              <td class="td-r">{fmtNum(w.porTipo.otros)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
  {/if}
  {:else if activeTab === 'ciclo'}
  <!-- ── TAB CICLO DE COMPRA ── -->
  <div class="fp-toolbar">
    <div class="rec-seg" role="group" aria-label="Período de análisis">
      <button class:active={cicloPeriodo === '6m'} onclick={() => (cicloPeriodo = '6m')}>6 meses</button>
      <button class:active={cicloPeriodo === '12m'} onclick={() => (cicloPeriodo = '12m')}>12 meses</button>
      <button class:active={cicloPeriodo === '24m'} onclick={() => (cicloPeriodo = '24m')}>24 meses</button>
      <button class:active={cicloPeriodo === 'all'} onclick={() => (cicloPeriodo = 'all')}>Toda la historia</button>
    </div>
    <span class="range-info">Compra = día único con ≥1 factura · típico = mediana de intervalos propios</span>
    <button class="est-info-btn" onclick={() => (infoModal = 'ciclo')} title="Cómo se calcula" aria-label="Cómo se calcula el ciclo de compra">ⓘ Cómo se calcula</button>
    <button class="btn btn-sm btn-icon" onclick={loadData} title="Recargar datos" disabled={loading}>🔄</button>
  </div>

  {#if loading && facturasRec.length === 0}
    <div class="chart-empty">Cargando compras…</div>
  {:else if cicloData.clientesActivosPeriodo === 0}
    <div class="chart-empty">Sin clientes con compras identificadas en el período.</div>
  {:else}
  <div class="ent-kpis">
    <div class="kpi-card kpi-main" title="Mediana de todos los intervalos entre compras consecutivas cerrados en el período. La mitad de los intervalos fue más corta que esto.">
      <span class="kpi-label">Intervalo típico</span>
      <span class="kpi-value">{cicloData.intervaloMediana != null ? Math.round(cicloData.intervaloMediana) + ' d' : '—'}</span>
      <span class="kpi-sub">mediana · prom. {cicloData.intervaloPromedio != null ? cicloData.intervaloPromedio.toFixed(1) + ' d' : '—'} · {cicloData.intervalosN} intervalos</span>
    </div>
    <div class="kpi-card" title="Solo 1 de cada 10 intervalos supera este valor (p90). El p10 marca el piso típico.">
      <span class="kpi-label">Dispersión (p10–p90)</span>
      <span class="kpi-value">{cicloData.p10 != null ? Math.round(cicloData.p10) + '–' + Math.round(cicloData.p90 ?? 0) + ' d' : '—'}</span>
      <span class="kpi-sub">90% de los ciclos dentro de ese rango</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Intervalos ≤ 30 días</span>
      <span class="kpi-value">{cicloData.pctLe30.toFixed(1)}%</span>
      <span class="kpi-sub">de {cicloData.intervalosN} intervalos cerrados</span>
    </div>
    <div class="kpi-card" title="Ya pasaron el 80% de su ciclo típico: deberían volver pronto.">
      <span class="kpi-label">Por vencer</span>
      <span class="kpi-value">{cicloData.porVencerN}</span>
      <span class="kpi-sub">{formatCurrency(cicloData.facturacionPorVencer)} en el período</span>
    </div>
    <div class="kpi-card ciclo-kpi-vencido" title="Superaron 1,5× su ciclo típico sin volver a comprar.">
      <span class="kpi-label">Vencidos</span>
      <span class="kpi-value">{cicloData.vencidosN}</span>
      <span class="kpi-sub">{formatCurrency(cicloData.facturacionVencidos)} en el período</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Con ciclo definido</span>
      <span class="kpi-value">{cicloData.clientesConCiclo}</span>
      <span class="kpi-sub">de {cicloData.clientesActivosPeriodo} activos en el período</span>
    </div>
  </div>

  <div class="rec-interpretacion"><strong>Ciclo de compra:</strong> {cicloData.interpretacion}</div>

  <div class="est-chart-container">
    <h3>Distribución de intervalos entre compras</h3>
    <p class="rec-note">Cada barra: cantidad de veces que un cliente volvió en ese rango de días. El “típico” es la mediana: si la mayoría de tus intervalos está a la izquierda, tus clientes vuelven rápido.</p>
    <div class="chart-wrap">
      <canvas bind:this={cicloCanvas}></canvas>
    </div>
  </div>

  <div class="ent-grid">
    <div class="est-chart-container">
      <h3>Clientes por segmento de ciclo</h3>
      <p class="rec-note">Según la mediana propia de cada cliente (los de una sola compra van a “Única compra”: el ciclo se calcula recién desde la segunda compra).</p>
      <div class="chart-wrap">
        <canvas bind:this={cicloSegCanvas}></canvas>
      </div>
    </div>
    <div class="est-chart-container">
      <h3>Evolución del intervalo típico</h3>
      <p class="rec-note">Mediana mensual de los intervalos que cerraron ese mes. Si sube, tus clientes están tardando más en volver.</p>
      <div class="chart-wrap">
        {#if cicloData.evolucion.length > 0}
          <canvas bind:this={cicloEvoCanvas}></canvas>
        {:else}
          <div class="chart-empty">Sin intervalos cerrados en el período</div>
        {/if}
      </div>
    </div>
  </div>

  <div class="est-monthly">
    <div class="rec-head">
      <h3>Clientes según su ciclo ({cicloClientesVis.length})</h3>
      <div class="rec-controls">
        <div class="rec-seg" role="group" aria-label="Filtrar por estado">
          <button class:active={cicloFiltro === 'todos'} onclick={() => (cicloFiltro = 'todos')}>Todos</button>
          <button class:active={cicloFiltro === 'por-vencer'} onclick={() => (cicloFiltro = 'por-vencer')}>Por vencer</button>
          <button class:active={cicloFiltro === 'vencido'} onclick={() => (cicloFiltro = 'vencido')}>Vencidos</button>
          <button class:active={cicloFiltro === 'al-dia'} onclick={() => (cicloFiltro = 'al-dia')}>Al día</button>
          <button class:active={cicloFiltro === 'sin-ciclo'} onclick={() => (cicloFiltro = 'sin-ciclo')}>Única compra</button>
          <button class:active={cicloFiltro === 'tel-igual'} onclick={() => (cicloFiltro = 'tel-igual')} title="Clientes que comparten el mismo número de teléfono con otro cliente">Números iguales</button>
          <button class:active={cicloFiltro === 'nombre-parecido'} onclick={() => (cicloFiltro = 'nombre-parecido')} title="Clientes con otro cliente de nombre parecido">Nombres parecidos</button>
        </div>
        <input
          class="fp-search"
          type="search"
          placeholder="Buscar cliente…"
          aria-label="Buscar cliente"
          bind:value={cicloQuery}
        />
      </div>
    </div>
    <p class="rec-note">Ordenados por ratio (días desde la última compra ÷ su ciclo típico): primero los más atrasados. El ciclo se calcula desde la segunda compra; con una sola compra el cliente queda en “Única compra”. <strong>El botón ❓ aclara dudas</strong>: abre la factura y los posibles clientes duplicados (mismo teléfono o nombre parecido) para revisar. Se excluyen {cicloData.facturasSinCliente} facturas sin cliente{#if cicloData.sinFecha > 0} y {cicloData.sinFecha} sin fecha válida{/if}; historia limitada a las últimas 20.000 facturas. El gap en curso de clientes recientes todavía no cerró, por eso pueden figurar “al día”.</p>
    {#if cicloClientesVis.length === 0}
      <div class="chart-empty">Ningún cliente coincide con el filtro.</div>
    {:else}
      <div class="est-table-wrap">
        <table class="est-table ciclo-table">
          <thead>
            <tr>
              <th>Cliente</th><th>Estado</th><th class="td-r">Compras</th><th class="td-r">Última compra</th>
              <th class="td-r">Desde última</th><th class="td-r">Ciclo típico</th><th class="td-r">Próxima est.</th><th class="td-r">Facturación per.</th>
            </tr>
          </thead>
          <tbody>
            {#each cicloClientesVis.slice(0, 100) as c}
              <tr>
                <td>
                  <div class="ciclo-cliente-cell">
                    <span>{c.nombre}</span>
                    <button class="ciclo-dup-btn" onclick={() => abrirRevisarDuplicado(c.clienteId)} title="¿Creés que este cliente tiene una copia? Revisá" aria-label="¿Creés que este cliente tiene una copia? Revisá">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                    </button>
                  </div>
                </td>
                <td><span class="ciclo-badge {c.estado}">{CICLO_ESTADO_LABEL[c.estado]}</span></td>
                <td class="td-r">{c.comprasPeriodo}</td>
                <td class="td-r">{formatFechaMs(c.ultima)}</td>
                <td class="td-r">{c.diasDesdeUltima} d{#if c.ratio != null} · {c.ratio.toFixed(1)}×{/if}</td>
                <td class="td-r">{c.tipico != null ? Math.round(c.tipico) + ' d' : '—'}</td>
                <td class="td-r">{c.proximaEsperada != null ? formatFechaMs(c.proximaEsperada) : '—'}</td>
                <td class="td-r">{formatCurrency(c.facturacionPeriodo)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if cicloClientesVis.length > 100}
        <p class="rec-note">Mostrando 100 de {cicloClientesVis.length}: acotá con la búsqueda o el filtro de estado.</p>
      {/if}
    {/if}
  </div>
  {#if duplicadoCliente}
    <RevisarDuplicadoModal
      cliente={duplicadoCliente}
      facturas={duplicadoFacturas}
      candidatos={duplicadoCandidatos}
      todos={clientesDuplicadosBase}
      descartados={duplicadosDescartados}
      onclose={() => (duplicadoClienteId = null)}
      onmerge={fusionarDuplicado}
      ondiscard={descartarDuplicado}
    />
  {/if}
  {/if}
  {:else}
  <!-- ── TAB FORMAS DE PAGO ── -->
  <div class="fp-toolbar">
    <div class="rec-seg" role="group" aria-label="Período">
      <button class:active={pagoPeriodo === '12m'} onclick={() => (pagoPeriodo = '12m')}>12 meses</button>
      <button class:active={pagoPeriodo === '24m'} onclick={() => (pagoPeriodo = '24m')}>24 meses</button>
      <button class:active={pagoPeriodo === 'all'} onclick={() => (pagoPeriodo = 'all')}>Toda la historia</button>
    </div>
    <input
      class="fp-search"
      type="search"
      placeholder="Buscar cliente…"
      aria-label="Buscar cliente"
      bind:value={pagoQuery}
    />
    <div class="rec-seg" role="group" aria-label="Orden">
      <button class:active={pagoSort === 'total'} onclick={() => (pagoSort = 'total')}>Mayor monto</button>
      <button class:active={pagoSort === 'pagos'} onclick={() => (pagoSort = 'pagos')}>Más pagos</button>
      <button class:active={pagoSort === 'ultimo'} onclick={() => (pagoSort = 'ultimo')}>Último pago</button>
    </div>
    <button class="btn btn-sm btn-icon" onclick={() => loadPagos(true)} title="Recargar pagos" disabled={pagosLoading}>🔄</button>
  </div>

  {#if pagosLoading && !pagosLoaded}
    <div class="chart-empty">Cargando pagos…</div>
  {:else if pagosError && !pagosLoaded}
    <div class="chart-empty">⚠️ {pagosError} <button class="btn btn-sm btn-primary" onclick={() => loadPagos(true)}>Reintentar</button></div>
  {:else}
    <div class="est-kpis">
      <div class="kpi-card">
        <span class="kpi-label">Cobrado</span>
        <span class="kpi-value">{formatCurrency(pagosTotalesPeriodo)}</span>
        <span class="kpi-sub">{pagosPeriodo.length} pagos en el período</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Clientes</span>
        <span class="kpi-value">{pagosClientesPeriodo}</span>
        <span class="kpi-sub">con pagos en el período</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Promedio por pago</span>
        <span class="kpi-value">{formatCurrency(pagosPromedioPeriodo)}</span>
        <span class="kpi-sub">ticket medio</span>
      </div>
      {#each metodosPeriodo as m}
        <div class="kpi-card">
          <span class="kpi-label">{m.metodo}</span>
          <span class="kpi-value">{m.pctCount.toFixed(1)}%</span>
          <span class="kpi-sub">{m.count} pagos · {formatCurrency(m.total)}</span>
        </div>
      {/each}
    </div>

    <div class="est-monthly">
      <div class="rec-head">
        <h3>Cómo paga cada cliente</h3>
        <span class="rec-periodo">{pagosPeriodo.length} pagos · {clientesPagoStats.length} clientes</span>
      </div>
      <p class="rec-note">
        La forma preferente es el método con <strong>más pagos</strong>. Si el top no llega al 60%
        del total del cliente se marca <strong>mixto</strong>. Se consultan hasta
        {PAGOS_LIMIT.toLocaleString('es-AR')} pagos (los más recientes).
      </p>
      {#if clientesPagoStats.length === 0}
        <div class="chart-empty">No hay clientes que coincidan con la búsqueda.</div>
      {:else}
        <div class="est-table-wrap">
          <table class="est-table fp-table">
            <thead>
              <tr>
                <th>Cliente</th>
                <th class="td-r">Pagos</th>
                <th class="td-r">Total</th>
                <th class="td-r">Promedio</th>
                <th class="td-r" title="Cantidad de pagos y % sobre el total del cliente">Efectivo</th>
                <th class="td-r" title="Cantidad de pagos y % sobre el total del cliente">Transferencia</th>
                <th>Preferido</th>
                <th class="td-r">Último pago</th>
              </tr>
            </thead>
            <tbody>
              {#each clientesPagoStats as c}
                {@const ef = metodoStat(c.metodos, 'Efectivo')}
                {@const tr = metodoStat(c.metodos, 'Transferencia')}
                <tr>
                  <td>{c.cliente}</td>
                  <td class="td-r">{c.count}</td>
                  <td class="td-r">{formatCurrency(c.total)}</td>
                  <td class="td-r">{formatCurrency(c.promedio)}</td>
                  <td class="td-r">
                    {#if ef}{ef.count} · {ef.pctCount.toFixed(0)}%{:else}—{/if}
                  </td>
                  <td class="td-r">
                    {#if tr}{tr.count} · {tr.pctCount.toFixed(0)}%{:else}—{/if}
                  </td>
                  <td>
                    <span
                      class="fp-badge"
                      class:efectivo={c.preferido === 'Efectivo'}
                      class:transferencia={c.preferido === 'Transferencia'}
                      title={c.mixto ? 'Reparto parejo: el método top no llega al 60%' : undefined}
                    >
                      {#if c.preferido === 'Efectivo'}💵{:else if c.preferido === 'Transferencia'}🏦{:else}🔀{/if}
                      {c.preferido}
                      <span class="fp-pct">{c.preferidoPct.toFixed(0)}%</span>
                      {#if c.mixto}<span class="fp-mix">mixto</span>{/if}
                    </span>
                  </td>
                  <td class="td-r">{formatFechaPago(c.ultimo)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
  {/if}

  <Modal open={infoModal === 'demanda'} title="Cómo se calcula la curva de demanda" subtitle="Pronóstico semanal de pedidos, unidades por tipo y por producto exacto (12 semanas)." size="lg" onclose={() => (infoModal = null)}>
    <div class="info-body">
      <h4>1. Qué se cuenta</h4>
      <ul>
        <li>Solo facturas <strong>activas</strong>: se excluyen las marcadas <code>NO_CONFIRMADO</code>.</li>
        <li>Fecha del pedido: <code>created_at</code> o, si falta, <code>fecha</code>. Se agrupa por <strong>semana calendario (lunes)</strong>.</li>
        <li>La <strong>semana en curso no entra</strong> al cálculo (está incompleta y sesgaría a la baja). Las semanas sin ventas cuentan como <strong>0</strong>, no se saltean.</li>
        <li>Unidades: solo ítems de producto real. Se excluyen descuentos, promociones negativas y notas con cantidad 0.</li>
      </ul>

      <h4>2. Por tipo y por producto</h4>
      <ul>
        <li><strong>Por tipo</strong>: cada ítem se clasifica en entelado, sin tela, pintura, rollo u otros por su variante (lienzo/lona/doble/sin tela…) y, si no hay, por palabras clave (rollo, pintura, bastidor).</li>
        <li><strong>Por producto exacto</strong>: se usa la descripción <strong>canónica</strong> — si fusionaste productos, los textos viejos se contabilizan en el producto destino (mismo criterio que Top Productos).</li>
        <li>Un producto entra al ranking solo si tiene historia suficiente: <strong>≥10 unidades, ≥3 semanas con venta y ≥8 semanas</strong> desde su primera aparición. El esporádico queda fuera del ranking, pero sigue sumando en los totales por tipo.</li>
      </ul>

      <h4>3. El pronóstico: Holt-Winters</h4>
      <p>Cada serie (pedidos, unidades totales, cada tipo y cada producto) se proyecta por separado con <strong>Holt-Winters aditivo</strong>: combina tres componentes — <strong>nivel</strong> (promedio reciente), <strong>tendencia</strong> (si viene subiendo o bajando) y <strong>estacionalidad anual</strong> (semana 52 vs. semana 1, solo si hay ≥65 semanas: un cuarto de segundo año). La tendencia se amortigua (φ=0,92) para que no se dispare lejos, y los índices estacionales se suavizan entre semanas vecinas porque con poca historia cada semana tiene 1–2 observaciones ruidosas. Entrenamiento: últimas <strong>156 semanas</strong> (3 años).</p>

      <h4>4. Qué método se usa de verdad (backtest)</h4>
      <p>Antes de pronosticar, el método se valida contra el pasado: se entrena hasta 12 semanas atrás (dos tramos de 12 si hay ≥96 semanas) y se mide el error contra lo que realmente pasó. Se comparan Holt-Winters, el estacional naíf (repetir el año anterior) y el promedio de las últimas 52 semanas. Se usa Holt-Winters <strong>salvo que su error sea más del 30% peor</strong> que la mejor alternativa. El KPI “Precisión estimada” es ese error de backtest (MAPE) de pedidos.</p>

      <h4>5. La banda naranja</h4>
      <p>Holt-Winters no produce un intervalo por sí solo: la banda es el error típico del backtest (RMSE) centrado en el pronóstico, ensanchándose con el horizonte (×√semana). Las semanas reales quedan dentro en la mayoría de los casos, pero no es una garantía.</p>

      <details>
        <summary>Parámetros técnicos</summary>
        <p>α (nivel) = 0,15 · β (tendencia) = 0,04 · γ (estacionalidad) = 0,10 · φ (amortiguación) = 0,92 · período estacional = 52 semanas · suavizado estacional circular ±2 semanas con pesos 1-2-3-2-1. Horizonte: 12 semanas, sin valores negativos.</p>
      </details>

      <h4>6. Limitaciones</h4>
      <ul>
        <li>Historia limitada a las últimas <strong>3.000 facturas con ítems</strong> traídas del servidor (si se alcanza el tope, la pantalla avisa).</li>
        <li>La ventana histórica visible (6/12/24m) solo afecta al gráfico: el pronóstico siempre usa el entreno completo.</li>
        <li>Cambios bruscos del negocio (cliente nuevo grande, estacionalidad nueva) tardan en reflejarse: el modelo es suavizado a propósito.</li>
      </ul>
    </div>
  </Modal>

  <Modal open={infoModal === 'ciclo'} title="Cómo se calcula el ciclo de compra" subtitle="Cada cuánto vuelve cada cliente y quiénes están por vencer según su propio ritmo." size="lg" onclose={() => (infoModal = null)}>
    <div class="info-body">
      <h4>1. Qué es una “compra”</h4>
      <ul>
        <li>Una <strong>ocasión</strong>: un día en el que el cliente tiene ≥1 factura. Dos facturas el mismo día cuentan como <strong>una</strong> compra.</li>
        <li>Fecha: <code>fecha</code> de la factura (la misma definición que usa Recurrencia de clientes, para que los números coincidan).</li>
        <li>Se excluyen facturas sin cliente identificado, sin fecha válida o con fecha futura. Historia: últimas <strong>20.000 facturas</strong>.</li>
      </ul>

      <h4>2. Intervalos y ciclo típico</h4>
      <ul>
        <li><strong>Intervalo</strong> = días entre dos compras consecutivas del mismo cliente. Para la distribución cuentan solo intervalos <strong>cerrados dentro del período</strong> elegido (6/12/24m/toda).</li>
        <li><strong>Ciclo típico global</strong>: mediana de todos esos intervalos (la mitad fue más corta). Se muestra también el promedio y el rango p10–p90.</li>
        <li><strong>Ciclo típico de cada cliente</strong>: mediana de <em>sus</em> intervalos que cerraron en el período (si está inactivo en el período, sus últimos 6 intervalos). La mediana es robusta: una pausa larguísima no le arruina el “típico” como haría un promedio.</li>
        <li>El ciclo se calcula recién <strong>desde la segunda compra</strong>: con una sola compra el cliente queda en <strong>“Única compra”</strong>, sin ciclo ni estado de vencimiento.</li>
      </ul>

      <h4>3. Estado: al día, por vencer, vencido</h4>
      <p>Se compara el tiempo ya transcurrido desde su última compra contra <strong>su</strong> ciclo típico: <code>ratio = días desde la última compra ÷ ciclo típico</code>.</p>
      <ul>
        <li><strong>Al día</strong>: ratio &lt; 0,8 (todavía no le toca).</li>
        <li><strong>Por vencer</strong>: 0,8–1,5 (ya pasó el 80% de su ciclo: debería volver pronto).</li>
        <li><strong>Vencido</strong>: &gt; 1,5 (superó 1,5× su propio ritmo sin volver).</li>
      </ul>
      <p>La <strong>próxima compra esperada</strong> es simplemente última compra + su ciclo típico. Un cliente mensual no se juzga con la vara de uno semanal.</p>

      <h4>4. Segmentos y evolución</h4>
      <ul>
        <li><strong>Segmento</strong> según el típico propio: semanal ≤10 días, quincenal ≤20, mensual ≤45, bimestral ≤75, trimestral+ más de 75; los de una sola compra van a “Única compra”.</li>
        <li><strong>Evolución</strong>: por cada mes, la mediana de los intervalos que <em>cerraron</em> ese mes. Si la línea sube, tus clientes están tardando más en volver.</li>
      </ul>

      <h4>5. Limitaciones</h4>
      <ul>
        <li>El intervalo <strong>en curso</strong> (desde la última compra hasta hoy) todavía no cerró: por eso un cliente recién comprado figura “al día” aunque, si no vuelve, después aparecerá como por vencer. Es esperable, no un error.</li>
        <li>Clientes con dos compras tienen un único intervalo como ciclo: su típico es menos confiable que el de un cliente con varios intervalos.</li>
        <li>La facturación asociada a por vencer/vencidos es la del período elegido, no una pérdida: es el volumen que esos clientes ya te compraban y hoy están demorando en repetir.</li>
      </ul>
    </div>
  </Modal>
</div>

<style>
  .estadisticas {
    padding: 1.143rem;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.714rem;
    background: var(--bg-page);
    overflow: auto;
  }

  .est-toolbar {
    display: flex;
    gap: 0.571rem;
    align-items: center;
    flex-wrap: wrap;
    background: var(--bg-card);
    padding: 0.571rem 1rem;
    border-radius: 0.571rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .est-toolbar .filter-group {
    display: flex;
    align-items: center;
  }
  .est-toolbar .filter-group input,
  .est-toolbar .filter-group select {
    padding: 0.357rem 0.571rem;
    border: 1px solid var(--border);
    border-radius: 0.357rem;
    font-size: 0.85rem;
    min-width: 7.143rem;
  }

  .preset-row { display: flex; gap: 0.357rem; flex-wrap: wrap; }
  .preset-btn {
    padding: 0.286rem 0.714rem;
    border: 1px solid var(--border);
    background: var(--bg-card);
    border-radius: 1.143rem;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-secondary);
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s;
  }
  .preset-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-light); }
  .preset-active { background: var(--accent); color: white; border-color: var(--accent); }
  .preset-active:hover { background: var(--accent-hover); color: white; }
  .range-info { font-size: 0.72rem; color: var(--text-muted); white-space: nowrap; font-weight: 500; }

  .btn { cursor: pointer; border-radius: 0.357rem; border: none; font-weight: 600; font-family: inherit; font-size: 0.82rem; padding: 0.429rem 0.857rem; }
  .btn-sm { font-size: 0.78rem; padding: 0.357rem 0.714rem; }
  .btn-icon { background: none; padding: 0.357rem; font-size: 1rem; }
  .btn-icon:hover { background: #f0f1f5; }
  .btn-primary { background: var(--accent); color: white; }
  .btn-primary:hover { background: var(--accent-hover); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }

  .est-kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    gap: 0.714rem;
  }
  .kpi-card {
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 1rem 1.143rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .kpi-label { font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; letter-spacing: 0.036rem; }
  .kpi-value { font-size: 1.5rem; font-weight: 700; color: var(--text-primary); margin-top: 0.286rem; line-height: 1.2; }
  .kpi-sub { font-size: 0.68rem; color: var(--text-muted); margin-top: 0.214rem; }
  .kpi-card-forecast {
    border-left: 0.214rem solid #4361ee;
  }
  .kpi-main {
    border-left: 0.214rem solid #4361ee;
  }

  .est-meta {
    display: flex;
    gap: 1rem;
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 0.857rem 1rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
    align-items: center;
  }
  .meta-left { flex: 1; }
  .meta-header {
    display: flex;
    align-items: center;
    gap: 0.571rem;
    margin-bottom: 0.357rem;
  }
  .meta-title { font-size: 0.78rem; font-weight: 600; color: var(--text-primary); }
  .meta-display-group {
    display: flex;
    align-items: center;
    gap: 0.357rem;
  }
  .meta-amount { font-size: 1.1rem; font-weight: 700; color: #4361ee; }
  .meta-edit-group {
    display: flex;
    align-items: center;
    gap: 0.214rem;
  }
  .meta-currency {
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--text-secondary);
  }
  .meta-input {
    width: 7.857rem;
    padding: 0.286rem 0.429rem;
    border: 1px solid #4361ee;
    border-radius: 0.357rem;
    font-size: 0.9rem;
    font-family: monospace;
    outline: none;
  }
  .meta-input:focus { border-color: #3a56d4; box-shadow: 0 0 0 0.143rem rgba(67, 97, 238, 0.15); }
  .meta-btn {
    border: none;
    cursor: pointer;
    border-radius: 0.286rem;
    font-size: 0.78rem;
    padding: 0.214rem 0.429rem;
    background: none;
  }
  .meta-btn-save { color: #27ae60; }
  .meta-btn-save:hover { background: #f0fdf4; }
  .meta-btn-cancel { color: #e74c3c; }
  .meta-btn-cancel:hover { background: #fef2f2; }
  .meta-btn-edit { color: var(--text-muted); }
  .meta-btn-edit:hover { color: var(--text-secondary); background: #f5f5f5; }

  .meta-progress-wrap {
    display: flex;
    align-items: center;
    gap: 0.571rem;
  }
  .meta-progress-bar {
    flex: 1;
    height: 0.5rem;
    background: var(--bg-hover);
    border-radius: 0.286rem;
    overflow: hidden;
  }
  .meta-progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #4361ee, #3a56d4);
    border-radius: 0.286rem;
    transition: width 0.5s ease;
    min-width: 0.143rem;
  }
  .meta-progress-text {
    font-size: 0.78rem;
    font-weight: 700;
    color: #4361ee;
    min-width: 3.571rem;
    text-align: right;
  }
  .meta-stats {
    display: flex;
    gap: 1.429rem;
    margin-top: 0.286rem;
    font-size: 0.72rem;
    color: var(--text-muted);
  }
  .meta-stats strong { color: var(--text-secondary); }
  .meta-restante { color: #e67e22; }
  .meta-right { flex-shrink: 0; }
  .meta-helper-text {
    font-size: 0.72rem;
    color: var(--text-muted);
    font-style: italic;
  }

  .est-body {
    display: flex;
    gap: 0.714rem;
    flex: 1;
    min-height: 0;
  }

  .est-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.714rem;
    min-width: 0;
  }

  .est-chart-container {
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 1rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .est-chart-container h3 {
    margin: 0 0 0.714rem;
    font-size: 0.9rem;
    color: var(--text-primary);
  }
  .chart-empty { text-align: center; padding: 1.429rem; color: var(--text-muted); }
  .chart-wrap { position: relative; height: 300px; width: 100%; }
  @media (max-width: 600px) { .chart-wrap { height: 220px; } }

  .est-monthly {
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 1rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .est-monthly h3 {
    margin: 0 0 0.714rem;
    font-size: 1rem;
    color: var(--text-primary);
  }
  .monthly-wrap { max-height: none; }
  .monthly-month { font-weight: 700; font-size: 0.92rem; color: var(--text-primary); }

  .est-tables-row {
    display: flex;
    gap: 0.714rem;
  }
  .est-table-section {
    flex: 1;
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 0.714rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .est-table-section h3 {
    margin: 0 0 0.429rem;
    font-size: 0.82rem;
    color: var(--text-primary);
  }

  /* ── Recurrencia de clientes ── */
  .est-recurrencia {
    background: var(--bg-card);
    border-radius: 0.571rem;
    padding: 1rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
    display: flex;
    flex-direction: column;
    gap: 0.857rem;
  }
  .rec-head { display: flex; justify-content: space-between; align-items: center; gap: 0.714rem; flex-wrap: wrap; }
  .rec-head h3 { margin: 0; font-size: 1rem; color: var(--text-primary); }
  .rec-controls { display: flex; gap: 0.571rem; flex-wrap: wrap; }
  .rec-seg { display: inline-flex; background: var(--bg-page); border-radius: 0.429rem; padding: 0.143rem; gap: 0.143rem; }
  .rec-seg button {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.78rem;
    font-weight: 600;
    padding: 0.286rem 0.643rem;
    border-radius: 0.357rem;
    cursor: pointer;
    font-family: inherit;
    transition: background 0.12s, color 0.12s;
  }
  .rec-seg button:hover { color: var(--text-primary); }
  .rec-seg button.active { background: var(--accent); color: #fff; }
  .rec-periodo { font-size: 0.8rem; color: var(--text-secondary); }
  .rec-warn { color: #e67e22; }

  .rec-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.714rem; }
  .rec-kpi {
    background: var(--bg-page);
    border-radius: 0.429rem;
    padding: 0.714rem 0.857rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .rec-kpi-label { font-size: 0.68rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600; letter-spacing: 0.02rem; }
  .rec-kpi-value { font-size: 1.35rem; font-weight: 700; color: var(--text-primary); margin-top: 0.214rem; }
  .rec-kpi-sub { font-size: 0.68rem; color: var(--text-muted); margin-top: 0.143rem; }

  .rec-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.714rem; }
  .rec-block { background: var(--bg-page); border-radius: 0.429rem; padding: 0.714rem; }
  .rec-block h4 { margin: 0 0 0.429rem; font-size: 0.82rem; color: var(--text-primary); }
  .rec-block .est-table { background: var(--bg-card); }
  .rec-big { font-size: 1.6rem; font-weight: 700; color: var(--text-primary); }
  .rec-note { margin: 0.286rem 0 0; font-size: 0.72rem; color: var(--text-muted); }
  .rec-interpretacion {
    background: var(--accent-light);
    border-left: 0.214rem solid var(--accent);
    border-radius: 0.357rem;
    padding: 0.714rem 0.857rem;
    font-size: 0.82rem;
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .est-table-wrap {
    max-height: none;
    overflow: auto;
  }
  .est-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.92rem;
  }
  .est-table th {
    background: var(--bg-page);
    padding: 0.571rem 0.714rem;
    text-align: left;
    font-weight: 600;
    color: var(--text-secondary);
    font-size: 0.82rem;
    text-transform: uppercase;
    position: sticky;
    top: 0;
    border-bottom: 1px solid var(--border);
  }
  .est-table td {
    padding: 0.5rem 0.714rem;
    border-bottom: 1px solid #f0f1f5;
  }
  .est-table th.td-r { text-align: right; }
  .est-table th:first-child,
  .est-table td:first-child { width: 100%; }
  .est-table th.td-r,
  .est-table td.td-r { white-space: nowrap; }
  .td-r { text-align: right; font-family: monospace; }

  /* ── Tabs internos ── */
  .est-tabs {
    display: flex;
    gap: 0.357rem;
    align-items: center;
    background: var(--bg-card);
    padding: 0.429rem 0.571rem;
    border-radius: 0.571rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .est-tab {
    border: 1px solid var(--border);
    background: transparent;
    border-radius: 1.143rem;
    padding: 0.429rem 1rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
    font-family: inherit;
  }
  .est-tab:hover { border-color: var(--accent); color: var(--accent); }
  .est-tab.active { background: var(--accent); border-color: var(--accent); color: #fff; }

  /* ── Tab entregas ── */
  .ent-kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    gap: 0.714rem;
  }
  .ent-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
    gap: 0.714rem;
  }
  .bucket-list { display: flex; flex-direction: column; gap: 0.5rem; }
  .bucket-row { display: flex; align-items: center; gap: 0.571rem; font-size: 0.82rem; }
  .bucket-label { min-width: 6.5rem; font-weight: 600; color: var(--text-secondary); }
  .bucket-bar { flex: 1; height: 0.643rem; background: var(--bg-hover); border-radius: 0.357rem; overflow: hidden; }
  .bucket-fill { height: 100%; background: linear-gradient(90deg, #4361ee, #7c94f5); border-radius: 0.357rem; min-width: 0.143rem; }
  .bucket-n { min-width: 7rem; text-align: right; font-family: monospace; color: var(--text-secondary); }
  .mini-label { font-size: 0.75rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.357rem; }
  .mini-input { width: 3.5rem; padding: 0.214rem 0.429rem; border: 1px solid var(--border); border-radius: 0.357rem; font-size: 0.8rem; }
  .ent-detalle { max-height: 22rem; }
  .mini-toggle { border: none; background: none; cursor: pointer; color: var(--accent); font-size: 0.8rem; padding: 0 0.214rem 0 0; }
  .tipo-detalle-row td { background: var(--bg-page); font-size: 0.85rem; }
  .tipo-sub { padding-left: 1.714rem !important; color: var(--text-secondary); }
  .man-tag { font-size: 0.62rem; font-weight: 700; text-transform: uppercase; background: var(--accent-light); color: var(--accent); border-radius: 0.714rem; padding: 0.071rem 0.429rem; letter-spacing: 0.02rem; }
  .man-tag.quit { background: #fef2f2; color: #e74c3c; }
  .ajuste-ctl { display: flex; align-items: center; gap: 0.214rem; }
  .mini-sel { font-size: 0.72rem; padding: 0.143rem 0.286rem; border: 1px solid var(--border); border-radius: 0.357rem; max-width: 8.5rem; background: var(--bg-card); color: var(--text-secondary); }

  /* ── Tab formas de pago ── */
  .fp-toolbar {
    display: flex;
    gap: 0.571rem;
    align-items: center;
    flex-wrap: wrap;
    background: var(--bg-card);
    padding: 0.429rem 0.571rem;
    border-radius: 0.571rem;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
  }
  .fp-search {
    flex: 1 1 14rem;
    min-width: 11rem;
    padding: 0.357rem 0.571rem;
    border: 1px solid var(--border);
    border-radius: 0.357rem;
    font-size: 0.85rem;
    background: var(--bg-card);
    color: var(--text-primary);
    font-family: inherit;
  }
  .fp-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.286rem;
    padding: 0.143rem 0.5rem;
    border-radius: 1rem;
    font-size: 0.75rem;
    font-weight: 600;
    background: var(--bg-page);
    color: var(--text-secondary);
    white-space: nowrap;
  }
  .fp-badge.efectivo {
    background: color-mix(in srgb, #27ae60 14%, var(--bg-card));
    color: #27ae60;
  }
  .fp-badge.transferencia {
    background: color-mix(in srgb, #3b82f6 14%, var(--bg-card));
    color: #3b82f6;
  }
  .fp-mix {
    font-size: 0.62rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.02rem;
    background: color-mix(in srgb, #8e44ad 14%, var(--bg-card));
    color: #8e44ad;
    border-radius: 0.714rem;
    padding: 0.071rem 0.429rem;
  }
  .fp-pct {
    font-weight: 500;
    opacity: 0.8;
  }

  /* ── Tab curva de demanda ── */
  .dem-table td:first-child { width: auto; }
  .dem-alto td { background: color-mix(in srgb, #e67e22 12%, var(--bg-card)); }
  .dem-alto td:first-child { color: #b25f16; }

  /* ── Tab ciclo de compra ── */
  .ciclo-kpi-vencido { border-left: 0.214rem solid #e74c3c; }
  .ciclo-table { font-size: 0.82rem; }
  .ciclo-table th { padding: 0.4rem 0.5rem; font-size: 0.72rem; }
  .ciclo-table td { padding: 0.36rem 0.5rem; }
  .ciclo-table td:first-child { width: auto; }
  .ciclo-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.143rem 0.5rem;
    border-radius: 1rem;
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    background: var(--bg-page);
    color: var(--text-secondary);
  }
  .ciclo-badge.al-dia { background: color-mix(in srgb, #27ae60 14%, var(--bg-card)); color: #1e8449; }
  .ciclo-badge.por-vencer { background: color-mix(in srgb, #e67e22 16%, var(--bg-card)); color: #b25f16; }
  .ciclo-badge.vencido { background: color-mix(in srgb, #e74c3c 14%, var(--bg-card)); color: #c0392b; }
  .ciclo-badge.sin-ciclo { background: var(--bg-page); color: var(--text-muted); }
  .ciclo-cliente-cell { display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; }
  .ciclo-dup-btn {
    border: 1px solid var(--border);
    background: var(--bg-card);
    color: var(--text-secondary);
    border-radius: 50%;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: border-color 0.12s, color 0.12s, background 0.12s;
  }
  .ciclo-dup-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-light); }

  /* ── Botón y modal de metodología ── */
  .est-info-btn {
    border: 1px solid var(--border);
    background: var(--bg-card);
    border-radius: 1.143rem;
    padding: 0.357rem 0.714rem;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
  }
  .est-info-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-light); }
  .info-body { font-size: 0.85rem; line-height: 1.55; color: var(--text-secondary); }
  .info-body h4 { margin: 0.857rem 0 0.286rem; font-size: 0.9rem; color: var(--text-primary); }
  .info-body h4:first-child { margin-top: 0; }
  .info-body p { margin: 0.286rem 0; }
  .info-body ul { margin: 0.286rem 0; padding-left: 1.2rem; }
  .info-body li { margin: 0.214rem 0; }
  .info-body code { background: var(--bg-page); padding: 0.071rem 0.3rem; border-radius: 0.214rem; font-size: 0.8rem; }
  .info-body details { margin-top: 0.571rem; }
  .info-body summary { cursor: pointer; font-weight: 600; color: var(--accent); font-size: 0.82rem; }
</style>
