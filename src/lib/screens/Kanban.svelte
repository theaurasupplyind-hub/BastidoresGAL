<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api } from '$lib/api/client';
  import { appStore } from '$lib/stores/appStore.svelte';
  import { cacheStore } from '$lib/stores/cacheStore.svelte';
  import { enqueueAndRun } from '$lib/stores/outbox';
  import { perfMark } from '$lib/utils/perf';
  import { startPdfTimer, endPdfTimer } from '$lib/stores/pdfTimerStore.svelte';
  import type { Factura, InvoiceItem, FechasEntrega } from '$lib/types';
  import { parseFechasEntrega, formatFechasEntregaDisplay } from '$lib/types';
  import { measureCardHeights, buildMoldurasHtmlPaged } from '$lib/utils/molduras';
  import * as molduraStore from '$lib/stores/molduraCorrectionsLocal';
  import * as molduraFormula from '$lib/stores/molduraFormula';
  import { loadRuleKeywords, parseCardWithRules } from '$lib/stores/molduraRules';
  import { invoke } from '@tauri-apps/api/core';
  import InvoicePrintModal from '$lib/components/InvoicePrintModal.svelte';
  import PrinterBadge from '$lib/components/PrinterBadge.svelte';

  const COLUMNS = [
    { key: 'PEDIDO',    title: 'Pedidos',     icon: '📋', color: '#dc3545' },
    { key: 'EN_PROCESO',title: 'En Proceso',   icon: '⚙',  color: '#0dcaf0' },
    { key: 'LISTO',     title: 'Listo',        icon: '✅',  color: '#198754' },
    { key: 'ENTREGADO', title: 'Entregados',   icon: '🚚',  color: '#6c757d' },
  ] as const;

  type ColKey = (typeof COLUMNS)[number]['key'];
  type TipoEntregaFilter = 'TODOS' | 'Retira' | 'Envio' | 'Retiro y Envio';
  type PeriodoFilter = 'TODOS' | 'VENCIDO' | 'ESTA_SEMANA' | 'PROXIMA_SEMANA' | 'ESTE_MES';

  interface ColumnFilters { tipo_entrega: TipoEntregaFilter; periodo: PeriodoFilter; search: string; }

  interface PendingCardDrag {
    id: number;
    colIdx: number;
    startX: number;
    startY: number;
    wasSelected: boolean;
    grabX: number;
    grabY: number;
    width: number;
    height: number;
    card: Factura;
  }

  interface PointerDragState {
    id: number;
    ids: number[];
    fromIdx: number;
    targetIdx: number | null;
    startX: number;
    startY: number;
    x: number;
    y: number;
    grabX: number;
    grabY: number;
    width: number;
    height: number;
    tilt: number;
    lift: number;
  }

  const FILTER_PRESETS: { label: string; values: Partial<ColumnFilters> }[] = [
    { label: 'Retiran urgentes', values: { tipo_entrega: 'Retira', periodo: 'VENCIDO' } },
    { label: 'Envíos esta semana', values: { tipo_entrega: 'Envio', periodo: 'ESTA_SEMANA' } },
    { label: 'Solo Retiran', values: { tipo_entrega: 'Retira', periodo: 'TODOS' } },
    { label: 'Solo Envíos', values: { tipo_entrega: 'Envio', periodo: 'TODOS' } },
    { label: 'Vencidos', values: { tipo_entrega: 'TODOS', periodo: 'VENCIDO' } },
    { label: 'Esta semana', values: { tipo_entrega: 'TODOS', periodo: 'ESTA_SEMANA' } },
    { label: 'Próxima semana', values: { tipo_entrega: 'TODOS', periodo: 'PROXIMA_SEMANA' } },
    { label: 'Este mes', values: { tipo_entrega: 'TODOS', periodo: 'ESTE_MES' } },
  ];

  const TIPO_ENTREGA_OPTS: { value: TipoEntregaFilter; label: string }[] = [
    { value: 'TODOS', label: 'Todos' },
    { value: 'Retira', label: 'Retiran' },
    { value: 'Envio', label: 'Envían' },
    { value: 'Retiro y Envio', label: 'Ret+Env' },
  ];

  const PERIODO_OPTS: { value: PeriodoFilter; label: string }[] = [
    { value: 'TODOS', label: 'Todos' },
    { value: 'VENCIDO', label: 'Vencidos' },
    { value: 'ESTA_SEMANA', label: 'Esta semana' },
    { value: 'PROXIMA_SEMANA', label: 'Próxima semana' },
    { value: 'ESTE_MES', label: 'Este mes' },
  ];

  function defaultFilters(): ColumnFilters {
    return { tipo_entrega: 'TODOS', periodo: 'TODOS', search: '' };
  }

  let loading = $state(false);
  let facturas = $state<Factura[]>([]);
  let columns = $state<{ key: string; cards: Factura[]; highlight: boolean }[]>(
    COLUMNS.map(c => ({ key: c.key, cards: [], highlight: false }))
  );
  const EN_ESPERA_COL_IDX = 4;
  let enEsperaCards = $state<Factura[]>([]);
  let enEsperaHighlight = $state(false);
  let enEsperaOpen = $state(true);
  let inconsistencias = $state<Factura[]>([]);
  let inconsistenciasBannerHidden = $state(false);
  let selectedIds = $state<Set<number>>(new Set());
  let draggedCard = $state<{ id: number; colIdx: number } | null>(null);
  let lastDragPoint: { x: number; y: number } | null = null;
  let dragGrab = { x: 0, y: 0 };
  let pointerDrag = $state<PointerDragState | null>(null);
  let dragCardData = $state<Factura | null>(null);
  let pendingCardDrag: PendingCardDrag | null = null;
  let dragFrame = 0;
  let pointerX = 0;
  let pointerY = 0;

  // Burbuja de multifunción: cuántas seleccionadas hay en cada columna.
  let selectedBreakdown = $derived(
    [
      ...COLUMNS.map((col, i) => ({
        key: col.key as string,
        title: col.title,
        color: col.color,
        count: (columns[i]?.cards || []).filter((f) => selectedIds.has(f.id)).length,
      })),
      {
        key: 'EN_ESPERA',
        title: 'En espera',
        color: '#3b82f6',
        count: enEsperaCards.filter((f) => selectedIds.has(f.id)).length,
      },
    ].filter((col) => col.count > 0)
  );

  function selectedInCol(idx: number) {
    const list = idx === EN_ESPERA_COL_IDX ? enEsperaCards : columns[idx]?.cards || [];
    return list.filter((f) => selectedIds.has(f.id)).length;
  }
  let showItemsModal = $state(false);
  let modalItems = $state<InvoiceItem[]>([]);
  let modalTitle = $state('');
  let showInvoicePrintModal = $state(false);
  let invoicePrintColIdx = $state(-1);
  let modalFacturaId = $state<number | null>(null);
  let checkedItems = $state<Set<number>>(new Set());
  let savedItems = $state<Set<number>>(new Set());
  let savingCheck = $state(false);
  let hasUnsavedChanges = $derived(
    modalFacturaId != null && (
      checkedItems.size !== savedItems.size ||
      [...checkedItems].some(i => !savedItems.has(i))
    )
  );

  let columnFilters = $state<Record<ColKey, ColumnFilters>>({
    PEDIDO: defaultFilters(),
    EN_PROCESO: defaultFilters(),
    LISTO: defaultFilters(),
    ENTREGADO: defaultFilters(),
  });
  let filterOpen = $state<ColKey | null>(null);
  let filterPopoverStyle = $state('');

  let editingCardId = $state<number | null>(null);
  let editTipo = $state('');
  let editFecha = $state('');
  let savingCard = $state(false);
  let generatingPdfCol = $state<number | null>(null);
  let config = $state<any>({});
  let showHelpBanner = $state(localStorage.getItem('kanban_drag_help_dismissed') !== 'true');

  function dismissHelp(savePreference = false) {
    showHelpBanner = false;
    if (savePreference) localStorage.setItem('kanban_drag_help_dismissed', 'true');
  }

  function fechaToInput(fechaEntrega: string): string {
    if (!fechaEntrega) return '';
    const d = parseFecha(fechaEntrega);
    if (d.getTime() === 0) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function inputToFecha(val: string): string {
    if (!val) return '';
    const p = val.split('-');
    if (p.length !== 3) return val;
    return `${p[2]}/${p[1]}/${p[0]}`;
  }

  function formatInputFecha(val: string): string {
    if (!val) return '';
    const p = val.split('-');
    if (p.length !== 3) return val;
    return `${p[2]}/${p[1]}/${p[0].slice(-2)}`;
  }

  function startEditing(card: Factura) {
    if (editingCardId === card.id) {
      cancelEdit();
      return;
    }
    editingCardId = card.id;
    editTipo = card.tipo_entrega || '';
    editFecha = fechaToInput(getFechaEntregaEarliest(card));
  }

  function closeItemsModal() {
    showItemsModal = false;
    modalFacturaId = null;
    checkedItems = new Set();
    savedItems = new Set();
  }

  function cancelEdit() {
    editingCardId = null;
    editTipo = '';
    editFecha = '';
  }

  function isDirty(card: Factura): boolean {
    return (card.tipo_entrega || '') !== editTipo || fechaToInput(getFechaEntregaEarliest(card)) !== editFecha;
  }

  async function saveEdits(card: Factura) {
    if (savingCard) return;
    savingCard = true;
    try {
      const patches: Promise<any>[] = [];
      if ((card.tipo_entrega || '') !== editTipo) {
        patches.push(api.patchInvoiceField(card.id, 'tipo_entrega', editTipo));
      }
      if (fechaToInput(getFechaEntregaEarliest(card)) !== editFecha) {
        patches.push(api.patchInvoiceField(card.id, 'fecha_entrega', inputToFecha(editFecha)));
      }
      if (patches.length > 0) {
        await Promise.all(patches);
        if ((card.tipo_entrega || '') !== editTipo && card.cliente_id) {
          api.saveClientPreference(card.cliente_id, editTipo).catch(() => {});
        }
        appStore.showToast('Cambios guardados', 'success');
        cacheStore.invalidate('facturas');
        cancelEdit();
        await loadData();
      }
    } catch (e: any) {
      appStore.alert('Error al guardar: ' + (e?.message || e));
    } finally {
      savingCard = false;
    }
  }

  function handleCardContextMenu(e: MouseEvent, card: Factura) {
    e.preventDefault();
    startEditing(card);
  }

  function parseFecha(s: string): Date {
    if (!s) return new Date(0);
    if (s.includes('/')) {
      const p = s.split('/');
      return new Date(+p[2], +p[1] - 1, +p[0]);
    }
    if (s.includes('-')) return new Date(s);
    return new Date(0);
  }

  function shortDate(s: string): string {
    if (!s) return '';
    const p = s.split('/');
    if (p.length === 3) return `${p[0]}/${p[1]}`;
    return s;
  }

  function formatFecha(s: string): string {
    if (!s) return '—';
    if (s.includes('/')) {
      const p = s.split('/');
      return `${p[0]}/${p[1]}/${p[2].slice(-2)}`;
    }
    if (s.includes('-')) {
      const p = s.split('-');
      return `${p[2]}/${p[1]}/${p[0].slice(-2)}`;
    }
    return s;
  }

  function getDiaSemana(s: string): string {
    if (!s) return '';
    const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const d = parseFecha(s);
    if (d.getTime() === 0) return '';
    return dias[d.getDay()];
  }

  function enSemanaActual(s: string): boolean {
    if (!s) return false;
    const d = parseFecha(s);
    if (d.getTime() === 0) return false;
    const { ini, fin } = getWeekRange(new Date());
    return d.getTime() >= ini.getTime() && d.getTime() <= fin.getTime();
  }

  function formatFechaDisplay(s: string): string {
    if (!s) return '—';
    if (enSemanaActual(s)) return getDiaSemana(s);
    return formatFecha(s);
  }

  function getFechaEntregaEarliest(card: Factura): string {
    if (!card.fecha_entrega) return '';
    try {
      const parsed = JSON.parse(card.fecha_entrega);
      if (parsed && typeof parsed === 'object' && parsed.desde) {
        return parsed.desde;
      }
    } catch {}
    return card.fecha_entrega;
  }

  function getFechaEntregaFinal(card: Factura): string {
    const fe = parseFechasEntrega(card.fecha_entrega);
    return fe.hasta || fe.desde;
  }

  const diasAbr = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  function shortDia(fecha: string): string {
    if (!fecha) return '';
    const p = fecha.split('/');
    const d = new Date(+p[2], +p[1] - 1, +p[0]);
    return `${diasAbr[d.getDay()]} ${parseInt(p[0])}`;
  }

  function formatFechasCard(card: Factura): string {
    if (!card.fecha_entrega) return '';
    try {
      const parsed = JSON.parse(card.fecha_entrega);
      if (parsed && typeof parsed === 'object' && parsed.desde) {
        const fe = parsed as FechasEntrega;
        let s = '';
        if (fe.desde && fe.hasta) {
          if (fe.desde === fe.hasta) {
            s = shortDia(fe.desde);
          } else {
            const dp = fe.desde.split('/');
            const hp = fe.hasta.split('/');
            if (dp[2] === hp[2] && dp[1] === hp[1]) {
              s = `${shortDia(fe.desde)} al ${shortDia(fe.hasta)}`;
            } else {
              s = `${shortDia(fe.desde)} al ${shortDia(fe.hasta)}`;
            }
          }
        }
        if (fe.extras.length > 0) {
          s += s ? ` +${fe.extras.length}` : `+${fe.extras.length}`;
        }
        return s || '';
      }
    } catch {}
    return formatFechaDisplay(card.fecha_entrega);
  }

  const entregaLabels: Record<string, string> = {
    'Retira': 'Retira',
    'Envio': 'Envío',
    'Retiro y Envio': 'Ret+Env',
  };

  function getTipoBadge(tipo: string): { label: string; color: string } {
    const label = entregaLabels[tipo] || tipo;
    const colors: Record<string, string> = { 'Retira': '#6c757d', 'Envio': '#0d6efd', 'Retiro y Envio': '#6f42c1' };
    return { label, color: colors[tipo] || '#999' };
  }

  function getUrgencia(f: Factura): { label: string; color: string; bg: string } | null {
    const final = getFechaEntregaFinal(f);
    if (!final) return null;
    const fe = parseFecha(final);
    if (fe.getTime() === 0) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = fe.getTime() - today.getTime();
    const days = Math.ceil(diff / 86400000);
    if (days < 0) return { label: 'VENCIDO', color: '#fff', bg: '#dc3545' };
    if (days <= 3) return { label: 'URGENTE', color: '#fff', bg: '#e67e22' };
    if (days <= 7) return { label: 'PRONTO', color: '#856404', bg: '#fff3cd' };
    return { label: 'OK', color: '#fff', bg: '#16a34a' };
  }

  function getWeekRange(ref: Date): { ini: Date; fin: Date } {
    const d = new Date(ref);
    const day = d.getDay();
    const diff = day === 0 ? 6 : day - 1; // Monday-based
    const ini = new Date(d);
    ini.setDate(d.getDate() - diff);
    ini.setHours(0, 0, 0, 0);
    const fin = new Date(ini);
    fin.setDate(ini.getDate() + 6);
    fin.setHours(23, 59, 59, 999);
    return { ini, fin };
  }

  function matchesPeriodo(fe: Date | null, periodo: PeriodoFilter): boolean {
    if (periodo === 'TODOS' || !fe || fe.getTime() === 0) return true;
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    if (periodo === 'VENCIDO') return fe.getTime() < hoy.getTime();
    if (periodo === 'ESTA_SEMANA') {
      const { ini, fin } = getWeekRange(hoy);
      return fe.getTime() >= ini.getTime() && fe.getTime() <= fin.getTime();
    }
    if (periodo === 'PROXIMA_SEMANA') {
      const next = new Date(hoy);
      next.setDate(hoy.getDate() + 7);
      const { ini, fin } = getWeekRange(next);
      return fe.getTime() >= ini.getTime() && fe.getTime() <= fin.getTime();
    }
    if (periodo === 'ESTE_MES') {
      const iniMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      const finMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
      return fe.getTime() >= iniMes.getTime() && fe.getTime() <= finMes.getTime();
    }
    return true;
  }

  function applyFilters(cards: Factura[], colKey: ColKey): Factura[] {
    const f = columnFilters[colKey];
    return cards.filter(card => {
      if (f.tipo_entrega !== 'TODOS' && card.tipo_entrega !== f.tipo_entrega) return false;
      if (f.periodo !== 'TODOS') {
        const final = getFechaEntregaFinal(card);
        const fe = final ? parseFecha(final) : null;
        if (!matchesPeriodo(fe, f.periodo)) return false;
      }
      if (f.search && f.search.trim()) {
        const q = f.search.trim().toLowerCase();
        if (!(card.cliente_nombre || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }

  function hasActiveFilters(colKey: ColKey): boolean {
    const f = columnFilters[colKey];
    return f.tipo_entrega !== 'TODOS' || f.periodo !== 'TODOS' || f.search.trim() !== '';
  }

  function clearFilters(colKey: ColKey) {
    columnFilters[colKey] = defaultFilters();
  }

  function applyPreset(colKey: ColKey, preset: Partial<ColumnFilters>) {
    columnFilters[colKey] = { ...defaultFilters(), ...preset };
  }

  function toggleFilter(colKey: ColKey, e?: MouseEvent) {
    if (filterOpen === colKey) {
      filterOpen = null;
      filterPopoverStyle = '';
    } else {
      filterOpen = colKey;
      if (e && e.currentTarget instanceof HTMLElement) {
        const col = e.currentTarget.closest('.kanban-col');
        if (col) {
          const body = col.querySelector('.col-body');
          const target = body || col;
          const rect = target.getBoundingClientRect();
          filterPopoverStyle = `position:fixed;top:${rect.top}px;left:${rect.left}px;width:${rect.width}px;height:${rect.height}px;`;
        } else {
          filterPopoverStyle = '';
        }
      } else {
        filterPopoverStyle = '';
      }
    }
  }

  async function loadData() {
    loading = true;
    selectedIds = new Set();
    try {
      const all = await cacheStore.fetch('facturas', () => api.listFacturas({ limit: 2000 }), 300000);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      let archivedAny = false;

      // Filter last 30 days + assign kanban state
      const filtered: Factura[] = [];
      const inconsistent: Factura[] = [];
      for (const f of all) {
        let kanban = f.estado_kanban || 'PEDIDO';
        if (kanban === 'ARCHIVADO') continue;

        // Detect inconsistency between delivery flag and kanban column.
        // We do NOT force the card to ENTREGADO: it stays in its real column
        // and is reported to the UI so it can be fixed (never silently archived).
        const isWorking = ['PEDIDO', 'NO_CONFIRMADO', 'EN_PROCESO', 'LISTO', 'EN_ESPERA'].includes(kanban);
        if (f.estado_entrega === 'ENTREGADO' && isWorking) {
          inconsistent.push(f);
        } else if (kanban === 'ENTREGADO' && f.estado_entrega !== 'ENTREGADO') {
          inconsistent.push(f);
        }

        if (kanban === 'ENTREGADO' && f.fecha_entrega) {
          const earliest = getFechaEntregaEarliest(f);
          const fe = earliest ? parseFecha(earliest) : new Date(0);
          if (fe.getTime() > 0) {
            const days = Math.ceil((today.getTime() - fe.getTime()) / 86400000);
            if (days > 7) {
              kanban = 'ARCHIVADO';
              try {
                await api.patchInvoiceField(f.id, 'estado_kanban', 'ARCHIVADO');
                archivedAny = true;
              } catch {}
              continue;
            }
          }
        }
        if (!['PEDIDO', 'NO_CONFIRMADO', 'EN_PROCESO', 'LISTO', 'ENTREGADO', 'EN_ESPERA'].includes(kanban)) {
          kanban = 'PEDIDO';
        }
        if (kanban === 'NO_CONFIRMADO') {
          filtered.push({ ...f, estado_kanban: 'PEDIDO', _no_confirmado: true });
        } else {
          filtered.push({ ...f, estado_kanban: kanban });
        }
      }
      inconsistencias = inconsistent;
      if (inconsistent.length === 0) inconsistenciasBannerHidden = false;

      if (archivedAny) cacheStore.invalidate('facturas');

      filtered.sort((a, b) => parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime());
      facturas = filtered;

      // Sort into columns
      for (const col of columns) {
        col.cards = applyFilters(filtered.filter(f => f.estado_kanban === col.key), col.key as ColKey);
      }
      columns = columns;

      // Sort PEDIDO: no confirmados al fondo
      const colPed = columns.find(c => c.key === 'PEDIDO');
      if (colPed) {
        colPed.cards.sort((a, b) => {
          if (a._no_confirmado && !b._no_confirmado) return 1;
          if (!a._no_confirmado && b._no_confirmado) return -1;
          return parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime();
        });
      }

      // Sort ENTREGADO cards by entregado_at descending (last delivered first)
      const colEnt = columns.find(c => c.key === 'ENTREGADO');
      if (colEnt) {
        colEnt.cards.sort((a, b) => {
          const da = a.entregado_at ? new Date(a.entregado_at).getTime() : 0;
          const db = b.entregado_at ? new Date(b.entregado_at).getTime() : 0;
          return db - da;
        });
      }
      enEsperaCards = applyFilters(filtered.filter(f => f.estado_kanban === 'EN_ESPERA'), 'ENTREGADO' as ColKey);
    } catch (e: any) {
      appStore.alert('Error al cargar kanban: ' + (e?.message || e));
    } finally {
      loading = false;
    }
  }

  function toggleSelect(id: number) {
    const s = new Set(selectedIds);
    if (s.has(id)) s.delete(id); else s.add(id);
    selectedIds = s;
  }

  export function deselectAll() {
    selectedIds = new Set();
  }

  $effect(() => {
    appStore.kanbanSelectedCount = selectedIds.size;
  });

  // Campos exactos por transición (los mismos PATCH de siempre, ni uno más
  // ni uno menos). null = transición sin efecto en el servidor (no se mueve).
  function transitionFields(fromIdx: number, toIdx: number, todayStr: string): Record<string, string> | null {
    if (fromIdx === EN_ESPERA_COL_IDX || toIdx === EN_ESPERA_COL_IDX) {
      if (fromIdx === EN_ESPERA_COL_IDX && toIdx === 3) {
        return { estado_kanban: 'ENTREGADO', estado_entrega: 'ENTREGADO', estado_moldura: 'DELETED', estado_orden_tela: 'DELETED', fecha_entrega: todayStr };
      }
      if (fromIdx === EN_ESPERA_COL_IDX && toIdx === 2) return { estado_kanban: 'LISTO' };
      if (fromIdx === 3 && toIdx === EN_ESPERA_COL_IDX) {
        return { estado_kanban: 'EN_ESPERA', estado_entrega: 'PENDIENTE', estado_moldura: 'PENDING', estado_orden_tela: 'PENDING' };
      }
      if (fromIdx === 2 && toIdx === EN_ESPERA_COL_IDX) return { estado_kanban: 'EN_ESPERA' };
      return null;
    }
    const fromKey = COLUMNS[fromIdx].key;
    const toKey = COLUMNS[toIdx].key;
    const fields: Record<string, string> = { estado_kanban: toKey };
    if (toKey === 'ENTREGADO') {
      fields.estado_entrega = 'ENTREGADO';
      fields.estado_moldura = 'DELETED';
      fields.estado_orden_tela = 'DELETED';
      fields.fecha_entrega = todayStr;
    } else if (fromKey === 'ENTREGADO') {
      fields.estado_entrega = 'PENDIENTE';
      fields.estado_moldura = 'PENDING';
      fields.estado_orden_tela = 'PENDING';
    }
    return fields;
  }

  function sortForColumn(cards: Factura[], toIdx: number) {
    if (toIdx === EN_ESPERA_COL_IDX) {
      cards.sort((a, b) => parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime());
      return;
    }
    const toKey = COLUMNS[toIdx].key;
    if (toKey === 'ENTREGADO') {
      cards.sort((a, b) => {
        const da = a.entregado_at ? new Date(a.entregado_at).getTime() : 0;
        const db = b.entregado_at ? new Date(b.entregado_at).getTime() : 0;
        return db - da;
      });
    } else if (toKey === 'PEDIDO') {
      cards.sort((a, b) => {
        if (a._no_confirmado && !b._no_confirmado) return 1;
        if (!a._no_confirmado && b._no_confirmado) return -1;
        return parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime();
      });
    } else {
      cards.sort((a, b) => parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime());
    }
  }

  async function moveCards(fromIdx: number, toIdx: number) {
    if (fromIdx < 0 || fromIdx > 4 || toIdx < 0 || toIdx > 4) return;
    const t0 = performance.now();
    const todayStr = new Date().toLocaleDateString('es-AR');
    const esEnEspera = fromIdx === EN_ESPERA_COL_IDX || toIdx === EN_ESPERA_COL_IDX;

    let cards: Factura[];
    if (fromIdx === EN_ESPERA_COL_IDX) cards = enEsperaCards.filter(c => selectedIds.has(c.id));
    else cards = columns[fromIdx].cards.filter(c => selectedIds.has(c.id));

    if (cards.length === 0) {
      appStore.showToast(esEnEspera ? 'Seleccioná cards primero' : `Seleccioná cards en ${COLUMNS[fromIdx].title}`, 'info');
      return;
    }

    const before = captureCardRects();
    const fields = transitionFields(fromIdx, toIdx, todayStr);
    const movable = fields ? cards : [];
    const movableIds = new Set(movable.map(c => c.id));

    // Optimista: aplicar campos, sacar del origen y ubicar en destino
    // (respetando el filtro vigente de la columna, igual que tras recargar).
    if (fields) {
      for (const c of movable) {
        for (const [k, v] of Object.entries(fields)) {
          (c as any)[k] = v;
          cacheStore.updateFactura(c.id, k, v);
        }
      }
      const targetFilterKey = (toIdx === EN_ESPERA_COL_IDX ? 'ENTREGADO' : COLUMNS[toIdx].key) as ColKey;
      const incoming = applyFilters(movable, targetFilterKey);
      if (fromIdx === EN_ESPERA_COL_IDX) enEsperaCards = enEsperaCards.filter(c => !movableIds.has(c.id));
      else columns[fromIdx].cards = columns[fromIdx].cards.filter(c => !movableIds.has(c.id));
      if (toIdx === EN_ESPERA_COL_IDX) {
        const base = [...enEsperaCards, ...incoming];
        sortForColumn(base, toIdx);
        enEsperaCards = base;
      } else {
        const base = [...columns[toIdx].cards, ...incoming];
        sortForColumn(base, toIdx);
        columns[toIdx].cards = base;
      }
      columns = [...columns];
      facturas = facturas.map(f => (movableIds.has(f.id) ? { ...f, ...(fields as any) } : f));

      // FLIP: las cartas viajan desde su posición anterior (o desde el cursor
      // para la que se está arrastrando) hasta su lugar definitivo.
      const primaryId = draggedCard?.id ?? null;
      const point = lastDragPoint;
      const grab = { ...dragGrab };
      const fromRect = primaryId != null ? before.get(primaryId) : null;
      const primary =
        primaryId != null && point && fromRect && movableIds.has(primaryId)
          ? {
              id: primaryId,
              rect: {
                left: point.x - grab.x,
                top: point.y - grab.y,
                width: fromRect.width,
                height: fromRect.height,
              },
              grabX: grab.x,
              grabY: grab.y,
            }
          : null;
      tick().then(() => flipCards(before, primary));
    }

    try {
      if (fields) {
        await Promise.all(movable.map(c => enqueueAndRun({ kind: 'invoice-fields', invoiceId: c.id, fields })));
      }
      appStore.showToast(
        esEnEspera ? `${cards.length} factura(s) movidas` : `${cards.length} factura(s) movidas a ${COLUMNS[toIdx].title}`,
        'success',
      );
      deselectAll();
      perfMark('kanban moveCards (ack)', t0);
    } catch (e: any) {
      appStore.alert('Error al mover: ' + (e?.message || e));
      // Resync autoritativo: la próxima carga trae el estado real del servidor.
      cacheStore.invalidate('facturas');
      await loadData();
    }
  }

  async function generateColumnPdf(colIdx: number, shouldPrint = false) {
    const cards = columns[colIdx]?.cards;
    if (!cards || cards.length === 0) {
      appStore.showToast('No hay facturas en esta columna', 'info');
      return;
    }
    generatingPdfCol = colIdx;
    startPdfTimer('Molduras');
    let genOk = false;
    try {
      await molduraStore.load();
      await molduraFormula.load();
      await loadRuleKeywords();
      const parsed = cards.map(f => {
        const p = parseCardWithRules(f);
        molduraStore.applyCorrectionsToCard(p);
        return p;
      });
      const heights = await measureCardHeights(parsed, appStore.molduraMerged);
      const html = buildMoldurasHtmlPaged(parsed, heights, appStore.molduraMerged);
      const pdfPath = await invoke<string>('generate_molduras_pdf', { html });
      genOk = true;
      if (shouldPrint) {
        try {
          await invoke('print_pdf', { path: pdfPath });
          appStore.showToast('Enviando a imprimir...', 'success');
        } catch (e: any) {
          const errMsg = e?.message ?? (typeof e === 'string' ? e : 'Error desconocido');
          if (errMsg.startsWith('NO_PRINTER:')) {
            appStore.alert(errMsg.replace('NO_PRINTER:', ''));
          } else if (errMsg.startsWith('NO_SE_PUDO_IMPRIMIR:')) {
            appStore.alert(errMsg.replace('NO_SE_PUDO_IMPRIMIR:', ''));
          } else {
            appStore.alert('Error al imprimir: ' + errMsg);
          }
        }
      } else {
        await invoke('open_pdf', { path: pdfPath });
        appStore.showToast('PDF generado', 'success');
      }
    } catch (e: any) {
      appStore.showToast('Error al generar PDF: ' + (e?.message || e), 'error');
    } finally {
      endPdfTimer(genOk);
      generatingPdfCol = null;
    }
  }

  async function sendToRemotePrintCol(colIdx: number) {
    const cards = columns[colIdx]?.cards;
    if (!cards || cards.length === 0) {
      appStore.showToast('No hay facturas en esta columna', 'info');
      return;
    }
    generatingPdfCol = colIdx;
    startPdfTimer('Molduras remoto');
    let genOk = false;
    try {
      await molduraStore.load();
      await molduraFormula.load();
      await loadRuleKeywords();
      const parsed = cards.map(f => {
        const p = parseCardWithRules(f);
        molduraStore.applyCorrectionsToCard(p);
        return p;
      });
      const heights = await measureCardHeights(parsed, appStore.molduraMerged);
      const html = buildMoldurasHtmlPaged(parsed, heights, appStore.molduraMerged);
      const pdfPath = await invoke<string>('generate_molduras_pdf', { html });
      genOk = true;
      const u = appStore.user;
      const targetKey = (appStore.selectedStation || appStore.activeStations[0])?.api_key ?? null;
      await invoke('submit_print_job', {
        pdfPath,
        createdBy: u?.user_name || 'Desconocido',
        apiKey: targetKey,
      });
      appStore.showToast('Enviado a impresión remota');
    } catch (e: any) {
      appStore.showToast('Error: ' + (e?.message || e), 'error');
    } finally {
      endPdfTimer(genOk);
      generatingPdfCol = null;
    }
  }

  function openInvoicePrintModal(colIdx: number) {
    invoicePrintColIdx = colIdx;
    showInvoicePrintModal = true;
  }

  function closeInvoicePrintModal() {
    showInvoicePrintModal = false;
    invoicePrintColIdx = -1;
  }

  // Drag por pointer events: clon propio, opaco, con burbuja centrada.
  function captureCardRects(): Map<number, DOMRect> {
    const map = new Map<number, DOMRect>();
    document.querySelectorAll<HTMLElement>('.kanban-card[data-card-id]').forEach((el) => {
      map.set(Number(el.dataset.cardId), el.getBoundingClientRect());
    });
    return map;
  }

  function flipCards(
    before: Map<number, DOMRect>,
    primary: { id: number; rect: { left: number; top: number; width: number; height: number }; grabX: number; grabY: number } | null,
  ) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--kanban-flip').trim();
    const duration = raw ? (raw.endsWith('ms') ? parseFloat(raw) : parseFloat(raw) * 1000) : 620;
    const easing = 'cubic-bezier(.22, 1, .36, 1)';
    const inView = (rect: { left: number; top: number; width: number; height: number }) =>
      rect.left + rect.width > 0 &&
      rect.left < window.innerWidth &&
      rect.top + rect.height > 0 &&
      rect.top < window.innerHeight;

    document.querySelectorAll<HTMLElement>('.kanban-card[data-card-id]').forEach((el) => {
      const id = Number(el.dataset.cardId);
      const now = el.getBoundingClientRect();
      const from = primary?.id === id ? primary.rect : before.get(id);
      if (!from) return;
      // No animar tarjetas fuera de la vista (columnas con scroll largo).
      if (!inView(now) && !inView(from)) return;

      const dx = from.left - now.left;
      const dy = from.top - now.top;
      const sx = now.width > 0 ? from.width / now.width : 1;
      const sy = now.height > 0 ? from.height / now.height : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return;

      const origin = primary?.id === id ? `${primary.grabX}px ${primary.grabY}px` : '0 0';
      el.style.position = 'relative';
      el.style.zIndex = '3';
      const anim = el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, transformOrigin: origin },
          { transform: 'translate3d(0, 0, 0) scale(1, 1)', transformOrigin: origin },
        ],
        { duration, easing, fill: 'both' },
      );
      anim.finished
        .catch(() => {})
        .finally(() => {
          el.style.position = '';
          el.style.zIndex = '';
        });
    });
  }

  function cardsOfCol(idx: number): Factura[] {
    return idx === EN_ESPERA_COL_IDX ? enEsperaCards : columns[idx]?.cards || [];
  }

  function canDrop(fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx) return false;
    if (fromIdx === EN_ESPERA_COL_IDX) return toIdx === 2 || toIdx === 3;
    if (toIdx === EN_ESPERA_COL_IDX) return fromIdx === 2 || fromIdx === 3;
    return true;
  }

  function colColorOf(idx: number) {
    return idx === EN_ESPERA_COL_IDX ? '#3b82f6' : COLUMNS[idx]?.color ?? '#dc3545';
  }

  function clearHighlights() {
    for (let i = 0; i < columns.length; i++) columns[i].highlight = false;
    enEsperaHighlight = false;
    columns = [...columns];
  }

  function handleCardPointerDown(event: PointerEvent, card: Factura, colIdx: number) {
    if (event.button !== 0) return;
    const target = event.target as Element;
    const interactive = target.closest(
      'md-checkbox, button, input, select, textarea, a, .item-more, .card-open, .edit-btn',
    );
    if (interactive && interactive !== event.currentTarget) return;

    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    pendingCardDrag = {
      id: card.id,
      colIdx,
      startX: event.clientX,
      startY: event.clientY,
      wasSelected: selectedIds.has(card.id),
      grabX: event.clientX - rect.left,
      grabY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      card,
    };
    event.preventDefault();
    pointerX = event.clientX;
    pointerY = event.clientY;
    window.addEventListener('pointermove', onCardPointerMove, { passive: true });
    window.addEventListener('pointerup', onCardPointerUp);
    window.addEventListener('pointercancel', onCardPointerUp);
  }

  // pointermove puede llegar a 1000 Hz: se aplica como máximo una vez por frame.
  function onCardPointerMove(event: PointerEvent) {
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      applyCardPointerDrag(pointerX, pointerY);
    });
  }

  function applyCardPointerDrag(clientX: number, clientY: number) {
    if (pendingCardDrag && !pointerDrag) {
      const dx = clientX - pendingCardDrag.startX;
      const dy = clientY - pendingCardDrag.startY;
      if (Math.hypot(dx, dy) < 5) return;

      const state = pendingCardDrag;
      if (!state.wasSelected) selectedIds = new Set([state.id]);

      const ids = cardsOfCol(state.colIdx)
        .filter((factura) => selectedIds.has(factura.id))
        .map((factura) => factura.id);
      if (!ids.includes(state.id)) ids.push(state.id);

      pointerDrag = {
        id: state.id,
        ids,
        fromIdx: state.colIdx,
        targetIdx: null,
        startX: state.startX,
        startY: state.startY,
        x: clientX,
        y: clientY,
        grabX: state.grabX,
        grabY: state.grabY,
        width: state.width,
        height: state.height,
        tilt: 0,
        lift: 0,
      };
      dragCardData = state.card;
      draggedCard = { id: state.id, colIdx: state.colIdx };
      dragGrab = { x: state.grabX, y: state.grabY };
      lastDragPoint = { x: clientX, y: clientY };
      pendingCardDrag = null;
    }

    if (!pointerDrag) return;

    const dx = clientX - pointerDrag.startX;
    const dy = clientY - pointerDrag.startY;
    pointerDrag.x = clientX;
    pointerDrag.y = clientY;
    pointerDrag.tilt = Math.max(-6, Math.min(6, dx * 0.06));
    pointerDrag.lift = Math.min(1, Math.hypot(dx, dy) / 36);
    lastDragPoint = { x: clientX, y: clientY };

    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-kanban-col]');
    const over = el ? Number(el.dataset.kanbanCol) : null;
    const next = over != null && canDrop(pointerDrag.fromIdx, over) ? over : null;
    if (pointerDrag.targetIdx !== next) {
      pointerDrag.targetIdx = next;
      for (let i = 0; i < columns.length; i++) columns[i].highlight = next === i;
      enEsperaHighlight = next === EN_ESPERA_COL_IDX;
      columns = [...columns];
    }
  }

  function removeCardDragListeners() {
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
    }
    window.removeEventListener('pointermove', onCardPointerMove);
    window.removeEventListener('pointerup', onCardPointerUp);
    window.removeEventListener('pointercancel', onCardPointerUp);
  }

  function onCardPointerUp(event: PointerEvent) {
    removeCardDragListeners();
    const cancelled = event.type === 'pointercancel';
    if (!cancelled && (pendingCardDrag || pointerDrag)) {
      applyCardPointerDrag(event.clientX, event.clientY);
    }
    if (cancelled) {
      pendingCardDrag = null;
      if (pointerDrag) pointerDrag.targetIdx = null;
    }

    if (!pointerDrag) {
      if (pendingCardDrag) {
        toggleSelect(pendingCardDrag.id);
        pendingCardDrag = null;
      }
      return;
    }

    const state = pointerDrag;
    const target = state.targetIdx;
    lastDragPoint = { x: state.x, y: state.y };
    pointerDrag = null;
    dragCardData = null;
    clearHighlights();

    if (target != null && target !== state.fromIdx) {
      showHelpBanner = false;
      void moveCards(state.fromIdx, target);
    } else {
      const before = captureCardRects();
      const fromRect = before.get(state.id);
      if (fromRect) {
        tick().then(() =>
          flipCards(before, {
            id: state.id,
            rect: {
              left: state.x - state.grabX,
              top: state.y - state.grabY,
              width: fromRect.width,
              height: fromRect.height,
            },
            grabX: state.grabX,
            grabY: state.grabY,
          }),
        );
      }
    }

    draggedCard = null;
    lastDragPoint = null;
  }

  function openCard(id: number) {
    appStore.pendingInvoiceId = id;
    appStore.currentTab = 'facturacion';
  }

  function openItemsModal(f: Factura) {
    modalItems = f.items || [];
    modalTitle = `${f.cliente_nombre || '?'} — ${f.numero_factura || `#${f.id}`}`;
    modalFacturaId = f.id;
    let initial: Set<number>;
    try {
      initial = new Set<number>(JSON.parse(f.items_done || '[]'));
    } catch {
      initial = new Set<number>();
    }
    checkedItems = new Set(initial);
    savedItems = new Set(initial);
    showItemsModal = true;
  }

  function toggleItemCheck(idx: number) {
    const next = new Set(checkedItems);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    checkedItems = next;
  }

  async function saveCheckedItems() {
    if (modalFacturaId == null) return;
    const t0 = performance.now();
    const fid = modalFacturaId;
    const items = [...checkedItems];
    const previousSaved = new Set(savedItems);
    savingCheck = true;
    // Optimista: reflejar en la card y en la caché, cerrar ya. El PATCH va
    // por el outbox; si falla, el modal se reabre con la selección intacta.
    const serialized = JSON.stringify(items);
    for (const col of columns) {
      const card = col.cards.find(c => c.id === fid);
      if (card) card.items_done = serialized;
    }
    const enCard = enEsperaCards.find(c => c.id === fid);
    if (enCard) enCard.items_done = serialized;
    facturas = facturas.map(f => (f.id === fid ? { ...f, items_done: serialized } : f));
    cacheStore.updateFactura(fid, 'items_done', serialized);
    savedItems = new Set(items);
    closeItemsModal();
    try {
      await enqueueAndRun({ kind: 'items-done', invoiceId: fid, itemsDone: items });
      appStore.showToast('Guardado', 'success');
      perfMark('kanban saveCheckedItems (ack)', t0);
    } catch (e: any) {
      appStore.showToast('Error al guardar: ' + (e?.message || e), 'error');
      modalFacturaId = fid;
      checkedItems = new Set(items);
      savedItems = previousSaved;
      showItemsModal = true;
    } finally {
      savingCheck = false;
    }
  }

  async function reloadKanban() {
    cacheStore.invalidate('facturas');
    await loadData();
  }

  async function syncInconsistentToEntregado() {
    if (inconsistencias.length === 0) return;
    const todayStr = new Date().toLocaleDateString('es-AR');
    try {
      await Promise.all(inconsistencias.map(c =>
        Promise.all([
          api.patchInvoiceField(c.id, 'estado_kanban', 'ENTREGADO'),
          api.patchInvoiceField(c.id, 'estado_entrega', 'ENTREGADO'),
          api.patchInvoiceField(c.id, 'estado_moldura', 'DELETED'),
          api.patchInvoiceField(c.id, 'estado_orden_tela', 'DELETED'),
          api.patchInvoiceField(c.id, 'fecha_entrega', todayStr),
        ])
      ));
      appStore.showToast(`${inconsistencias.length} factura(s) sincronizada(s) a Entregado`, 'success');
      inconsistenciasBannerHidden = true;
      cacheStore.invalidate('facturas');
      await loadData();
    } catch (e: any) {
      appStore.alert('Error al sincronizar: ' + (e?.message || e));
    }
  }

  onMount(async () => {
    try { config = await invoke('get_config'); } catch {}
  });

  $effect(() => {
    if (appStore.currentTab === 'kanban' && cacheStore.get('facturas') === null) {
      loadData();
    }
  });
