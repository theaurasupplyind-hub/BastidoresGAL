<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import '$lib/styles/stats.css';
  import AnimatedNumber from '$lib/components/stats/AnimatedNumber.svelte';
  import BarChart from '$lib/components/stats/BarChart.svelte';
  import BarList from '$lib/components/stats/BarList.svelte';
  import DonutRing from '$lib/components/stats/DonutRing.svelte';
  import HeroPanel from '$lib/components/stats/HeroPanel.svelte';
  import LineChart from '$lib/components/stats/LineChart.svelte';
  import MultiLineChart from '$lib/components/stats/MultiLineChart.svelte';
  import SectionPanel from '$lib/components/stats/SectionPanel.svelte';
  import Sparkline from '$lib/components/stats/Sparkline.svelte';
  import StatCard from '$lib/components/stats/StatCard.svelte';
  import TrendPill from '$lib/components/stats/TrendPill.svelte';
  import WeekStrip from '$lib/components/stats/WeekStrip.svelte';
  import {
    addDays as sAddDays, dayKey as sDayKey, diffDays as sDiffDays, endOfDay as sEndOfDay,
    fmtDateNumeric, fmtDateLong, fmtDayShort, fmtDays, fmtDec, fmtInt, fmtMoney, fmtMoneyCompact,
    fmtMonthShort, fmtPct, fmtRange, fmtSignedPct, media as sMedia, norm as sNorm, parseDayKey,
    pctChange, startOfDay as sStartOfDay,
  } from '$lib/components/stats/format';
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
    entelado: '#4361ee', sin_tela: '#e67e22', pintura: '#8e44ad', rollo: '#27ae60', tapacanto: '#d81b60', otros: '#95a5a6',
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

    // Promedio por tipo (orden fijo: entelado, sin tela, pintura, rollo, tapacanto, otros)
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

  // ═══════════════════════════════════════════════════════════════════════
  //  Capa de presentación rediseñada (hero + resumen + tablas plegables)
  // ═══════════════════════════════════════════════════════════════════════
  let entSearch = $state('');
  let demSearch = $state('');

  type AccionPlan = 'mas' | 'normal' | 'menos';
  const TIPO_COLOR: Record<string, string> = {
    entelado: '#2563eb', sin_tela: '#e67e22', pintura: '#7c3aed', rollo: '#16a34a', tapacanto: '#d81b60', otros: '#94a3b8',
  };
  const TIPO_COLORS_LIST = ['#2563eb', '#0d9488', '#16a34a', '#d97706', '#ea580c', '#dc2626'];
  const ACCION_LABEL: Record<AccionPlan, string> = { mas: 'Producir más', normal: 'Ritmo normal', menos: 'No conviene' };
  const ACCION_COLOR: Record<AccionPlan, string> = { mas: 'var(--st-green)', normal: 'var(--st-blue)', menos: 'var(--st-red)' };
  const VENTANA_LABEL: Record<string, string> = { '6m': '6 meses', '12m': '12 meses', '24m': '24 meses', all: 'toda la historia' };

  function unidadesDeFactura(f: Factura): number {
    return (f.items || []).filter(esItemProducto).reduce((s, it) => s + (it.cantidad || 0), 0);
  }
  function inicioSemana(d: Date): Date {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const off = (c.getDay() + 6) % 7;
    c.setDate(c.getDate() - off);
    return c;
  }
  function rangoActual(): { s: Date; e: Date; prevS: Date; prevE: Date; dias: number } {
    const s = parseDate(startDate); s.setHours(0, 0, 0, 0);
    const e = parseDate(endDate); e.setHours(23, 59, 59, 999);
    const dias = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000) + 1);
    return { s, e, prevS: new Date(s.getTime() - dias * 86400000), prevE: new Date(s.getTime() - 1), dias };
  }
  function deltaDe(cur: number, prev: number | null | undefined, hasPrev: boolean): number | null {
    return hasPrev ? pctChange(cur, prev) : null;
  }

  // ── Ventas ──────────────────────────────────────────────────────────────
  let ventasView = $derived.by(() => {
    const { s, e, prevS, prevE, dias } = rangoActual();
    const cur = facturas.filter(f => { const d = parseDate(f.fecha); return d >= s && d <= e; });
    const prev = facturas.filter(f => { const d = parseDate(f.fecha); return d >= prevS && d <= prevE; });
    const agg = (arr: Factura[]) => {
      const total = arr.reduce((x, f) => x + (f.total || 0), 0);
      const unidades = arr.reduce((x, f) => x + unidadesDeFactura(f), 0);
      const clientes = new Set(arr.map(f => f.cliente_id).filter((x): x is number => x != null)).size;
      return { total, cantidad: arr.length, unidades, clientes, ticket: arr.length ? total / arr.length : 0 };
    };
    const a = agg(cur);
    const b = agg(prev);
    const hasPrev = prev.length > 0;

    const bucketsMap = new Map<string, { label: string; sortKey: number; total: number; count: number; unidades: number }>();
    for (const f of cur) {
      const d = parseDate(f.fecha);
      let label = '';
      let sortKey = 0;
      if (viewType === 'Diario') {
        const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        label = `${x.getDate()}/${x.getMonth() + 1}`;
        sortKey = x.getTime();
      } else if (viewType === 'Semanal') {
        const x = inicioSemana(d);
        label = `Sem ${fmtDayShort(x)}`;
        sortKey = x.getTime();
      } else if (viewType === 'Mensual') {
        const x = new Date(d.getFullYear(), d.getMonth(), 1);
        label = fmtMonthShort(x);
        sortKey = x.getTime();
      } else {
        sortKey = new Date(d.getFullYear(), 0, 1).getTime();
        label = String(d.getFullYear());
      }
      const key = `${label}|${sortKey}`;
      const g = bucketsMap.get(key) || { label, sortKey, total: 0, count: 0, unidades: 0 };
      g.total += f.total || 0;
      g.count += 1;
      g.unidades += unidadesDeFactura(f);
      bucketsMap.set(key, g);
    }
    const buckets = [...bucketsMap.values()]
      .sort((x, y) => x.sortKey - y.sortKey)
      .map(x => ({ ...x, ticket: x.count ? x.total / x.count : 0 }));
    const mejorBucket = buckets.reduce<(typeof buckets)[number] | null>((best, x) => (x.total > (best?.total ?? -1) ? x : best), null);

    const cMap = new Map<string, { nombre: string; total: number; unidades: number; facturas: number }>();
    for (const f of cur) {
      const name = f.cliente_nombre || 'Desconocido';
      const g = cMap.get(name) || { nombre: name, total: 0, unidades: 0, facturas: 0 };
      g.total += f.total || 0;
      g.unidades += unidadesDeFactura(f);
      g.facturas += 1;
      cMap.set(name, g);
    }
    const topClientes = [...cMap.values()].sort((x, y) => y.total - x.total);

    const pMap = new Map<string, { producto: string; total: number; unidades: number; color: string; participacion: number }>();
    for (const f of cur) {
      for (const it of (f.items || [])) {
        if (!esItemProducto(it)) continue;
        const r = resolverProducto(it.descripcion, aliasMap);
        const tipo = clasificarTipoPedido(it.descripcion);
        const g = pMap.get(r.key) || { producto: r.descripcion, total: 0, unidades: 0, color: TIPO_COLOR[tipo] || '#2563eb', participacion: 0 };
        g.total += it.total || 0;
        g.unidades += it.cantidad || 0;
        pMap.set(r.key, g);
      }
    }
    const topProductos = [...pMap.values()].sort((x, y) => y.total - x.total);
    for (const p of topProductos) p.participacion = a.total > 0 ? (p.total / a.total) * 100 : 0;

    return {
      a, b, dias, buckets, mejorBucket, topClientes, topProductos,
      sinDatos: cur.length === 0,
      prevTotal: hasPrev ? b.total : null,
      deltaTotal: deltaDe(a.total, b.total, hasPrev),
      deltaCantidad: deltaDe(a.cantidad, b.cantidad, hasPrev),
      deltaTicket: deltaDe(a.ticket, b.ticket, hasPrev),
      deltaUnidades: deltaDe(a.unidades, b.unidades, hasPrev),
      deltaClientes: deltaDe(a.clientes, b.clientes, hasPrev),
    };
  });

  // ── Entregas ────────────────────────────────────────────────────────────
  let entregasPrev = $derived.by(() => {
    const base = entregasCache.length ? entregasCache : facturas;
    if (!base.length) return null;
    const { prevS, prevE } = rangoActual();
    const s = sStartOfDay(prevS);
    const e = sEndOfDay(prevE);
    const vals: number[] = [];
    for (const f of base) {
      if ((f.estado_entrega || 'PENDIENTE') !== 'ENTREGADO') continue;
      const dEnt = diaEntregaFactura(f);
      if (!dEnt || dEnt < s || dEnt > e) continue;
      const d = diasDemoraEntrega(f);
      if (d != null) vals.push(d);
    }
    if (!vals.length) return null;
    const le7 = vals.filter(v => v <= 7).length;
    return { n: vals.length, prom: vals.reduce((x, y) => x + y, 0) / vals.length, pctLe7: (le7 / vals.length) * 100 };
  });
  let entregasProductosVis = $derived.by(() => {
    const q = sNorm(entSearch);
    return entregasProductos.filter(p => !q || sNorm(p.display).includes(q));
  });
  let entregasDonut = $derived(
    entregasBuckets.map((b, i) => ({ label: b.label, value: b.n, color: TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length] })),
  );

  // ── Formas de pago ──────────────────────────────────────────────────────
  function metodoColor(name: string): string {
    const n = name.toLowerCase();
    if (n.includes('efect')) return '#16a34a';
    if (n.includes('transf')) return '#2563eb';
    return '#7c3aed';
  }
  let pagosMetodos = $derived(
    metodosPeriodo.map(m => ({
      key: m.metodo, label: m.metodo, value: m.count, count: m.count, total: m.total,
      pct: m.pctCount, pctMonto: m.pctTotal, color: metodoColor(m.metodo),
    })),
  );
  let pagosBuckets = $derived.by(() => {
    const map = new Map<string, { label: string; sortKey: string; total: number; count: number }>();
    for (const p of pagosPeriodo) {
      const d = parseDate(p.date);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const g = map.get(key) || { label: `${monthName(d)} ${String(d.getFullYear()).slice(-2)}`, sortKey: key, total: 0, count: 0 };
      g.total += Number(p.amount) || 0;
      g.count += 1;
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  });
  let pagosPrev = $derived.by(() => {
    if (pagoPeriodo === 'all' || !pagosCache.length) return null;
    const months = pagoPeriodo === '12m' ? 12 : 24;
    const now = new Date();
    const curStart = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
    const prevStart = new Date(now.getFullYear(), now.getMonth() - months * 2, now.getDate());
    const csKey = dateKey(toLocalDateStr(curStart));
    const psKey = dateKey(toLocalDateStr(prevStart));
    const arr = pagosCache.filter(p => { const k = dateKey(p.date); return k >= psKey && k < csKey; });
    if (!arr.length) return null;
    return {
      total: arr.reduce((s, p) => s + (Number(p.amount) || 0), 0),
      count: arr.length,
      clientes: new Set(arr.map(p => normalizeTexto(p.extra_client_name || 'Desconocido'))).size,
    };
  });
  let pagosDeltas = $derived({
    total: pagosPrev ? pctChange(pagosTotalesPeriodo, pagosPrev.total) : null,
    count: pagosPrev ? pctChange(pagosPeriodo.length, pagosPrev.count) : null,
    clientes: pagosPrev ? pctChange(pagosClientesPeriodo, pagosPrev.clientes) : null,
    promedio: pagosPrev ? pctChange(pagosPromedioPeriodo, pagosPrev.count ? pagosPrev.total / pagosPrev.count : 0) : null,
  });
  let pagosPrincipal = $derived(pagosMetodos[0] ?? null);

  // ── Demanda ─────────────────────────────────────────────────────────────
  type PlanWeek = DemandaData['fcWeeks'][number] & { accion: AccionPlan };
  type TipoSerieView = { key: TipoPedido; label: string; color: string; hist: number[]; fc: number[]; hist4: number; fc4: number; fc12: number; pct12: number };
  type ProdSerieView = {
    producto: string; color: string; hist: number[]; fc: number[]; hist4: number; fc4: number; fc12: number;
    pct12: number; deltaPct: number | null; categoria: string; unidadesHist12: number;
  };
  let demandaView = $derived.by(() => {
    const dd = demandaData;
    if (!dd) return null;
    const hist = demandaHistVisible();
    const fc = dd.fcWeeks;
    const histN = hist.length;
    const fcN = fc.length;
    const labels = [...hist.map(w => w.label), ...fc.map(w => w.label)];
    const histPed: (number | null)[] = [...hist.map(w => w.pedidos), ...new Array(fcN).fill(null)];
    const fcPed: (number | null)[] = [
      ...new Array(Math.max(0, histN - 1)).fill(null),
      ...(histN > 0 ? [hist[histN - 1].pedidos] : []),
      ...fc.map(w => w.pedidos),
    ];
    const bandLow: (number | null)[] = [...new Array(histN).fill(null), ...fc.map(w => w.pedidosLow)];
    const bandHigh: (number | null)[] = [...new Array(histN).fill(null), ...fc.map(w => w.pedidosHigh)];

    const plan: PlanWeek[] = fc.map(w => ({ ...w, accion: 'normal' as AccionPlan }));
    const totalUnidades = plan.reduce((s, w) => s + w.unidades, 0);
    const promU = totalUnidades / Math.max(1, plan.length);
    const maxU = Math.max(...plan.map(w => w.unidades), 0);
    if (totalUnidades > 0) {
      const orden = [...plan.keys()].sort((a, b) => plan[b].unidades - plan[a].unidades);
      const nMarcar = Math.min(3, Math.floor(plan.length / 2));
      for (let k = 0; k < nMarcar; k++) {
        const alto = orden[k];
        const bajo = orden[orden.length - 1 - k];
        if (alto !== bajo && plan[alto].unidades > 0) plan[alto].accion = 'mas';
        if (alto !== bajo && plan[bajo].unidades > 0) plan[bajo].accion = 'menos';
      }
    }
    const semanasMas = plan.filter(w => w.accion === 'mas').sort((a, b) => b.unidades - a.unidades);
    const semanasMenos = plan.filter(w => w.accion === 'menos').sort((a, b) => a.key.localeCompare(b.key));

    const tiposBase: TipoSerieView[] = TIPOS_PEDIDO.map(t => {
      const histS = hist.map(w => w.porTipo[t.key] || 0);
      const fcS = fc.map(w => w.porTipo[t.key] || 0);
      return {
        key: t.key, label: t.label, color: DEMANDA_TIPO_COLORES[t.key] || '#94a3b8',
        hist: histS, fc: fcS,
        hist4: histS.slice(-4).reduce((s, v) => s + v, 0),
        fc4: fcS.slice(0, 4).reduce((s, v) => s + v, 0),
        fc12: fcS.reduce((s, v) => s + v, 0),
        pct12: 0,
      };
    });
    const totalTipo12 = tiposBase.reduce((s, t) => s + t.fc12, 0);
    for (const t of tiposBase) t.pct12 = totalTipo12 > 0 ? (t.fc12 / totalTipo12) * 100 : 0;
    const tiposSeries = [...tiposBase].sort((a, b) => b.fc12 - a.fc12);
    const totalTipos4 = tiposSeries.reduce((s, t) => s + t.fc4, 0);
    const tipos4 = tiposSeries.filter(t => t.fc4 > 0).map(t => ({
      key: t.key, label: t.label, color: t.color, unidades: t.fc4, pct: totalTipos4 > 0 ? (t.fc4 / totalTipos4) * 100 : 0,
    }));

    const offset = Math.max(0, dd.histWeeks.length - histN);
    const topProductosSeries: ProdSerieView[] = dd.productos.slice(0, 10).map((p, i) => {
      const histP = p.hist.slice(offset);
      const fc4 = p.fc.slice(0, 4).reduce((s, v) => s + v, 0);
      return {
        producto: p.producto,
        color: DEMANDA_PROD_COLORES[i % DEMANDA_PROD_COLORES.length],
        hist: histP, fc: p.fc,
        hist4: histP.slice(-4).reduce((s, v) => s + v, 0),
        fc4, fc12: p.forecast12, pct12: p.participacionPct, deltaPct: p.deltaPct,
        categoria: clasificarTipoPedido(p.producto),
        unidadesHist12: p.unidadesHist12,
      };
    });

    const allProductos = dd.productos.map((p, i) => ({
      producto: p.producto,
      color: DEMANDA_PROD_COLORES[i % DEMANDA_PROD_COLORES.length],
      forecast12: p.forecast12,
      participacion: p.participacionPct,
      deltaPct: p.deltaPct,
      unidadesPeriodo: p.unidadesHist12,
      categoria: clasificarTipoPedido(p.producto),
    }));
    const q = sNorm(demSearch);
    const productosFiltrados = allProductos.filter(p => !q || sNorm(p.producto).includes(q));
    const topProductos = allProductos.slice(0, 2);

    return {
      dd, hist, fc, histN, labels, histPed, fcPed, bandLow, bandHigh,
      plan, promU, maxU, totalUnidades, semanasMas, semanasMenos,
      tiposSeries, tipos4, totalTipos4, topProductosSeries, allProductos, productosFiltrados, topProductos,
      errorPct: dd.mapePedidos,
      sinDatos: dd.semanasHist === 0 || fcN === 0,
    };
  });

  // ── Ciclo de compra ─────────────────────────────────────────────────────
  const CICLO_ESTADO_COLOR: Record<string, string> = {
    'al-dia': '#16a34a', 'por-vencer': '#d97706', vencido: '#dc2626', 'sin-ciclo': '#94a3b8',
  };
  let cicloView = $derived.by(() => {
    const d = cicloData;
    const segmentos = d.segmentos.map((s, i) => ({
      label: s.label, value: s.clientes, color: TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length],
    }));
    const counts: Record<string, number> = { todos: d.clientes.length };
    for (const c of d.clientes) counts[c.estado] = (counts[c.estado] || 0) + 1;
    const buckets = d.buckets.map((b, i) => ({ ...b, color: TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length] }));
    return { d, segmentos, counts, buckets };
  });
  function progresoCiclo(c: { ratio: number | null }): number {
    if (c.ratio == null) return 0;
    return Math.max(5, Math.min(100, (c.ratio / 1.5) * 100));
  }
  function fmtDias(n: number | null, dec = 1): string {
    return fmtDays(n, dec);
  }
  function pctDe(v: number, total: number): number {
    return total > 0 ? (v / total) * 100 : 0;
  }
  function etiquetaVentas(): string {
    if (viewType === 'Diario') return 'por día';
    if (viewType === 'Semanal') return 'por semana';
    if (viewType === 'Mensual') return 'por mes';
    return 'por año';
  }
  function valorSubgrupo(key: string, auto: TipoPedido): string {
    return (tiposOverrides[key] as string | undefined) ?? auto;
  }
  function cambiarSubgrupo(key: string, value: string, auto: TipoPedido) {
    moverSubgrupo(key, value, auto);
  }
  function fmtMontoEje(n: number): string {
    return fmtMoneyCompact(n);
  }
  function fmtFechaInput(s: string): string {
    const d = parseDate(s);
    return isNaN(d.getTime()) ? '—' : fmtDateLong(d);
  }