</script>

{#snippet cardInner(card: Factura)}
      <div class="card-body">
        <div class="card-header-row">
          <span class="card-cliente">{card.cliente_nombre || 'Sin nombre'}</span>
          <span class="card-fecha">{shortDate(card.fecha)}</span>
        </div>
        {#if card._no_confirmado}
          <div class="card-no-confirmado-badge">⏳ No Confirmado</div>
        {/if}
        {#if card.cliente_domicilio}
          <div class="card-addr">{card.cliente_domicilio}{card.cliente_piso_depto ? ` - ${card.cliente_piso_depto}` : ''}</div>
        {/if}
        {#if editingCardId === card.id}
          <div class="card-edit-row">
            <select class="edit-select" bind:value={editTipo}>
              <option value="Retira">Retira</option>
              <option value="Envio">Envío</option>
              <option value="Retiro y Envio">Ret+Env</option>
            </select>
            <input class="edit-date" type="date" bind:value={editFecha} />
          </div>
          <div class="card-edit-actions">
            {#if isDirty(card)}
              <button class="edit-btn edit-save" onclick={(e) => { e.stopPropagation(); saveEdits(card); }} disabled={savingCard}>💾 {savingCard ? 'Guardando...' : 'Guardar'}</button>
            {/if}
            <button class="edit-btn edit-cancel" onclick={(e) => { e.stopPropagation(); cancelEdit(); }}>✕</button>
          </div>
        {:else}
          <div class="card-entrega">
            <span class="badge badge-tipo" style="background: {getTipoBadge(card.tipo_entrega || '').color};">{getTipoBadge(card.tipo_entrega || '').label}</span>
            {#if card.fecha_entrega}
              <span class="badge badge-fecha">📅 {formatFechasCard(card)}</span>
            {/if}
            {#if card.estado_kanban === 'ENTREGADO'}
              <span class="badge badge-entregado">✓ ENTREGADO</span>
            {:else if getUrgencia(card)}
              <span class="badge badge-urgencia" style="background: {getUrgencia(card)!.bg}; color: {getUrgencia(card)!.color};">{getUrgencia(card)!.label}</span>
            {/if}
            {#if card.impresa_at}
              <PrinterBadge impresaAt={card.impresa_at} impresaPor={card.impresa_por} />
            {/if}
          </div>
        {/if}
        {#if card.items && card.items.length > 0}
          <div class="card-items">
            <span class="item-preview">{card.items[0].cantidad}x {card.items[0].descripcion}</span>
            {#if card.items.length > 1}
              <span class="item-more" onclick={(e) => { e.stopPropagation(); openItemsModal(card); }} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && openItemsModal(card)}>Ver +{card.items.length - 1}</span>
            {/if}
          </div>
        {:else}
          <div class="card-items empty">(sin items)</div>
        {/if}
        <div class="card-sep"></div>
        <div class="card-footer">
          <span class="card-num">N° {card.numero_factura || `#${card.id}`}</span>
          <span class="card-open" onclick={(e) => { e.stopPropagation(); openCard(card.id); }} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && openCard(card.id)}>→</span>
        </div>
      </div>
  {/snippet}

  {#snippet cardTemplate(card: Factura, colIdx: number)}
    <div
      class="kanban-card"
      class:selected={selectedIds.has(card.id)}
      class:editing={editingCardId === card.id}
      class:no-confirmado={card._no_confirmado}
      class:is-dragging={pointerDrag?.ids.includes(card.id)}
      data-card-id={card.id}
      onpointerdown={(event) => handleCardPointerDown(event, card, colIdx)}
      onclick={(event) => event.stopPropagation()}
      oncontextmenu={(event) => handleCardContextMenu(event, card)}
      role="button"
      tabindex="0"
      onkeydown={(event) => {
        if (event.key === 'Escape') {
          cancelEdit();
          event.preventDefault();
        } else if (event.key === 'Enter') {
          toggleSelect(card.id);
          event.preventDefault();
        }
      }}
    >
      {@render cardInner(card)}
    </div>
  {/snippet}

<div class="kanban">
  <button class="kanban-reload-btn" onclick={reloadKanban} disabled={loading} title="Recargar datos">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class:spin={loading}>
      <polyline points="23 4 23 10 17 10"/>
      <polyline points="1 20 1 14 7 14"/>
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
    </svg>
  </button>

  {#if showHelpBanner}
    <div class="kanban-help-banner">
      <div class="help-body">
        <span class="help-icon">🖱</span>
        <div class="help-texts">
          <p class="help-line"><strong>Click</strong> en cualquier tarjeta para seleccionarla</p>
          <p class="help-line">Hacé <strong>click en varias</strong> para seleccionar múltiples</p>
          <p class="help-line"><strong>Arrastralas</strong> a otra columna para moverlas juntas</p>
        </div>
      </div>
      <div class="help-actions">
        <button class="help-btn" onclick={() => dismissHelp(false)}>Entendido</button>
        <button class="help-btn-dismiss" onclick={() => dismissHelp(true)}>No mostrar más</button>
      </div>
    </div>
  {/if}

  {#if inconsistencias.length > 0 && !inconsistenciasBannerHidden}
    <div class="kanban-inconsistencia-banner" role="alert">
      <div class="inc-body">
        <span class="inc-icon">⚠️</span>
        <div class="inc-texts">
          <p class="inc-title"><strong>{inconsistencias.length} factura(s)</strong> con inconsistencia entre entrega y kanban</p>
          <p class="inc-list">{inconsistencias.map(f => `${f.cliente_nombre || '?'} (${f.numero_factura || '#' + f.id})`).join(' · ')}</p>
        </div>
      </div>
      <div class="inc-actions">
        <button class="inc-btn" onclick={syncInconsistentToEntregado}>Sincronizar a Entregado</button>
        <button class="inc-btn inc-dismiss" onclick={() => inconsistenciasBannerHidden = true}>Ignorar</button>
      </div>
    </div>
  {/if}

  <!-- Kanban Body (7 cols x 2 rows) -->
  <div class="kanban-body">
    {#each COLUMNS.slice(0, 3) as col, i}
      {#if i > 0}
        <div class="nav-col" style="grid-row: 1 / 3;">
          <button class="nav-btn nav-fwd" title="Mover seleccionados a {col.title}" onclick={() => moveCards(i - 1, i)} disabled={selectedIds.size === 0}>›</button>
          <button class="nav-btn nav-bck" title="Mover seleccionados a {COLUMNS[i - 1].title}" onclick={() => moveCards(i, i - 1)} disabled={selectedIds.size === 0}>‹</button>
        </div>
      {/if}
      <div
        class="kanban-col"
        class:highlight={columns[i]?.highlight}
        data-kanban-col={i}
        style="grid-row: 1 / 3;"
      >
        <div class="col-header" style="--col-color: {col.color};">
          <span>{col.icon} {col.title}</span>
          <div class="col-header-right">
            {#if selectedIds.size > 0 && selectedInCol(i) > 0}
              <span class="col-count col-count-sel">
                <b class="col-count-bubble">{selectedInCol(i)}</b>/{columns[i]?.cards.length || 0}
              </span>
            {:else if hasActiveFilters(col.key)}
              {@const filtered = columns[i]?.cards.length || 0}
              {@const total = facturas.filter(f => f.estado_kanban === col.key).length}
              <span class="col-count">{filtered}/{total}</span>
            {:else}
              <span class="col-count">{columns[i]?.cards.length || 0}</span>
            {/if}
            {#if col.key === 'PEDIDO' || col.key === 'LISTO'}
              <button
                class="filter-btn pdf-btn"
                title="Ver facturas e imprimir"
                onclick={() => openInvoicePrintModal(i)}
                disabled={generatingPdfCol !== null || (columns[i]?.cards.length || 0) === 0}
              >🧾</button>
            {/if}
            {#if col.key === 'EN_PROCESO'}
              <button
                class="filter-btn pdf-btn"
                title="Ver PDF de molduras"
                onclick={() => generateColumnPdf(i, false)}
                disabled={generatingPdfCol !== null || (columns[i]?.cards.length || 0) === 0}
              >{generatingPdfCol === i ? '…' : '📄'}</button>
              <button
                class="filter-btn pdf-btn"
                title="Imprimir PDF de molduras"
                onclick={() => generateColumnPdf(i, true)}
                disabled={generatingPdfCol !== null || (columns[i]?.cards.length || 0) === 0}
              >{generatingPdfCol === i ? '…' : '🖨'}</button>
              {#if appStore.activeStations.length > 0}
                <button
                  class="filter-btn pdf-btn remote-btn"
                  title="Enviar a sucursal"
                  onclick={() => sendToRemotePrintCol(i)}
                  disabled={generatingPdfCol !== null || (columns[i]?.cards.length || 0) === 0}
                >{generatingPdfCol === i ? '…' : '📤'}</button>
              {/if}
            {/if}
            <button
              class="filter-btn"
              class:filter-active={hasActiveFilters(col.key)}
              title="Filtrar {col.title}"
              onclick={(e) => toggleFilter(col.key, e)}
            >▾</button>
          </div>
        </div>
        <div class="col-body" onclick={() => deselectAll()}>
          {#if loading && columns[i]?.cards.length === 0}
            <div class="col-loading">Cargando...</div>
          {:else if (columns[i]?.cards.length || 0) === 0}
            {#if hasActiveFilters(col.key)}
              <div class="col-empty filtered">Sin resultados con el filtro actual</div>
            {:else}
              <div class="col-empty">Sin facturas</div>
            {/if}
          {:else}
            {#each columns[i]?.cards || [] as card (card.id)}
              {@render cardTemplate(card, i)}
            {/each}
          {/if}
        </div>
      </div>
    {/each}

    <!-- Nav LISTO ↔ ENTREGADO (row span 2) -->
    <div class="nav-col" style="grid-row: 1 / 3;">
      <button class="nav-btn nav-fwd" title="Mover seleccionados a Entregados" onclick={() => moveCards(2, 3)} disabled={selectedIds.size === 0}>›</button>
      <button class="nav-btn nav-bck" title="Mover seleccionados a Listo" onclick={() => moveCards(3, 2)} disabled={selectedIds.size === 0}>‹</button>
    </div>

    <!-- ENTREGADO (row 1) -->
    <div
      class="kanban-col"
      class:highlight={columns[3]?.highlight}
      data-kanban-col="3"
      style="grid-column: 7; grid-row: {enEsperaOpen ? '1 / 2' : '1 / 3'};"
    >
      <div class="col-header" style="--col-color: #6c757d;">
        <span>🚚 Entregados</span>
        <div class="col-header-right">
          {#if selectedIds.size > 0 && selectedInCol(3) > 0}
            <span class="col-count col-count-sel">
              <b class="col-count-bubble">{selectedInCol(3)}</b>/{columns[3]?.cards.length || 0}
            </span>
          {:else}
            <span class="col-count">{columns[3]?.cards.length || 0}</span>
          {/if}
          <button
            class="filter-btn"
            class:filter-active={hasActiveFilters('ENTREGADO')}
            title="Filtrar Entregados"
            onclick={(e) => toggleFilter('ENTREGADO', e)}
          >▾</button>
        </div>
      </div>
      <div class="col-body" onclick={() => deselectAll()}>
        {#if loading && (columns[3]?.cards.length || 0) === 0}
          <div class="col-loading">Cargando...</div>
        {:else if (columns[3]?.cards.length || 0) === 0}
          {#if hasActiveFilters('ENTREGADO')}
            <div class="col-empty filtered">Sin resultados con el filtro actual</div>
          {:else}
            <div class="col-empty">Sin facturas</div>
          {/if}
        {:else}
          {#each columns[3]?.cards || [] as card (card.id)}
            {@render cardTemplate(card, 3)}
          {/each}
        {/if}
      </div>
    </div>

    <!-- EN ESPERA (row 2) -->
    <div
      class="kanban-col"
      class:highlight={enEsperaHighlight}
      class:collapsed={!enEsperaOpen}
      data-kanban-col={EN_ESPERA_COL_IDX}
      style="grid-column: 7; grid-row: 2 / 3;"
    >
      <div class="col-header" style="background:#3b82f6;--col-color:#3b82f6;cursor:pointer;" onclick={() => enEsperaOpen = !enEsperaOpen} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && (enEsperaOpen = !enEsperaOpen)}>
        <span>{enEsperaOpen ? '▼' : '▶'} ⏳ En espera</span>
        {#if selectedIds.size > 0 && selectedInCol(EN_ESPERA_COL_IDX) > 0}
          <span class="col-count col-count-sel">
            <b class="col-count-bubble">{selectedInCol(EN_ESPERA_COL_IDX)}</b>/{enEsperaCards.length}
          </span>
        {:else}
          <span class="col-count">{enEsperaCards.length}</span>
        {/if}
      </div>
      {#if enEsperaOpen}
        <div class="col-body" onclick={() => deselectAll()}>
          {#if enEsperaCards.length === 0}
            <div class="col-empty">Sin facturas en espera</div>
          {:else}
            {#each enEsperaCards as card (card.id)}
              {@render cardTemplate(card, EN_ESPERA_COL_IDX)}
            {/each}
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if selectedIds.size > 0}
    <div class="kanban-footer kanban-footer-bubble">
      <div class="kf-left">
        <span class="kf-bubble">{selectedIds.size}</span>
        <span class="kf-label">seleccionada(s)</span>
        <div class="kf-chips">
          {#each selectedBreakdown as item (item.key)}
            <span class="kf-chip" style="--chip: {item.color};"><i></i>{item.count} {item.title}</span>
          {/each}
        </div>
      </div>
      <button class="kanban-footer-deselect" onclick={deselectAll}>✕ Deseleccionar</button>
    </div>
  {/if}

  <!-- Filter Popover -->
  {#if filterOpen}
    {@const colKey = filterOpen}
    {@const f = columnFilters[colKey]}
    {@const colDef = COLUMNS.find(c => c.key === colKey)!}
    <div class="filter-col-overlay" style={filterPopoverStyle || ''}>
      <div class="filter-col-panel" onclick={(e) => e.stopPropagation()} role="dialog">
        <div class="filter-col-header" style="background:{colDef.color}">
          <span>{colDef.icon} Filtrar {colDef.title}</span>
          <button class="filter-col-close" onclick={() => { filterOpen = null; filterPopoverStyle = ''; }}>✕</button>
        </div>
        <div class="filter-col-body">
          <!-- Presets -->
          <div class="filter-section">
            <label class="filter-label">Combinaciones rápidas</label>
            <div class="preset-grid">
              {#each FILTER_PRESETS as preset (preset.label)}
                <button
                  class="preset-btn"
                  class:preset-active={f.tipo_entrega === (preset.values.tipo_entrega ?? 'TODOS') && f.periodo === (preset.values.periodo ?? 'TODOS') && !f.search}
                  onclick={() => applyPreset(colKey, preset.values)}
                >{preset.label}</button>
              {/each}
            </div>
          </div>

          <div class="filter-sep"></div>

          <!-- Tipo de entrega -->
          <div class="filter-section">
            <label class="filter-label">Tipo de entrega</label>
            <div class="filter-chip-row">
              {#each TIPO_ENTREGA_OPTS as opt}
                <button
                  class="filter-chip"
                  class:chip-active={f.tipo_entrega === opt.value}
                  onclick={() => { columnFilters[colKey].tipo_entrega = opt.value; }}
                >{opt.label}</button>
              {/each}
            </div>
          </div>

          <!-- Período -->
          <div class="filter-section">
            <label class="filter-label">Período de entrega</label>
            <div class="filter-chip-row">
              {#each PERIODO_OPTS as opt}
                <button
                  class="filter-chip"
                  class:chip-active={f.periodo === opt.value}
                  onclick={() => { columnFilters[colKey].periodo = opt.value; }}
                >{opt.label}</button>
              {/each}
            </div>
          </div>

          <!-- Search -->
          <div class="filter-section">
            <label class="filter-label">Buscar cliente</label>
            <input
              class="filter-search"
              type="text"
              placeholder="Nombre del cliente..."
              bind:value={columnFilters[colKey].search}
            />
          </div>
        </div>

        <!-- Actions -->
        <div class="filter-col-actions">
          <button class="btn btn-sm btn-outline" onclick={() => clearFilters(colKey)}>Limpiar filtros</button>
          <button class="btn btn-sm btn-primary" onclick={() => { filterOpen = null; filterPopoverStyle = ''; loadData(); }}>Aplicar</button>
        </div>
      </div>
    </div>
  {/if}

  <!-- Items Modal -->
  {#if showItemsModal}
    <div class="legend-overlay" role="presentation">
      <div class="legend-popover items-modal" onclick={(e) => e.stopPropagation()} role="dialog">
        <div class="modal-header">
          <h3>📦 {modalTitle}</h3>
          <button class="modal-close" onclick={closeItemsModal} aria-label="Cerrar">✕</button>
        </div>
        <div class="items-list">
          {#each modalItems as item, i}
            <div class="items-row" class:checked={checkedItems.has(i)}>
              <input type="checkbox" checked={checkedItems.has(i)} onchange={() => toggleItemCheck(i)} disabled={savingCheck} />
              <span class="item-qty">{item.cantidad}x</span>
              <span class="item-desc">{item.descripcion}</span>
            </div>
          {:else}
            <div class="items-empty">Sin items</div>
          {/each}
        </div>
        <div class="items-modal-actions">
          <button class="btn btn-sm btn-primary" onclick={closeItemsModal}>Cerrar</button>
          <button class="btn btn-sm btn-primary save-checked-btn" onclick={saveCheckedItems} disabled={!hasUnsavedChanges || savingCheck}>
            {savingCheck ? 'Guardando...' : '💾 Guardar'}
          </button>
        </div>
      </div>
    </div>
  {/if}

  <!-- Invoice Print Modal -->
  <InvoicePrintModal
    show={showInvoicePrintModal}
    cards={invoicePrintColIdx >= 0 ? (columns[invoicePrintColIdx]?.cards || []) : []}
    onClose={closeInvoicePrintModal}
    onPrinted={() => loadData()}
  />
</div>

{#if pointerDrag && dragCardData}
  <div
    class="kanban-floating"
    class:multi={pointerDrag.ids.length > 1}
    style="width: {pointerDrag.width}px; height: {pointerDrag.height}px; --col-color: {colColorOf(pointerDrag.fromIdx)}; --lift: {pointerDrag.lift}; transform: translate3d({pointerDrag.x - pointerDrag.grabX}px, {pointerDrag.y - pointerDrag.grabY}px, 0) rotate({pointerDrag.tilt}deg) scale({1 + pointerDrag.lift * 0.03}); transform-origin: {pointerDrag.grabX}px {pointerDrag.grabY}px;"
  >
    <div class="kanban-card selected kanban-floating-card" style="--col-color: {colColorOf(pointerDrag.fromIdx)};">
      {@render cardInner(dragCardData)}
    </div>
    <span class="kanban-drag-count">{pointerDrag.ids.length}</span>
  </div>
{/if}

<style>
  .kanban {
    padding: 0.714rem;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
    background: var(--bg-page);
    overflow: hidden;
    position: relative;
  }
  .kanban-reload-btn {
    position: absolute;
    top: 0.714rem;
    right: 0.714rem;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border: none;
    border-radius: 0.4rem;
    background: var(--bg-card);
    color: var(--text-muted);
    cursor: pointer;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.1);
    transition: all 0.15s;
  }
  .kanban-reload-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
  .kanban-reload-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  @keyframes kanban-spin { to { transform: rotate(360deg); } }
  .spin { animation: kanban-spin 1s linear infinite; }

  /* === Help Banner === */
  .kanban-help-banner {
    position: absolute;
    top: 0.714rem;
    right: 3.5rem;
    z-index: 9;
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
    padding: 0.714rem 1rem;
    min-width: 24rem;
    max-width: 30rem;
    background: #dbeafe;
    border: 1px solid #93c5fd;
    border-radius: 0.571rem;
    color: #1e40af;
    font-size: 0.9rem;
    line-height: 1.45;
    animation: helpFadeIn 0.3s ease-out;
    box-shadow: 0 0.214rem 0.571rem rgba(0,0,0,0.1);
  }
  @keyframes helpFadeIn {
    from { opacity: 0; transform: translateY(-0.429rem); }
    to { opacity: 1; transform: translateY(0); }
  }
  .help-body {
    display: flex;
    gap: 0.643rem;
    align-items: flex-start;
  }
  .help-icon { font-size: 1.3rem; flex-shrink: 0; margin-top: 0.071rem; }
  .help-texts {
    display: flex;
    flex-direction: column;
    gap: 0.143rem;
  }
  .help-line { margin: 0; }
  .help-actions {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
    padding-left: 2rem;
  }
  .help-btn {
    padding: 0.357rem 0.857rem;
    border: none;
    border-radius: 0.357rem;
    background: #3b82f6;
    color: #fff;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    line-height: 1.4;
    transition: background 0.12s;
  }
  .help-btn:hover { background: #2563eb; }
  .help-btn-dismiss {
    padding: 0.357rem 0.857rem;
    border: 1px solid rgba(30,64,175,0.3);
    border-radius: 0.357rem;
    background: transparent;
    color: #1e40af;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    line-height: 1.4;
    transition: background 0.12s, border-color 0.12s;
    opacity: 0.75;
  }
  .help-btn-dismiss:hover { opacity: 1; background: rgba(30,64,175,0.06); border-color: rgba(30,64,175,0.5); }

  /* === Inconsistencia Banner === */
  .kanban-inconsistencia-banner {
    position: absolute;
    top: 0.714rem;
    right: 3.5rem;
    z-index: 9;
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
    padding: 0.714rem 1rem;
    min-width: 24rem;
    max-width: 34rem;
    background: #fef3c7;
    border: 1px solid #f59e0b;
    border-radius: 0.571rem;
    color: #92400e;
    font-size: 0.9rem;
    line-height: 1.45;
    animation: helpFadeIn 0.3s ease-out;
    box-shadow: 0 0.214rem 0.571rem rgba(0,0,0,0.1);
  }
  .inc-body { display: flex; gap: 0.643rem; align-items: flex-start; }
  .inc-icon { font-size: 1.3rem; flex-shrink: 0; margin-top: 0.071rem; }
  .inc-texts { display: flex; flex-direction: column; gap: 0.143rem; min-width: 0; }
  .inc-title { margin: 0; }
  .inc-list { margin: 0; opacity: 0.85; word-break: break-word; }
  .inc-actions { display: flex; gap: 0.5rem; justify-content: flex-end; }
  .inc-btn {
    padding: 0.357rem 0.857rem;
    border: none;
    border-radius: 0.357rem;
    background: #f59e0b;
    color: #fff;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    line-height: 1.4;
    transition: background 0.12s;
  }
  .inc-btn:hover { background: #d97706; }
  .inc-btn.inc-dismiss {
    background: transparent;
    border: 1px solid rgba(146,64,14,0.35);
    color: #92400e;
  }
  .inc-btn.inc-dismiss:hover { background: rgba(245,158,11,0.12); }

  /* === Kanban Body (7 cols x 2 rows) === */
  .kanban-body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr auto 1fr auto 1fr auto 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 0;
  }

  .nav-col {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.286rem;
    padding: 0 0.286rem;
  }
  .nav-btn {
    width: 1.714rem;
    height: 1.714rem;
    border: 0.071rem solid var(--border);
    border-radius: 0.286rem;
    background: var(--bg-card);
    font-size: 1.1rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.12s;
    color: var(--text-secondary);
    padding: 0;
    line-height: 1;
  }
  .nav-btn:hover:not(:disabled) { background: var(--accent-light); border-color: var(--accent); color: var(--accent); }
  .nav-btn:disabled { opacity: 0.3; cursor: default; }

  /* === Column === */
  .kanban-col {
    display: flex;
    flex-direction: column;
    background: var(--bg-hover);
    border-radius: 0.571rem;
    overflow: hidden;
    border: 0.143rem solid transparent;
    transition: border-color 0.15s, box-shadow 0.15s;
    min-width: 0;
  }
  .kanban-col.collapsed {
    align-self: end;
    height: min-content;
  }
  .kanban-col.highlight {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 0.143rem rgba(52,152,219,0.15);
    background: var(--accent-light);
  }
  .col-header {
    background: var(--col-color);
    color: white;
    padding: 0.714rem 0.857rem;
    font-size: 1.07rem;
    font-weight: 700;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
  }
  .col-count {
    background: rgba(255,255,255,0.25);
    border-radius: 0.714rem;
    padding: 0.143rem 0.714rem;
    font-size: 0.92rem;
    font-weight: 700;
  }
  /* Burbuja: seleccionadas / total en la cabecera. */
  .col-count-sel {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    background: #fff;
    color: var(--col-color, #3b82f6);
    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
  }
  .col-count-bubble {
    display: grid;
    place-items: center;
    width: 1.15rem;
    height: 1.15rem;
    border-radius: 50%;
    background: var(--col-color, #3b82f6);
    color: #fff;
    font-size: 0.72rem;
    font-weight: 800;
    line-height: 1;
  }
  .col-body {
    flex: 1;
    overflow-y: auto;
    padding: 0.429rem;
    display: flex;
    flex-direction: column;
    gap: 0.429rem;
    align-content: start;
  }
  .col-loading, .col-empty {
    text-align: center;
    color: var(--text-muted);
    padding: 1.429rem;
    font-size: 0.82rem;
  }
  .col-empty.filtered { color: var(--warning); font-style: italic; }
  /* === Column Header Right === */
  .col-header-right {
    display: flex;
    align-items: center;
    gap: 0.286rem;
  }
  .filter-btn {
    width: 1.571rem;
    height: 1.571rem;
    border: none;
    border-radius: 0.286rem;
    background: rgba(255,255,255,0.2);
    color: rgba(255,255,255,0.6);
    font-size: 0.9rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
    transition: background 0.15s, color 0.15s;
  }
  .filter-btn:hover { background: rgba(255,255,255,0.35); color: white; }
  .remote-btn { color: #0369a1; border-color: #bae6fd; background: rgba(3,105,161,0.1); }
  .remote-btn:hover { background: rgba(3,105,161,0.2); }
  .filter-btn.filter-active {
    background: rgba(255,255,255,0.4);
    color: white;
    font-weight: 700;
  }

  /* === Filter Column Overlay === */
  .filter-col-overlay {
    position: fixed;
    z-index: 1000;
    background: rgba(0,0,0,0.2);
    display: flex;
    flex-direction: column;
    border-radius: 0.571rem;
    overflow: hidden;
  }
  .filter-col-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--bg-card);
    box-shadow: 0 0.571rem 2.143rem rgba(0,0,0,0.2);
  }
  .filter-col-header {
    color: white;
    padding: 0.571rem 0.857rem;
    font-size: 1rem;
    font-weight: 700;
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
  }
  .filter-col-close {
    width: 1.571rem;
    height: 1.571rem;
    border: none;
    border-radius: 0.286rem;
    background: rgba(255,255,255,0.2);
    color: white;
    font-size: 0.85rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
  }
  .filter-col-close:hover { background: rgba(255,255,255,0.35); }
  .filter-col-body {
    flex: 1;
    overflow-y: auto;
    padding: 0.857rem;
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
  }
  .filter-col-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.429rem;
    padding: 0.571rem 0.857rem;
    border-top: 0.071rem solid var(--border-light);
    flex-shrink: 0;
  }

  .filter-section { display: flex; flex-direction: column; gap: 0.357rem; }
  .filter-label { font-size: 0.78rem; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.03em; }
  .filter-sep { height: 0.071rem; background: var(--border-light); margin: 0.357rem 0; }

  /* Presets */
  .preset-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.357rem;
  }
  .preset-btn {
    padding: 0.357rem 0.571rem;
    border: 0.071rem solid var(--border);
    border-radius: 0.357rem;
    background: var(--bg-page);
    font-size: 0.78rem;
    cursor: pointer;
    text-align: left;
    transition: all 0.12s;
    color: var(--text-secondary);
  }
  .preset-btn:hover { border-color: var(--accent); background: var(--accent-light); }
  .preset-btn.preset-active {
    border-color: #3498db;
    background: #d6eaf8;
    color: #1a5276;
    font-weight: 600;
  }

  /* Chips */
  .filter-chip-row { display: flex; flex-wrap: wrap; gap: 0.286rem; }
  .filter-chip {
    padding: 0.214rem 0.643rem;
    border: 0.071rem solid var(--border);
    border-radius: 1.071rem;
    background: var(--bg-page);
    font-size: 0.78rem;
    cursor: pointer;
    transition: all 0.12s;
    color: var(--text-secondary);
    white-space: nowrap;
  }
  .filter-chip:hover { border-color: var(--text-muted); }
  .filter-chip.chip-active {
    border-color: #3498db;
    background: #3498db;
    color: white;
  }

  .filter-search {
    padding: 0.429rem 0.643rem;
    border: 0.071rem solid var(--border);
    border-radius: 0.357rem;
    font-size: 0.82rem;
    outline: none;
    transition: border-color 0.15s;
  }
  .filter-search:focus { border-color: var(--accent); }

  .kanban-card.editing {
    border-color: var(--col-color, #3498db);
    box-shadow: 0 0 0 0.143rem rgba(52,152,219,0.2);
  }

  /* === Card Edit Mode === */
  .card-edit-row {
    display: flex;
    gap: 0.357rem;
    align-items: center;
  }
  .edit-select {
    flex: 1;
    padding: 0.286rem 0.357rem;
    border: 0.071rem solid var(--border);
    border-radius: 0.286rem;
    font-size: 0.78rem;
    background: var(--bg-card);
    color: var(--text-primary);
    outline: none;
    min-width: 0;
  }
  .edit-select:focus { border-color: var(--accent); }
  .edit-date {
    flex: 1;
    padding: 0.286rem 0.357rem;
    border: 0.071rem solid var(--border);
    border-radius: 0.286rem;
    font-size: 0.78rem;
    background: var(--bg-card);
    color: var(--text-primary);
    outline: none;
    min-width: 0;
    font-family: inherit;
  }
  .edit-date:focus { border-color: var(--accent); }
  .card-edit-actions {
    display: flex;
    gap: 0.357rem;
    align-items: center;
    justify-content: flex-end;
  }
  .edit-btn {
    padding: 0.214rem 0.5rem;
    border-radius: 0.286rem;
    font-size: 0.75rem;
    cursor: pointer;
    border: none;
    transition: background 0.12s;
    font-weight: 600;
    line-height: 1.3;
  }
  .edit-save {
    background: #3498db;
    color: white;
  }
  .edit-save:hover:not(:disabled) { background: #2e86c1; }
  .edit-save:disabled { opacity: 0.5; cursor: default; }
  .edit-cancel {
    background: var(--bg-hover);
    color: var(--text-muted);
  }
  .edit-cancel:hover { background: var(--bg-active); }

  /* === Card === */
  .kanban-card {
    background: var(--bg-card);
    border-radius: 0.429rem;
    overflow: hidden;
    cursor: pointer;
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
    border: 0.143rem solid var(--border);
    transition: border-color 0.12s, box-shadow 0.12s, opacity 0.15s;
    user-select: none;
    flex-shrink: 0;
    min-height: 6.429rem;
  }
  .kanban-card:hover { border-color: var(--text-muted); box-shadow: 0 0.143rem 0.429rem rgba(0,0,0,0.08); }
  .kanban-card.selected { border-color: var(--col-color, #dc3545); box-shadow: 0 0 0 0.143rem var(--col-color, #3498db); position: relative; }
  .kanban-card.selected::after {
    content: '✓';
    position: absolute;
    top: 0.214rem;
    right: 0.214rem;
    width: 1.142rem;
    height: 1.142rem;
    background: var(--col-color, #3498db);
    color: #fff;
    border-radius: 50%;
    font-size: 0.72rem;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
  }
  .kanban-card.no-confirmado { opacity: 0.55; }
  .kanban-card.is-dragging { opacity: 0.4; }
  .card-no-confirmado-badge {
    font-size: 0.7rem;
    font-weight: 700;
    background: #fef3c7;
    color: #92400e;
    padding: 0.15rem 0.4rem;
    border-radius: 0.25rem;
    display: inline-block;
    width: fit-content;
  }


  .card-body { padding: 0.429rem 0.571rem; display: flex; flex-direction: column; gap: 0.286rem; }

  .card-header-row { display: flex; justify-content: space-between; align-items: center; }
  .card-cliente { font-size: 1.1rem; font-weight: 700; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-fecha { font-size: 0.85rem; color: var(--text-muted); flex-shrink: 0; }
  .card-addr { font-size: 0.85rem; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .card-entrega { display: flex; flex-wrap: wrap; align-items: center; gap: 0.429rem; }

  .card-items { display: flex; align-items: center; gap: 0.286rem; font-size: 0.9rem; }
  .card-items.empty { color: var(--text-muted); font-style: italic; }
  .item-preview { font-weight: 500; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .item-more { font-size: 0.8rem; color: var(--accent); font-weight: 600; cursor: pointer; white-space: nowrap; flex-shrink: 0; }
  .item-more:hover { text-decoration: underline; }

  .card-sep { height: 0.071rem; background: var(--border-light); margin: 0.143rem 0; }

  .card-footer { display: flex; justify-content: space-between; align-items: center; }
  .card-num { font-size: 0.72rem; color: var(--text-muted); }
  .card-open { font-size: 0.88rem; color: var(--text-muted); cursor: pointer; padding: 0.143rem 0.286rem; line-height: 1; transition: color 0.12s; }
  .card-open:hover { color: var(--accent); }

  /* === Badges === */
  .badge {
    display: inline-block;
    padding: 0.071rem 0.429rem;
    border-radius: 0.214rem;
    font-size: 0.72rem;
    font-weight: 700;
    color: white;
    white-space: nowrap;
    line-height: 1.4;
  }
  .badge-fecha {
    background: var(--bg-hover);
    color: var(--text-secondary);
  }
  .badge-entregado {
    background: #16a34a;
    color: #fff;
  }

  /* === Legend Popover === */
  .legend-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }
  .legend-popover {
    background: var(--bg-card);
    border-radius: 0.857rem;
    padding: 1.429rem;
    min-width: 18.571rem;
    max-width: 90vw;
    box-shadow: 0 0.571rem 2.143rem rgba(0,0,0,0.15);
    display: flex;
    flex-direction: column;
    gap: 0.714rem;
  }
  .modal-header { display: flex; justify-content: space-between; align-items: center; }
  .modal-header h3 { margin: 0; font-size: 1rem; color: var(--text-primary); }
  .modal-close { background: none; border: none; font-size: 1.143rem; cursor: pointer; color: var(--text-muted); padding: 0.286rem; border-radius: 0.286rem; }
  .modal-close:hover { background: var(--bg-hover); color: var(--text-primary); }
  .items-modal { min-width: 25rem; max-height: 70vh; overflow-y: auto; }
  .items-list { display: flex; flex-direction: column; gap: 0.286rem; max-height: 18rem; overflow-y: auto; }
  .items-row { display: flex; gap: 0.571rem; padding: 0.286rem 0; border-bottom: 0.071rem solid var(--border-light); font-size: 0.85rem; align-items: center; }
  .items-row.checked { opacity: 0.5; text-decoration: line-through; background: var(--bg-hover); border-radius: 0.286rem; padding-left: 0.286rem; }
  .items-row input[type="checkbox"] { margin: 0; cursor: pointer; flex-shrink: 0; }
  .item-qty { font-weight: 700; color: var(--text-muted); min-width: 2.571rem; flex-shrink: 0; }
  .item-desc { flex: 1; }
  .items-empty { text-align: center; color: var(--text-muted); padding: 1rem; }
  .items-modal-actions { display: flex; gap: 0.5rem; justify-content: flex-end; flex-shrink: 0; }
  .save-checked-btn { background: var(--accent, #3498db); }
  .save-checked-btn:disabled { opacity: 0.4; cursor: default; }

  /* === Footer === */
  .kanban-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.5rem 1rem;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 0.571rem;
    flex-shrink: 0;
  }
  .kanban-footer-bubble {
    gap: 0.857rem;
    flex-wrap: wrap;
  }
  .kf-left {
    display: flex;
    align-items: center;
    gap: 0.571rem;
    flex-wrap: wrap;
    min-width: 0;
  }
  .kf-bubble {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font-size: 0.9rem;
    font-weight: 800;
  }
  .kf-label {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--accent);
  }
  .kf-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.357rem;
  }
  .kf-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.286rem;
    padding: 0.143rem 0.5rem;
    border: 1px solid var(--border-light);
    border-radius: 99rem;
    background: var(--bg-inset);
    font-size: 0.74rem;
    font-weight: 600;
    color: var(--text-secondary);
  }
  .kf-chip i {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--chip);
  }
  .kanban-footer-deselect {
    padding: 0.357rem 0.857rem;
    border: 1px solid var(--border);
    border-radius: 0.357rem;
    background: var(--bg-card);
    color: var(--text-primary);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.12s;
  }
  .kanban-footer-deselect:hover {
    background: var(--bg-hover);
    border-color: var(--border-focus);
  }

  /* Clon flotante propio del drag (opaco, con pila y burbuja centrada). */
  .kanban-floating {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 99999;
    pointer-events: none;
    will-change: transform;
  }
  .kanban-floating-card {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    cursor: grabbing;
    box-shadow: 0 calc(12px * var(--lift, 1)) calc(32px * var(--lift, 1)) rgba(0, 0, 0, calc(0.22 * var(--lift, 1)));
  }
  .kanban-floating.multi::before,
  .kanban-floating.multi::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border: 0.143rem solid var(--border);
    border-radius: 0.429rem;
    background: var(--bg-card);
    box-shadow: 0 0.143rem 0.429rem rgba(0, 0, 0, 0.12);
  }
  .kanban-floating.multi::before {
    transform: translate(4px, 4px) rotate(1.6deg);
  }
  .kanban-floating.multi::after {
    transform: translate(8px, 8px) rotate(3.2deg);
  }
  .kanban-drag-count {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    width: 2.7rem;
    height: 2.7rem;
    border: 2px solid #fff;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font-size: 1.05rem;
    font-weight: 800;
    box-shadow: 0 0.25rem 0.75rem rgba(0, 0, 0, 0.25);
  }
</style>