</script>

{#snippet emptyState(text: string)}
  <div class="empty-state">
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 19V5M4 19h16" />
      <path d="M8 15l3-3 2 2 4-5" />
    </svg>
    <p>{text}</p>
  </div>
{/snippet}

<div class="estadisticas stats-scene">
  <div class="control-shell">
    <div class="tabbar" role="tablist" aria-label="Secciones de estadísticas">
      <button type="button" role="tab" aria-selected={activeTab === 'ventas'} class="tab-btn" class:active={activeTab === 'ventas'} onclick={() => switchTab('ventas')}>
        <span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5M4 19h16M8 15l4-4 3 3 5-6"/></svg></span>
        <span>Ventas</span>
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'entregas'} class="tab-btn" class:active={activeTab === 'entregas'} onclick={() => switchTab('entregas')}>
        <span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/></svg></span>
        <span>Entregas</span>
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'formas-pago'} class="tab-btn" class:active={activeTab === 'formas-pago'} onclick={() => switchTab('formas-pago')}>
        <span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2.2"/><path d="M3 10h18M7 14.5h4"/></svg></span>
        <span>Formas de pago</span>
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'demanda'} class="tab-btn" class:active={activeTab === 'demanda'} onclick={() => switchTab('demanda')}>
        <span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 7-8"/><path d="M14 7h6v6"/></svg></span>
        <span>Demanda</span>
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'ciclo'} class="tab-btn" class:active={activeTab === 'ciclo'} onclick={() => switchTab('ciclo')}>
        <span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.4 6.4"/><path d="M20 4v7h-7"/></svg></span>
        <span>Ciclo de compra</span>
      </button>
    </div>

    <div class="filter-bar">
      {#if activeTab === 'ventas' || activeTab === 'entregas'}
        <div class="presets" role="group" aria-label="Rango rápido">
          <button type="button" class="preset-btn" class:active={rangeDays === 7} onclick={() => setPreset('7days')}>7 días</button>
          <button type="button" class="preset-btn" class:active={rangeDays >= 28 && rangeDays <= 31} onclick={() => setPreset('month')}>Mes</button>
          <button type="button" class="preset-btn" class:active={rangeDays >= 85 && rangeDays <= 95} onclick={() => setPreset('3months')}>3 meses</button>
          <button type="button" class="preset-btn" class:active={rangeDays >= 360} onclick={() => setPreset('year')}>Año</button>
        </div>
        <div class="date-range">
          <label class="date-field">
            <span>Desde</span>
            <input type="date" bind:value={startDate} onchange={applyFilters} aria-label="Desde" />
          </label>
          <label class="date-field">
            <span>Hasta</span>
            <input type="date" bind:value={endDate} onchange={applyFilters} aria-label="Hasta" />
          </label>
        </div>
        <div class="filter-spacer"></div>
        <span class="range-sum">{rangeDays} días</span>
        <button type="button" class="clear-btn" onclick={applyFilters}>Aplicar</button>
        <button type="button" class="clear-btn" onclick={loadData} disabled={loading} title="Recargar datos">
          {loading ? 'Cargando…' : 'Actualizar'}
        </button>
      {:else if activeTab === 'formas-pago'}
        <div class="seg" role="group" aria-label="Período de pagos">
          <button type="button" class:active={pagoPeriodo === '12m'} onclick={() => (pagoPeriodo = '12m')}>12 meses</button>
          <button type="button" class:active={pagoPeriodo === '24m'} onclick={() => (pagoPeriodo = '24m')}>24 meses</button>
          <button type="button" class:active={pagoPeriodo === 'all'} onclick={() => (pagoPeriodo = 'all')}>Toda la historia</button>
        </div>
        <div class="filter-spacer"></div>
        <button type="button" class="clear-btn" onclick={() => loadPagos(true)} disabled={pagosLoading}>
          {pagosLoading ? 'Cargando…' : 'Actualizar pagos'}
        </button>
      {:else if activeTab === 'demanda'}
        <div class="seg" role="group" aria-label="Ventana histórica">
          <button type="button" class:active={demandaVentana === '6m'} onclick={() => (demandaVentana = '6m')}>6 meses</button>
          <button type="button" class:active={demandaVentana === '12m'} onclick={() => (demandaVentana = '12m')}>12 meses</button>
          <button type="button" class:active={demandaVentana === '24m'} onclick={() => (demandaVentana = '24m')}>24 meses</button>
          <button type="button" class:active={demandaVentana === 'all'} onclick={() => (demandaVentana = 'all')}>Toda</button>
        </div>
        <div class="filter-spacer"></div>
        <button type="button" class="clear-btn" onclick={() => (infoModal = 'demanda')} title="Cómo se calcula">Cómo se calcula</button>
        <button type="button" class="clear-btn" onclick={() => loadDemanda(true)} disabled={demandaLoading}>
          {demandaLoading ? 'Cargando…' : 'Actualizar'}
        </button>
      {:else if activeTab === 'ciclo'}
        <div class="seg" role="group" aria-label="Período de análisis">
          <button type="button" class:active={cicloPeriodo === '6m'} onclick={() => (cicloPeriodo = '6m')}>6 meses</button>
          <button type="button" class:active={cicloPeriodo === '12m'} onclick={() => (cicloPeriodo = '12m')}>12 meses</button>
          <button type="button" class:active={cicloPeriodo === '24m'} onclick={() => (cicloPeriodo = '24m')}>24 meses</button>
          <button type="button" class:active={cicloPeriodo === 'all'} onclick={() => (cicloPeriodo = 'all')}>Toda</button>
        </div>
        <div class="filter-spacer"></div>
        <button type="button" class="clear-btn" onclick={() => (infoModal = 'ciclo')} title="Cómo se calcula">Cómo se calcula</button>
        <button type="button" class="clear-btn" onclick={loadData} disabled={loading}>
          {loading ? 'Cargando…' : 'Actualizar'}
        </button>
      {/if}
    </div>
  </div>

  {#key activeTab}
    <div class="tab-panel" role="tabpanel">
      {#if activeTab === 'ventas'}
        {#if loading && facturas.length === 0}
          {@render emptyState('Cargando ventas…')}
        {:else}
          <HeroPanel eyebrow="Resumen de ventas" periodLabel={`${fmtFechaInput(startDate)} – ${fmtFechaInput(endDate)}`}>
            <p class="hero-kicker">Vendiste en el período</p>
            <div class="hero-number"><AnimatedNumber value={ventasView.a.total} format={fmtMoney} delay={40} /></div>
            <div class="hero-context">
              <TrendPill delta={ventasView.deltaTotal} goodWhen="up" size="md" />
              <span>
                {#if ventasView.prevTotal != null}
                  vs. {fmtMoney(ventasView.prevTotal)} del período anterior
                {:else}
                  sin período anterior comparable
                {/if}
              </span>
            </div>
            <p class="hero-note">
              {#if ventasView.sinDatos}
                No hay ventas confirmadas en este rango. Probá ampliar las fechas.
              {:else}
                {fmtInt(ventasView.a.cantidad)} ventas confirmadas · ticket promedio {fmtMoney(ventasView.a.ticket)} · {fmtInt(ventasView.a.clientes)} clientes activos.
              {/if}
            </p>
            {#snippet viz()}
              <div class="hero-spark">
                <div class="hero-spark-head"><span>Evolución de ventas</span><span class="hero-spark-unit">{etiquetaVentas()}</span></div>
                <Sparkline values={ventasView.buckets.map(b => b.total)} color="var(--accent)" height={84} width={290} showEndDot ariaLabel="Evolución de las ventas en el período" />
                <div class="hero-spark-foot"><span>{fmtDayShort(parseDate(startDate))}</span><span>{fmtDayShort(parseDate(endDate))}</span></div>
              </div>
            {/snippet}
          </HeroPanel>

          <div class="stats-cards">
            <StatCard label="Ticket promedio" value={ventasView.a.ticket} format={fmtMoney} delta={ventasView.deltaTicket} deltaGood="up" sub="{fmtInt(ventasView.a.cantidad)} ventas en el período" accent="var(--st-blue)" delay={40}>
              {#snippet viz()}<Sparkline values={ventasView.buckets.map(b => b.ticket)} color="var(--st-blue)" height={34} width={220} fill={false} ariaLabel="Evolución del ticket promedio" />{/snippet}
            </StatCard>
            <StatCard label="Ventas confirmadas" value={ventasView.a.cantidad} format={fmtInt} delta={ventasView.deltaCantidad} deltaGood="up" sub="{fmtDec(ventasView.a.cantidad / Math.max(1, ventasView.dias), 1)} por día en promedio" accent="var(--st-teal)" delay={90}>
              {#snippet viz()}<Sparkline values={ventasView.buckets.map(b => b.count)} color="var(--st-teal)" variant="bars" height={34} width={220} ariaLabel="Ventas por período" />{/snippet}
            </StatCard>
            <StatCard label="Unidades vendidas" value={ventasView.a.unidades} format={fmtInt} delta={ventasView.deltaUnidades} deltaGood="up" sub="prom. {fmtDec(ventasView.a.unidades / Math.max(1, ventasView.a.cantidad), 1)} u. por venta" accent="var(--st-violet)" delay={140} />
            <StatCard label="Clientes activos" value={ventasView.a.clientes} format={fmtInt} delta={ventasView.deltaClientes} deltaGood="up" sub="de {totalClientes} clientes en cartera" accent="var(--st-amber)" delay={190} />
          </div>

          <SectionPanel title={`Ventas ${etiquetaVentas()}`}
            sub={ventasView.mejorBucket ? `El pico fue ${ventasView.mejorBucket.label} con ${fmtMoney(ventasView.mejorBucket.total)}.` : 'Sin ventas para graficar en este rango.'}
            delay={200} detailsLabel={`Ver tabla de ventas ${etiquetaVentas()}`}>
            {#snippet tools()}
              <div class="seg" role="group" aria-label="Agrupar ventas">
                {#each ['Diario', 'Semanal', 'Mensual', 'Anual'] as v (v)}
                  <button type="button" class:active={viewType === v} aria-pressed={viewType === v} onclick={() => (viewType = v)}>{v}</button>
                {/each}
              </div>
            {/snippet}
            {#if ventasView.sinDatos}
              {@render emptyState('No hay ventas confirmadas en este rango.')}
            {:else}
              <BarChart labels={ventasView.buckets.map(b => b.label)} values={ventasView.buckets.map(b => b.total)} formatValue={(n, l) => `${l}: ${fmtMoney(n)}`} formatTick={fmtMontoEje} ariaLabel="Ventas agrupadas por período" />
            {/if}
            {#snippet details()}
              <div class="data-block">
                <h4>Ventas {etiquetaVentas()} · detalle por período</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Período</th><th class="num">Ventas</th><th class="num">Unidades</th><th class="num">Total</th><th class="num">Ticket prom.</th></tr></thead>
                    <tbody>
                      {#each ventasView.buckets as b (b.label)}
                        <tr><td>{b.label}</td><td class="num">{fmtInt(b.count)}</td><td class="num">{fmtInt(b.unidades)}</td><td class="num">{fmtMoney(b.total)}</td><td class="num">{fmtMoney(b.ticket)}</td></tr>
                      {:else}
                        <tr><td colspan="5" class="muted">Sin ventas en el período.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <div class="grid-2">
            <SectionPanel title="Top clientes" sub="Quiénes sostienen la facturación del período." delay={260} detailsLabel="Ver tabla completa de clientes">
              <BarList items={ventasView.topClientes.map(c => ({ label: c.nombre, value: c.total, sub: `${fmtInt(c.facturas)} ventas · ${fmtInt(c.unidades)} u.`, color: 'var(--st-blue)' }))} format={fmtMoney} limit={5} emptyText="Sin ventas en el período." />
              {#if ventasView.topClientes.length > 5}<p class="panel-foot">Mostrando 5 de {ventasView.topClientes.length} clientes · el + muestra la tabla completa.</p>{/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Clientes ({ventasView.topClientes.length})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Cliente</th><th class="num">Ventas</th><th class="num">Unid.</th><th class="num">Total</th></tr></thead>
                      <tbody>
                        {#each ventasView.topClientes as c (c.nombre)}
                          <tr><td>{c.nombre}</td><td class="num">{fmtInt(c.facturas)}</td><td class="num">{fmtInt(c.unidades)}</td><td class="num">{fmtMoney(c.total)}</td></tr>
                        {:else}<tr><td colspan="4" class="muted">Sin clientes con ventas.</td></tr>{/each}
                      </tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>

            <SectionPanel title="Top productos" sub="Los que más facturaron en el período." delay={310} detailsLabel="Ver tabla completa de productos">
              <BarList items={ventasView.topProductos.map(p => ({ label: p.producto, value: p.total, sub: `${fmtInt(p.unidades)} u. · ${fmtPct(p.participacion, 1)} de la venta`, color: p.color }))} format={fmtMoney} limit={5} emptyText="Sin productos vendidos en el período." />
              {#if ventasView.topProductos.length > 5}<p class="panel-foot">Mostrando 5 de {ventasView.topProductos.length} productos · el + muestra la tabla completa.</p>{/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Productos ({ventasView.topProductos.length})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Producto</th><th class="num">Unid.</th><th class="num">Total</th><th class="num">% venta</th></tr></thead>
                      <tbody>
                        {#each ventasView.topProductos as p (p.producto)}
                          <tr><td>{p.producto}</td><td class="num">{fmtInt(p.unidades)}</td><td class="num">{fmtMoney(p.total)}</td><td class="num">{fmtPct(p.participacion, 1)}</td></tr>
                        {:else}<tr><td colspan="4" class="muted">Sin productos vendidos.</td></tr>{/each}
                      </tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>
          </div>

          <SectionPanel title={`Meta mensual · ${fullMonthName(new Date())}`}
            sub={metaMensual > 0 ? `Meta ${formatCurrency(metaMensual)} · proyección del mes ${formatCurrency(forecastProyeccion)}.` : `Sin meta definida · proyección del mes ${formatCurrency(forecastProyeccion)}.`}
            delay={340} detailsLabel="Ver detalle de la meta mensual">
            <div class="meta-progress-wrap">
              <div class="meta-progress-bar"><div class="meta-progress-fill" style="width: {metaPorcentaje}%"></div></div>
              <span class="meta-progress-text">{metaPorcentaje.toFixed(1)}%</span>
            </div>
            <p class="hero-note" style="margin-top:.2rem">
              Facturado del mes: <strong>{formatCurrency(forecastVentasActuales)}</strong> · faltante para la meta: <strong>{formatCurrency(metaRestante)}</strong>
            </p>
            {#snippet details()}
              <div class="data-block">
                <h4>Editar meta mensual</h4>
                {#if metaEditable}
                  <div class="filter-row">
                    <label class="field inline-field"><span>$</span><input type="number" min="0" bind:value={metaInputValue} aria-label="Meta mensual" /></label>
                    <button type="button" class="btn btn-sm btn-primary" onclick={saveMeta}>Guardar</button>
                    <button type="button" class="btn btn-sm" onclick={() => (metaEditable = false)}>Cancelar</button>
                  </div>
                {:else}
                  <div class="filter-row">
                    <span>Meta actual: <strong>{formatCurrency(metaMensual)}</strong></span>
                    <button type="button" class="btn btn-sm" onclick={startEditMeta}>Editar meta</button>
                  </div>
                {/if}
                <p class="table-note">Días transcurridos del mes: {forecastDiasTranscurridos} de {forecastDiasTotales} · promedio diario {formatCurrency(forecastPromedioDiario)}.</p>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel title="Recurrencia de clientes" sub="Cuántos clientes vuelven a comprar y cuánto aportan a la facturación." delay={380} detailsLabel="Ver detalle de recurrencia">
            {#snippet tools()}
              <div class="seg" role="group" aria-label="Período de recurrencia">
                {#each [['6m', '6 meses'], ['12m', '12 meses'], ['24m', '24 meses'], ['all', 'Toda']] as [id, label] (id)}
                  <button type="button" class:active={recPeriod === id} onclick={() => (recPeriod = id as RecPeriod)}>{label}</button>
                {/each}
              </div>
              <div class="seg" role="group" aria-label="Modo de conteo">
                <button type="button" class:active={recCountMode === 'ocasiones'} onclick={() => (recCountMode = 'ocasiones')}>Ocasiones</button>
                <button type="button" class:active={recCountMode === 'facturas'} onclick={() => (recCountMode = 'facturas')}>Facturas</button>
              </div>
            {/snippet}
            <div class="rec-kpis">
              <div class="rec-kpi"><span class="rec-kpi-label">Clientes activos</span><span class="rec-kpi-value">{recurrencia.activos}</span><span class="rec-kpi-sub">únicos con 1 compra: {recurrencia.unicos}</span></div>
              <div class="rec-kpi"><span class="rec-kpi-label">Clientes recurrentes</span><span class="rec-kpi-value">{recurrencia.recurrentes}</span><span class="rec-kpi-sub">2 compras o más</span></div>
              <div class="rec-kpi"><span class="rec-kpi-label">Tasa de recurrencia</span><span class="rec-kpi-value">{recurrencia.tasaRecurrencia.toFixed(1)}%</span><span class="rec-kpi-sub">{recurrencia.recurrentes} / {recurrencia.activos}</span></div>
              <div class="rec-kpi"><span class="rec-kpi-label">% facturación recurrentes</span><span class="rec-kpi-value">{recurrencia.pctFacturacionRecurrentes.toFixed(1)}%</span><span class="rec-kpi-sub">{formatCurrency(recurrencia.facturacionRecurrentes)}</span></div>
              <div class="rec-kpi"><span class="rec-kpi-label">Intervalo promedio</span><span class="rec-kpi-value">{recurrencia.intervaloPromedio != null ? recurrencia.intervaloPromedio.toFixed(1) + ' d' : '—'}</span><span class="rec-kpi-sub">{recurrencia.intervalosCount} intervalos</span></div>
            </div>
            <p class="rec-interpretacion">{recurrencia.interpretacion}</p>
            {#snippet details()}
              <div class="data-block">
                <h4>Top 10 clientes recurrentes</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Cliente</th><th class="num">Compras</th><th class="num">Facturas</th><th class="num">Facturación</th><th class="num">Ticket prom.</th><th class="num">Última</th></tr></thead>
                    <tbody>
                      {#each recurrencia.topRecurrentes.slice(0, 10) as c (c.cliente)}
                        <tr><td>{c.cliente}</td><td class="num">{c.compras}</td><td class="num">{c.facturas}</td><td class="num">{formatCurrency(c.facturacion)}</td><td class="num">{formatCurrency(c.ticketProm)}</td><td class="num">{formatFechaMs(c.ultima)}</td></tr>
                      {:else}<tr><td colspan="6" class="muted">Sin clientes recurrentes en el período.</td></tr>{/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        {/if}
      {:else if activeTab === 'entregas'}
        {#if entregasLoading && !entregasLoaded}
          {@render emptyState('Cargando tiempos de entrega…')}
        {:else if entregasError && !entregasLoaded}
          <div class="panel-card" style="padding:1rem"><p class="panel-sub">No se pudieron cargar las entregas: {entregasError}</p><button type="button" class="btn btn-sm btn-primary" onclick={() => loadEntregas(true)}>Reintentar</button></div>
        {:else}
          <HeroPanel eyebrow="Tiempos de entrega" periodLabel={`${fmtFechaInput(startDate)} – ${fmtFechaInput(endDate)}`}>
            <p class="hero-kicker">Pedidos entregados en 7 días o menos</p>
            <div class="hero-number">
              {#if entregasKpi.n > 0}<AnimatedNumber value={entregasKpi.pctLe7} format={(n) => fmtPct(n, 1)} delay={40} />{:else}—{/if}
            </div>
            <div class="hero-context">
              {#if entregasKpi.n > 0 && entregasPrev}<TrendPill delta={entregasKpi.pctLe7 - entregasPrev.pctLe7} unit="pp" goodWhen="up" size="md" />{/if}
              <span>
                {#if entregasPrev}vs. {fmtPct(entregasPrev.pctLe7)} del período anterior{:else}sin período anterior comparable{/if}
              </span>
            </div>
            <p class="hero-note">
              {#if entregasKpi.n > 0}
                {fmtInt(entregasKpi.le7)} de {fmtInt(entregasKpi.n)} pedidos entregados · promedio {fmtDays(entregasKpi.prom)} · {fmtInt(entregasKpi.pendientes)} pendientes de entrega.
              {:else}
                No hay entregas registradas en este rango. Probá ampliar las fechas.
              {/if}
            </p>
            {#snippet viz()}
              <div class="hero-donut">
                <DonutRing segments={entregasDonut} size={172} thickness={18} centerValue={entregasKpi.n > 0 ? fmtInt(entregasKpi.n) : '—'} centerLabel="entregas" ariaLabel="Distribución de demoras" />
                <ul class="mini-legend">
                  {#each entregasBuckets as b, i (b.label)}
                    <li><span class="legend-dot" style:--dot={TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length]}></span><span class="legend-label">{b.label}</span><span class="legend-val">{fmtPct(b.pct, 0)}</span></li>
                  {/each}
                </ul>
              </div>
            {/snippet}
          </HeroPanel>

          <div class="stats-cards">
            <StatCard label="Promedio de entrega" value={entregasKpi.prom ?? 0} format={(n) => (entregasKpi.prom == null ? '—' : fmtDays(n))} delta={entregasPrev && entregasKpi.prom != null ? entregasKpi.prom - entregasPrev.prom : null} deltaGood="down" deltaUnit="dias" sub="{fmtInt(entregasKpi.n)} entregas analizadas" accent="var(--st-blue)" delay={40} />
            <StatCard label="Pedido típico (mediana)" value={entregasKpi.med ?? 0} format={(n) => (entregasKpi.med == null ? '—' : fmtDays(n))} sub="La mitad de los pedidos tardó menos que esto" accent="var(--st-teal)" delay={90} />
            <StatCard label="Peor 10% (p90)" value={entregasKpi.p90 ?? 0} format={(n) => (entregasKpi.p90 == null ? '—' : fmtDays(n, 0))} sub="9 de cada 10 pedidos se entregaron antes" accent="var(--st-amber)" delay={140} />
            <StatCard label="Entregas > 30 días" value={entregasKpi.gt30} format={fmtInt} sub="{entregasKpi.n > 0 ? fmtPct((entregasKpi.gt30 / entregasKpi.n) * 100, 1) : '—'} del total · {fmtInt(entregasKpi.pendientes)} pendientes" accent="var(--st-red)" delay={190} />
          </div>

          <div class="grid-2">
            <SectionPanel title="Distribución de demoras"
              sub={entregasKpi.n > 0 ? `${fmtInt(entregasKpi.n)} entregas en el período; ${fmtPct(entregasKpi.pctLe7, 1)} llegaron en 7 días o menos.` : 'Sin entregas para distribuir.'}
              delay={220} detailsLabel="Ver entregas por rango, tipo y factura">
              <BarList items={entregasBuckets.map((b, i) => ({ label: b.label, value: b.n, sub: `${fmtPct(b.pct, 1)} de las entregas`, color: TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length] }))} format={fmtInt} emptyText="Sin entregas en el período." />
              {#if entregasTipos.some(t => t.facturas > 0)}
                <div class="type-strip">
                  <span class="type-strip-title">Por tipo de pedido</span>
                  <ul>
                    {#each entregasTipos as t, i (t.key)}
                      {#if t.facturas > 0}
                        <li><span class="legend-dot" style:--dot={TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length]}></span><span>{t.label}</span><strong>{t.prom != null ? fmtDays(t.prom, 1) : '—'}</strong><span class="muted">({fmtInt(t.facturas)})</span></li>
                      {/if}
                    {/each}
                  </ul>
                </div>
              {/if}
              {#snippet details()}
                <div class="detail-stack">
                  <div class="data-block">
                    <h4>Entregas por rango</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead><tr><th>Rango</th><th class="num">Entregas</th><th class="num">% del total</th></tr></thead>
                        <tbody>{#each entregasBuckets as b, i (b.label)}<tr><td><span class="table-tag"><i style:background={TIPO_COLORS_LIST[i % TIPO_COLORS_LIST.length]}></i>{b.label}</span></td><td class="num">{fmtInt(b.n)}</td><td class="num">{fmtPct(b.pct, 1)}</td></tr>{/each}</tbody>
                      </table>
                    </div>
                  </div>
                  <div class="data-block">
                    <h4>Promedio por tipo de pedido y ajustes</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead><tr><th>Tipo</th><th class="num">Facturas</th><th class="num">Solo</th><th class="num">Prom.</th><th class="num">Mediana</th><th class="num">P90</th><th></th></tr></thead>
                        <tbody>
                          {#each entregasTipos as t (t.key)}
                            <tr>
                              <td>{t.label}</td><td class="num">{fmtInt(t.facturas)}</td><td class="num">{fmtInt(t.solo)}</td><td class="num">{t.prom != null ? fmtDays(t.prom) : '—'}</td><td class="num">{t.med != null ? fmtDays(t.med) : '—'}</td><td class="num">{t.p90 != null ? fmtDays(t.p90, 0) : '—'}</td>
                              <td>{#if t.detalle.length > 0}<button type="button" class="chip" onclick={() => (tiposExpand = { ...tiposExpand, [t.key]: !tiposExpand[t.key] })}>{tiposExpand[t.key] ? 'Ocultar' : 'Ajustar'}</button>{/if}</td>
                            </tr>
                            {#if tiposExpand[t.key]}
                              {#each t.detalle as d (d.key)}
                                <tr class="tipo-detalle-row">
                                  <td class="tipo-sub">{d.display}{#if d.quitado} <em>(fuera del cálculo)</em>{/if}</td>
                                  <td class="num">{fmtInt(d.facturas)}</td><td class="num">{fmtInt(d.unidades)} u.</td><td class="num">{d.prom != null ? fmtDays(d.prom) : '—'}</td><td class="num">{d.med != null ? fmtDays(d.med) : '—'}</td>
                                  <td colspan="2">
                                    <select class="mini-sel" value={valorSubgrupo(d.key, d.auto)} onchange={(e) => cambiarSubgrupo(d.key, (e.currentTarget as HTMLSelectElement).value, d.auto)} aria-label="Mover subgrupo">
                                      {#each TIPOS_PEDIDO as tp (tp.key)}<option value={tp.key}>{tp.label}</option>{/each}
                                      <option value="__quitar">Quitar del cálculo</option>
                                    </select>
                                    {#if tiposOverrides[d.key] !== undefined}<button type="button" class="chip" onclick={() => revertirSubgrupo(d.key)}>↩ Auto</button>{/if}
                                  </td>
                                </tr>
                              {/each}
                            {/if}
                          {/each}
                        </tbody>
                      </table>
                    </div>
                    <p class="table-note">Cada ítem se clasifica por tipo. En <strong>Ajustar</strong> podés mover un subgrupo a otro tipo o quitarlo del cálculo; se guarda en esta máquina.</p>
                  </div>
                  {#if entregasMensual.length > 0}
                    <div class="data-block">
                      <h4>Promedio mensual (por fecha de entrega)</h4>
                      <div class="table-scroll">
                        <table class="data-table">
                          <thead><tr><th>Mes</th><th class="num">Entregas</th><th class="num">Promedio</th><th class="num">Mediana</th></tr></thead>
                          <tbody>{#each entregasMensual as m (m.key)}<tr><td>{m.label}</td><td class="num">{fmtInt(m.n)}</td><td class="num">{m.prom != null ? fmtDays(m.prom) : '—'}</td><td class="num">{m.med != null ? fmtDays(m.med) : '—'}</td></tr>{/each}</tbody>
                        </table>
                      </div>
                    </div>
                  {/if}
                  <div class="data-block">
                    <h4>Entregas por factura ({fmtInt(entregasRows.length)})</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead><tr><th>Factura</th><th>Cliente</th><th>Facturada</th><th>Entregada</th><th class="num">Días</th></tr></thead>
                        <tbody>
                          {#each entregasRows.slice(0, 80) as r (r.id)}
                            <tr><td class="mono">{r.numero}</td><td>{r.cliente}</td><td>{r.fecha}</td><td>{r.entregado}</td><td class="num">{r.dias != null ? fmtDays(r.dias) : '—'}</td></tr>
                          {:else}<tr><td colspan="5" class="muted">Sin entregas en el período.</td></tr>{/each}
                        </tbody>
                      </table>
                    </div>
                    {#if entregasRows.length > 80}<p class="table-note">Mostrando las 80 entregas más recientes de {fmtInt(entregasRows.length)}.</p>{/if}
                  </div>
                </div>
              {/snippet}
            </SectionPanel>

            <SectionPanel title="Productos que más demoran" sub="Promedio de días desde la factura hasta la entrega." delay={280} detailsLabel="Ver tabla detallada por producto">
              <div class="filter-row">
                <label class="field search-field"><span class="sr-only">Buscar producto</span><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg><input type="search" placeholder="Buscar producto…" bind:value={entSearch} /></label>
                <label class="field inline-field"><span>Mín. facturas</span><input type="number" min="1" value={entregasMinN} oninput={(e) => { entregasMinN = Math.max(1, Number((e.currentTarget as HTMLInputElement).value) || 1); onMinNInput(); }} aria-label="Mínimo de facturas" /></label>
                <div class="seg sm" role="group" aria-label="Ordenar productos">
                  <button type="button" class:active={entregasSort === 'prom'} onclick={() => setEntregasSort('prom')}>Más lentos</button>
                  <button type="button" class:active={entregasSort === 'facturas'} onclick={() => setEntregasSort('facturas')}>Más facturados</button>
                </div>
              </div>
              <BarList items={entregasProductosVis.map(p => ({ label: p.display, value: p.prom, sub: `${fmtInt(p.facturas)} facturas · mediana ${fmtDays(p.med)} · p90 ${fmtDays(p.p90, 0)}`, color: 'var(--st-blue)' }))} format={(n) => fmtDays(n)} limit={6} emptyText="Ningún producto cumple con el filtro." />
              {#if entregasProductosVis.length > 6}<p class="panel-foot">Mostrando 6 de {entregasProductosVis.length} productos · el + muestra la tabla completa.</p>{/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Detalle por producto ({fmtInt(entregasProductosVis.length)})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Producto</th><th class="num">Facturas</th><th class="num">Unid.</th><th class="num">Prom.</th><th class="num">Mediana</th><th class="num">P90</th></tr></thead>
                      <tbody>
                        {#each entregasProductosVis as p (p.producto)}
                          <tr><td>{p.display}</td><td class="num">{fmtInt(p.facturas)}</td><td class="num">{fmtInt(p.unidades)}</td><td class="num">{fmtDays(p.prom)}</td><td class="num">{fmtDays(p.med)}</td><td class="num">{fmtDays(p.p90, 0)}</td></tr>
                        {:else}<tr><td colspan="6" class="muted">Ningún producto cumple con el filtro.</td></tr>{/each}
                      </tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>
          </div>
        {/if}
      {:else if activeTab === 'formas-pago'}
        {#if pagosLoading && !pagosLoaded}
          {@render emptyState('Cargando pagos…')}
        {:else if pagosError && !pagosLoaded}
          <div class="panel-card" style="padding:1rem"><p class="panel-sub">No se pudieron cargar los pagos: {pagosError}</p><button type="button" class="btn btn-sm btn-primary" onclick={() => loadPagos(true)}>Reintentar</button></div>
        {:else}
          <HeroPanel eyebrow="Formas de pago" periodLabel={VENTANA_LABEL[pagoPeriodo === 'all' ? 'all' : pagoPeriodo]}>
            <p class="hero-kicker">Cobraste en el período</p>
            <div class="hero-number"><AnimatedNumber value={pagosTotalesPeriodo} format={fmtMoney} delay={40} /></div>
            <div class="hero-context">
              <TrendPill delta={pagosDeltas.total} goodWhen="up" size="md" />
              <span>
                {#if pagosPrev}vs. {fmtMoney(pagosPrev.total)} del período anterior{:else}sin período anterior comparable{/if}
              </span>
            </div>
            <p class="hero-note">
              {#if pagosPeriodo.length === 0}
                No hay pagos registrados en este período.
              {:else}
                {fmtInt(pagosPeriodo.length)} pagos de {fmtInt(pagosClientesPeriodo)} clientes · promedio {fmtMoney(pagosPromedioPeriodo)} por pago.
              {/if}
            </p>
            {#snippet viz()}
              <div class="hero-donut">
                <DonutRing segments={pagosMetodos} size={172} thickness={17} ariaLabel="Pagos por método">
                  {#snippet center()}<span class="donut-center-big"><AnimatedNumber value={pagosTotalesPeriodo} format={fmtMoneyCompact} /></span><span class="donut-center-cap">cobrado</span>{/snippet}
                </DonutRing>
                <ul class="mini-legend">
                  {#each pagosMetodos as m (m.key)}<li><span class="legend-dot" style:--dot={m.color}></span><span class="legend-label">{m.label}</span><span class="legend-val">{fmtPct(m.pct, 0)}</span></li>{/each}
                </ul>
              </div>
            {/snippet}
          </HeroPanel>

          <div class="stats-cards">
            <StatCard label="Pagos recibidos" value={pagosPeriodo.length} format={fmtInt} delta={pagosDeltas.count} deltaGood="up" sub="en el período seleccionado" accent="var(--st-blue)" delay={40}>
              {#snippet viz()}<Sparkline values={pagosBuckets.map(b => b.total)} color="var(--st-blue)" variant="bars" height={34} width={220} ariaLabel="Cobranza por mes" />{/snippet}
            </StatCard>
            <StatCard label="Promedio por pago" value={pagosPromedioPeriodo} format={fmtMoney} delta={pagosDeltas.promedio} deltaGood="up" sub="Ticket medio cobrado" accent="var(--st-teal)" delay={90} />
            <StatCard label="Clientes que pagaron" value={pagosClientesPeriodo} format={fmtInt} delta={pagosDeltas.clientes} deltaGood="up" sub="en el período seleccionado" accent="var(--st-violet)" delay={140} />
            <StatCard label="Método principal" text={pagosPrincipal?.label ?? '—'} sub={pagosPrincipal ? `${fmtPct(pagosPrincipal.pct, 1)} de los pagos · ${fmtMoney(pagosPrincipal.total)}` : 'Sin pagos en el período'} accent={pagosPrincipal?.color ?? 'var(--st-amber)'} delay={190} />
          </div>

          <SectionPanel title="Cobranza por mes" sub={pagosPeriodo.length ? `Se cobraron ${fmtMoney(pagosTotalesPeriodo)} en ${fmtInt(pagosPeriodo.length)} pagos.` : 'Sin cobranzas en el período.'} delay={220} detailsLabel="Ver cobranza por mes">
            {#if pagosBuckets.length === 0}
              {@render emptyState('No hay pagos registrados en este período.')}
            {:else}
              <BarChart labels={pagosBuckets.map(b => b.label)} values={pagosBuckets.map(b => b.total)} formatValue={(n, l) => `${l}: ${fmtMoney(n)}`} formatTick={fmtMontoEje} color="var(--st-teal)" ariaLabel="Cobranza por mes" />
            {/if}
            {#snippet details()}
              <div class="data-block">
                <h4>Cobranza por mes · detalle</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Mes</th><th class="num">Pagos</th><th class="num">Cobrado</th><th class="num">Promedio</th></tr></thead>
                    <tbody>
                      {#each pagosBuckets as b (b.sortKey)}<tr><td>{b.label}</td><td class="num">{fmtInt(b.count)}</td><td class="num">{fmtMoney(b.total)}</td><td class="num">{fmtMoney(b.count ? b.total / b.count : 0)}</td></tr>{:else}<tr><td colspan="4" class="muted">Sin pagos en el período.</td></tr>{/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <div class="grid-2">
            <SectionPanel title="Métodos de pago" sub="Participación por cantidad de pagos y monto cobrado." delay={280} detailsLabel="Ver tabla de métodos de pago">
              {#if pagosMetodos.length === 0}
                {@render emptyState('Sin pagos en el período.')}
              {:else}
                <div class="method-layout">
                  <DonutRing segments={pagosMetodos} size={172} thickness={17} centerValue={fmtInt(pagosPeriodo.length)} centerLabel="pagos" ariaLabel="Distribución de métodos de pago" />
                  <ul class="method-legend">
                    {#each pagosMetodos as m (m.key)}
                      <li>
                        <span class="legend-dot" style:--dot={m.color}></span>
                        <div class="method-copy">
                          <div class="method-top"><strong>{m.label}</strong><span>{fmtPct(m.pct, 1)}</span></div>
                          <div class="method-track"><span style:width="{m.pct}%" style:--bar={m.color}></span></div>
                          <span class="method-sub">{fmtInt(m.count)} pagos · {fmtMoney(m.total)} · {fmtPct(m.pctMonto, 1)} del monto</span>
                        </div>
                      </li>
                    {/each}
                  </ul>
                </div>
              {/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Pagos por método</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Método</th><th class="num">Pagos</th><th class="num">% pagos</th><th class="num">Monto</th><th class="num">% monto</th></tr></thead>
                      <tbody>{#each pagosMetodos as m (m.key)}<tr><td><span class="table-tag"><i style:background={m.color}></i>{m.label}</span></td><td class="num">{fmtInt(m.count)}</td><td class="num">{fmtPct(m.pct, 1)}</td><td class="num">{fmtMoney(m.total)}</td><td class="num">{fmtPct(m.pctMonto, 1)}</td></tr>{:else}<tr><td colspan="5" class="muted">Sin pagos en el período.</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>

            <SectionPanel title="Clientes que más pagaron" sub="Ranking según el filtro de búsqueda y orden." delay={330} detailsLabel="Ver tabla completa de clientes">
              <div class="filter-row">
                <label class="field search-field"><span class="sr-only">Buscar cliente</span><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg><input type="search" placeholder="Buscar cliente…" bind:value={pagoQuery} /></label>
                <label class="field inline-field"><span>Ordenar por</span><select bind:value={pagoSort}><option value="total">Total pagado</option><option value="pagos">Cantidad de pagos</option><option value="ultimo">Último pago</option></select></label>
              </div>
              <BarList items={clientesPagoStats.map(c => ({ label: c.cliente, value: c.total, sub: `${fmtInt(c.count)} pagos · último ${formatFechaPago(c.ultimo)}`, color: 'var(--st-blue)' }))} format={fmtMoney} limit={6} emptyText="Ningún cliente coincide con la búsqueda." />
              {#if clientesPagoStats.length > 6}<p class="panel-foot">Mostrando 6 de {clientesPagoStats.length} clientes filtrados · el + muestra la tabla completa.</p>{/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Detalle por cliente ({fmtInt(clientesPagoStats.length)})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Cliente</th><th class="num">Pagos</th><th class="num">Total</th><th class="num">Promedio</th><th>Preferido</th><th class="num">Último pago</th></tr></thead>
                      <tbody>
                        {#each clientesPagoStats as c (c.key)}
                          <tr><td>{c.cliente}</td><td class="num">{fmtInt(c.count)}</td><td class="num">{fmtMoney(c.total)}</td><td class="num">{fmtMoney(c.promedio)}</td><td><span class="table-tag"><i style:background={metodoColor(c.preferido)}></i>{c.preferido}{#if c.mixto} (mixto){/if}</span></td><td class="num">{formatFechaPago(c.ultimo)}</td></tr>
                        {:else}<tr><td colspan="6" class="muted">Ningún cliente coincide con la búsqueda.</td></tr>{/each}
                      </tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>
          </div>
        {/if}
      {:else if activeTab === 'demanda'}
        {#if demandaLoading && !demandaLoaded}
          {@render emptyState('Cargando curva de demanda…')}
        {:else if demandaError && !demandaLoaded}
          <div class="panel-card" style="padding:1rem"><p class="panel-sub">No se pudo cargar la demanda: {demandaError}</p><button type="button" class="btn btn-sm btn-primary" onclick={() => loadDemanda(true)}>Reintentar</button></div>
        {:else if !demandaView || demandaView.sinDatos}
          {@render emptyState('Sin historial suficiente para proyectar (hacen falta pedidos en semanas anteriores a la actual).')}
        {:else}
          <HeroPanel eyebrow="Plan de producción" periodLabel={`${VENTANA_LABEL[demandaVentana]} de historia · próximas ${DEMANDA_HORIZONTE} semanas`}>
            <p class="hero-kicker">Producí más para la semana del</p>
            <div class="hero-number">{demandaView.semanasMas[0]?.label ?? '—'}</div>
            <div class="hero-context">
              {#if demandaView.semanasMas.length > 0}
                <span class="action-tag good">Producir más</span>
                {#if demandaView.semanasMas.length > 1}<span>También: {demandaView.semanasMas.slice(1).map(w => w.label).join(' · ')}</span>{:else}<span>Es la semana con más unidades previstas</span>{/if}
              {/if}
            </div>
            <p class="hero-note">
              {#if demandaView.topProductos.length > 0}Priorizá {demandaView.topProductos.map(p => p.producto).join(' y ')}.{/if}
              {#if demandaView.semanasMenos.length > 0} No conviene producir de más las semanas del {demandaView.semanasMenos.map(w => w.label).join(', ')}.{/if}
            </p>
            {#snippet viz()}
              <div class="hero-spark">
                <div class="hero-spark-head"><span>Próximas {DEMANDA_HORIZONTE} semanas</span><span class="hero-spark-unit">unidades a producir</span></div>
                <WeekStrip weeks={demandaView.plan.map(w => ({ label: w.label, unidades: w.unidades, accion: w.accion }))} max={demandaView.maxU} ariaLabel="Semanas para producir más, ritmo normal y semanas para frenar" />
                <div class="hero-spark-foot hero-legend">
                  <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-green)"></i>Producir más</span>
                  <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-blue)"></i>Normal</span>
                  <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-red)"></i>No conviene</span>
                </div>
              </div>
            {/snippet}
          </HeroPanel>

          <div class="stats-cards">
            <StatCard label="Semana pico" text={demandaView.semanasMas[0]?.label ?? '—'} sub={demandaView.semanasMas.length ? `~${fmtInt(demandaView.semanasMas[0].unidades)} unidades a producir` : 'Sin semanas con producción prevista'} accent="var(--st-green)" delay={40} />
            <StatCard label="Semanas para producir más" value={demandaView.semanasMas.length} format={fmtInt} sub={demandaView.semanasMas.length ? `Semanas del ${demandaView.semanasMas.map(w => w.label).join(' · ')}` : 'Sin picos claros'} accent="var(--st-green)" delay={90} />
            <StatCard label="Semanas para frenar" value={demandaView.semanasMenos.length} format={fmtInt} sub={demandaView.semanasMenos.length ? `Semanas del ${demandaView.semanasMenos.map(w => w.label).join(' · ')}` : 'Demanda estable'} accent="var(--st-red)" delay={140} />
            <StatCard label="Error estimado" value={demandaView.errorPct ?? 0} format={(n) => (demandaView.errorPct == null ? '—' : `±${fmtPct(n, 0)}`)} sub="Backtest del método · menor es mejor" accent="var(--st-violet)" delay={190} />
          </div>

          {#if demandaTruncada}<p class="panel-hint">Se alcanzó el tope de {DEMANDA_LIMIT} facturas: la historia puede estar recortada a los pedidos más recientes.</p>{/if}

          <SectionPanel title="Curva de demanda · histórico y pronóstico"
            sub={`Ventana de ${VENTANA_LABEL[demandaVentana]}: se esperan ~${fmtInt(demandaData?.pedidosProximas12 ?? 0)} pedidos en las próximas ${DEMANDA_HORIZONTE} semanas (${fmtSignedPct(demandaView.dd.deltaPedidosPct ?? 0)} vs. las últimas 12).`}
            delay={220} detailsLabel="Ver pronóstico semanal de pedidos">
            {#snippet tools()}
              <div class="chart-legend" aria-hidden="true"><span><i class="legend-line solid"></i>Real</span><span><i class="legend-line dashed"></i>Pronóstico</span></div>
            {/snippet}
            <LineChart labels={demandaView.labels} history={demandaView.histPed} forecast={demandaView.fcPed} bandLow={demandaView.bandLow} bandHigh={demandaView.bandHigh} formatValue={(n) => `${fmtInt(n)} pedidos`} ariaLabel="Histórico y pronóstico de pedidos por semana" />
            {#snippet details()}
              <div class="data-block">
                <h4>Semana a semana · pronóstico</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Semana</th><th class="num">Pedidos est.</th><th class="num">Rango probable</th><th class="num">Unidades</th></tr></thead>
                    <tbody>{#each demandaView.fc as w (w.key)}<tr><td>{w.label}</td><td class="num">{fmtInt(w.pedidos)}</td><td class="num">{fmtInt(w.pedidosLow)} – {fmtInt(w.pedidosHigh)}</td><td class="num">{fmtInt(w.unidades)}</td></tr>{/each}</tbody>
                  </table>
                </div>
                <p class="table-note">La banda naranja del gráfico es el rango probable según el error histórico del backtest. Método: {demandaView.dd.metodoPedidos}.</p>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel title="Unidades por tipo de pedido"
            sub={`Cada tipo se pronostica por separado (${demandaView.dd.metodoUnidades}). Próximas 4 semanas: ${demandaView.tipos4.map(t => `${t.label} ~${fmtInt(t.unidades)}`).join(' · ')}.`}
            delay={250} detailsLabel="Ver tabla de unidades por tipo">
            <MultiLineChart labels={demandaView.labels} histCount={demandaView.histN} series={demandaView.tiposSeries.map(t => ({ label: t.label, color: t.color, hist: t.hist, fc: t.fc }))} formatValue={(n) => `${fmtInt(n)} u.`} ariaLabel="Unidades por tipo de pedido: histórico y pronóstico" />
            {#snippet details()}
              <div class="data-block">
                <h4>Unidades por tipo de pedido</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Tipo</th><th class="num">Últimas 4 sem</th><th class="num">Próx. 4 sem</th><th class="num">Próx. 12 sem</th><th class="num">% 12 sem</th></tr></thead>
                    <tbody>{#each demandaView.tiposSeries as t (t.key)}<tr><td><span class="table-tag"><i style:background={t.color}></i>{t.label}</span></td><td class="num">{fmtInt(t.hist4)}</td><td class="num">{fmtInt(t.fc4)}</td><td class="num">{fmtInt(t.fc12)}</td><td class="num">{fmtPct(t.pct12, 1)}</td></tr>{/each}</tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel title="Productos que más se van a mover (top 10)"
            sub={`Productos exactos con mayor producción proyectada para las próximas ${DEMANDA_HORIZONTE} semanas. Línea sólida = historia; punteada = pronóstico.`}
            delay={280} detailsLabel="Ver tabla del top 10 de productos">
            {#if demandaView.topProductosSeries.length === 0}
              {@render emptyState('Ningún producto tiene historia suficiente para pronosticar (mínimo 10 unidades en ≥3 semanas).')}
            {:else}
              <MultiLineChart labels={demandaView.labels} histCount={demandaView.histN} series={demandaView.topProductosSeries.map(p => ({ label: p.producto, color: p.color, hist: p.hist, fc: p.fc }))} height={300} formatValue={(n) => `${fmtInt(n)} u.`} ariaLabel="Productos que más se van a mover: histórico y pronóstico top 10" />
            {/if}
            {#snippet details()}
              <div class="data-block">
                <h4>Top 10 de productos · historia y pronóstico</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Producto</th><th>Tipo</th><th class="num">Últimas 4 sem</th><th class="num">Próx. 4 sem</th><th class="num">Próx. 12 sem</th><th class="num">Variación</th></tr></thead>
                    <tbody>
                      {#each demandaView.topProductosSeries as p (p.producto)}
                        <tr><td><span class="table-tag"><i style:background={p.color}></i>{p.producto}</span></td><td>{TIPO_COLOR[p.categoria] ? (TIPOS_PEDIDO.find(t => t.key === p.categoria)?.label ?? p.categoria) : p.categoria}</td><td class="num">{fmtInt(p.hist4)}</td><td class="num">{fmtInt(p.fc4)}</td><td class="num">{fmtInt(p.fc12)}</td><td class="num">{p.deltaPct != null ? fmtSignedPct(p.deltaPct) : '—'}</td></tr>
                      {:else}<tr><td colspan="6" class="muted">Sin productos elegibles.</td></tr>{/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel title={`Plan de producción · próximas ${DEMANDA_HORIZONTE} semanas`} sub="Unidades a producir por semana: empujá las semanas verdes y frená en las rojas." delay={310} detailsLabel="Ver plan semanal de producción">
            <div class="plan-legend" aria-hidden="true">
              <span><i class="legend-dot" style:--dot="var(--st-green)"></i>Producir más</span>
              <span><i class="legend-dot" style:--dot="var(--st-blue)"></i>Ritmo normal</span>
              <span><i class="legend-dot" style:--dot="var(--st-red)"></i>No conviene producir de más</span>
            </div>
            <BarChart labels={demandaView.plan.map(w => w.label)} values={demandaView.plan.map(w => w.unidades)} colors={demandaView.plan.map(w => ACCION_COLOR[w.accion])} formatValue={(n, l) => `${l}: ${fmtInt(n)} u.`} formatTick={(n) => `${fmtInt(n)} u.`} ariaLabel="Unidades a producir por semana según el plan" />
            {#snippet details()}
              <div class="data-block">
                <h4>Plan semanal de producción</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Semana del</th><th>Acción</th><th class="num">Unidades a producir</th><th class="num">Vs. promedio</th><th class="num">Pedidos est.</th></tr></thead>
                    <tbody>
                      {#each demandaView.plan as w (w.key)}
                        <tr><td>{w.label}</td><td><span class="table-tag"><i style:background={ACCION_COLOR[w.accion]}></i>{ACCION_LABEL[w.accion]}</span></td><td class="num">{fmtInt(w.unidades)}</td><td class="num">{demandaView.promU > 0 ? fmtSignedPct(((w.unidades - demandaView.promU) / demandaView.promU) * 100) : '—'}</td><td class="num">{fmtInt(w.pedidos)}</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
                <p class="table-note">Semanas verdes: las 3 con más unidades previstas. Semanas rojas: las 3 con menos. El resto mantiene ritmo normal.</p>
              </div>
            {/snippet}
          </SectionPanel>

          <div class="grid-2">
            <SectionPanel title="Producir más en estas semanas" sub="Las 3 semanas con más unidades previstas. Adelantá stock y coordiná entregas." delay={340} detailsLabel="Ver detalle de semanas para producir más">
              {#if demandaView.semanasMas.length === 0}
                {@render emptyState('No hay semanas con pico claro en este rango.')}
              {:else}
                <BarList items={demandaView.semanasMas.map(w => ({ label: `Semana del ${w.label}`, value: w.unidades, sub: demandaView.topProductos.length ? `Priorizá: ${demandaView.topProductos.map(p => p.producto).join(' · ')}` : 'Producí de más', color: 'var(--st-green)' }))} format={(n) => `~${fmtInt(n)} u.`} max={demandaView.maxU} />
                <p class="panel-foot">El botón + muestra el detalle de estas semanas.</p>
              {/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Semanas para producir más</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Semana del</th><th class="num">Unidades a producir</th><th>Productos a priorizar</th></tr></thead>
                      <tbody>{#each demandaView.semanasMas as w (w.key)}<tr><td>{w.label}</td><td class="num">{fmtInt(w.unidades)}</td><td>{demandaView.topProductos.map(p => p.producto).join(' · ') || '—'}</td></tr>{:else}<tr><td colspan="3" class="muted">Sin semanas con pico claro.</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>

            <SectionPanel title="No conviene producir de más" sub="Las 3 semanas con menos demanda prevista. Evitá acumular stock y aprovechá para terminaciones o pedidos especiales." delay={380} detailsLabel="Ver detalle de semanas para frenar">
              {#if demandaView.semanasMenos.length === 0}
                {@render emptyState('No hay semanas flojas claras: la demanda se mantiene estable.')}
              {:else}
                <BarList items={demandaView.semanasMenos.map(w => ({ label: `Semana del ${w.label}`, value: w.unidades, sub: demandaView.promU > 0 ? `${fmtPct(Math.max(0, (1 - w.unidades / demandaView.promU) * 100), 0)} por debajo del promedio semanal` : 'Ritmo bajo de producción', color: 'var(--st-red)' }))} format={(n) => `~${fmtInt(n)} u.`} max={demandaView.maxU} />
                <p class="panel-foot">Barras más cortas = semanas con menos unidades previstas.</p>
              {/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Semanas para frenar</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Semana del</th><th class="num">Unidades a producir</th><th class="num">Vs. promedio</th></tr></thead>
                      <tbody>{#each demandaView.semanasMenos as w (w.key)}<tr><td>{w.label}</td><td class="num">{fmtInt(w.unidades)}</td><td class="num">{demandaView.promU > 0 ? fmtSignedPct(((w.unidades - demandaView.promU) / demandaView.promU) * 100) : '—'}</td></tr>{:else}<tr><td colspan="3" class="muted">Sin semanas flojas claras.</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>
          </div>

          <div class="grid-2">
            <SectionPanel title="Productos a priorizar" sub="Los que más unidades van a necesitar en las próximas 12 semanas." delay={420} detailsLabel="Ver tabla de productos a priorizar">
              <div class="filter-row">
                <label class="field search-field"><span class="sr-only">Buscar producto</span><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg><input type="search" placeholder="Buscar producto…" bind:value={demSearch} /></label>
              </div>
              <BarList items={demandaView.productosFiltrados.map(p => ({ label: p.producto, value: p.forecast12, sub: `${fmtPct(p.participacion, 1)} de lo que vas a producir${p.deltaPct != null ? ` · ${fmtSignedPct(p.deltaPct)} vs. últimas 12 sem` : ''}`, color: p.color }))} format={(n) => `~${fmtInt(n)} u.`} limit={6} emptyText="Ningún producto coincide con la búsqueda." />
              {#if demandaView.productosFiltrados.length > 6}<p class="panel-foot">Mostrando 6 de {demandaView.productosFiltrados.length} productos filtrados · el + muestra la tabla completa.</p>{/if}
              {#snippet details()}
                <div class="data-block">
                  <h4>Productos a priorizar ({fmtInt(demandaView.productosFiltrados.length)})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Producto</th><th class="num">Unid. hist. 12 sem</th><th class="num">A producir 12 sem</th><th class="num">Variación</th><th class="num">Participación</th></tr></thead>
                      <tbody>{#each demandaView.productosFiltrados as p (p.producto)}<tr><td>{p.producto}</td><td class="num">{fmtInt(p.unidadesPeriodo)}</td><td class="num">{fmtInt(p.forecast12)}</td><td class="num">{p.deltaPct != null ? fmtSignedPct(p.deltaPct) : '—'}</td><td class="num">{fmtPct(p.participacion, 1)}</td></tr>{:else}<tr><td colspan="5" class="muted">Sin productos para mostrar.</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>

            <SectionPanel title="Mix por tipo · próximas 4 semanas" sub="Participación estimada según el pronóstico por tipo." delay={460} detailsLabel="Ver tabla del mix por tipo">
              <BarList items={demandaView.tipos4.map(t => ({ label: t.label, value: t.unidades, sub: `${fmtPct(t.pct, 0)} de las unidades pronosticadas`, color: t.color }))} format={(n) => `~${fmtInt(n)} u.`} emptyText="Sin unidades para estimar el mix." />
              <p class="panel-foot">Sobre ~{fmtInt(demandaView.totalTipos4)} unidades estimadas para las próximas 4 semanas.</p>
              {#snippet details()}
                <div class="data-block">
                  <h4>Mix por tipo · próximas 4 semanas</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Tipo</th><th class="num">Unidades est.</th><th class="num">% del mix</th></tr></thead>
                      <tbody>{#each demandaView.tipos4 as t (t.key)}<tr><td><span class="table-tag"><i style:background={t.color}></i>{t.label}</span></td><td class="num">{fmtInt(t.unidades)}</td><td class="num">{fmtPct(t.pct, 1)}</td></tr>{:else}<tr><td colspan="3" class="muted">Sin unidades para estimar el mix.</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
              {/snippet}
            </SectionPanel>
          </div>
        {/if}
      {:else if activeTab === 'ciclo'}
        <HeroPanel eyebrow="Ciclo de compra" periodLabel={VENTANA_LABEL[cicloPeriodo]}>
          <p class="hero-kicker">Cada cuánto te compra un cliente típico</p>
          <div class="hero-number">
            {#if cicloData.intervaloMediana != null}<AnimatedNumber value={cicloData.intervaloMediana} format={(n) => `${Math.round(n)} d`} delay={40} />{:else}—{/if}
          </div>
          <div class="hero-context">
            <span>
              {#if cicloData.intervalosN > 0}mediana de {fmtInt(cicloData.intervalosN)} intervalos cerrados en el período{:else}sin intervalos cerrados en este período{/if}
            </span>
          </div>
          <p class="hero-note">
            {#if cicloData.clientesActivosPeriodo === 0}
              No hay clientes con compras confirmadas en este período.
            {:else}
              {fmtInt(cicloData.clientesConCiclo)} de {fmtInt(cicloData.clientesActivosPeriodo)} clientes activos tienen ciclo definido · promedio {fmtDays(cicloData.intervaloPromedio)} · 90% de los ciclos entre {fmtDays(cicloData.p10, 0)} y {fmtDays(cicloData.p90, 0)}.
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-donut">
              <DonutRing segments={cicloView.segmentos} size={172} thickness={17} centerValue={fmtInt(cicloData.clientesActivosPeriodo)} centerLabel="clientes activos" ariaLabel="Clientes por segmento de ciclo" />
              <ul class="mini-legend">
                {#each cicloView.segmentos as s (s.label)}<li><span class="legend-dot" style:--dot={s.color}></span><span class="legend-label">{s.label}</span><span class="legend-val">{fmtInt(s.value)} · {fmtPct(pctDe(s.value, cicloData.clientesActivosPeriodo), 0)}</span></li>{/each}
              </ul>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard label="Intervalos ≤ 30 días" value={cicloData.pctLe30} format={(n) => fmtPct(n, 1)} sub="{fmtInt(cicloData.intervalosN)} intervalos cerrados en el período" accent="var(--st-blue)" delay={40} />
          <StatCard label="Rango típico (p10–p90)" text={cicloData.p10 != null && cicloData.p90 != null ? `${Math.round(cicloData.p10)}–${Math.round(cicloData.p90)} d` : '—'} sub="90% de los ciclos caen dentro de este rango" accent="var(--st-teal)" delay={90} />
          <StatCard label="Por vencer" value={cicloData.porVencerN} format={fmtInt} sub="{formatCurrency(cicloData.facturacionPorVencer)} facturados en el período" accent="var(--st-amber)" delay={140} />
          <StatCard label="Vencidos" value={cicloData.vencidosN} format={fmtInt} sub="{formatCurrency(cicloData.facturacionVencidos)} facturados en el período" accent="var(--st-red)" delay={190} />
        </div>

        <div class="grid-2">
          <SectionPanel title="Duración de los ciclos" sub={cicloData.intervalosN > 0 ? 'Intervalos entre compras consecutivas cerrados en el período.' : 'Sin intervalos cerrados en el período.'} delay={220} detailsLabel="Ver intervalos y evolución">
            {#if cicloData.intervalosN === 0}
              {@render emptyState('Sin intervalos cerrados en este período. Probá un período más amplio.')}
            {:else}
              <BarList items={cicloView.buckets.map(b => ({ label: b.label, value: b.n, sub: `${fmtPct(b.pct, 1)} de los intervalos`, color: b.color }))} format={fmtInt} />
              <p class="panel-foot">Mediana {fmtDays(cicloData.intervaloMediana, 0)} · promedio {fmtDays(cicloData.intervaloPromedio)} · p10–p90: {fmtDays(cicloData.p10, 0)}–{fmtDays(cicloData.p90, 0)}.</p>
            {/if}
            {#snippet details()}
              <div class="detail-stack">
                <div class="data-block">
                  <h4>Intervalos por rango</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>Rango</th><th class="num">Intervalos</th><th class="num">% del total</th></tr></thead>
                      <tbody>{#each cicloView.buckets as b (b.label)}<tr><td><span class="table-tag"><i style:background={b.color}></i>{b.label}</span></td><td class="num">{fmtInt(b.n)}</td><td class="num">{fmtPct(b.pct, 1)}</td></tr>{/each}</tbody>
                    </table>
                  </div>
                </div>
                {#if cicloData.evolucion.length > 0}
                  <div class="data-block">
                    <h4>Evolución del intervalo típico</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead><tr><th>Mes</th><th class="num">Intervalos</th><th class="num">Mediana</th></tr></thead>
                        <tbody>{#each cicloData.evolucion as e (e.key)}<tr><td>{e.label}</td><td class="num">{fmtInt(e.n)}</td><td class="num">{fmtDays(e.mediana, 0)}</td></tr>{/each}</tbody>
                      </table>
                    </div>
                  </div>
                {/if}
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel title="Clientes por estado" sub="Prioridad según cuánto pasó desde su última compra versus su ciclo típico." delay={280} detailsLabel="Ver tabla completa de clientes y ciclo">
            <div class="filter-row">
              <label class="field search-field"><span class="sr-only">Buscar cliente</span><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg><input type="search" placeholder="Buscar cliente…" bind:value={cicloQuery} /></label>
            </div>
            <div class="chip-row" role="group" aria-label="Filtrar por estado">
              <button type="button" class="chip" class:active={cicloFiltro === 'todos'} onclick={() => (cicloFiltro = 'todos')}>Todos <span class="chip-count">{cicloView.counts['todos'] ?? 0}</span></button>
              {#each [['al-dia', 'Al día'], ['por-vencer', 'Por vencer'], ['vencido', 'Vencidos'], ['sin-ciclo', 'Única compra']] as [id, label] (id)}
                <button type="button" class="chip" class:active={cicloFiltro === id} onclick={() => (cicloFiltro = id as CicloFiltro)}>{label} <span class="chip-count">{cicloView.counts[id] ?? 0}</span></button>
              {/each}
            </div>
            {#if cicloClientesVis.length === 0}
              {@render emptyState('Ningún cliente coincide con el filtro.')}
            {:else}
              <ul class="client-list">
                {#each cicloClientesVis.slice(0, 6) as c (c.clienteId)}
                  <li class="client-row">
                    <div class="client-line">
                      <span class="client-name" title={c.nombre}>{c.nombre}</span>
                      <span class="estado-pill-wrap">
                        <span class="estado-pill" style:--estado={CICLO_ESTADO_COLOR[c.estado]}>{CICLO_ESTADO_LABEL[c.estado]}</span>
                        <button type="button" class="chip" onclick={() => abrirRevisarDuplicado(c.clienteId)} title="¿Creés que este cliente tiene una copia? Revisá">Revisar</button>
                      </span>
                    </div>
                    <div class="client-track" aria-hidden="true"><span class="client-fill" style:width="{progresoCiclo(c)}%" style:--estado={CICLO_ESTADO_COLOR[c.estado]}></span></div>
                    <div class="client-sub">
                      {#if c.tipico != null}
                        Compra cada {fmtDays(c.tipico, 0)} · hace {fmtInt(c.diasDesdeUltima)} d · {fmtInt(c.comprasPeriodo)} {c.comprasPeriodo === 1 ? 'compra' : 'compras'} en el período · {formatCurrency(c.facturacionPeriodo)}
                      {:else}
                        {fmtInt(c.comprasPeriodo)} {c.comprasPeriodo === 1 ? 'compra' : 'compras'} en el período · sin ciclo definido · {formatCurrency(c.facturacionPeriodo)}
                      {/if}
                    </div>
                  </li>
                {/each}
              </ul>
              {#if cicloClientesVis.length > 6}<p class="panel-foot">Mostrando 6 de {cicloClientesVis.length} clientes filtrados · el + muestra la tabla completa.</p>{/if}
            {/if}
            {#snippet details()}
              <div class="data-block">
                <h4>Clientes y ciclo de compra ({cicloClientesVis.length})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead><tr><th>Cliente</th><th>Estado</th><th class="num">Compras</th><th class="num">Última</th><th class="num">Días desde</th><th class="num">Típico</th><th class="num">Próx. esperada</th><th class="num">Facturado</th><th></th></tr></thead>
                    <tbody>
                      {#each cicloClientesVis.slice(0, 150) as c (c.clienteId)}
                        <tr>
                          <td>{c.nombre}</td>
                          <td><span class="table-tag"><i style:background={CICLO_ESTADO_COLOR[c.estado]}></i>{CICLO_ESTADO_LABEL[c.estado]}</span></td>
                          <td class="num">{fmtInt(c.comprasPeriodo)}</td>
                          <td class="num">{formatFechaMs(c.ultima)}</td>
                          <td class="num">{fmtInt(c.diasDesdeUltima)} d{#if c.ratio != null} · {c.ratio.toFixed(1)}×{/if}</td>
                          <td class="num">{c.tipico != null ? fmtDays(c.tipico, 0) : '—'}</td>
                          <td class="num">{c.proximaEsperada != null ? formatFechaMs(c.proximaEsperada) : '—'}</td>
                          <td class="num">{formatCurrency(c.facturacionPeriodo)}</td>
                          <td><button type="button" class="chip" onclick={() => abrirRevisarDuplicado(c.clienteId)}>Revisar</button></td>
                        </tr>
                      {:else}<tr><td colspan="9" class="muted">Ningún cliente coincide con el filtro.</td></tr>{/each}
                    </tbody>
                  </table>
                </div>
                {#if cicloClientesVis.length > 150}<p class="table-note">Mostrando 150 de {cicloClientesVis.length}: acotá con la búsqueda o el filtro de estado.</p>{/if}
                <p class="table-note">{cicloData.interpretacion}</p>
              </div>
            {/snippet}
          </SectionPanel>
        </div>
      {/if}
    </div>
  {/key}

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
        <li><strong>Por tipo</strong>: cada ítem se clasifica en entelado, sin tela, pintura, rollo, tapacanto u otros por su variante (lienzo/lona/doble/sin tela…) y, si no hay, por palabras clave (rollo, pintura, tapacanto, bastidor).</li>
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
