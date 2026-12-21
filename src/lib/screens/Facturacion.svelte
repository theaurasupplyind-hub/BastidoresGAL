<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { untrack } from 'svelte';
  import { api } from '$lib/api/client';
  import { appStore } from '$lib/stores/appStore.svelte';
  import { cacheStore } from '$lib/stores/cacheStore.svelte';
  import type { Factura, InvoiceItem, Cliente, Producto, ProductoAlias, PrecioReferencia, PricingRule, EstimationRule, FechasEntrega, TallerDireccion } from '$lib/types';
import { parseFechasEntrega, serializeFechasEntrega, getDiaSemana, normalizeEstimationParams } from '$lib/types';
  import { invoke } from '@tauri-apps/api/core';
  import { open as shellOpen } from '@tauri-apps/plugin-shell';
  import html2canvas from 'html2canvas';
  import { renderReceiptHtml } from '$lib/utils/receipt';
  import InvoicePrintModal from '$lib/components/InvoicePrintModal.svelte';
  import PagoDialog from '$lib/components/PagoDialog.svelte';
  import PriceListModal from '$lib/components/PriceListModal.svelte';
  import PrinterBadge from '$lib/components/PrinterBadge.svelte';
  import BuscarLugar from '$lib/components/BuscarLugar.svelte';
  import ConfirmModal from '$lib/components/ConfirmModal.svelte';
  import EditClienteModal from '$lib/components/EditClienteModal.svelte';
  import GIcon from '$lib/components/gastos/GIcon.svelte';
  import { suggestPrice, smartProductSearch, normalizeText, getBaseAndDims, refsToProductos, buildSuggestionDesc, type PriceSuggestion } from '$lib/utils/precios';
  import { sortDimsAsc, sortAllDimsAsc } from '$lib/utils/dims';
  import { promoRequiereConfirmacion, formatMedida, type PromoConfirmInfo } from '$lib/utils/molduras';
import { buscarDirecciones, formatearDireccionNominatim } from '$lib/utils/geocoding';
import { diasRestantesNoConfirmada, construirMapaAlias, resolverDescripcionProducto, esItemProducto } from '$lib/utils/facturas';
import type { ClientAddress } from '$lib/types';
import flatpickr from 'flatpickr';
import 'flatpickr/dist/flatpickr.min.css';

type TallerApi = typeof api & {
  listTalleres?: () => Promise<TallerDireccion[]>;
  addTaller?: (data: { taller: string; direccion: string }) => Promise<unknown>;
};
const tallerApi: TallerApi = api;

type TallerAddressEntry = {
  direccion: string;
  origen: 'taller' | 'cliente' | 'factura';
  id?: number;
};

  let loading = $state(false);
  let saving = $state(false);
  let facturas = $state<Factura[]>([]);
  let currentIndex = $state(-1);
  let clientes = $state<Cliente[]>([]);
  let productos = $state<Producto[]>([]);
  let aliasMap = new Map<string, string>();
  let preciosReferencia = $state<PrecioReferencia[]>([]);
  let pricingRules = $state<PricingRule[]>([]);
  let estimationRules = $state<EstimationRule[]>([]);
  let pagoMap = $state<Record<number, number>>({});
  let formAreaRef = $state<HTMLElement>();

  function getFocusable(): HTMLElement[] {
    if (!formAreaRef) return [];
    return Array.from(
      formAreaRef.querySelectorAll<HTMLElement>(
        'input:not([readonly]), select, button:not(.btn-del)'
      )
    );
  }

  function isAutocompleteVisible(): boolean {
    return !!formAreaRef?.querySelector('.autocomplete-results:has(.autocomplete-item)');
  }

  function handleFormKeydown(e: KeyboardEvent) {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && isAutocompleteVisible()) return;
    const fields = getFocusable();
    const idx = fields.indexOf(document.activeElement as HTMLElement);

    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      if (idx < fields.length - 1) {
        e.preventDefault();
        fields[idx + 1]?.focus();
        if (fields[idx + 1]?.tagName === 'INPUT') {
          (fields[idx + 1] as HTMLInputElement)?.select();
        }
      }
    } else if (e.key === 'ArrowUp') {
      if (idx > 0) {
        e.preventDefault();
        fields[idx - 1]?.focus();
        if (fields[idx - 1]?.tagName === 'INPUT') {
          (fields[idx - 1] as HTMLInputElement)?.select();
        }
      }
    } else if (e.key === 'F1') {
      e.preventDefault();
      save();
    } else if (e.key === 'F2') {
      e.preventDefault();
      newInvoice();
    } else if (e.key === 'd' && e.ctrlKey) {
      e.preventDefault();
      const rowEl = (document.activeElement as HTMLElement | null)?.closest('.items-row') as HTMLElement | null;
      if (!rowEl) return;
      const ri = parseInt(rowEl.dataset.index ?? '');
      if (!isNaN(ri)) duplicateItemRow(ri);
    }
  }

  // Sync reactive state to appStore for top-bar buttons
  $effect(() => {
    appStore.facturacionSaving = saving;
    appStore.facturacionTipo = tipo;
    appStore.facturacionHasId = id !== null;
  });

  // Form fields
  let id = $state<number | null>(null);
  let cliente_id = $state<number | null>(null);
  let tipo = $state<'PRESUPUESTO' | 'BORRADOR'>('PRESUPUESTO');

  $effect(() => {
    if (tipo === 'BORRADOR') {
      const timer = setTimeout(() => {
        appStore.showToast('Borrador expirado', 'info');
        newInvoice();
      }, 600000);
      return () => clearTimeout(timer);
    }
  });
  let numero_factura = $state('');
  let numero_presupuesto = $state('');
  let fecha = $state('');
  let cliente_nombre = $state('');
  let cliente_domicilio = $state('');
  let cliente_piso_depto = $state('');
  let cliente_telefono = $state('');
  let cliente_taller = $state('');
  let clienteAddresses = $state<import('$lib/types').ClientAddress[]>([]);
  let totalDirecciones = $derived.by(() => {
    let total = clienteAddresses.length;
    const dom = clienteDomicilioPrincipal();
    if (dom && !clienteAddresses.some(a => a.address === dom)) total++;
    return total;
  });
  let showNewAddressPrompt = $state(false);
  let pendingPromoConfirm = $state<PromoConfirmInfo[] | null>(null);
  let promoConfirmBypass = false;
  let pendingDeleteAddr = $state<ClientAddress | null>(null);
  let pendingDeleteTallerAddr = $state<TallerAddressEntry | null>(null);
  let newAddressLabel = $state('');
  let newAddressDefault = $state(false);
  let pendingSavePayload = $state<any>(null);
  let showAddressDropdown = $state(false);
  let addressSuggestions = $state<Array<{type: 'saved' | 'nominatim', data: any}>>([]);
  let selectedAddressIdx = $state(-1);
  // Estado de la búsqueda de direcciones: idle (sin consultar), searching
  // (consultando a Maps) y done (ya respondió). Permite mostrar "Buscando…"
  // y el aviso de "no encontrada" sin depender de si hay direcciones guardadas.
  let addressSearchState = $state<'idle' | 'searching' | 'done'>('idle');
  let addressNominatimFound = $state(false);
  let addressQueryToken = 0;
  let addressDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  // Timer del blur: se cancela al tocar los botones del propio campo. Sin
  // esto, el desplegable se abría y se cerraba 200 ms después.
  let addressCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let addressAbort: AbortController | null = null;
  let selectedNominatimLat = $state<number | null>(null);
  let selectedNominatimLng = $state<number | null>(null);
  let facturaLat = $state<number | null>(null);
  let facturaLng = $state<number | null>(null);
  let domicilioOriginal = $state('');
  let envio = $state(0);
  function envioNorm(v: any): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  let tipo_entrega = $state('Retira');
  let fechasEntrega = $state<FechasEntrega>({ desde: '', hasta: '', extras: [] });
  let pagoRapidoMonto = $state('');
  let pagoRapidoAplicado = $state(false);
  let showPagoDialog = $state(false);
  let estado_kanban = $state('');
  let guardarNoConfirmado = $state(false);

  function handlePagoSaved() {
    if (parseFloat(pagoRapidoMonto) > 0) {
      pagoRapidoAplicado = true;
    }
    refreshHistory();
  }

  async function toggleConfirmar() {
    if (!id) return;
    const nuevoEstado = estado_kanban === 'NO_CONFIRMADO' ? 'PEDIDO' : 'NO_CONFIRMADO';
    try {
      await api.patchInvoiceField(id, 'estado_kanban', nuevoEstado);
      estado_kanban = nuevoEstado;
      await refreshHistory();
      appStore.showToast(nuevoEstado === 'PEDIDO' ? 'Presupuesto confirmado' : 'Presupuesto desconfirmado', 'success');
    } catch (e: any) {
      appStore.showToast('Error: ' + (e.message || e), 'error');
    }
  }

  async function openPagoRapido() {
    if (!(parseFloat(pagoRapidoMonto) > 0) || !id) return;
    try {
      const allPagos = await api.listPagos();
      const invPagos = allPagos.filter((p: any) => p.invoice_id === id);
      const pagado = invPagos.reduce((s: number, p: any) => s + (p.amount || 0), 0);
      const saldo = totalConEnvio - pagado;
      if (saldo <= 0) {
        appStore.alert('Esta factura ya está pagada completamente.');
        return;
      }
    } catch {}
    showPagoDialog = true;
  }
  let items = $state<InvoiceItem[]>([]);

  let fpInstance: any = null;

  function openDatePicker(
    buttonEl: HTMLElement,
    onSelect: (date: string) => void,
    currentDate?: string
  ) {
    console.log('[DatePicker] open', { currentDate });
    if (fpInstance) {
      try { fpInstance.destroy(); } catch (e) { console.warn('[DatePicker] destroy error', e); }
      fpInstance = null;
    }
    const existing = document.getElementById('__fp_temp');
    if (existing) existing.remove();

    const input = document.createElement('input');
    input.id = '__fp_temp';
    input.style.position = 'absolute';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';
    input.style.width = '1px';
    input.style.height = '1px';
    buttonEl.parentNode?.insertBefore(input, buttonEl.nextSibling);

    try {
      fpInstance = flatpickr(input, {
        dateFormat: 'j/n/Y',
        defaultDate: currentDate || undefined,
        closeOnSelect: true,
        onClose: function(_: any, dateStr: string) {
          console.log('[DatePicker] closed', { dateStr });
          if (dateStr) onSelect(dateStr);
          setTimeout(() => {
            if (fpInstance) { try { fpInstance.destroy(); } catch (e) { console.warn('[DatePicker] cleanup error', e); } fpInstance = null; }
            input.remove();
          }, 150);
        },
      });
      fpInstance.open();
      console.log('[DatePicker] opened');
    } catch (e) {
      console.error('[DatePicker] init error', e);
      input.remove();
    }
  }

  function openDateRangePicker(
    buttonEl: HTMLElement,
    onSelect: (desde: string, hasta: string) => void,
    currentDesde?: string,
    currentHasta?: string
  ) {
    console.log('[DateRangePicker] open', { currentDesde, currentHasta });
    if (fpInstance) {
      try { fpInstance.destroy(); } catch (e) { console.warn('[DateRangePicker] destroy error', e); }
      fpInstance = null;
    }
    const existing = document.getElementById('__fp_temp');
    if (existing) existing.remove();

    const input = document.createElement('input');
    input.id = '__fp_temp';
    input.style.position = 'absolute';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';
    input.style.width = '1px';
    input.style.height = '1px';
    buttonEl.parentNode?.insertBefore(input, buttonEl.nextSibling);

    try {
      fpInstance = flatpickr(input, {
        mode: 'range',
        dateFormat: 'j/n/Y',
        defaultDate: currentDesde && currentHasta ? [currentDesde, currentHasta] : currentDesde ? [currentDesde] : undefined,
        closeOnSelect: true,
        onClose: function(selectedDates: Date[], _dateStr: string) {
          console.log('[DateRangePicker] closed', { count: selectedDates?.length });
          if (selectedDates && selectedDates.length >= 2) {
            const desde = `${selectedDates[0].getDate()}/${selectedDates[0].getMonth() + 1}/${selectedDates[0].getFullYear()}`;
            const hasta = `${selectedDates[1].getDate()}/${selectedDates[1].getMonth() + 1}/${selectedDates[1].getFullYear()}`;
            onSelect(desde, hasta);
          } else if (selectedDates && selectedDates.length === 1) {
            const d = `${selectedDates[0].getDate()}/${selectedDates[0].getMonth() + 1}/${selectedDates[0].getFullYear()}`;
            onSelect(d, d);
          }
          setTimeout(() => {
            if (fpInstance) { try { fpInstance.destroy(); } catch (e) { console.warn('[DateRangePicker] cleanup error', e); } fpInstance = null; }
            input.remove();
          }, 150);
        },
      });
      fpInstance.open();
      console.log('[DateRangePicker] opened');
    } catch (e) {
      console.error('[DateRangePicker] init error', e);
      input.remove();
    }
  }

  function addExtraDate() {
    fechasEntrega = { ...fechasEntrega, extras: [...fechasEntrega.extras, ''] };
  }

  function removeExtraDate(idx: number) {
    fechasEntrega = { ...fechasEntrega, extras: fechasEntrega.extras.filter((_, i) => i !== idx) };
  }

  // UI state
  let sharingWhatsApp = $state(false);
  let searchHistory = $state('');
  let filterNoConfirmadoOnly = $state(false);
  let selectedHistoryIds = $state<Set<number>>(new Set());
  let modoSeleccionImpresion = $state(false);
  let showPrintModal = $state(false);
  let printCards = $state<Factura[]>([]);
  let showPriceList = $state(false);
  let showDiscountModal = $state(false);
  let discountMode = $state<'amount' | 'percent'>('amount');
  let discountValue = $state(0);
  let productSuggestions = $state<PriceSuggestion[][]>([[]]);
  let clienteSearch = $state('');
  let showClienteResults = $state(false);
  let selectedClienteIndex = $state(-1);
  let tallerSearch = $state('');
  let showTallerResults = $state(false);
  let selectedTallerIndex = $state(-1);
  let showTallerAddressMenu = $state(false);
  let selectedTallerAddrIndex = $state(-1);
  let showTelefonoResults = $state(false);
  let selectedTelefonoIndex = $state(-1);
  let talleres = $state<TallerDireccion[]>([]);

  function togglePrintSelection(invoiceId: number) {
    const next = new Set(selectedHistoryIds);
    if (next.has(invoiceId)) next.delete(invoiceId);
    else next.add(invoiceId);
    selectedHistoryIds = next;
  }

  function cancelarSeleccionImpresion() {
    modoSeleccionImpresion = false;
    selectedHistoryIds = new Set();
  }

  async function openPrintQueue() {
    const ids = [...selectedHistoryIds];
    if (ids.length === 0) return;

    // Resolver contra TODAS las facturas conocidas (no contra filteredHistory):
    // si hay un filtro de búsqueda activo, filteredHistory solo ve las que
    // coinciden y se descartaban silenciosamente las demás seleccionadas.
    const byId = new Map<number, Factura>();
    for (const f of facturas) byId.set(f.id, f);
    for (const f of noConfirmadasAll) byId.set(f.id, f);

    try {
      const cards = await Promise.all(ids.map(async (id) => {
        const f = byId.get(id);
        if (f && Array.isArray((f as any).items)) return f;
        const full = await api.getFactura(id);
        const base = f ?? ({ id } as Factura);
        return { ...base, ...full.factura, items: full.items ?? full.factura?.items ?? [] } as Factura;
      }));
      printCards = cards;
      showPrintModal = true;
    } catch (e: any) {
      appStore.showToast('No se pudieron cargar las facturas para imprimir: ' + (e?.message || e), 'error');
    }
  }

  // Product autocomplete per row
  let productSearch = $state<string[]>(['']);
  let selectedProdIndex = $state<number[]>([-1]);
  let showProdResults = $state<boolean[]>([false]);
  let showQtyDropdown = $state<boolean[]>([false]);

  // Drag to duplicate rows
  let dragStartIndex = $state<number | null>(null);
  let dragHighlightedSet = $state<Set<number>>(new Set());
  let isDragging = $state(false);
  let dragOriginalLength = $state(0);
  let dragCursor = $state<{ x: number; y: number } | null>(null);
  const DRAG_MAX_NEW = 50;
  const DRAG_ROW_H = 42;
  let dragInsertIdx = $derived.by(() => {
    if (!isDragging || dragHighlightedSet.size === 0) return null;
    return Math.max(...dragHighlightedSet) + 1;
  });

  // Combo options
  const tiposEntrega = ['Retira', 'Envio', 'Retiro y Envio'];
  const cantidades = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

  // Historial no confirmadas: dedicado server-side (ver todas, no solo 2000 cargadas)
  let noConfirmadasAll = $state<Factura[]>([]);
  let loadingNoConfirmadas = $state(false);

  let filteredHistory = $derived.by(() => {
    const base = filterNoConfirmadoOnly ? noConfirmadasAll : facturas;
    const q = searchHistory.toLowerCase().trim();
    if (!q) return base;
    return base.filter(f =>
      (f.cliente_nombre || '').toLowerCase().includes(q) ||
      (f.numero_factura || '').toLowerCase().includes(q) ||
      (f.numero_presupuesto || '').toLowerCase().includes(q)
    );
  });

  $effect(() => {
    if (!filterNoConfirmadoOnly) return;
    if (noConfirmadasAll.length > 0 || loadingNoConfirmadas) return;
    loadingNoConfirmadas = true;
    cacheStore.fetch('facturas:no_confirmado', () => api.listFacturas({ estado_kanban: 'NO_CONFIRMADO', limit: 2000, with_items: false }), 120000)
      .then(r => { noConfirmadasAll = r as Factura[]; })
      .catch(() => { noConfirmadasAll = []; })
      .finally(() => { loadingNoConfirmadas = false; });
  });

  function tieneRetirar(f: Factura): boolean {
    return (f.items || []).some(i => /\bretirar\b/i.test((i.descripcion || '').trim()));
  }

  let filteredClientes = $derived.by(() => {
    const q = normalizeText(clienteSearch);
    if (!q) return clientes.slice(0, 10);
    const scored: Array<[number, Cliente]> = [];
    for (const c of clientes) {
      const nombreNorm = normalizeText(c.nombre);
      let score = 0;
      if (nombreNorm === q) score += 1000;
      else if (nombreNorm.startsWith(q)) score += 500;
      else if (nombreNorm.includes(q)) {
        score += 300;
        // boost si coincide al inicio de palabra (ej: "nic" en "nic something")
        if (nombreNorm.split(/\s+/).some(w => w.startsWith(q))) score += 100;
      } else if (nombreNorm.split(/\s+/).some(w => w.startsWith(q))) {
        score += 200;
      } else {
        // matches secundarios con peso muy bajo para no tapar coincidencias por nombre
        if (normalizeText(c.domicilio).includes(q)) score += 20;
        if (normalizeText(c.taller).includes(q)) score += 10;
        if (normalizeText(c.estudiante).includes(q)) score += 10;
        if (c.telefono?.includes(q)) score += 5;
      }
      if (score > 0) scored.push([score, c]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, 10).map(([, c]) => c);
  });

  let filteredTelefonos = $derived.by(() => {
    const raw = (cliente_telefono || '').trim();
    const q = normalizeText(raw);
    const qDigits = raw.replace(/\D/g, '');
    const seen = new Set<string>();
    const entries: Array<{ telefono: string; nombre: string; cliente: Cliente }> = [];
    for (const c of clientes) {
      const tel = (c.telefono || '').trim();
      if (!tel) continue;
      const key = tel.replace(/\D/g, '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      entries.push({ telefono: tel, nombre: c.nombre, cliente: c });
    }
    if (!q && !qDigits) return entries.slice(0, 10);
    return entries.filter(e => {
      if (normalizeText(e.nombre).includes(q)) return true;
      return qDigits.length > 0 && e.telefono.replace(/\D/g, '').includes(qDigits);
    }).slice(0, 10);
  });

  let tallerIndex = $derived.by(() => {
    const q = normalizeText(tallerSearch);
    const seen = new Set<string>();
    const entries: Array<Pick<TallerDireccion, 'taller' | 'direccion'>> = [];
    const push = (taller: string, direccion: string) => {
      const nombre = taller.trim();
      if (!nombre || seen.has(nombre)) return;
      seen.add(nombre);
      entries.push({ taller: nombre, direccion: (direccion || '').trim() });
    };
    for (const t of talleres) push(t.taller, t.direccion);
    for (const c of clientes) push(c.taller, c.domicilio);
    for (const f of facturas) push(f.cliente_taller || '', f.cliente_domicilio || '');
    if (!q) return entries.slice(0, 10);
    return entries.filter(e => normalizeText(e.taller).includes(q)).slice(0, 10);
  });

  // Todas las direcciones conocidas para el taller actual. El autocompletado
  // deduplica por nombre y se queda con una sola dirección; acá juntamos las
  // tres fuentes (talleres guardados, clientes y facturas) deduplicando por
  // dirección para poder elegir la correcta cuando hay varias.
  let tallerAddresses = $derived.by(() => {
    const nombre = normalizeText(tallerSearch);
    if (!nombre) return [];
    const seen = new Set<string>();
    const out: TallerAddressEntry[] = [];
    const push = (direccion: string, origen: TallerAddressEntry['origen'], id?: number) => {
      const d = (direccion || '').trim();
      if (!d) return;
      const key = normalizeText(d);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ direccion: d, origen, id });
    };
    for (const t of talleres) if (normalizeText(t.taller) === nombre) push(t.direccion, 'taller', t.id);
    for (const c of clientes) if (normalizeText(c.taller) === nombre) push(c.domicilio, 'cliente');
    for (const f of facturas) if (normalizeText(f.cliente_taller || '') === nombre) push(f.cliente_domicilio || '', 'factura');
    return out;
  });

  let totalCalculado = $derived.by(() => {
    let sum = 0;
    for (const item of items) {
      sum += item.total || (item.cantidad * (item.precio_unitario ?? 0));
    }
    return sum;
  });

  let totalConEnvio = $derived(totalCalculado + envioNorm(envio));
  let currentSaldo = $derived(id !== null ? totalConEnvio - (pagoMap[id] || 0) : totalConEnvio);

  function loadDiscountFromItems() {
    const d = items.find(i => i.descripcion === 'DESCUENTO');
    if (d) {
      discountValue = Math.abs(d.total);
      discountMode = 'amount';
    } else {
      discountValue = 0;
    }
  }

  function applyDiscount() {
    if (discountValue <= 0) return;
    let netItems = items.filter(i => i.descripcion !== 'DESCUENTO');
    const amount = discountMode === 'amount'
      ? discountValue
      : Math.round(netItems.reduce((s, i) => s + (i.total || i.cantidad * (i.precio_unitario ?? 0)), 0) * discountValue / 100);
    netItems.push({ cantidad: 1, descripcion: 'DESCUENTO', precio_unitario: -amount, total: -amount });
    items = netItems;
    productSearch = [...productSearch, 'DESCUENTO'];
    selectedProdIndex = [...selectedProdIndex, -1];
    showProdResults = [...showProdResults, false];
    productSuggestions = [...productSuggestions, []];
    showDiscountModal = false;
  }

  function removeDiscount() {
    const idx = items.findIndex(i => i.descripcion === 'DESCUENTO');
    if (idx >= 0) {
      items = items.filter((_, i) => i !== idx);
      productSearch = productSearch.filter((_, i) => i !== idx);
      selectedProdIndex = selectedProdIndex.filter((_, i) => i !== idx);
      showProdResults = showProdResults.filter((_, i) => i !== idx);
      productSuggestions = productSuggestions.filter((_, i) => i !== idx);
    }
    discountValue = 0;
    showDiscountModal = false;
  }

  let _initialized = $state(false);

  function onProductosChanged() {
    loadProductos();
  }

  onMount(async () => {
    await Promise.all([loadClientes(), loadProductos(), loadPreciosReferencia(), loadPricingRules(), loadEstimationRules(), loadTalleres(), refreshHistory()]);
    // Purga local de respaldo si App.svelte no la ejecutó (throttled 12h, no duplicada)
    import('$lib/utils/purgeNoConfirmadas').then(m => m.purgeNoConfirmadasVencidas({ silent: true }).catch(() => {})).catch(() => {});
    if (appStore.pendingInvoiceId != null) {
      await loadInvoice(appStore.pendingInvoiceId);
      appStore.pendingInvoiceId = null;
    } else {
      await newInvoice();
    }
    _initialized = true;
    document.addEventListener('mousemove', dragMove);
    document.addEventListener('mouseup', dragEnd);
    document.addEventListener('mousedown', handleAddressClickOutside);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('productos-changed', onProductosChanged);
  });

  onDestroy(() => {
    document.removeEventListener('mousemove', dragMove);
    document.removeEventListener('mouseup', dragEnd);
    document.removeEventListener('mousedown', handleAddressClickOutside);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('productos-changed', onProductosChanged);
    cancelAddressClose();
    addressAbort?.abort();
  });

  $effect(() => {
    if (!_initialized) return;
    if (appStore.currentTab !== 'facturacion') return;
    const pid = untrack(() => appStore.pendingInvoiceId);
    if (pid != null) {
      untrack(() => { appStore.pendingInvoiceId = null; });
      loadInvoice(pid);
    }
  });

  async function loadClientes() {
    try {
      clientes = await cacheStore.fetch('clientes', () => api.listClientes(), 1800000);
    } catch {
      clientes = [];
    }
  }

  async function loadTalleres() {
    try {
      talleres = await cacheStore.fetch('talleres', () => tallerApi.listTalleres?.() ?? Promise.resolve([]), 1800000);
    } catch {
      talleres = [];
    }
  }

  async function loadProductos() {
    try {
      productos = await cacheStore.fetch('productos', () => api.listProductos(), 1800000);
    } catch {
      productos = [];
    }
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

  async function loadPreciosReferencia() {
    try {
      preciosReferencia = await cacheStore.fetch('preciosReferencia', () => api.getPreciosReferencia(), 1800000);
    } catch {
      preciosReferencia = [];
    }
  }

  async function loadPricingRules() {
    try {
      const raw = await api.getPricingRules();
      if (raw && raw.length > 0) {
        pricingRules = raw.map((r: any) => ({
          id: r.id,
          name: r.name || '',
          matchTokens: typeof (r.matchTokens ?? r.match_tokens) === 'string'
            ? JSON.parse((r.matchTokens ?? r.match_tokens) || '[]')
            : (Array.isArray(r.matchTokens ?? r.match_tokens) ? (r.matchTokens ?? r.match_tokens) : []),
          baseCategoria: r.baseCategoria ?? r.base_categoria ?? '',
          baseVariante: r.baseVariante ?? r.base_variante ?? '',
          operation: r.operation ?? 'direct',
          operationValue: r.operationValue ?? r.operation_value ?? 0,
          conditions: typeof (r.conditions) === 'string'
            ? JSON.parse(r.conditions || '[]')
            : (Array.isArray(r.conditions) ? r.conditions : []),
          enabled: r.enabled ?? true,
          rounding: r.rounding ?? 1000,
        }));
      } else {
        pricingRules = [];
      }
    } catch {
      pricingRules = [];
    }
  }

  function rawToEstimationRules(raw: any[]): EstimationRule[] {
    return (raw || []).map((r: any) => ({
      id: r.id,
      name: r.name || '',
      matchTokens: typeof (r.matchTokens ?? r.match_tokens) === 'string'
        ? JSON.parse((r.matchTokens ?? r.match_tokens) || '[]')
        : (Array.isArray(r.matchTokens ?? r.match_tokens) ? (r.matchTokens ?? r.match_tokens) : []),
      refCategoria: r.refCategoria ?? r.ref_categoria ?? '',
      refVariante: r.refVariante ?? r.ref_variante ?? '',
      refMedida: r.refMedida ?? r.ref_medida ?? '',
      method: r.method ?? 'perimetro',
      params: typeof (r.params) === 'string'
        ? normalizeEstimationParams(JSON.parse(r.params || '{}'))
        : normalizeEstimationParams(r.params || {}),
      priority: r.priority ?? 0,
      enabled: r.enabled ?? true,
    }));
  }

  async function loadEstimationRules() {
    try {
      const raw = await cacheStore.fetch('estimationRules', () => api.getEstimationRules(), 1800000);
      estimationRules = rawToEstimationRules(raw as any[]);
    } catch {
      estimationRules = [];
    }
  }

  function invalidateCache() {
    cacheStore.invalidate('facturas');
    cacheStore.invalidate('facturas:no_confirmado');
    noConfirmadasAll = [];
    cacheStore.invalidate('clientes');
    cacheStore.invalidate('productos');
    cacheStore.invalidate('preciosReferencia');
    cacheStore.invalidate('estimationRules');
    cacheStore.invalidate('mapa-base');
  }

  function selectCliente(c: Cliente) {
    cliente_id = c.id;
    cliente_nombre = c.nombre;
    cliente_domicilio = c.domicilio;
    cliente_piso_depto = '';
    cliente_telefono = c.telefono;
    cliente_taller = c.taller || '';
    tallerSearch = c.taller || '';
    showTallerAddressMenu = false;
    clienteSearch = c.nombre;
    selectedClienteIndex = -1;
    showClienteResults = false;
    api.listAddresses(c.id).then(addrs => {
      clienteAddresses = addrs;
      const def = addrs.find(a => a.is_default) || addrs[0];
      if (def) {
        cliente_domicilio = def.address;
        cliente_piso_depto = def.extra || '';
      }
    });
    if (c.ultimo_tipo_entrega && ['Retira', 'Envio', 'Retiro y Envio'].includes(c.ultimo_tipo_entrega)) {
      tipo_entrega = c.ultimo_tipo_entrega;
    }
  }

  function selectTaller(t: Pick<TallerDireccion, 'taller' | 'direccion'>) {
    cliente_taller = t.taller;
    cliente_domicilio = t.direccion;
    tallerSearch = t.taller;
    selectedTallerIndex = -1;
    showTallerResults = false;
    showTallerAddressMenu = false;
  }

  function toggleTallerAddressMenu() {
    showTallerAddressMenu = !showTallerAddressMenu;
    selectedTallerAddrIndex = -1;
    if (showTallerAddressMenu) {
      showTallerResults = false;
      selectedTallerIndex = -1;
    }
  }

  function selectTallerDireccion(addr: TallerAddressEntry) {
    cliente_domicilio = addr.direccion;
    showTallerAddressMenu = false;
    selectedTallerAddrIndex = -1;
  }

  function deleteTallerDireccion(a: TallerAddressEntry) {
    if (a.origen !== 'taller' || !a.id) return;
    pendingDeleteTallerAddr = a;
    selectedTallerAddrIndex = -1;
  }

  async function confirmDeleteTallerDireccion() {
    const a = pendingDeleteTallerAddr;
    if (!a || !a.id) return;
    pendingDeleteTallerAddr = null;
    try {
      await api.deleteTaller(a.id);
      cacheStore.invalidate('talleres');
      talleres = await cacheStore.fetch('talleres', () => tallerApi.listTalleres?.() ?? Promise.resolve([]), 1800000);
      // La dirección ya cargada en la factura no se toca: solo se borra del
      // registro de talleres para que no vuelva a aparecer en el autocompletado.
      showTallerAddressMenu = true;
      appStore.showToast('Dirección del taller eliminada', 'success');
    } catch {
      appStore.showToast('No se pudo eliminar la dirección del taller', 'error');
    }
  }

  async function saveTallerDireccion() {
    const nombre = (cliente_taller || tallerSearch || '').trim();
    const direccion = (cliente_domicilio || '').trim();
    if (!nombre || !direccion || direccion.toLowerCase() === 'retira') {
      appStore.showToast('Ingrese un taller y una dirección para guardar', 'error');
      return;
    }
    try {
      await tallerApi.addTaller?.({ taller: nombre, direccion });
      cacheStore.invalidate('talleres');
      talleres = await cacheStore.fetch('talleres', () => tallerApi.listTalleres?.() ?? Promise.resolve([]), 1800000);
      showTallerAddressMenu = false;
      appStore.showToast('Dirección guardada para el taller', 'success');
    } catch {
      appStore.showToast('No se pudo guardar la dirección del taller', 'error');
    }
  }

  function selectProducto(index: number, prod: Producto) {
    items[index].descripcion = prod.descripcion;
    items[index].precio_unitario = prod.precio_unitario;
    items[index].total = items[index].cantidad * prod.precio_unitario;
    items = items;
    productSearch[index] = prod.descripcion;
    productSearch = productSearch;
    showProdResults[index] = false;
    selectedProdIndex[index] = -1;
  }

  function selectSuggestion(index: number, sug: PriceSuggestion) {
    (document.activeElement as HTMLElement)?.blur();
    const userQuery = productSearch[index];
    let newDesc = sug.description;
    const sugBase = sug.basedOn;
    const userDims = userQuery.match(/\d+(?:[.,]\d+)?\s*[xX×]\s*\d+(?:[.,]\d+)?(?:\s*[xX×]\s*\d+(?:[.,]\d+)?)?/);
    if (sugBase) {
      if (sugBase.includes(' → ')) {
        const ruleName = (sugBase.split(' → ')[0] || '').trim();
        if (userDims) {
          // Nombre canónico genérico: canonicaliza alias/abreviaturas a rule.name
          // ("pi"→"Pintura", "ta"→"Tapacanto", "sin"→"Sin Tela") sin duplicar.
          const rule = pricingRules.find(r => (r.name || '').trim().toLowerCase() === ruleName.toLowerCase());
          newDesc = buildSuggestionDesc(userQuery, ruleName, rule ?? null, pricingRules);
        } else {
          newDesc = ruleName || sug.description;
        }
      } else {
        const cleanBase = sugBase.includes(' → ') ? sugBase.split(' → ').pop()!.trim() : sugBase;
        newDesc = userDims ? cleanBase.replace(/\d+(?:[.,]\d+)?\s*[xX×]\s*\d+(?:[.,]\d+)?(?:\s*[xX×]\s*\d+(?:[.,]\d+)?)?/i, userDims[0]) : cleanBase;
      }
    }
    items[index].descripcion = newDesc;
    items[index].precio_unitario = sug.price;
    items[index].total = items[index].cantidad * sug.price;
    items = items;
    productSearch[index] = newDesc;
    productSearch = productSearch;
    showProdResults[index] = false;
    selectedProdIndex[index] = -1;
    if (index === items.length - 1) addItem();
    setTimeout(() => focusRowInput(index + 1), 50);
  }

  // Sincroniza el texto del input con la fila y refresca sugerencias.
  function syncProductText(index: number) {
    items[index].descripcion = productSearch[index];
    items = items;
    productSuggestions[index] = suggestPrice(productSearch[index], refsToProductos(preciosReferencia), pricingRules, estimationRules);
    productSuggestions = productSuggestions;
    selectedProdIndex[index] = -1;
    selectedProdIndex = selectedProdIndex;
    showProdResults[index] = true;
    showProdResults = showProdResults;
  }

  // Reordena "A x B" a "menor x mayor" cuando el texto ya está cargado
  // (pegado o al salir del campo), no mientras se tipea.
  // Además de actualizar el input hay que escribir en items[index].descripcion:
  // el input se bindea a productSearch, pero lo que se guarda (y de donde se
  // auto-crean productos) es items[i].descripcion. Sin esto, la fila guardaba
  // el texto sin ordenar aunque la pantalla mostrara el ordenado.
  function normalizeRowDims(index: number) {
    if (!appStore.sortDimsEnabled) return;
    const sorted = sortDimsAsc(productSearch[index]);
    if (sorted === productSearch[index]) return;
    productSearch[index] = sorted;
    productSearch = productSearch;
    items[index].descripcion = sorted;
    items = items;
    // La sugerencia de precio depende de la medida, así que hay que recalcularla
    // con el texto nuevo (si cambió la medida, cambian los precios sugeridos).
    productSuggestions[index] = suggestPrice(sorted, refsToProductos(preciosReferencia), pricingRules, estimationRules);
    productSuggestions = productSuggestions;
  }

  function handleProdPaste(e: ClipboardEvent, index: number) {
    const text = e.clipboardData?.getData('text');
    if (text === undefined || text === null) return;
    e.preventDefault();
    const input = e.currentTarget as HTMLInputElement | null;
    const current = productSearch[index] ?? '';
    const selStart = input?.selectionStart ?? current.length;
    const selEnd = input?.selectionEnd ?? current.length;
    const before = current.slice(0, selStart);
    const after = current.slice(selEnd);
    // Insertar en la posición del cursor conservando lo escrito antes y después,
    // en vez de reemplazar toda la celda con el texto del portapapeles.
    const nextRaw = before + text + after;
    const next = appStore.sortDimsEnabled ? sortDimsAsc(nextRaw) : nextRaw;
    productSearch[index] = next;
    syncProductText(index);
    // Restaurar el cursor: al reescribir el valor, el input lo manda al final.
    const caret = Math.min(before.length + text.length, next.length);
    requestAnimationFrame(() => {
      if (!input) return;
      try { input.setSelectionRange(caret, caret); } catch { /* input desmontado */ }
    });
  }

  function focusRowInput(idx: number) {
    const row = document.querySelector(`.items-row[data-index="${idx}"]`);
    if (row) {
      const input = row.querySelector('.autocomplete-wrap.col-desc input');
      if (input) (input as HTMLInputElement).focus();
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') refreshHistory();
  }

  function getAllResults(index: number): Array<{ type: 'suggestion' | 'product'; data: any }> {
    const suggs = (productSuggestions[index] || [])
      .filter((s: PriceSuggestion) => !s.hint)
      .map((s: PriceSuggestion) => ({ type: 'suggestion' as const, data: s }));
    const prods = smartProductSearch(productSearch[index], productos, 8, preciosReferencia).map((p: Producto) => ({ type: 'product' as const, data: p }));
    return [...suggs, ...prods];
  }

  function scrollToSelected(index: number) {
    setTimeout(() => {
      const container = formAreaRef?.querySelector('.autocomplete-results') as HTMLElement;
      const row = formAreaRef?.querySelector(`[data-prod-row="${index}"].selected`) as HTMLElement;
      if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 10);
  }

  function handleProdKeydown(e: KeyboardEvent, index: number) {
    const results = getAllResults(index);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedProdIndex[index] = Math.min(selectedProdIndex[index] + 1, results.length - 1);
      selectedProdIndex = selectedProdIndex;
      scrollToSelected(index);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedProdIndex[index] = Math.max(selectedProdIndex[index] - 1, -1);
      selectedProdIndex = selectedProdIndex;
      scrollToSelected(index);
    } else if (e.key === 'Enter' && selectedProdIndex[index] >= 0 && results[selectedProdIndex[index]]) {
      e.preventDefault();
      e.stopPropagation();
      const item = results[selectedProdIndex[index]];
      if (item.type === 'suggestion') {
        selectSuggestion(index, item.data);
      } else {
        selectProducto(index, item.data);
      }
    } else if (e.key === 'Escape') {
      showProdResults[index] = false;
      showProdResults = showProdResults;
    }
  }

  function handleClienteKeydown(e: KeyboardEvent) {
    const results = filteredClientes;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedClienteIndex = Math.min(selectedClienteIndex + 1, results.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedClienteIndex = Math.max(selectedClienteIndex - 1, -1);
    } else if (e.key === 'Enter' && selectedClienteIndex >= 0 && results[selectedClienteIndex]) {
      e.preventDefault();
      selectCliente(results[selectedClienteIndex]);
    } else if (e.key === 'Escape') {
      showClienteResults = false;
    }
  }

  function selectTelefono(entry: { telefono: string; nombre: string; cliente: Cliente }) {
    if (entry.cliente.id !== cliente_id) selectCliente(entry.cliente);
    cliente_telefono = entry.telefono;
    showTelefonoResults = false;
    selectedTelefonoIndex = -1;
  }

  function handleTelefonoKeydown(e: KeyboardEvent) {
    const results = filteredTelefonos;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedTelefonoIndex = Math.min(selectedTelefonoIndex + 1, results.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedTelefonoIndex = Math.max(selectedTelefonoIndex - 1, -1);
    } else if (e.key === 'Enter' && selectedTelefonoIndex >= 0 && results[selectedTelefonoIndex]) {
      e.preventDefault();
      e.stopPropagation();
      selectTelefono(results[selectedTelefonoIndex]);
    } else if (e.key === 'Escape') {
      showTelefonoResults = false;
    }
  }

  function handleTallerKeydown(e: KeyboardEvent) {
    if (showTallerAddressMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedTallerAddrIndex = Math.min(selectedTallerAddrIndex + 1, tallerAddresses.length - 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedTallerAddrIndex = Math.max(selectedTallerAddrIndex - 1, -1);
      } else if (e.key === 'Enter' && selectedTallerAddrIndex >= 0 && tallerAddresses[selectedTallerAddrIndex]) {
        e.preventDefault();
        selectTallerDireccion(tallerAddresses[selectedTallerAddrIndex]);
      } else if (e.key === 'Escape') {
        showTallerAddressMenu = false;
        selectedTallerAddrIndex = -1;
      }
      return;
    }
    const results = tallerIndex;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedTallerIndex = Math.min(selectedTallerIndex + 1, results.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedTallerIndex = Math.max(selectedTallerIndex - 1, -1);
    } else if (e.key === 'Enter' && selectedTallerIndex >= 0 && results[selectedTallerIndex]) {
      e.preventDefault();
      selectTaller(results[selectedTallerIndex]);
    } else if (e.key === 'Escape') {
      showTallerResults = false;
      showTallerAddressMenu = false;
    }
  }

  function addItem() {
    items = [...items, { cantidad: 1, descripcion: '', precio_unitario: 0, total: 0 }];
    productSearch = [...productSearch, ''];
    selectedProdIndex = [...selectedProdIndex, -1];
    showProdResults = [...showProdResults, false];
    productSuggestions = [...productSuggestions, []];
    showQtyDropdown = [...showQtyDropdown, false];
  }

  function insertItemAt(idx: number) {
    const at = Math.max(0, Math.min(idx, items.length));
    items.splice(at, 0, { cantidad: 1, descripcion: '', precio_unitario: 0, total: 0 });
    productSearch.splice(at, 0, '');
    selectedProdIndex.splice(at, 0, -1);
    showProdResults.splice(at, 0, false);
    productSuggestions.splice(at, 0, []);
    showQtyDropdown.splice(at, 0, false);
    items = items;
    productSearch = productSearch;
    selectedProdIndex = selectedProdIndex;
    showProdResults = showProdResults;
    productSuggestions = productSuggestions;
    showQtyDropdown = showQtyDropdown;
    setTimeout(() => focusRowInput(at), 30);
  }

  function removeItem(index: number) {
    if (items.length <= 1) return;
    items = items.filter((_, i) => i !== index);
    productSearch = productSearch.filter((_, i) => i !== index);
    selectedProdIndex = selectedProdIndex.filter((_, i) => i !== index);
    showProdResults = showProdResults.filter((_, i) => i !== index);
    productSuggestions = productSuggestions.filter((_, i) => i !== index);
    showQtyDropdown = showQtyDropdown.filter((_, i) => i !== index);
  }

  function updateItemTotal(index: number) {
    const item = items[index];
    item.total = item.cantidad * (item.precio_unitario ?? 0);
    items = items; // trigger reactivity
  }

  function duplicateItemRow(index: number) {
    const src = items[index];
    const emptyIdx = items.findIndex((it, i) => i > index && !it.descripcion.trim());
    let targetIdx: number;
    if (emptyIdx >= 0) {
      targetIdx = emptyIdx;
    } else {
      addItem();
      targetIdx = items.length - 1;
    }
    items[targetIdx] = { ...src, total: src.cantidad * (src.precio_unitario ?? 0) };
    productSearch[targetIdx] = productSearch[index];
    items = items;
    productSearch = productSearch;
    updateItemTotal(targetIdx);
  }

  const DRAG_EDGE = 32;
  const DRAG_SCROLL_SPEED = 14;
  function autoScrollBody(body: HTMLElement, e: MouseEvent) {
    const rect = body.getBoundingClientRect();
    const distBottom = rect.bottom - e.clientY;
    const distTop = e.clientY - rect.top;
    if (distBottom < DRAG_EDGE && distBottom >= 0) {
      const f = (DRAG_EDGE - distBottom) / DRAG_EDGE;
      body.scrollTop += Math.ceil(DRAG_SCROLL_SPEED * (0.4 + 0.6 * f));
    } else if (distTop < DRAG_EDGE && distTop >= 0) {
      const f = (DRAG_EDGE - distTop) / DRAG_EDGE;
      body.scrollTop = Math.max(0, body.scrollTop - Math.ceil(DRAG_SCROLL_SPEED * (0.4 + 0.6 * f)));
    } else if (e.clientY > rect.bottom) {
      body.scrollTop += DRAG_SCROLL_SPEED;
    }
  }

  function dragStart(index: number, e: MouseEvent) {
    e.preventDefault();
    dragStartIndex = index;
    dragOriginalLength = items.length;
    isDragging = true;
    dragHighlightedSet = new Set();
    dragCursor = { x: e.clientX, y: e.clientY };
  }

  function dragMove(e: MouseEvent) {
    if (dragStartIndex === null) return;
    dragCursor = { x: e.clientX, y: e.clientY };
    const body = document.querySelector('.items-body') as HTMLElement;
    if (!body) return;
    autoScrollBody(body, e);
    const bodyRect = body.getBoundingClientRect();
    const lastRow = body.querySelector('.items-row:not(.ghost-row):last-child') as HTMLElement | null;
    const lastBottom = lastRow ? lastRow.getBoundingClientRect().bottom : bodyRect.bottom;
    // Prioridad: si arrastras por debajo de la última fila, crear fantasmas (no esperar al bottom del body vacío)
    if (e.clientY > lastBottom + 4) {
      const extra = Math.floor((e.clientY - lastBottom) / DRAG_ROW_H) + 1;
      const idx = items.length - 1 + extra;
      const maxIdx = Math.min(idx, dragStartIndex + DRAG_MAX_NEW);
      const targets = new Set<number>();
      for (let j = dragStartIndex + 1; j <= maxIdx; j++) targets.add(j);
      dragHighlightedSet = targets;
      return;
    }
    if (e.clientY < bodyRect.top) {
      dragHighlightedSet = new Set();
      return;
    }
    // Dentro del body: intentar hit por elementFromPoint
    const el = document.elementFromPoint(e.clientX, e.clientY);
    let idx = -1;
    if (el) {
      const row = (el as HTMLElement).closest('.items-row:not(.ghost-row)') as HTMLElement | null;
      if (row) {
        idx = parseInt(row.dataset.index ?? '');
      }
    }
    if (isNaN(idx) || idx < 0) {
      // vacío dentro del body: usar ROW_H fijo, no scrollHeight/len (distorsiona con 1 fila y 20rem de vacío)
      const firstTop = (body.querySelector('.items-row:not(.ghost-row)') as HTMLElement | null)?.getBoundingClientRect().top ?? bodyRect.top;
      idx = Math.floor((e.clientY - firstTop) / DRAG_ROW_H);
    }
    if (isNaN(idx) || idx <= dragStartIndex) {
      dragHighlightedSet = new Set();
      return;
    }
    const maxIdx = Math.min(idx, dragStartIndex + DRAG_MAX_NEW);
    const targets = new Set<number>();
    for (let j = dragStartIndex + 1; j <= maxIdx; j++) targets.add(j);
    dragHighlightedSet = targets;
  }

  function dragEnd(_e: MouseEvent) {
    if (dragStartIndex === null) return;
    const targets = [...dragHighlightedSet].sort((a, b) => a - b);
    if (targets.length === 0) {
      dragCursor = null;
      dragStartIndex = null;
      dragHighlightedSet = new Set();
      isDragging = false;
      return;
    }
    const src = items[dragStartIndex];
    const srcSearch = productSearch[dragStartIndex];
    let created = 0;
    let overwritten = 0;
    for (const idx of targets) {
      const isNew = idx >= items.length;
      while (idx >= items.length) addItem();
      if (isNew) created++;
      else overwritten++;
      // sobrescribe siempre (incluido duplicada)
      items[idx] = { cantidad: src.cantidad, descripcion: src.descripcion, precio_unitario: src.precio_unitario ?? 0, total: 0 };
      productSearch[idx] = srcSearch;
      // sincronizar auxiliares
      productSuggestions[idx] = [];
      selectedProdIndex[idx] = -1;
      showProdResults[idx] = false;
      showQtyDropdown[idx] = false;
      updateItemTotal(idx);
    }
    items = items;
    productSearch = productSearch;
    productSuggestions = productSuggestions;
    selectedProdIndex = selectedProdIndex;
    showProdResults = showProdResults;
    showQtyDropdown = showQtyDropdown;
    const totalDup = targets.length;
    const detail = created > 0 ? `${overwritten} rellenada(s) + ${created} nueva(s)` : `${overwritten} rellenada(s)`;
    appStore.showToast(`${totalDup} fila(s) duplicada(s) (${detail})`, 'success');
    dragCursor = null;
    dragStartIndex = null;
    dragHighlightedSet = new Set();
    isDragging = false;
    // scroll sigue a la última fila creada
    requestAnimationFrame(() => {
      const body = document.querySelector('.items-body') as HTMLElement | null;
      const last = body?.querySelector('.items-row:not(.ghost-row):last-child') as HTMLElement | null;
      if (body && last) {
        // si se crearon filas nuevas, ir al fondo; si no, a la última destacada
        if (created > 0) body.scrollTop = body.scrollHeight;
        else last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  export async function loadInvoice(id: number) {
    loading = true;
    try {
      const { factura } = await api.getFactura(id);
      populateForm(factura);
      currentIndex = facturas.findIndex(f => f.id === id);
    } catch (e: any) {
      appStore.showToast('Error al cargar factura: ' + e.message, 'error');
    } finally {
      loading = false;
    }
  }

  function populateForm(f: Factura) {
    id = f.id;
    cliente_id = f.cliente_id;
    tipo = 'PRESUPUESTO';
    numero_factura = f.numero_factura;
    numero_presupuesto = f.numero_presupuesto;
    fecha = f.fecha;
    cliente_nombre = f.cliente_nombre;
    cliente_domicilio = f.cliente_domicilio;
    domicilioOriginal = f.cliente_domicilio || '';
    facturaLat = f.lat ?? null;
    facturaLng = f.lng ?? null;
    cliente_telefono = f.cliente_telefono;
    cliente_piso_depto = f.cliente_piso_depto || '';
    cliente_taller = f.cliente_taller || '';
    tallerSearch = f.cliente_taller || '';
    envio = envioNorm(f.envio);
    tipo_entrega = f.tipo_entrega || 'Retira';
    fechasEntrega = parseFechasEntrega(f.fecha_entrega);
    items = f.items?.length ? f.items.map(i => ({ ...i })) : [{ cantidad: 1, descripcion: '', precio_unitario: 0, total: 0 }];
    productSearch = f.items?.length ? f.items.map(i => i.descripcion) : [''];
    selectedProdIndex = items.map(() => -1);
    showProdResults = items.map(() => false);
    productSuggestions = items.map(() => []);
    showQtyDropdown = items.map(() => false);
    pagoRapidoMonto = '';
    pagoRapidoAplicado = false;
    estado_kanban = f.estado_kanban || '';
    clienteSearch = f.cliente_nombre;
    loadDiscountFromItems();
    if (f.cliente_id) {
      api.listAddresses(f.cliente_id).then(addrs => { clienteAddresses = addrs; });
    }
  }

  function resetForm() {
    id = null;
    cliente_id = null;
    tipo = 'PRESUPUESTO';
    numero_factura = '';
    numero_presupuesto = '';
    fecha = new Date().toLocaleDateString('es-AR');
    cliente_nombre = '';
    cliente_domicilio = '';
    domicilioOriginal = '';
    facturaLat = null;
    facturaLng = null;
    cliente_piso_depto = '';
    cliente_telefono = '';
    cliente_taller = '';
    clienteAddresses = [];
    envio = 0;
    tipo_entrega = 'Retira';
    fechasEntrega = { desde: '', hasta: '', extras: [] };
    items = Array.from({ length: 7 }, () => ({ cantidad: 1, descripcion: '', precio_unitario: 0, total: 0 }));
    productSearch = Array.from({ length: 7 }, () => '');
    selectedProdIndex = Array.from({ length: 7 }, () => -1);
    showProdResults = Array.from({ length: 7 }, () => false);
    productSuggestions = Array.from({ length: 7 }, () => []);
    showQtyDropdown = Array.from({ length: 7 }, () => false);
    pagoRapidoMonto = '';
    pagoRapidoAplicado = false;
    estado_kanban = '';
    guardarNoConfirmado = false;
    clienteSearch = '';
    tallerSearch = '';
    showTallerResults = false;
    showTallerAddressMenu = false;
    selectedTallerIndex = -1;
    selectedClienteIndex = -1;
    showTelefonoResults = false;
    selectedTelefonoIndex = -1;
    showAddressDropdown = false;
    addressSuggestions = [];
    selectedAddressIdx = -1;
    addressSearchState = 'idle';
    addressNominatimFound = false;
    selectedNominatimLat = null;
    selectedNominatimLng = null;
    if (addressDebounceTimer) clearTimeout(addressDebounceTimer);
  }

  export function setTipo(v: 'PRESUPUESTO' | 'BORRADOR') {
    tipo = v;
  }

  export async function newInvoice() {
    resetForm();
    currentIndex = -1;
    try {
      const nextNum = await api.nextInvoiceNumber('F');
      numero_factura = nextNum;
      numero_presupuesto = nextNum.replace('F', 'P');
    } catch {
      numero_factura = 'F-00001';
      numero_presupuesto = 'P-00001';
    }
  }

  export async function duplicateInvoice() {
    if (id === null) {
      appStore.showToast('Seleccione una factura primero', 'info');
      return;
    }
    try {
      const nextNum = await api.nextInvoiceNumber('F');
      id = null;
      numero_factura = nextNum;
      numero_presupuesto = nextNum.replace('F', 'P');
      fecha = new Date().toLocaleDateString('es-AR');
      fechasEntrega = { desde: '', hasta: '', extras: [] };
      currentIndex = -1;
      appStore.showToast('Copia creada. Guarde para confirmar.', 'info');
    } catch {
      appStore.showToast('Error al generar número', 'error');
    }
  }

  async function confirmPromoSave() {
    pendingPromoConfirm = null;
    promoConfirmBypass = true;
    try {
      await save();
    } finally {
      promoConfirmBypass = false;
    }
  }

  export async function save() {
    if (!cliente_nombre.trim()) {
      appStore.showToast('Ingrese un cliente', 'error');
      return;
    }
    // Normaliza TODAS las filas antes de leer los items. El blur de cada input
    // ya lo hace (normalizeRowDims), pero guardar con F1 o con el botón mientras
    // el foco sigue en el campo no dispara blur: sin esta pasada, una fila
    // escrita a mano ("50x100") se guardaría sin ordenar aunque la opción
    // "Ordenar medidas" esté activa.
    if (appStore.sortDimsEnabled) {
      for (let i = 0; i < items.length; i++) normalizeRowDims(i);
    }
    const validItems = items.filter(i => i.descripcion.trim());
    if (!validItems.length) {
      appStore.showToast('Ingrese al menos un item', 'error');
      return;
    }

    // Copia para guardar: en una factura NUEVA resolvemos alias de productos
    // fusionados (texto viejo → descripción canónica). Al editar una factura
    // histórica NO reescribimos su texto.
    const saveItems = validItems.map(i => ({ ...i }));
    if (!id) {
      // Releer alias desde la caché: si otra pantalla fusionó productos, la
      // caché se invalidó y acá se carga el mapa nuevo.
      try {
        const cached = cacheStore.get<ProductoAlias[]>('productos:alias');
        const aliases = cached ?? await cacheStore.fetch(
          'productos:alias',
          () => api.listProductAliases().catch(() => []),
          1800000,
        );
        aliasMap = construirMapaAlias(aliases);
      } catch {}
      for (const it of saveItems) {
        it.descripcion = resolverDescripcionProducto(it.descripcion, aliasMap);
      }
    }

    // Promos: solo "Promo 2 x 1" se acepta sin preguntar. Cualquier otra
    // frena el guardado hasta confirmar, mostrando cuántos bastidores va a
    // producir (N por unidad x cantidad). No aplica a borradores.
    if (!promoConfirmBypass && tipo !== 'BORRADOR') {
      const promos = saveItems
        .map(it => promoRequiereConfirmacion(it.descripcion, it.cantidad))
        .filter((p): p is PromoConfirmInfo => p !== null);
      if (promos.length) {
        pendingPromoConfirm = promos;
        return;
      }
    }

    if (tipo === 'BORRADOR') {
      appStore.showToast('Borrador guardado', 'success');
      return;
    }

    saving = true;
    try {
      if (!cliente_id) {
        const found = clientes.find(c => c.nombre.trim().toLowerCase() === cliente_nombre.trim().toLowerCase());
        if (found) {
          cliente_id = found.id;
        } else {
          const result = await api.addCliente({
            nombre: cliente_nombre,
            domicilio: cliente_domicilio,
            telefono: cliente_telefono,
            taller: cliente_taller,
          });
          cliente_id = result.id;
          clientes = [...clientes, { id: result.id, nombre: cliente_nombre, domicilio: cliente_domicilio, telefono: cliente_telefono, taller: cliente_taller || '', estudiante: '' }];
        }
      }

      // Ensure addresses are loaded for the new-address prompt
      if (cliente_id && (!clienteAddresses.length || clienteAddresses[0]?.client_id !== cliente_id)) {
        try { clienteAddresses = await api.listAddresses(cliente_id); } catch { clienteAddresses = []; }
      }

      // ── Auto-crear productos nuevos (lógica completa) ──
      // La clave de dedup se normaliza con sortAllDimsAsc: los productos creados
      // antes del fix de "Ordenar medidas" están guardados como "100x50", y sin
      // normalizar, escribir "50x100" no matchearía con ellos y crearía un
      // producto duplicado del mismo bastidor. A diferencia del texto visible,
      // acá también se ordena el par de la promo ("Promo 1x23" y "Promo 23x1"
      // deben caer en la misma clave).
      const keyOf = (desc: string) => (appStore.sortDimsEnabled ? sortAllDimsAsc(desc) : desc).trim().toLowerCase();
      const existingDescs = new Set(productos.map(p => keyOf(p.descripcion)));
      const allCats = [...new Set(productos
        .filter(p => p.categoria)
        .map(p => p.categoria)
      )].sort((a, b) => b.length - a.length);
      let lastVariant = '';

      for (const item of saveItems) {
        // Descuentos y notas no son productos: no crear/actualizar catálogo.
        if (!esItemProducto(item)) continue;
        const key = keyOf(item.descripcion);
        if (existingDescs.has(key)) continue;
        // Si el texto es un alias de un producto fusionado, el producto ya
        // existe con su descripción canónica: no recrear el origen.
        if (resolverDescripcionProducto(item.descripcion, aliasMap) !== item.descripcion) continue;

        let catDetected = 'Varios';
        for (const c of allCats) {
          if (key.startsWith(c.toLowerCase())) {
            catDetected = c;
            break;
          }
        }

        let medida = '';
        const dimMatch = item.descripcion.match(/(\d+\s*[xX]\s*\d+)/);
        if (dimMatch) {
          medida = dimMatch[1].replace(/\s/g, '');
        }

        let variante = item.descripcion;
        if (medida) variante = variante.replace(dimMatch![1], '');
        if (catDetected !== 'Varios') {
          variante = variante.replace(new RegExp(`^${escapeRegex(catDetected)}`, 'i'), '');
        }
        variante = variante.replace(/^[\s\-.]+|[\s\-.]+$/g, '');

        if (!variante || variante === '"') {
          variante = lastVariant;
        } else {
          lastVariant = variante;
        }

        const pid = `MAN_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`;
        try {
          await api.addProducto({
            id: pid,
            descripcion: item.descripcion.trim(),
            precio_unitario: item.precio_unitario ?? 0,
            categoria: catDetected,
            medida,
            variante,
            stock: 0,
          });
        } catch (e) {
          // 409 = la descripción es un alias de un producto fusionado; el
          // backend canonicaliza el ítem al guardar la factura. No abortar.
          console.warn('No se pudo auto-crear producto', item.descripcion, e);
          continue;
        }

        productos = [...productos, {
          id: pid,
          descripcion: item.descripcion.trim(),
          precio_unitario: item.precio_unitario ?? 0,
          categoria: catDetected,
          medida,
          variante,
          stock: 0,
        }];
        existingDescs.add(key);
      }

      const payload = {
        numero_factura,
        numero_presupuesto,
        fecha,
        cliente_id,
        cliente_nombre,
        cliente_domicilio,
        cliente_piso_depto,
        cliente_telefono,
        cliente_taller,
        items: saveItems.map(i => ({
          cantidad: i.cantidad,
          descripcion: i.descripcion,
          precio_unitario: i.precio_unitario ?? 0,
          total: i.total || (i.cantidad * (i.precio_unitario ?? 0)),
        })),
        total: totalConEnvio,
        envio: envioNorm(envio),
        tipo,
        user_id: appStore.user?.user_id || 0,
        tipo_entrega,
        fecha_entrega: serializeFechasEntrega(fechasEntrega),
        ...(!id ? { estado_kanban: guardarNoConfirmado ? 'NO_CONFIRMADO' : 'PEDIDO' } : {}),
      };
      const esEdicion = id != null;

      if (id) {
        await api.updateFactura(id, payload);
        appStore.showToast('Factura actualizada', 'success');
      } else {
        const result = await api.saveFactura(payload);
        id = result.id;
        estado_kanban = guardarNoConfirmado ? 'NO_CONFIRMADO' : 'PEDIDO';
        appStore.showToast('Factura guardada', 'success');
      }
      const tallerNombre = cliente_taller.trim();
      const tallerDireccion = (cliente_domicilio || '').trim();
      if (tallerNombre && tallerDireccion && tallerDireccion.toLowerCase() !== 'retira') {
        tallerApi.addTaller?.({ taller: tallerNombre, direccion: tallerDireccion })?.catch(() => {});
        cacheStore.invalidate('talleres');
      }
      // Geocodificar cuando cambia la dirección de entrega o cuando faltan coordenadas
      // (factura/cliente sin ubicar). No se regeocodifica en masa al abrir el mapa.
      const domNuevo = (cliente_domicilio || '').trim();
      const defAddr = clienteAddresses.find(a => a.is_default) || clienteAddresses[0];
      const domicilioCliente = (defAddr?.address || clienteDomicilioPrincipal()).trim();
      const cambioDireccion = esEdicion
        ? normDireccion(domicilioOriginal) !== normDireccion(domNuevo)
        : normDireccion(domNuevo) !== normDireccion(domicilioCliente);
      // Geocodificar cuando cambió la dirección o cuando no hay coordenadas conocidas
      // (autocompletado, dirección por defecto del cliente o la factura en edición).
      const tieneCoords =
        (selectedNominatimLat != null && selectedNominatimLng != null) ||
        (defAddr?.lat != null && defAddr?.lng != null) ||
        (esEdicion && !cambioDireccion && facturaLat != null && facturaLng != null);
      if (domNuevo && domNuevo.toLowerCase() !== 'retira' && (cambioDireccion || !tieneCoords)) {
        try {
          await api.geocodificarFactura(id);
        } catch {}
        if (esEdicion) domicilioOriginal = domNuevo;
      }
      invalidateCache();
      await refreshHistory();
      // Save address automatically if it doesn't match any existing client address
      if (cliente_id && cliente_domicilio.trim()) {
        const match = clienteAddresses.find(a => a.address === cliente_domicilio.trim());
        if (!match) {
          try {
            const newAddr = await api.addAddress(cliente_id, {
              address: cliente_domicilio.trim(),
              extra: cliente_piso_depto,
              lat: selectedNominatimLat,
              lng: selectedNominatimLng,
            });
            clienteAddresses = [...clienteAddresses, newAddr];
          } catch {}
        }
      }
      if (cliente_id) {
        api.saveClientPreference(cliente_id, tipo_entrega).catch(() => {});
        const idx = clientes.findIndex(c => c.id === cliente_id);
        if (idx >= 0) clientes[idx] = { ...clientes[idx], ultimo_tipo_entrega: tipo_entrega };
      }
    } catch (e: any) {
      appStore.showToast('Error al guardar: ' + e.message, 'error');
    } finally {
      saving = false;
    }
  }

  export async function confirmBorrador() {
    tipo = 'PRESUPUESTO';
    await save();
  }

  async function saveNewAddress() {
    if (!cliente_id) {
      appStore.showToast('Guardá la factura primero para asociar la dirección al cliente', 'info');
      return;
    }
    if (!cliente_domicilio.trim()) return;
    try {
      const newAddr = await api.addAddress(cliente_id, {
        address: cliente_domicilio.trim(),
        extra: cliente_piso_depto,
        label: newAddressLabel,
        is_default: newAddressDefault,
        lat: selectedNominatimLat,
        lng: selectedNominatimLng,
      });
      appStore.showToast('Dirección guardada', 'success');
      showNewAddressPrompt = false;
      selectedNominatimLat = null;
      selectedNominatimLng = null;
      clienteAddresses = [...clienteAddresses, newAddr];
    } catch (e: any) {
      appStore.showToast('Error al guardar dirección: ' + e.message, 'error');
    }
  }

  function clienteDomicilioPrincipal(): string {
    if (!cliente_id) return '';
    const c = clientes.find(c => c.id === cliente_id);
    return c?.domicilio?.trim() || '';
  }

  function normDireccion(s: string): string {
    return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // Palabras que no sirven para decidir si una dirección guardada coincide:
  // el usuario agrega "caba" o "capital" y antes ya no matcheaba nada.
  const ADDR_IGNORAR = new Set(['caba', 'capital', 'federal', 'argentina', 'buenos', 'aires', 'ciudad', 'autonoma', 'de', 'del']);

  function tokensDireccion(texto: string): string[] {
    return normalizeText(texto)
      .replace(/[.,;]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 1 && !ADDR_IGNORAR.has(t));
  }

  // Coincidencia por tokens: "marcelo torcuato de alvear 1891, caba" tiene que
  // encontrar "Marcelo Torcuato de Alvear 1891". Con `includes(q)` no pasaba.
  function coincideDireccion(query: string, texto: string): boolean {
    const qTokens = tokensDireccion(query);
    if (qTokens.length === 0) return true;
    const target = normalizeText(texto).replace(/[.,;]/g, ' ');
    return qTokens.every(t => target.includes(t));
  }

  function buildAddressSugerencias(query = '') {
    const items: Array<{type: 'saved' | 'nominatim', data: any}> = [];
    for (const a of clienteAddresses) {
      if (coincideDireccion(query, `${a.address} ${a.label ?? ''} ${a.extra ?? ''}`)) {
        items.push({ type: 'saved', data: a });
      }
    }
    const dom = clienteDomicilioPrincipal();
    if (dom && !clienteAddresses.some(a => a.address === dom) && coincideDireccion(query, dom)) {
      items.push({ type: 'saved', data: { id: -1, client_id: cliente_id, address: dom, extra: '', label: '📋 Domicilio principal', is_default: false, lat: null, lng: null } });
    }
    return items;
  }

  function cancelAddressClose() {
    if (addressCloseTimer) {
      clearTimeout(addressCloseTimer);
      addressCloseTimer = null;
    }
  }

  function addressWrapHasFocus(): boolean {
    const el = document.activeElement as HTMLElement | null;
    return !!el?.closest('.address-wrap');
  }

  function handleAddressBlur(e: FocusEvent) {
    const next = e.relatedTarget as HTMLElement | null;
    // Si el foco va a un botón del propio campo (chevron, +) no cerramos.
    if (next?.closest('.address-wrap')) return;
    cancelAddressClose();
    addressCloseTimer = setTimeout(() => {
      showAddressDropdown = false;
      addressCloseTimer = null;
    }, 150);
  }

  function handleAddressClickOutside(e: MouseEvent) {
    if (!showAddressDropdown) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest('.address-wrap')) return;
    cancelAddressClose();
    showAddressDropdown = false;
  }

  function toggleAddressDropdown() {
    cancelAddressClose();
    if (showAddressDropdown) {
      showAddressDropdown = false;
      return;
    }
    addressSearchState = 'idle';
    addressSuggestions = buildAddressSugerencias();
    selectedAddressIdx = -1;
    showAddressDropdown = true;
  }

  function handleAddressFocus() {
    cancelAddressClose();
    addressSearchState = 'idle';
    if (clienteAddresses.length > 0 || clienteDomicilioPrincipal()) {
      addressSuggestions = buildAddressSugerencias(cliente_domicilio);
      selectedAddressIdx = -1;
      showAddressDropdown = true;
    }
  }

  function handleAddressInput() {
    if (addressDebounceTimer) clearTimeout(addressDebounceTimer);
    // Cualquier cambio (aunque acorte el texto) invalida las respuestas en vuelo.
    const token = ++addressQueryToken;
    addressAbort?.abort();
    addressAbort = null;
    const text = cliente_domicilio.trim();
    if (text.length >= 4) {
      addressSearchState = 'searching';
      addressNominatimFound = false;
      addressSuggestions = buildAddressSugerencias(text);
      // Se muestra siempre (aunque no haya coincidencias) para poder ver
      // "Buscando…" y el aviso de "no encontrada".
      showAddressDropdown = true;
      addressDebounceTimer = setTimeout(() => searchNominatim(text, token), 400);
    } else if (text.length > 0) {
      addressSuggestions = [];
      showAddressDropdown = false;
      addressSearchState = 'idle';
    } else {
      addressSuggestions = [];
      showAddressDropdown = false;
      addressSearchState = 'idle';
    }
  }

  async function searchNominatim(query: string, token: number) {
    const controller = new AbortController();
    addressAbort = controller;
    try {
      const results = await buscarDirecciones(query, { limit: 8, signal: controller.signal });
      // Descarta respuestas obsoletas si el usuario siguió escribiendo.
      if (token !== addressQueryToken || controller.signal.aborted) return;
      const items = buildAddressSugerencias(query);
      const savedKeys = new Set(
        items.filter(s => s.type === 'saved').map(s => normalizeText(String(s.data.address ?? '')))
      );
      // Nominatim repite la misma dirección con POIs distintos (local "Junín",
      // "1173, Junín", etc.): se deduplica por cómo se va a mostrar.
      const vistos = new Set<string>();
      for (const r of results) {
        const clave = normalizeText(formatearDireccionNominatim(r));
        if (savedKeys.has(clave) || vistos.has(clave)) continue;
        vistos.add(clave);
        items.push({ type: 'nominatim', data: r });
        if (vistos.size >= 5) break;
      }
      addressNominatimFound = results.length > 0;
      addressSuggestions = items;
      // No reabrir si el usuario ya hizo click afuera mientras se buscaba.
      if (addressWrapHasFocus() || showAddressDropdown) showAddressDropdown = true;
    } catch {
      if (token !== addressQueryToken || controller.signal.aborted) return;
      addressNominatimFound = false;
      addressSuggestions = buildAddressSugerencias(query);
      if (addressWrapHasFocus() || showAddressDropdown) showAddressDropdown = true;
    } finally {
      if (token === addressQueryToken) {
        addressSearchState = 'done';
        if (addressAbort === controller) addressAbort = null;
      }
    }
  }

  function selectAddress(sug: {type: 'saved' | 'nominatim', data: any}) {
    cancelAddressClose();
    if (sug.type === 'saved') {
      const addr = sug.data as ClientAddress;
      cliente_domicilio = addr.address;
      cliente_piso_depto = addr.extra || '';
      selectedNominatimLat = addr.lat ?? null;
      selectedNominatimLng = addr.lng ?? null;
    } else {
      const r = sug.data;
      cliente_domicilio = formatearDireccionNominatim(r);
      cliente_piso_depto = '';
      selectedNominatimLat = parseFloat(r.lat);
      selectedNominatimLng = parseFloat(r.lon);
    }
    showAddressDropdown = false;
    selectedAddressIdx = -1;
    addressSearchState = 'idle';
  }

  function deleteSavedAddress(a: ClientAddress) {
    pendingDeleteAddr = a;
  }

  async function confirmDeleteAddress() {
    const a = pendingDeleteAddr;
    if (!a) return;
    pendingDeleteAddr = null;
    try {
      if (a.id <= 0) {
        // El "Domicilio principal" vive en el cliente (no es una dirección aparte):
        // borrarlo = vaciar el campo domicilio del cliente.
        const cli = clientes.find(c => c.id === (a.client_id ?? cliente_id));
        if (cli) {
          await api.updateCliente(cli.id, {
            nombre: cli.nombre,
            domicilio: '',
            telefono: cli.telefono || '',
            taller: cli.taller || '',
          });
          cli.domicilio = '';
          clientes = clientes;
        }
        if (normDireccion(cliente_domicilio) === normDireccion(a.address)) {
          cliente_domicilio = '';
          cliente_piso_depto = '';
        }
        if (cliente_id) {
          try { clienteAddresses = await api.listAddresses(cliente_id); } catch {}
        }
        addressSuggestions = buildAddressSugerencias();
        showAddressDropdown = true;
        appStore.showToast('Domicilio principal eliminado', 'success');
        return;
      }
      await api.deleteAddress(a.client_id, a.id);
      clienteAddresses = await api.listAddresses(a.client_id);
      addressSuggestions = buildAddressSugerencias();
      showAddressDropdown = true;
    } catch {
      appStore.showToast('No se pudo eliminar la dirección', 'error');
    }
  }

  // ── Editar dirección / cliente desde Facturación ──

  let showEditAddressPrompt = $state(false);
  let editingAddress = $state<ClientAddress | null>(null);
  let editAddressForm = $state({ address: '', extra: '', label: '', is_default: false });
  let savingEditAddress = $state(false);

  function openEditAddress(a: ClientAddress) {
    if (!cliente_id) {
      appStore.showToast('Seleccioná o guardá el cliente primero', 'info');
      return;
    }
    editingAddress = a;
    editAddressForm = { address: a.address, extra: a.extra || '', label: a.label || '', is_default: !!a.is_default };
    showAddressDropdown = false;
    showEditAddressPrompt = true;
  }

  async function saveEditAddress() {
    if (!cliente_id || !editingAddress) return;
    const addr = editAddressForm.address.trim();
    if (!addr) return;
    savingEditAddress = true;
    const eraActual = normDireccion(cliente_domicilio) === normDireccion(editingAddress.address);
    try {
      if (editingAddress.id <= 0) {
        // Domicilio principal → actualizar el cliente
        const cli = clientes.find(c => c.id === cliente_id);
        if (cli) {
          await api.updateCliente(cli.id, {
            nombre: cli.nombre,
            domicilio: addr,
            telefono: cli.telefono || '',
            taller: cli.taller || '',
          });
          cli.domicilio = addr;
          clientes = clientes;
        }
      } else {
        await api.updateAddress(cliente_id, editingAddress.id, {
          address: addr,
          extra: editAddressForm.extra,
          label: editAddressForm.label,
          is_default: editAddressForm.is_default,
        });
        clienteAddresses = await api.listAddresses(cliente_id);
      }
      if (eraActual) {
        cliente_domicilio = addr;
        cliente_piso_depto = editAddressForm.extra;
      }
      showEditAddressPrompt = false;
      editingAddress = null;
      appStore.showToast('Dirección actualizada', 'success');
    } catch (e: any) {
      appStore.showToast('Error al guardar dirección: ' + (e?.message || e), 'error');
    } finally {
      savingEditAddress = false;
    }
  }

  let showEditClienteModal = $state(false);
  let editClienteData = $state<Cliente | null>(null);

  function openEditClienteFromInvoice() {
    if (!cliente_id) {
      appStore.showToast('Seleccioná un cliente primero', 'info');
      return;
    }
    const c = clientes.find(x => x.id === cliente_id);
    if (!c) return;
    editClienteData = c;
    showEditClienteModal = true;
    showAddressDropdown = false;
  }

  async function onEditClienteSaved() {
    showEditClienteModal = false;
    editClienteData = null;
    cacheStore.invalidate('clientes');
    try { clientes = await api.listClientes(); } catch {}
    const c = clientes.find(x => x.id === cliente_id);
    if (c) {
      cliente_nombre = c.nombre;
      clienteSearch = c.nombre;
      cliente_telefono = c.telefono;
      cliente_taller = c.taller || '';
      tallerSearch = c.taller || '';
      if (!cliente_domicilio.trim()) cliente_domicilio = c.domicilio;
    }
    if (cliente_id) {
      try { clienteAddresses = await api.listAddresses(cliente_id); } catch {}
    }
    addressSuggestions = buildAddressSugerencias();
  }

  function openAddAddressModal() {
    if (!cliente_id) {
      appStore.showToast('Seleccioná o guardá el cliente primero', 'info');
      return;
    }
    showAddressDropdown = false;
    newAddressLabel = '';
    newAddressDefault = false;
    selectedNominatimLat = null;
    selectedNominatimLng = null;
    showNewAddressPrompt = true;
  }

  function resetAddressLatLng() {
    selectedNominatimLat = null;
    selectedNominatimLng = null;
  }

  function handleAddressKeydown(e: KeyboardEvent) {
    const items = addressSuggestions;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedAddressIdx = Math.min(selectedAddressIdx + 1, items.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedAddressIdx = Math.max(selectedAddressIdx - 1, -1);
    } else if (e.key === 'Enter' && selectedAddressIdx >= 0 && items[selectedAddressIdx]) {
      e.preventDefault();
      selectAddress(items[selectedAddressIdx]);
    } else if (e.key === 'Escape') {
      showAddressDropdown = false;
    }
  }

  export async function deleteInvoice() {
    if (id === null) return;
    if (!confirm('¿Eliminar esta factura?')) return;
    try {
      await api.deleteFactura(id);
      appStore.showToast('Factura enviada a la papelera', 'success');
      invalidateCache();
      await refreshHistory();
      await newInvoice();
    } catch (e: any) {
      appStore.showToast('Error al eliminar: ' + e.message, 'error');
    }
  }

  async function deleteCurrentInvoice() {
    if (id === null) { appStore.showToast('No hay factura cargada', 'info'); return; }
    if (!confirm('¿Eliminar esta factura?')) return;
    try {
      await api.deleteFactura(id);
      appStore.showToast('Factura enviada a la papelera', 'success');
      invalidateCache();
      await refreshHistory();
      await newInvoice();
    } catch (e: any) {
      appStore.showToast('Error al eliminar: ' + e.message, 'error');
    }
  }

  async function refreshHistory() {
    try {
      facturas = await cacheStore.fetch('facturas', () => api.listFacturas({ limit: 2000 }), 300000);
    } catch {
      facturas = [];
    }
    try {
      const pagos = await cacheStore.fetch('pagos', () => api.listPagos(), 120000);
      const map: Record<number, number> = {};
      for (const p of pagos) {
        map[p.invoice_id] = (map[p.invoice_id] || 0) + p.amount;
      }
      pagoMap = map;
    } catch {
      pagoMap = {};
    }
  }

  async function forceRefreshHistory() {
    cacheStore.invalidate('facturas');
    cacheStore.invalidate('facturas:no_confirmado');
    noConfirmadasAll = [];
    cacheStore.invalidate('pagos');
    await refreshHistory();
    if (filterNoConfirmadoOnly) {
      // refrescar también la vista no confirmadas
      loadingNoConfirmadas = true;
      try {
        noConfirmadasAll = await cacheStore.fetch('facturas:no_confirmado', () => api.listFacturas({ estado_kanban: 'NO_CONFIRMADO', limit: 2000, with_items: false }), 120000) as Factura[];
      } catch { noConfirmadasAll = []; } finally { loadingNoConfirmadas = false; }
    }
  }

  function prevInvoice() {
    if (currentIndex < 0) return;
    const idx = currentIndex - 1;
    if (idx >= 0 && facturas[idx]) {
      loadInvoice(facturas[idx].id);
    }
  }

  function nextInvoice() {
    if (currentIndex < 0) return;
    const idx = currentIndex + 1;
    if (idx < facturas.length && facturas[idx]) {
      loadInvoice(facturas[idx].id);
    }
  }

  export async function generatePDF(shouldPrint = false, useWebview2 = false, onDone?: (ok: boolean, secs: number) => void) {
    if (tipo === 'PRESUPUESTO' && (id === null || !numero_factura)) {
      appStore.showToast('Guarde la factura primero', 'error');
      onDone?.(false, 0);
      return;
    }
    const started = performance.now();
    let ok = false;
    try {
      const pdfPath = await invoke('generate_pdf', {
        numPresupuesto: numero_presupuesto,
        numFactura: numero_factura,
        fecha,
        clienteNombre: cliente_nombre,
        clienteDomicilio: cliente_domicilio + (cliente_piso_depto ? ` - ${cliente_piso_depto}` : ''),
        clienteTelefono: cliente_telefono,
        items: items.filter(i => i.descripcion.trim()).map(i => ({
          cantidad: i.cantidad,
          descripcion: i.descripcion,
          precio_unitario: i.precio_unitario ?? 0,
          total: i.total || (i.cantidad * (i.precio_unitario ?? 0)),
        })),
        total: totalConEnvio,
        envio: envioNorm(envio),
        saldo: currentSaldo,
        isPresupuesto: true,
        styleName: appStore.pdfStyle,
        useWebview2,
        fechaEntrega: serializeFechasEntrega(fechasEntrega),
      });
      ok = true;
      if (shouldPrint) {
        try {
          await invoke('print_pdf', { path: pdfPath });
          appStore.showToast('Enviando a imprimir...', 'success');
          if (id) {
            try {
              await api.setImpresas([id], true, appStore.user?.user_name);
              invalidateCache();
            } catch {}
          }
        } catch (e: any) {
          const errMsg = e?.message ?? (typeof e === 'string' ? e : 'Error desconocido');
          console.error('Error al imprimir PDF:', e);
          if (errMsg.startsWith('NO_PRINTER:')) {
            appStore.alert(errMsg.replace('NO_PRINTER:', ''));
          } else if (errMsg.startsWith('NO_SE_PUDO_IMPRIMIR:')) {
            appStore.alert(errMsg.replace('NO_SE_PUDO_IMPRIMIR:', ''));
          } else {
            appStore.alert('Error al imprimir: ' + errMsg);
          }
        }
      } else {
        try {
          await invoke('open_pdf', { path: pdfPath });
          appStore.showToast('PDF generado', 'success');
        } catch (e: any) {
          const errMsg = e?.message ?? (typeof e === 'string' ? e : 'Error desconocido');
          console.error('Error al abrir PDF:', e);
          appStore.showToast('Error al abrir PDF: ' + errMsg, 'error');
        }
      }
    } catch (e: any) {
      const errMsg = e?.message ?? (typeof e === 'string' ? e : 'Error desconocido');
      console.error('Error al generar PDF:', e);
      appStore.showToast('Error al generar PDF: ' + errMsg, 'error');
    } finally {
      onDone?.(ok, (performance.now() - started) / 1000);
    }
  }

  export async function sendToRemotePrint() {
    if (tipo === 'PRESUPUESTO' && (id === null || !numero_factura)) {
      appStore.showToast('Guarde la factura primero', 'error');
      return;
    }
    try {
      const pdfPath = await invoke('generate_pdf', {
        numPresupuesto: numero_presupuesto,
        numFactura: numero_factura,
        fecha,
        clienteNombre: cliente_nombre,
        clienteDomicilio: cliente_domicilio + (cliente_piso_depto ? ` - ${cliente_piso_depto}` : ''),
        clienteTelefono: cliente_telefono,
        items: items.filter(i => i.descripcion.trim()).map(i => ({
          cantidad: i.cantidad,
          descripcion: i.descripcion,
          precio_unitario: i.precio_unitario ?? 0,
          total: i.total || (i.cantidad * (i.precio_unitario ?? 0)),
        })),
        total: totalConEnvio,
        envio: envioNorm(envio),
        saldo: currentSaldo,
        isPresupuesto: true,
        styleName: appStore.pdfStyle,
        fechaEntrega: serializeFechasEntrega(fechasEntrega),
      });
      const u = appStore.user;
      const targetKey = (appStore.selectedStation || appStore.activeStations[0])?.api_key ?? null;
      const result = await invoke('submit_print_job', {
        pdfPath,
        createdBy: u?.user_name || 'Desconocido',
        apiKey: targetKey,
      });
      appStore.showToast('Enviado a impresión remota');
      if (id) {
        try {
          await api.setImpresas([id], true, u?.user_name);
          invalidateCache();
        } catch {}
      }
    } catch (e: any) {
      const errMsg = e?.message ?? (typeof e === 'string' ? e : 'Error desconocido');
      console.error('Error al enviar a impresión remota:', e);
      appStore.showToast('Error: ' + errMsg, 'error');
    }
  }

  export function openPriceList() {
    showPriceList = true;
  }

  export async function shareWhatsApp() {
    if (tipo === 'PRESUPUESTO' && (id === null || !numero_factura)) {
      appStore.showToast('Guarde la factura primero', 'error');
      return;
    }
    sharingWhatsApp = true;
    const started = performance.now();
    try {
      const contacto = [cliente_telefono, cliente_domicilio].filter(Boolean).join(' ');
      const validItems = items.filter(i => i.descripcion.trim());
      const html = renderReceiptHtml({
        num: numero_presupuesto || numero_factura,
        fecha,
        cliente: cliente_nombre,
        contacto,
        items: validItems.map(i => ({
          cantidad: i.cantidad,
          descripcion: i.descripcion,
          precio_unitario: i.precio_unitario ?? 0,
          total: i.total || i.cantidad * (i.precio_unitario ?? 0),
        })),
        total: totalConEnvio,
        envio: envioNorm(envio),
        retira: tipo_entrega === 'Retira',
        tipoEntrega: tipo_entrega,
        mode: tipo,
        ...(tipo === 'PRESUPUESTO' ? { saldo: currentSaldo } : {}),
      });

      const iframe = document.getElementById('receipt-iframe') as HTMLIFrameElement;
      if (!iframe) throw new Error('No se encontro el iframe');
      const doc = iframe.contentDocument || iframe.contentWindow!.document;
      doc.open();
      doc.write(html);
      doc.close();
      await new Promise<void>(resolve => {
        if (doc.readyState === 'complete') return resolve();
        doc.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
      });

      const el = doc.body;
      const canvas = await html2canvas(el, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#f5f5f5',
        width: 400,
        height: el.scrollHeight,
        logging: false,
      });

      const blob = await new Promise<Blob>(res => canvas.toBlob(b => res(b!), 'image/png'));
      const pngBytes = new Uint8Array(await blob.arrayBuffer());

      await invoke('set_clipboard_png', { png: pngBytes });

      // Open WhatsApp via Rust (Desktop if installed, otherwise tell JS to open Web)
      const telefono = (cliente_telefono || '').replace(/\D/g, '');
      const result = await invoke<string>('open_whatsapp', { phone: telefono || 'none' });
      if (result === 'web') {
        const phoneParam = telefono ? `?phone=${telefono}` : '';
        await shellOpen(`https://web.whatsapp.com/send${phoneParam}`);
      }

      await invoke('show_whatsapp_helper');

      appStore.showToast(`Compartido en ${((performance.now() - started) / 1000).toFixed(1)}s`, 'success');
    } catch (e: any) {
      appStore.showToast('Error al compartir: ' + getErrorMessage(e), 'error');
    } finally {
      sharingWhatsApp = false;
    }
  }

  function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function getErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    if (typeof error === 'string' && error.trim()) return error;
    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}') return serialized;
    } catch { }
    return 'error desconocido';
  }
</script>

<div class="facturacion">
  <div class="main-layout">
    <div class="content-row">
    <!-- Form -->
    <form class="form-area" bind:this={formAreaRef} onkeydown={handleFormKeydown} onsubmit={(e) => e.preventDefault()}>
        <div class="paper-card" style="position:relative;">
        {#if loading}
          <div class="loading-overlay">
            <span class="loading-text">Cargando...</span>
          </div>
        {/if}
        <!-- Header -->
        <div class="paper-section">
          <div class="header-row">
            <span class="brand-text">BASTIDORES GAL</span>
            {#if id !== null && estado_kanban}
              <span class="confirm-badge" class:no-confirmado={estado_kanban === 'NO_CONFIRMADO'} class:confirmado={estado_kanban !== 'NO_CONFIRMADO'}>
                {estado_kanban === 'NO_CONFIRMADO' ? '⏳ No Confirmado' : '✓ Confirmado'}
              </span>
              <button class="top-btn top-btn-confirm" onclick={toggleConfirmar} type="button">
                {estado_kanban === 'NO_CONFIRMADO' ? '✓ Confirmar' : '⏳ Desconfirmar'}
              </button>
            {/if}
            <div class="header-center">
              {#if id === null}
                <button class="top-btn-confirm toggle-noconf" class:active={guardarNoConfirmado} onclick={() => guardarNoConfirmado = !guardarNoConfirmado} type="button" title="Al guardar, la factura nueva queda como No Confirmado">
                  ⏳ No confirmado
                </button>
              {/if}
            </div>
            <div class="header-fields">
              <div class="field field-num">
                <label>N° Factura</label>
                <input type="text" value={numero_factura} readonly class="input-readonly" />
              </div>
              <div class="field field-fecha">
                <label>Fecha</label>
                <input type="text" bind:value={fecha} placeholder="DD/MM/AAAA" />
              </div>
            </div>
          </div>
        </div>

        <!-- Client -->
        <div class="paper-section">
          <div class="row">
            <div class="field flex-4">
              <div class="autocomplete-wrap">
                <input
                  type="text"
                  bind:value={clienteSearch}
                  oninput={() => { showClienteResults = true; cliente_nombre = clienteSearch; }}
                  onfocus={() => showClienteResults = true}
                  onblur={() => setTimeout(() => showClienteResults = false, 200)}
                  onkeydown={handleClienteKeydown}
                  placeholder="Buscar cliente..."
                  class="input-with-icon-left input-with-edit-btn"
                />
                <svg class="input-icon-left" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                {#if cliente_id}
                  <button class="client-edit-btn" type="button" title="Editar cliente" aria-label="Editar cliente" onclick={openEditClienteFromInvoice}>✏️</button>
                {/if}
                {#if showClienteResults && filteredClientes.length > 0}
                  <div class="autocomplete-results">
                    {#each filteredClientes as c, i}
                      <div
                        class="autocomplete-item"
                        class:selected={i === selectedClienteIndex}
                        onmousedown={() => selectCliente(c)}
                      >
                        {c.nombre}
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            </div>
            <div class="field flex-2">
              <div class="icon-input-wrap">
                <input
                  type="text"
                  bind:value={cliente_telefono}
                  oninput={() => { showTelefonoResults = true; selectedTelefonoIndex = -1; }}
                  onfocus={() => showTelefonoResults = true}
                  onblur={() => setTimeout(() => showTelefonoResults = false, 200)}
                  onkeydown={handleTelefonoKeydown}
                  placeholder="Teléfono"
                  class="input-with-icon-left"
                />
                <svg class="input-icon-left" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z"/></svg>
                {#if showTelefonoResults && filteredTelefonos.length > 0}
                  <div class="autocomplete-results">
                    {#each filteredTelefonos as t, i}
                      <div
                        class="autocomplete-item"
                        class:selected={i === selectedTelefonoIndex}
                        onmousedown={(e) => { e.preventDefault(); selectTelefono(t); }}
                      >
                        <span class="tel-number">{t.telefono}</span>
                        <span class="tel-name">{t.nombre}</span>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            </div>
          </div>
          <div class="row">
            <div class="field flex-2">
              <div class="autocomplete-wrap address-wrap">
                <input type="text" bind:value={cliente_domicilio} placeholder="Domicilio" class="input-with-icon-left input-with-address-btns"
                  oninput={handleAddressInput}
                  onfocus={handleAddressFocus}
                  onblur={handleAddressBlur}
                  onkeydown={handleAddressKeydown}
                />
                <svg class="input-icon-left" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
                {#if clienteAddresses.length > 0}
                  <button class="address-inner-btn address-btn-saved" onmousedown={(e) => { e.preventDefault(); toggleAddressDropdown(); }} tabindex="-1" type="button" title="Direcciones guardadas">
                    <span class="addr-count-text">{totalDirecciones} direcciones</span>
                    <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                {/if}
                <button class="address-inner-btn address-btn-add" onmousedown={(e) => { e.preventDefault(); openAddAddressModal(); }} tabindex="-1" type="button" title="Agregar nueva dirección">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </button>
                {#if showAddressDropdown}
                  <div class="autocomplete-results">
                    {#each addressSuggestions as sug, i}
                      {#if sug.type === 'saved' && (i === 0 || addressSuggestions[i - 1].type !== 'saved')}
                        <div class="addr-group-label">Direcciones guardadas</div>
                      {/if}
                      {#if sug.type === 'nominatim' && (i === 0 || addressSuggestions[i - 1].type !== 'nominatim')}
                        <div class="addr-group-label">Resultados de Maps</div>
                      {/if}
                      <div class="autocomplete-item" class:selected={i === selectedAddressIdx} onmousedown={(e) => { e.preventDefault(); selectAddress(sug); }}>
                        {#if sug.type === 'saved'}
                          <span class="addr-label">{sug.data.label || 'Dirección'}</span>
                          <span class="addr-text">{sug.data.address}{sug.data.extra ? ` - ${sug.data.extra}` : ''}</span>
                          <button class="addr-edit" type="button" title="Editar dirección" aria-label="Editar dirección"
                            onmousedown={(e) => { e.preventDefault(); e.stopPropagation(); openEditAddress(sug.data); }}>✏️</button>
                          <button class="addr-del" type="button" title="Eliminar dirección" aria-label="Eliminar dirección"
                            onmousedown={(e) => { e.preventDefault(); e.stopPropagation(); deleteSavedAddress(sug.data); }}><GIcon name="trash" size={14} /></button>
                        {:else}
                          <span class="addr-nominatim">{formatearDireccionNominatim(sug.data)}</span>
                          {#if /\d/.test(cliente_domicilio) && !sug.data.address?.house_number}
                            <span class="addr-hint">sin altura exacta</span>
                          {/if}
                        {/if}
                      </div>
                    {/each}
                    {#if addressSearchState === 'searching'}
                      <div class="autocomplete-item searching-item">Buscando direcciones…</div>
                    {:else if addressSearchState === 'done' && !addressNominatimFound && cliente_domicilio.trim().length >= 4}
                      <div class="autocomplete-item addr-none">No encontramos esa dirección en Maps. Probá agregar la localidad (barrio o ciudad) o usá «Buscar en Maps».</div>
                    {/if}
                    <div class="autocomplete-divider"></div>
                    <div class="autocomplete-item add-address-item" onmousedown={(e) => { e.preventDefault(); openAddAddressModal(); }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      Guardar como nueva dirección
                    </div>
                    {#if cliente_id}
                      <button type="button" class="autocomplete-item edit-client-item" onmousedown={(e) => { e.preventDefault(); openEditClienteFromInvoice(); }}>
                        ✏️ Editar datos del cliente
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
            <div class="field" style="flex:0 0 auto; display:flex; align-items:flex-end;">
              <BuscarLugar query={cliente_domicilio || clienteSearch} label="Buscar en Maps" />
            </div>
            <div class="field flex-1">
              <div class="icon-input-wrap">
                <input type="text" bind:value={cliente_piso_depto} placeholder="Piso/Depto" class="input-with-icon-left" />
                <svg class="input-icon-left" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
              </div>
            </div>
            <div class="field flex-1">
              <div class="autocomplete-wrap">
                <input
                  type="text"
                  bind:value={tallerSearch}
                  oninput={() => { showTallerResults = true; showTallerAddressMenu = false; cliente_taller = tallerSearch; }}
                  onfocus={() => { showTallerResults = true; showTallerAddressMenu = false; }}
                  onblur={() => setTimeout(() => { showTallerResults = false; showTallerAddressMenu = false; }, 200)}
                  onkeydown={handleTallerKeydown}
                  placeholder="Taller"
                  class="input-with-icon-left input-with-taller-btn"
                  class:input-with-taller-count={tallerAddresses.length > 1}
                />
                <svg class="input-icon-left" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 00 0 1.4l1.6 1.6a1 1 0 00 1.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>
                {#if tallerSearch.trim()}
                  <button class="taller-inner-btn" type="button" tabindex="-1"
                    title="Elegir dirección del taller" aria-label="Elegir dirección del taller"
                    onmousedown={(e) => { e.preventDefault(); toggleTallerAddressMenu(); }}>
                    {#if tallerAddresses.length > 1}
                      <span class="taller-addr-count">{tallerAddresses.length} direcciones</span>
                    {/if}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  </button>
                {/if}
                {#if showTallerResults && tallerIndex.length > 0}
                  <div class="autocomplete-results">
                    {#each tallerIndex as t, i}
                      <div
                        class="autocomplete-item"
                        class:selected={i === selectedTallerIndex}
                        onmousedown={() => selectTaller(t)}
                      >
                        {t.taller}{t.direccion ? ` — ${t.direccion}` : ''}
                      </div>
                    {/each}
                  </div>
                {/if}
                {#if showTallerAddressMenu}
                  <div class="autocomplete-results">
                    {#if tallerAddresses.length === 0}
                      <div class="autocomplete-item addr-none">No hay direcciones conocidas para este taller.</div>
                    {:else}
                      <div class="addr-group-label">Direcciones del taller</div>
                      {#each tallerAddresses as a, i}
                        <div class="autocomplete-item"
                          class:selected={i === selectedTallerAddrIndex || normalizeText(a.direccion) === normalizeText(cliente_domicilio)}
                          title={a.origen === 'taller' ? 'Dirección guardada del taller' : `Dirección de ${a.origen} (no se puede eliminar desde acá)`}
                          onmousedown={(e) => { e.preventDefault(); selectTallerDireccion(a); }}>
                          <span class="taller-addr-text">{a.direccion}</span>
                          {#if a.origen === 'taller'}
                            <button class="addr-del" type="button" title="Eliminar dirección del taller" aria-label="Eliminar dirección del taller"
                              onmousedown={(e) => { e.preventDefault(); e.stopPropagation(); deleteTallerDireccion(a); }}>
                              <GIcon name="trash" size={14} />
                            </button>
                          {:else}
                            <span class="taller-addr-origin">{a.origen}</span>
                          {/if}
                        </div>
                      {/each}
                    {/if}
                    <div class="autocomplete-divider"></div>
                    <div class="autocomplete-item add-address-item"
                      onmousedown={(e) => { e.preventDefault(); saveTallerDireccion(); }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      Guardar la dirección actual para este taller
                    </div>
                  </div>
                {/if}
              </div>
            </div>
          </div>
        </div>

        <!-- Items -->
        <div class="paper-section items-section">
          <div class="items-layout">
          <div class="items-table">
            <div class="items-header">
              <span class="col-qty">Cant.</span>
              <span class="col-desc">Detalle</span>
              <span class="col-price">P. Unit.</span>
              <span class="col-total">Total</span>
              <span class="col-drag"></span>
              <span class="col-insert"></span>
              <span class="col-del"></span>
            </div>
            <div class="items-body">
            {#each items as item, i}
              <div class="items-row" data-index={i} class:drag-target={dragHighlightedSet.has(i)} class:dragging={i === dragStartIndex && isDragging} class:desc-only={item.cantidad === 0}>
                <div class="combobox-wrap col-qty">
                  <input type="text" inputmode="decimal" class="combobox-input"
                    value={item.cantidad}
                    oninput={(e) => {
                      const v = parseFloat(e.currentTarget.value);
                      item.cantidad = isNaN(v) || v < 0 ? 1 : v;
                      updateItemTotal(i);
                    }}
                    onfocus={() => { showQtyDropdown[i] = true; showQtyDropdown = showQtyDropdown; }}
                    onblur={() => setTimeout(() => { showQtyDropdown[i] = false; showQtyDropdown = showQtyDropdown; }, 200)}
                    onkeydown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { showQtyDropdown[i] = false; showQtyDropdown = showQtyDropdown; } }}
                  />
                  <button type="button" class="combobox-toggle" tabindex="-1"
                    onmousedown={(e) => { e.preventDefault(); showQtyDropdown[i] = !showQtyDropdown[i]; showQtyDropdown = showQtyDropdown; }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                  {#if showQtyDropdown[i]}
                    <div class="combobox-menu">
                      {#each cantidades as c}
                        <button type="button" class="combobox-item"
                          onmousedown={(e) => { e.preventDefault(); item.cantidad = c; updateItemTotal(i); showQtyDropdown[i] = false; showQtyDropdown = showQtyDropdown; }}>
                          {c}
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
                <div class="autocomplete-wrap col-desc">
                  <input
                    type="text"
                    bind:value={productSearch[i]}
                    oninput={() => syncProductText(i)}
                    onpaste={(e) => handleProdPaste(e, i)}
                    onfocus={() => { selectedProdIndex[i] = -1; selectedProdIndex = selectedProdIndex; showProdResults[i] = true; showProdResults = showProdResults; }}
                    onblur={() => { normalizeRowDims(i); setTimeout(() => { showProdResults[i] = false; showProdResults = showProdResults; }, 300); }}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); insertItemAt(i + 1); return; }
                      if (e.key === 'Enter' && !e.shiftKey && i === items.length - 1 && selectedProdIndex[i] < 0) { e.preventDefault(); normalizeRowDims(i); addItem(); } else { handleProdKeydown(e, i); }
                    }}
                    placeholder="Buscar producto..."
                    title="Shift+Enter: insertar fila debajo"
                  />
                  {#if showProdResults[i]}
                    <div class="autocomplete-results">
                      {#if (productSuggestions[i] || []).length > 0}
                        <div class="autocomplete-label">Precios sugeridos</div>
                        {#each (productSuggestions[i] || []) as sug, si}
                          {#if sug.hint}
                            <div class="autocomplete-item autocomplete-hint" data-prod-row={i}>
                              <span class="prod-desc-hint">{sug.hint}</span>
                            </div>
                          {:else}
                            <div
                              class="autocomplete-item suggested"
                              class:selected={si === selectedProdIndex[i]}
                              onmousedown={(e) => { e.preventDefault(); selectSuggestion(i, sug); }}
                              role="button"
                              tabindex="0"
                              data-prod-row={i}
                            >
                              <span class="prod-desc">{sug.basedOn || sug.description}</span>
                              <span class="prod-price">${sug.price.toFixed(0)}</span>
                              <span class="prod-tag" class:estimated={sug.estimated}>{sug.estimated ? 'Estimado' : 'Sugerido'}</span>
                            </div>
                          {/if}
                        {/each}
                        <div class="autocomplete-divider"></div>
                      {/if}
                      {#each smartProductSearch(productSearch[i], productos, 8, preciosReferencia) as prod, pi}
                        <div
                          class="autocomplete-item"
                          class:selected={(pi + (productSuggestions[i]?.length || 0)) === selectedProdIndex[i]}
                          onmousedown={(e) => { e.preventDefault(); selectProducto(i, prod); }}
                          data-prod-row={i}
                        >
                          <span class="prod-desc">{prod.descripcion}</span>
                          <span class="prod-price">${prod.precio_unitario.toFixed(0)}</span>
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
                <input class="col-price" type="number" bind:value={item.precio_unitario} oninput={() => updateItemTotal(i)} min="0" step="0.01" />
                <span class="col-total" class:desc-only={item.cantidad === 0}>{item.cantidad === 0 ? '—' : `$${(item.total || item.cantidad * (item.precio_unitario ?? 0)).toFixed(0)}`}</span>
                <button type="button" class="col-drag btn-drag" onmousedown={(e) => dragStart(i, e)} title="Arrastrar para duplicar" tabindex="-1">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="5" y1="9" x2="19" y2="9"/><line x1="5" y1="15" x2="19" y2="15"/><line x1="9" y1="5" x2="9" y2="19"/><line x1="15" y1="5" x2="15" y2="19"/></svg>
                </button>
                <button type="button" class="col-insert btn-insert" onclick={() => insertItemAt(i + 1)} title="Insertar fila vacía debajo (Shift+Enter)" aria-label="Insertar fila vacía" tabindex="-1">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </button>
                <button class="col-del btn-del" onclick={() => removeItem(i)} disabled={items.length <= 1} aria-label="Eliminar fila">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
            {/each}
            {#if isDragging && dragInsertIdx !== null}
              <div class="insert-line" aria-hidden="true">
                <span class="insert-dot"></span>
                <span class="insert-bar"></span>
              </div>
            {/if}
            {#if isDragging && dragStartIndex !== null && dragHighlightedSet.size > 0}
              {#each [...dragHighlightedSet].filter(idx => idx >= dragOriginalLength) as gi, gIdx}
                <div class="items-row ghost-row" data-index={gi} style="animation-delay: {gIdx * 22}ms">
                  <span class="col-qty ghost-qty">{items[dragStartIndex!].cantidad}</span>
                  <span class="col-desc ghost-desc" title={productSearch[dragStartIndex!] || items[dragStartIndex!].descripcion}>{productSearch[dragStartIndex!] || items[dragStartIndex!].descripcion || '—'}</span>
                  <span class="col-price ghost-price">${(items[dragStartIndex!].precio_unitario ?? 0).toFixed(0)}</span>
                  <span class="col-total ghost-total">${(items[dragStartIndex!].cantidad * (items[dragStartIndex!].precio_unitario ?? 0)).toFixed(0)}</span>
                  <span class="col-drag"></span><span class="col-insert"></span><span class="col-del"></span>
                </div>
              {/each}
            {/if}
            </div>
            {#if isDragging && dragCursor && dragHighlightedSet.size > 0}
              <div class="drag-badge" style="left: {dragCursor.x + 16}px; top: {dragCursor.y - 28}px">
                +{dragHighlightedSet.size}
              </div>
            {/if}
          </div>
          <div class="summary-sidebar">
            <div class="field">
              <label>Costo Envío</label>
              <input type="number" bind:value={envio} min="0" step="0.01" onblur={() => envio = envioNorm(envio)} placeholder="0" />
            </div>
            <div class="summary-divider"></div>
            <div class="rapid-payment">
              <div class="rapid-payment-header">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></svg>
                <span>Pago Rápido</span>
              </div>
              {#if pagoRapidoAplicado}
                <div class="payment-applied">
                  <span class="payment-applied-label">Aplicado</span>
                  <span class="payment-applied-value">${(parseFloat(pagoRapidoMonto) || 0).toFixed(0)}</span>
                </div>
              {:else}
                <div class="payment-row">
                  <input type="text" inputmode="decimal" bind:value={pagoRapidoMonto} placeholder="Monto $" />
                  <button type="button" class="payment-btn" onclick={openPagoRapido}>Aplicar</button>
                </div>
              {/if}
            </div>
            <div class="summary-divider"></div>
            <div class="summary-total">
              <span class="summary-total-label">Total</span>
              <span class="summary-total-value">${(totalConEnvio - (pagoRapidoAplicado ? (parseFloat(pagoRapidoMonto) || 0) : 0)).toFixed(0)}</span>
              {#if id !== null}
                <div class="summary-status">
                  {#if currentSaldo <= 0.01}
                    <span class="status-paid">✓ Pagado</span>
                  {:else}
                    <span class="status-debt">Debe ${currentSaldo.toFixed(0)}</span>
                  {/if}
                </div>
              {/if}
            </div>
        </div>
        </div>
        </div>
      </div>
        <!-- Delivery section: below form, inside form-area -->
        <div class="delivery-sticky">
          <div class="delivery-row">
            <div class="segmented-control">
              <button class:active={tipo_entrega === 'Retira'} onclick={() => tipo_entrega = 'Retira'} type="button"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg> Retira</button>
              <button class:active={tipo_entrega === 'Envio'} onclick={() => tipo_entrega = 'Envio'} type="button"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg> Envío</button>
              <button class:active={tipo_entrega === 'Retiro y Envio'} onclick={() => tipo_entrega = 'Retiro y Envio'} type="button"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4v6h6M23 20v-6h-6"/><path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15"/></svg> Ret+Env</button>
            </div>
            <div class="delivery-date-group">
              <button class="date-btn date-btn-rango" type="button" onclick={(e) => openDateRangePicker(e.currentTarget as HTMLElement, (d, h) => fechasEntrega = { ...fechasEntrega, desde: d, hasta: h }, fechasEntrega.desde, fechasEntrega.hasta)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                {#if fechasEntrega.desde && fechasEntrega.hasta}
                  {#if fechasEntrega.desde === fechasEntrega.hasta}
                    <span class="date-text">{getDiaSemana(fechasEntrega.desde)} {fechasEntrega.desde}</span>
                  {:else}
                    <span class="date-text">{getDiaSemana(fechasEntrega.desde)} {fechasEntrega.desde} → {getDiaSemana(fechasEntrega.hasta)} {fechasEntrega.hasta}</span>
                  {/if}
                {:else}
                  <span>Elegir fecha</span>
                {/if}
              </button>
              {#each fechasEntrega.extras as extra, ei}
                <div class="extra-date-row">
                  <button class="date-btn date-btn-extra" type="button" onclick={(ev) => openDatePicker(ev.currentTarget as HTMLElement, v => { const e = [...fechasEntrega.extras]; e[ei] = v; fechasEntrega = { ...fechasEntrega, extras: e }; }, extra)}>
                    {#if extra}
                      <span class="date-text">{getDiaSemana(extra)} {extra}</span>
                    {:else}
                      <span>+Fecha</span>
                    {/if}
                  </button>
                  <button class="date-btn-remove" type="button" onclick={() => removeExtraDate(ei)} aria-label="Quitar fecha">×</button>
                </div>
              {/each}
              <button class="date-btn-add" type="button" onclick={addExtraDate} title="Agregar otra fecha">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </button>
            </div>
            <div class="delivery-discount">
              <button class="top-btn top-btn-discount" onclick={() => showDiscountModal = true}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>
                Descuento
              </button>
            </div>
            <div class="delivery-whatsapp">
              <button class="top-btn top-btn-wa" onclick={shareWhatsApp} disabled={sharingWhatsApp}>
                {#if sharingWhatsApp}
                  <span class="wa-spinner"></span>
                  Compartiendo…
                {:else}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                  WhatsApp
                {/if}
              </button>
            </div>
          </div>
        </div>
    </form>

    {#if showDiscountModal}
      <div class="modal-overlay" role="presentation">
        <div class="modal modal-discount" onclick={(e) => e.stopPropagation()} role="dialog" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && (showDiscountModal = false)}>
          <div class="modal-header">
            <h3>Descuento</h3>
            <button class="modal-close" onclick={() => showDiscountModal = false} aria-label="Cerrar">✕</button>
          </div>
          <div class="modal-body">
            <div class="discount-tabs">
              <button class:active={discountMode === 'amount'} onclick={() => discountMode = 'amount'} type="button">$ Monto</button>
              <button class:active={discountMode === 'percent'} onclick={() => discountMode = 'percent'} type="button">% Porcentaje</button>
            </div>
            <div class="discount-input-group">
              {#if discountMode === 'amount'}
                <label>Monto ($)</label>
                <input type="number" bind:value={discountValue} min="0" step="0.01" placeholder="0" class="discount-input" />
              {:else}
                <label>Porcentaje (%)</label>
                <input type="number" bind:value={discountValue} min="0" max="100" step="0.01" placeholder="0" class="discount-input" />
                <div class="discount-preview">
                  {discountValue > 0 ? `$${(totalCalculado * discountValue / 100).toFixed(0)} de $${totalCalculado.toFixed(0)}` : '—'}
                </div>
              {/if}
            </div>
            {#if items.some(i => i.descripcion === 'DESCUENTO')}
              <div class="discount-current">
                Descuento actual: $${Math.abs(items.find(i => i.descripcion === 'DESCUENTO')?.total || 0).toFixed(0)}
              </div>
            {/if}
          </div>
          <div class="modal-footer">
            {#if items.some(i => i.descripcion === 'DESCUENTO')}
              <button class="btn btn-danger" onclick={removeDiscount}>Quitar</button>
            {/if}
            <button class="btn btn-secondary" onclick={() => showDiscountModal = false}>Cancelar</button>
            <button class="btn btn-primary" onclick={applyDiscount} disabled={discountValue <= 0}>Aplicar</button>
          </div>
        </div>
      </div>
    {/if}

    <!-- Offscreen iframe for WhatsApp receipt capture (CSS-isolated) -->
    <iframe id="receipt-iframe" style="position:absolute;left:-9999px;width:400px;height:0;border:none" title="receipt"></iframe>

    <!-- History sidebar -->
    <div class="history-panel">
      <div class="history-header">
        <h3>Historial</h3>
        <div class="history-header-actions">
          <button class="refresh-btn" onclick={forceRefreshHistory} title="Recargar historial desde el servidor">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>
          </button>
          <button class="duplicate-btn" onclick={duplicateInvoice} title="Duplicar factura actual">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
          </button>
          <button class="trash-btn" onclick={deleteCurrentInvoice} title="Eliminar factura actual"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
        </div>
      </div>
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          class="search-input"
          type="text"
          bind:value={searchHistory}
          placeholder="Buscar en facturas..."
        />
      </div>
      <div class="history-actions" class:print-selection-mode={modoSeleccionImpresion}>
        <button class="top-btn top-btn-filter" class:active={filterNoConfirmadoOnly} class:compact={modoSeleccionImpresion} onclick={() => filterNoConfirmadoOnly = !filterNoConfirmadoOnly} title={filterNoConfirmadoOnly ? 'Mostrar todas' : 'Mostrar solo no confirmadas'} aria-label={filterNoConfirmadoOnly ? 'Mostrar todas' : 'Mostrar solo no confirmadas'}>
          <span class="filter-icon">⏳</span><span class="filter-label"> No Confirmadas {#if filterNoConfirmadoOnly && !loadingNoConfirmadas}<span class="filter-count">{filteredHistory.length}</span>{/if}</span>
        </button>
        {#if modoSeleccionImpresion}
          <span class="history-sel-count">{selectedHistoryIds.size} seleccionadas</span>
          <button class="top-btn top-btn-cancelar-seleccion" onclick={cancelarSeleccionImpresion}>
            Cancelar
          </button>
          <button class="top-btn top-btn-imprimir" onclick={openPrintQueue} disabled={selectedHistoryIds.size === 0}>
            🖨 Imprimir ({selectedHistoryIds.size})
          </button>
        {:else}
          <button class="top-btn top-btn-imprimir" onclick={() => { modoSeleccionImpresion = true; selectedHistoryIds = new Set(); }}>
            🖨 Seleccionar facturas
          </button>
        {/if}
      </div>
      <div class="history-list">
        {#if filterNoConfirmadoOnly && loadingNoConfirmadas}
          <div class="history-loading">Cargando no confirmadas…</div>
        {/if}
        {#each filteredHistory as f}
          <div
            class="history-item"
            class:active={!modoSeleccionImpresion && f.id === id}
            class:selected={modoSeleccionImpresion && selectedHistoryIds.has(f.id)}
            class:print-selectable={modoSeleccionImpresion}
            onclick={(e) => {
              if (modoSeleccionImpresion) {
                togglePrintSelection(f.id);
              } else {
                selectedHistoryIds = new Set();
                loadInvoice(f.id);
              }
            }}
          >
            {#if modoSeleccionImpresion}
              <span class="history-check" class:checked={selectedHistoryIds.has(f.id)} aria-hidden="true">{selectedHistoryIds.has(f.id) ? '✓' : ''}</span>
            {/if}
            <div class="history-item-header">
              <span class="history-num">{f.numero_factura || f.numero_presupuesto || `#${f.id}`}</span>
              {#if f.estado_kanban === 'NO_CONFIRMADO'}
                {@const diasRest = diasRestantesNoConfirmada(f)}
                <span class="history-nc-badge" title={diasRest !== null ? (diasRest <= 0 ? 'Vencida: se enviará a papelera' : `Se elimina en ${diasRest} día(s)`) : ''}>⏳ No Confirmado{#if diasRest !== null && diasRest <= 3} · {diasRest <= 0 ? 'vencida' : `${diasRest}d`}{/if}</span>
              {/if}
              <span class="history-date">{f.fecha || ''}</span>
            </div>
            <div class="history-client">{f.cliente_nombre || 'Sin cliente'}</div>
            {#if tieneRetirar(f)}
              <div class="history-total history-total-retirar">RETIRAR</div>
            {/if}
            {#if !tieneRetirar(f) || (f.total || 0) > 0.01}
              <div class="history-total">${(f.total || 0).toFixed(0)}</div>
            {/if}
            <div class="history-status">
              {#if (f.total || 0) - (pagoMap[f.id] || 0) <= 0.01}
                <span class="status-paid">✓ Pagado</span>
              {:else}
                <span class="status-debt">Debe ${((f.total || 0) - (pagoMap[f.id] || 0)).toFixed(0)}</span>
              {/if}
              {#if f.impresa_at}
                <PrinterBadge impresaAt={f.impresa_at} impresaPor={f.impresa_por} />
              {/if}
            </div>
            {#if f.estado_kanban === 'NO_CONFIRMADO'}
              {@const diasRestRow = diasRestantesNoConfirmada(f)}
              {#if diasRestRow !== null}
                <div class="history-purge-row">
                  <span class="purge-ttl" title={diasRestRow <= 0 ? 'Vencida: se enviará a papelera' : `Se elimina en ${diasRestRow} día(s)`}>{diasRestRow <= 0 ? 'vencida' : `${diasRestRow}d`}</span>
                </div>
              {/if}
            {/if}
          </div>
        {:else}
          <div class="history-empty">{filterNoConfirmadoOnly ? 'Sin facturas no confirmadas' : 'Sin facturas'}</div>
        {/each}
      </div>
    </div>
    </div>
  </div>
</div>

{#if showPrintModal}
  <InvoicePrintModal
    show={showPrintModal}
    cards={printCards}
    onClose={() => { showPrintModal = false; cancelarSeleccionImpresion(); }}
    onPrinted={refreshHistory}
  />
{/if}

{#if showPagoDialog}
  <PagoDialog
    bind:show={showPagoDialog}
    invoiceId={id ?? 0}
    invoiceNumero={numero_factura || numero_presupuesto}
    invoiceCliente={cliente_nombre}
    invoiceTotal={totalConEnvio}
    initialAmount={pagoRapidoMonto ? parseFloat(pagoRapidoMonto) || 0 : 0}
    onclose={() => { showPagoDialog = false; }}
    onsaved={handlePagoSaved}
  />
{/if}

{#if showPriceList}
  <PriceListModal
    show={showPriceList}
    onclose={() => { showPriceList = false; }}
  />
{/if}

{#if showNewAddressPrompt}
  <div class="modal-overlay" role="presentation">
    <div class="modal" onclick={(e) => e.stopPropagation()} role="dialog">
      <div class="modal-header">
        <h3>¿Guardar nueva dirección?</h3>
        <button class="modal-close" onclick={() => showNewAddressPrompt = false} aria-label="Cerrar">✕</button>
      </div>
      <p style="margin:0.5rem 0;color:var(--text-secondary);font-size:0.9rem;">
        "{cliente_domicilio}{cliente_piso_depto ? ` - ${cliente_piso_depto}` : ''}" no está guardada como dirección de <strong>{cliente_nombre}</strong>.
      </p>
      <label style="display:block;margin-bottom:0.3rem;font-size:0.85rem;color:var(--text-secondary);">Etiqueta (opcional)</label>
      <input type="text" bind:value={newAddressLabel} placeholder="Ej: Casa, Trabajo, Taller..." style="width:100%;padding:0.5rem;border:1px solid var(--border);border-radius:0.4rem;font-size:0.9rem;box-sizing:border-box;" />
      <label style="display:flex;align-items:center;gap:0.5rem;margin-top:0.75rem;font-size:0.85rem;cursor:pointer;">
        <input type="checkbox" bind:checked={newAddressDefault} />
        Establecer como dirección predeterminada
      </label>
      <div class="modal-actions" style="margin-top:1rem;">
        <button class="btn btn-sm btn-outline" onclick={() => showNewAddressPrompt = false}>No guardar</button>
        <button class="btn btn-sm btn-primary" onclick={saveNewAddress}>Guardar dirección</button>
      </div>
    </div>
  </div>
{/if}

{#if pendingDeleteAddr}
  {@const addr = pendingDeleteAddr}
  <ConfirmModal
    title="Eliminar dirección"
    confirmText="Eliminar"
    cancelText="Cancelar"
    danger
    onconfirm={confirmDeleteAddress}
    oncancel={() => pendingDeleteAddr = null}
  >
    {#snippet children()}
      <p>
        ¿Eliminar la dirección
        <strong>"{addr.address}{addr.extra ? ` - ${addr.extra}` : ''}"</strong>?
      </p>
    {/snippet}
  </ConfirmModal>
{/if}

{#if pendingDeleteTallerAddr}
  {@const addr = pendingDeleteTallerAddr}
  <ConfirmModal
    title="Eliminar dirección del taller"
    confirmText="Eliminar"
    cancelText="Cancelar"
    danger
    onconfirm={confirmDeleteTallerDireccion}
    oncancel={() => pendingDeleteTallerAddr = null}
  >
    {#snippet children()}
      <p>
        ¿Eliminar la dirección <strong>"{addr.direccion}"</strong> del registro del taller?
        No se modificará la dirección de la factura actual.
      </p>
    {/snippet}
  </ConfirmModal>
{/if}

{#if pendingPromoConfirm}
  <ConfirmModal
    title="Promo no estándar — confirmar"
    confirmText="Sí, es correcto — guardar"
    cancelText="Corregir"
    onconfirm={confirmPromoSave}
    oncancel={() => pendingPromoConfirm = null}
  >
    {#snippet children()}
      <p>
        La única promo aceptada sin preguntar es <strong>Promo 2 x 1</strong>. Una promo
        <strong>N x M</strong> significa <strong>N bastidores por unidad</strong> en producción:
      </p>
      {#each pendingPromoConfirm as p}
        <p style="margin-top: 0.5rem">
          «{p.descripcion}» — cantidad <strong>{p.cantidad}</strong>{#if p.n !== null && p.effQty !== null}
            × <strong>{p.n}</strong> = <strong>{p.effQty} bastidores</strong>{#if p.dims} de {formatMedida(p.dims.w, p.dims.h, p.dims.grosor)}{/if}{:else}
            — no se pudo interpretar el N x M de la promo{/if}
        </p>
      {/each}
      <p style="margin-top: 0.5rem">
        La factura se guarda en la cantidad cargada; producción hace la cantidad efectiva.
        Si la promo correcta es la 2 x 1, corregí la descripción.
      </p>
    {/snippet}
  </ConfirmModal>
{/if}

{#if showEditAddressPrompt}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="modal-overlay" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) { showEditAddressPrompt = false; editingAddress = null; } }}>
    <div class="modal" role="dialog" aria-label="Editar dirección">
      <div class="modal-header">
        <h3>Editar dirección</h3>
        <button class="modal-close" onclick={() => { showEditAddressPrompt = false; editingAddress = null; }} aria-label="Cerrar">✕</button>
      </div>
      <span style="display:block;margin-bottom:0.3rem;font-size:0.85rem;color:var(--text-secondary);">Dirección *</span>
      <input type="text" bind:value={editAddressForm.address} placeholder="Calle, número, localidad" style="width:100%;padding:0.5rem;border:1px solid var(--border);border-radius:0.4rem;font-size:0.9rem;box-sizing:border-box;" />
      <span style="display:block;margin:0.6rem 0 0.3rem;font-size:0.85rem;color:var(--text-secondary);">Piso / Depto</span>
      <input type="text" bind:value={editAddressForm.extra} placeholder="Ej: Piso 3, Dto B (opcional)" style="width:100%;padding:0.5rem;border:1px solid var(--border);border-radius:0.4rem;font-size:0.9rem;box-sizing:border-box;" />
      <span style="display:block;margin:0.6rem 0 0.3rem;font-size:0.85rem;color:var(--text-secondary);">Etiqueta</span>
      <input type="text" bind:value={editAddressForm.label} placeholder="Ej: Casa, Trabajo, Taller..." style="width:100%;padding:0.5rem;border:1px solid var(--border);border-radius:0.4rem;font-size:0.9rem;box-sizing:border-box;" />
      {#if editingAddress && editingAddress.id > 0}
        <label style="display:flex;align-items:center;gap:0.5rem;margin-top:0.75rem;font-size:0.85rem;cursor:pointer;">
          <input type="checkbox" bind:checked={editAddressForm.is_default} />
          Dirección predeterminada
        </label>
      {/if}
      <div class="modal-actions" style="margin-top:1rem;">
        <button class="btn btn-sm btn-outline" onclick={() => { showEditAddressPrompt = false; editingAddress = null; }}>Cancelar</button>
        <button class="btn btn-sm btn-primary" onclick={saveEditAddress} disabled={savingEditAddress || !editAddressForm.address.trim()}>{savingEditAddress ? 'Guardando...' : 'Guardar'}</button>
      </div>
    </div>
  </div>
{/if}

<EditClienteModal
  show={showEditClienteModal}
  cliente={editClienteData}
  onclose={() => { showEditClienteModal = false; editClienteData = null; }}
  onsaved={onEditClienteSaved}
/>

<style>
  .facturacion {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  /* ===== MAIN LAYOUT ===== */
  .main-layout {
    display: flex;
    flex-direction: column;
    flex: 1;
    overflow: hidden;
  }
  .content-row {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .form-area {
    flex: 1;
    overflow-y: auto;
    padding: 1.143rem 1.429rem;
    display: flex;
    flex-direction: column;
  }

  /* ===== PAPER CARD (unified Header + Cliente + Items) ===== */
  .paper-card {
    background: var(--bg-card);
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: 0 0.143rem 0.571rem rgba(0,0,0,0.1);
    overflow: hidden;
    flex: 1;
    min-height: 0;
  }
  .paper-section {
    padding: 1rem 1.429rem;
  }
  .paper-section + .paper-section {
    border-top: 0.071rem solid var(--border-light);
  }


  /* ===== ROWS & FIELDS ===== */
  .row {
    display: flex;
    gap: 0.857rem;
    margin-bottom: 0.571rem;
    flex-wrap: wrap;
  }
  .row:last-child { margin-bottom: 0; }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.286rem;
    min-width: 8.571rem;
    flex: 1;
  }
  .field label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-secondary);
    letter-spacing: 0.01em;
  }
  .field input {
    padding: 0.5rem 0.714rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-base);
    color: var(--text-primary);
    background: var(--bg-card);
    outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
    width: 100%;
  }
  .field .input-with-icon-left {
    padding-left: 2.286rem;
  }
  .field-num { max-width: 11.429rem; }
  .field-fecha { max-width: 10rem; }
  .field input:focus {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 0.214rem rgba(37,99,235,0.12);
  }
  .input-readonly {
    background: var(--bg-hover);
    color: var(--text-secondary);
    cursor: default;
  }
  .flex-1 { flex: 1; }
  .flex-2 { flex: 2; }
  .flex-4 { flex: 4; }

  /* ===== HEADER ROW ===== */
  .header-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.857rem;
  }
  .brand-text {
    font-size: var(--text-lg);
    font-weight: 700;
    color: var(--text-primary);
    letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .header-center {
    display: inline-flex;
    align-items: center;
    gap: 0.571rem;
  }
  .toggle-noconf { color: var(--warning); border-color: var(--warning-border); background: var(--warning-soft); }
  .toggle-noconf:hover { background: color-mix(in srgb, var(--warning) 18%, var(--bg-card)); border-color: var(--warning); }
  .toggle-noconf.active { background: var(--warning); border-color: var(--warning-hover); color: var(--text-on-accent); }
  .toggle-noconf.active:hover { background: var(--warning-hover); }
  .confirm-badge {
    font-size: 0.72rem;
    font-weight: 700;
    padding: 0.2rem 0.5rem;
    border-radius: 0.3rem;
    white-space: nowrap;
  }
  .confirm-badge.no-confirmado {
    background: var(--warning-soft);
    color: var(--warning);
  }
  .confirm-badge.confirmado {
    background: var(--success-soft);
    color: var(--success);
  }
  .top-btn-confirm {
    font-size: 0.78rem;
    padding: 0.25rem 0.6rem;
    border: 0.071rem solid var(--border);
    background: var(--bg-card);
    color: var(--text-primary);
    cursor: pointer;
    border-radius: var(--radius-sm);
    white-space: nowrap;
    transition: all 0.12s;
    font-weight: 600;
  }
  .top-btn-confirm:hover { background: var(--bg-hover); border-color: var(--accent); }
  .header-fields {
    display: flex;
    gap: 0.857rem;
    align-items: flex-end;
  }

  /* ===== ICON INSIDE INPUT (LEFT) ===== */
  .autocomplete-wrap, .icon-input-wrap {
    position: relative;
  }
  .input-icon-left {
    position: absolute;
    left: 0.714rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-muted);
    pointer-events: none;
    flex-shrink: 0;
  }

  /* ===== AUTOCOMPLETE ===== */
  .autocomplete-wrap {
    position: relative;
  }
  .autocomplete-results {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    background: var(--bg-card);
    border: 0.071rem solid var(--border);
    border-radius: 0 0 var(--radius-sm) var(--radius-sm);
    max-height: 14.286rem;
    overflow-y: auto;
    z-index: 100;
    box-shadow: var(--shadow-md);
    margin-top: 0.143rem;
  }
  .autocomplete-item {
    display: flex;
    align-items: center;
    padding: 0.571rem 0.857rem;
    font-size: var(--text-sm);
    cursor: pointer;
    transition: background 0.1s;
  }
  .autocomplete-item:hover, .autocomplete-item.selected {
    background: var(--accent-light);
  }
  .autocomplete-item .prod-desc { flex: 1; }
  .autocomplete-item .tel-number { font-family: var(--font-mono); }
  .autocomplete-item .tel-name {
    margin-left: auto;
    color: var(--text-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .autocomplete-item .prod-price {
    font-family: var(--font-mono);
    color: var(--text-muted);
    margin-left: 0.571rem;
    font-size: var(--text-sm);
  }
  .autocomplete-item.suggested:hover {
    background: var(--accent-light);
  }
  .autocomplete-item .prod-tag {
    font-size: 0.68rem;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .autocomplete-item .prod-tag.estimated {
    color: var(--accent);
  }
  .autocomplete-hint {
    padding: 0.571rem 0.857rem;
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-style: italic;
    cursor: default;
    pointer-events: none;
  }
  .prod-desc-hint {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .autocomplete-label {
    font-size: 0.68rem;
    text-transform: uppercase;
    color: #d97706;
    font-weight: 700;
    padding: 0.286rem 0.857rem 0.143rem;
    letter-spacing: 0.04em;
  }
  .autocomplete-divider {
    height: 0.071rem;
    background: var(--border-light);
    margin: 0.143rem 0;
  }

  /* ===== ITEMS TABLE ===== */
  .items-table {
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-sm);
    overflow: visible;
  }
  .items-header {
    display: grid;
    grid-template-columns: 3.8rem 1fr 5.714rem 6.429rem 1.8rem 1.8rem 1.8rem;
    gap: 0.571rem;
    background: var(--bg-hover);
    padding: 0.571rem 0.857rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 0.071rem solid var(--border);
  }
  .items-row {
    display: grid;
    grid-template-columns: 3.8rem 1fr 5.714rem 6.429rem 1.8rem 1.8rem 1.8rem;
    gap: 0.571rem;
    align-items: center;
    padding: 0.429rem 0.857rem;
    border-bottom: 0.071rem solid var(--border-light);
    transition: background 0.12s;
  }
  .items-row:hover { background: var(--bg-hover); }
  .items-row:last-child { border-bottom: none; }

  .combobox-wrap { position: relative; width: auto; display: flex; align-items: center; }
  .items-row .combobox-input {
    width: 100%;
    padding: 0.357rem 1.4rem 0.357rem 0.286rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    font-weight: 600;
    background: var(--bg-card);
    color: var(--text-primary);
    outline: none;
    text-align: center;
    font-variant-numeric: tabular-nums;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  .items-row .combobox-input:focus {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 0.214rem rgba(37,99,235,0.12);
  }
  .combobox-toggle {
    position: absolute;
    right: 0.143rem;
    top: 50%;
    transform: translateY(-50%);
    width: 1.1rem;
    height: 1.1rem;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--text-tertiary);
    padding: 0;
    border-radius: 0.143rem;
  }
  .combobox-toggle:hover { color: var(--text-primary); background: var(--bg-hover); }
  .combobox-menu {
    position: absolute;
    top: 100%;
    left: 0;
    min-width: 100%;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    z-index: 100;
    max-height: 220px;
    overflow-y: auto;
  }
  .combobox-item {
    display: block;
    width: 100%;
    padding: 0.286rem 0.429rem;
    font-size: var(--text-sm);
    text-align: center;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }
  .combobox-item:hover { background: var(--bg-hover); }
  .col-desc { width: auto; min-width: 0; position: relative; }
  .items-row .col-desc input { text-align: left; font-family: var(--font); }
  .col-price { width: auto; }
  .col-total {
    width: auto;
    text-align: right;
    font-weight: 600;
    font-size: var(--text-sm);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }
  .col-total.desc-only {
    color: var(--text-muted);
    font-weight: 400;
  }
  .col-del { width: auto; text-align: center; }
  .col-drag { width: auto; text-align: center; }

  .btn-drag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: grab;
    padding: 0.286rem;
    border-radius: 0.286rem;
    transition: color 0.12s, background 0.12s;
    opacity: 0.3;
  }
  .items-row:hover .btn-drag { opacity: 0.7; }
  .btn-drag:hover { color: var(--accent); background: var(--bg-hover); opacity: 1; }
  .dragging .btn-drag { cursor: grabbing; opacity: 1; color: var(--accent); }
  .items-row.drag-target {
    background: #e3f2fd;
    outline: 0.071rem solid #90caf9;
    outline-offset: -0.071rem;
  }
  .items-row.dragging { background: #e8f5e9; }
  .items-row.ghost-row {
    border: 1.5px dashed #90caf9;
    background: repeating-linear-gradient( -45deg, #f0f7ff, #f0f7ff 6px, #e3f2fd 6px, #e3f2fd 12px);
    background-size: 24px 24px;
    animation: ghostStripe 600ms linear infinite, ghostIn 180ms cubic-bezier(.2,.9,.3,1) both;
    opacity: 0.85;
    pointer-events: none;
  }
  @keyframes ghostIn {
    from { opacity: 0; transform: translateY(6px) scale(0.98); }
    to { opacity: 0.85; transform: translateY(0) scale(1); }
  }
  @keyframes ghostStripe { to { background-position: 24px 0; } }
  .ghost-row .ghost-qty,
  .ghost-row .ghost-price,
  .ghost-row .ghost-total {
    font-size: var(--text-sm);
    font-family: var(--font-mono);
    text-align: center;
    color: var(--text-muted);
  }
  .ghost-row .ghost-desc {
    font-size: var(--text-sm);
    color: var(--text-secondary);
    font-style: italic;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ghost-row .ghost-total { font-weight: 600; text-align: right; }
  .items-row.drag-target {
    transition: background 140ms cubic-bezier(.4,0,.2,1), outline-color 140ms, transform 140ms cubic-bezier(.2,.9,.3,1);
  }
  .insert-line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: 0.5rem;
    margin: 0.15rem 0.857rem;
    pointer-events: none;
  }
  .insert-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 4px rgba(37,99,235,0.18);
    animation: dotPulse 900ms ease-in-out infinite;
  }
  .insert-bar {
    flex: 1;
    height: 2px;
    background: linear-gradient(90deg, var(--accent), #60a5fa);
    border-radius: 1px;
    transform-origin: left;
    animation: barGrow 160ms cubic-bezier(.2,.9,.3,1) both;
    box-shadow: 0 0 8px rgba(37,99,235,0.35);
  }
  @keyframes barGrow { from { transform: scaleX(0); opacity: 0; } to { transform: scaleX(1); opacity: 1; } }
  @keyframes dotPulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.18); } }
  .drag-badge {
    position: fixed;
    z-index: 9999;
    pointer-events: none;
    background: var(--accent);
    color: #fff;
    font-size: 0.78rem;
    font-weight: 700;
    padding: 0.18rem 0.5rem;
    border-radius: 999px;
    box-shadow: 0 4px 14px rgba(37,99,235,0.35);
    transform: translate(0, 0) scale(1);
    animation: badgePop 180ms cubic-bezier(.2,.9,.3,1);
  }
  @keyframes badgePop { 0% { transform: scale(0.7); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
  .items-row.desc-only {
    color: var(--text-muted);
  }
  .items-row.desc-only .col-desc input {
    font-style: italic;
    color: var(--text-muted);
  }

  .items-row input {
    padding: 0.357rem 0.571rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    width: 100%;
    outline: none;
    background: var(--bg-card);
    color: var(--text-primary);
    transition: border-color 0.15s, box-shadow 0.15s;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .items-row input:focus {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 0.214rem rgba(37,99,235,0.12);
    font-family: var(--font);
    text-align: left;
  }

  .btn-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 1rem;
    padding: 0.286rem;
    border-radius: 0.286rem;
    transition: all 0.12s;
    opacity: 0.4;
  }
  .items-row:hover .btn-del { opacity: 1; }
  .btn-del:hover { color: var(--danger); background: rgba(220,38,38,0.08); }
  .btn-del:disabled { opacity: 0.15; pointer-events: none; }

  .col-insert { display: flex; align-items: center; justify-content: center; }
  .btn-insert {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0.286rem;
    border-radius: 0.286rem;
    transition: all 0.12s;
    opacity: 0.6;
  }
  .items-row:hover .btn-insert { opacity: 1; }
  .btn-insert:hover { color: var(--accent); background: var(--bg-hover); opacity: 1; }
  .btn-insert:active { transform: scale(0.92); }

  /* ===== ITEMS + SUMMARY LAYOUT ===== */
  .items-section { padding: 0; overflow: hidden; }
  .items-layout {
    display: flex;
    gap: 0;
  }
  .items-layout .items-table {
    flex: 1;
    border: none;
    border-radius: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .items-body {
    overflow-y: auto;
    max-height: 20rem;
    flex: 1;
    scroll-behavior: smooth;
  }
  .items-header {
    flex-shrink: 0;
  }
  .summary-sidebar {
    width: 14.286rem;
    flex-shrink: 0;
    padding: 1rem 1.143rem;
    border-left: 0.071rem solid var(--border-light);
    display: flex;
    flex-direction: column;
    gap: 0.857rem;
    background: var(--bg-card);
  }
  .summary-sidebar .field {
    margin: 0;
  }
  .summary-sidebar .field label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
    margin-bottom: 0.143rem;
  }
  .summary-sidebar input {
    padding: 0.429rem 0.571rem;
    font-size: var(--text-sm);
  }

  .date-btn {
    display: flex;
    align-items: center;
    gap: 0.429rem;
    width: auto;
    padding: 0.429rem 0.571rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-card);
    color: var(--text-primary);
    font-size: var(--text-sm);
    cursor: pointer;
    transition: border-color 0.15s;
    font-family: inherit;
    white-space: nowrap;
  }
  .date-btn:hover { border-color: var(--border-focus); }
  .date-btn svg { flex-shrink: 0; color: var(--text-muted); }
  .date-text {
    font-weight: 700;
    color: var(--text-primary);
  }

  .date-btn-rango {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, transparent);
    font-weight: 600;
  }
  .date-btn-rango:hover { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .extra-date-row {
    display: flex;
    align-items: center;
    gap: 0.286rem;
  }
  .date-btn-extra {
    border-color: var(--border-light);
    background: var(--bg-hover);
  }
  .date-btn-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    border: none;
    background: none;
    color: var(--danger);
    cursor: pointer;
    font-size: 1.1rem;
    border-radius: 50%;
    padding: 0;
    transition: background 0.12s;
  }
  .date-btn-remove:hover { background: rgba(220,38,38,0.1); }
  .date-btn-add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border: 1.5px dashed var(--border);
    border-radius: var(--radius-sm);
    background: none;
    cursor: pointer;
    color: var(--text-muted);
    transition: all 0.12s;
    flex-shrink: 0;
  }
  .date-btn-add:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-light); }

  /* Flatpickr theme */
  :global(.flatpickr-calendar) {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    font-family: inherit;
  }
  :global(.flatpickr-months) {
    background: var(--bg-hover);
    border-radius: var(--radius-md) var(--radius-md) 0 0;
  }
  :global(.flatpickr-months .flatpickr-month),
  :global(.flatpickr-current-month .flatpickr-monthDropdown-months),
  :global(.flatpickr-current-month input.cur-year) {
    font-weight: 600;
    color: var(--text-primary);
  }
  :global(.flatpickr-months .flatpickr-prev-month, .flatpickr-months .flatpickr-next-month) {
    fill: var(--text-secondary);
  }
  :global(.flatpickr-day) {
    color: var(--text-primary);
    border-radius: var(--radius-sm);
    font-weight: 500;
  }
  :global(.flatpickr-day.today) {
    border-color: var(--accent);
    font-weight: 700;
  }
  :global(.flatpickr-day.selected),
  :global(.flatpickr-day.startRange),
  :global(.flatpickr-day.endRange),
  :global(.flatpickr-day.inRange) {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  :global(.flatpickr-day.inRange) {
    background: color-mix(in srgb, var(--accent) 30%, transparent);
  }
  :global(.flatpickr-day:hover) {
    background: var(--bg-hover);
  }
  :global(.flatpickr-day.flatpickr-disabled) {
    color: var(--text-muted);
  }
  :global(.flatpickr-weekday) {
    color: var(--text-secondary);
    font-weight: 600;
  }
  :global(.flatpickr-current-month .flatpickr-monthDropdown-months:hover) {
    background: var(--bg-hover);
  }

  .summary-divider {
    height: 0.071rem;
    background: var(--border-light);
    margin: 0.143rem 0;
  }

  .rapid-payment {
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
  }
  .rapid-payment-header {
    display: flex;
    align-items: center;
    gap: 0.429rem;
    font-size: var(--text-xs);
    font-weight: 700;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .rapid-payment-header svg {
    flex-shrink: 0;
    color: var(--success);
  }
  .payment-row {
    display: flex;
    gap: 0.429rem;
  }
  .payment-row input {
    flex: 0 1 6.143rem;
    max-width: 6.143rem;
    padding: 0.429rem 0.571rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    background: var(--bg-card);
    color: var(--text-primary);
    outline: none;
  }
  .payment-row input:focus {
    border-color: var(--border-focus);
  }
  .payment-btn {
    padding: 0.429rem 0.857rem;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--success);
    color: white;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s;
  }
  .payment-btn:hover { background: #15803d; }

  .payment-applied {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.429rem 0.571rem;
    background: #f0fdf4;
    border: 0.071rem solid #bbf7d0;
    border-radius: var(--radius-sm);
  }
  .payment-applied-label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--success);
    font-size: var(--text-base);
    font-weight: 700;
    color: #15803d;
    font-family: var(--font-mono);
  }

  /* === Delivery Section === */
  .delivery-sticky {
    flex-shrink: 0;
    background: var(--bg-card);
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: 0 0.143rem 0.571rem rgba(0,0,0,0.1);
    padding: 0.714rem 1.143rem;
    margin-top: 0.571rem;
    margin-bottom: 1.143rem;
  }
  .delivery-row {
    display: flex;
    align-items: center;
    gap: 1.429rem;
    flex-wrap: nowrap;
  }
  .segmented-control {
    display: flex;
    gap: 0;
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    flex-shrink: 0;
  }
  .segmented-control button {
    padding: 0.5rem 0.857rem;
    border: none;
    background: var(--bg-card);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    border-right: 0.071rem solid var(--border);
    transition: all 0.12s;
    white-space: nowrap;
    color: var(--text-secondary);
  }
  .segmented-control button:last-child { border-right: none; }
  .segmented-control button.active {
    background: var(--accent);
    color: white;
  }
  .segmented-control button:hover:not(.active) { background: var(--bg-hover); }
  .delivery-date-group {
    display: flex;
    align-items: center;
    gap: 0.286rem;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .delivery-whatsapp {
    margin-left: auto;
  }
  .delivery-whatsapp .top-btn {
    padding: 0.5rem 0.857rem;
    font-size: var(--text-sm);
    font-weight: 600;
    border: 0.071rem solid #b7f0d1;
    background: var(--bg-card);
    color: #25D366;
    cursor: pointer;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    gap: 0.286rem;
    white-space: nowrap;
    font-family: inherit;
    line-height: 1.4;
    transition: all 0.12s;
  }
  .delivery-whatsapp .top-btn:hover {
    background: #f0fdf4;
    border-color: #86efac;
  }
  .delivery-whatsapp .top-btn:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .wa-spinner {
    width: 0.86rem;
    height: 0.86rem;
    border: 0.143rem solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    display: inline-block;
    animation: wa-spin 0.8s linear infinite;
    flex-shrink: 0;
  }
  @keyframes wa-spin { to { transform: rotate(360deg); } }
  .delivery-discount {
    flex-shrink: 0;
  }
  .delivery-discount .top-btn {
    padding: 0.5rem 0.857rem;
    font-size: var(--text-sm);
    font-weight: 600;
    border: 0.071rem solid #fcd34d;
    background: var(--bg-card);
    color: #d97706;
    cursor: pointer;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    gap: 0.286rem;
    white-space: nowrap;
    font-family: inherit;
    line-height: 1.4;
    transition: all 0.12s;
  }
  .delivery-discount .top-btn:hover {
    background: #fffbeb;
    border-color: #f59e0b;
  }
  .modal-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.857rem; }
  .modal-header h3 { margin: 0; font-size: 1.1rem; color: var(--text-primary); }
  .modal-close { background: none; border: none; font-size: 1.143rem; cursor: pointer; color: var(--text-muted); padding: 0.286rem; border-radius: 0.286rem; }
  .modal-close:hover { background: var(--bg-hover); color: var(--text-primary); }
  .modal-discount { min-width: 22rem; max-width: 90vw; }
  .discount-tabs {
    display: flex;
    gap: 0;
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .discount-tabs button {
    padding: 0.429rem 0.857rem;
    border: none;
    background: var(--bg-card);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    color: var(--text-secondary);
    flex: 1;
    text-align: center;
    transition: all 0.12s;
    font-family: inherit;
  }
  .discount-tabs button.active {
    background: var(--warning);
    color: var(--text-on-accent);
  }
  .discount-tabs button:hover:not(.active) { background: var(--bg-hover); }
  .discount-input-group {
    display: flex;
    flex-direction: column;
    gap: 0.286rem;
  }
  .discount-input-group label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }
  .discount-input {
    padding: 0.5rem 0.714rem;
    border: 0.071rem solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-base);
    width: 100%;
    box-sizing: border-box;
    font-family: inherit;
  }
  .discount-preview {
    font-size: var(--text-xs);
    color: var(--warning);
    font-weight: 600;
    margin-top: 0.143rem;
  }
  .discount-current {
    font-size: var(--text-sm);
    color: var(--warning);
    font-weight: 600;
    padding: 0.429rem;
    background: var(--warning-soft);
    border: 0.071rem solid var(--warning-border);
    border-radius: var(--radius-sm);
    text-align: center;
  }

  .summary-total {
    padding-top: 0.714rem;
    border-top: 0.143rem solid var(--text-primary);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.286rem;
  }
  .summary-total-label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .summary-total-value {
    font-size: 2.4rem;
    font-weight: 900;
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
  }

  /* ===== HISTORY ===== */
  .history-panel {
    width: 21.429rem;
    flex-shrink: 0;
    background: var(--bg-page);
    border-left: 0.143rem solid var(--border);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .history-header {
    padding: 1rem 1.143rem 0.714rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .history-header h3 {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-primary);
  }
  .history-header-actions {
    display: flex;
    align-items: center;
    gap: 0.286rem;
  }
  .trash-btn:not(.active) {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0.143rem 0.286rem;
    border-radius: 0.286rem;
    transition: color 0.12s;
    display: flex;
    align-items: center;
  }
  .trash-btn:hover { color: var(--danger); }
  .duplicate-btn:not(.active) {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0.143rem 0.286rem;
    border-radius: 0.286rem;
    transition: color 0.12s;
    display: flex;
    align-items: center;
  }
  .duplicate-btn:hover { color: var(--accent); }
  .refresh-btn {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0.143rem 0.286rem;
    border-radius: 0.286rem;
    transition: color 0.12s;
    display: flex;
    align-items: center;
  }
  .refresh-btn:hover { color: var(--accent); transform: rotate(90deg); }
  .refresh-btn svg { transition: transform 0.3s; }
  .refresh-btn:hover svg { transform: rotate(90deg); }

  .search-wrap {
    position: relative;
    margin: 0 0.857rem 0.571rem;
  }
  .search-icon {
    position: absolute;
    left: 0.714rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-muted);
    pointer-events: none;
  }
  .search-input {
    width: 100%;
    padding: 0.5rem 0.714rem 0.5rem 2.286rem;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    outline: none;
    background: var(--bg-card);
    color: var(--text-primary);
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  .search-input:focus {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 0.214rem rgba(37,99,235,0.12);
  }
  .search-input::placeholder { color: var(--text-muted); }

  .history-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.286rem 0.857rem;
    gap: 0.429rem;
  }
  .history-actions.print-selection-mode {
    justify-content: flex-start;
    gap: 0.35rem;
  }
  .history-actions.print-selection-mode .history-sel-count {
    margin-left: auto;
  }
  .history-sel-count {
    font-size: 0.72rem;
    color: var(--accent);
    font-weight: 600;
  }
  .top-btn-imprimir {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    font-size: 0.76rem;
    padding: 0.36rem 0.65rem;
    border: 1px solid #2563eb;
    background: #2563eb;
    color: #fff;
    font-weight: 700;
    cursor: pointer;
    border-radius: var(--radius-sm);
    white-space: nowrap;
    box-shadow: 0 1px 2px rgba(37, 99, 235, 0.2);
    transition: background 0.12s, border-color 0.12s, box-shadow 0.12s, transform 0.12s;
  }
  .top-btn-imprimir:hover:not(:disabled) { background: #1d4ed8; border-color: #1d4ed8; box-shadow: 0 2px 5px rgba(37, 99, 235, 0.28); transform: translateY(-1px); }
  .top-btn-imprimir:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
  .top-btn-cancelar-seleccion {
    padding: 0.36rem 0.6rem;
    color: var(--text-secondary);
    background: var(--bg-card);
    border-color: var(--border);
    box-shadow: none;
    transform: none;
  }
  .top-btn-cancelar-seleccion:hover { background: var(--bg-hover); border-color: var(--text-secondary); box-shadow: none; transform: none; }
  .top-btn-filter { display:inline-flex; align-items:center; gap:.35rem; font-weight:600; font-size:.78rem; padding:.28rem .6rem; border:1px solid #fde68a; background:#fffbeb; color:#92400e; border-radius:999px; transition:all .15s; }
  .top-btn-filter:hover { background:#fef3c7; border-color:#f59e0b; transform:translateY(-1px); box-shadow:0 2px 6px rgba(245,158,11,.15); }
  .top-btn-filter.active { background:#f59e0b; border-color:#d97706; color:#fff; box-shadow:0 2px 8px rgba(245,158,11,.3); }
  .top-btn-filter {
    width: 9rem;
    overflow: hidden;
    box-sizing: border-box;
    transition: width 0.22s ease, padding 0.22s ease, gap 0.22s ease, background 0.15s, border-color 0.15s;
  }
  .top-btn-filter .filter-icon { font-size:.85rem; flex: 0 0 auto; }
  .top-btn-filter .filter-label {
    display: inline-block;
    max-width: 7rem;
    overflow: hidden;
    white-space: nowrap;
    opacity: 1;
    transition: max-width 0.22s ease, opacity 0.15s ease, margin 0.22s ease;
  }
  .top-btn-filter.compact {
    width: 2rem;
    height: 2rem;
    padding: 0;
    gap: 0;
    justify-content: center;
    flex: 0 0 2rem;
  }
  .top-btn-filter.compact .filter-label {
    max-width: 0;
    opacity: 0;
    margin: 0;
  }
  .top-btn-filter .filter-count { background:#fff; color:#92400e; font-size:.7rem; padding:.1rem .4rem; border-radius:999px; font-weight:800; min-width:1.1rem; text-align:center; }
  .top-btn-filter.active .filter-count { background:rgba(255,255,255,.95); }
  .history-loading { padding:.714rem; text-align:center; font-size:.78rem; color:#92400e; background:#fffbeb; border:1px dashed #fde68a; border-radius:var(--radius-sm); margin:0 .571rem .429rem; }

  .history-list {
    flex: 1;
    overflow-y: auto;
    padding: 0 0.571rem 0.571rem;
  }
  .history-item {
    padding: 0.571rem 0.714rem;
    display: flex;
    flex-direction: column;
    gap: 0.143rem;
    border-radius: var(--radius-sm);
    cursor: pointer;
    margin-bottom: 0.286rem;
    transition: all 0.12s;
    border-left: 0.214rem solid transparent;
    background: var(--bg-card);
    box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.06);
    border: 0.071rem solid #e8eaed;
  }
  .history-item:hover { border-color: var(--border); }
  .history-item.active {
    background: var(--accent-light);
    border-left-color: var(--accent);
    border-color: var(--accent);
  }
  .history-item.selected {
    background: var(--accent-light);
    border-left-color: #6366f1;
    border-color: #6366f1;
  }
  .history-item.print-selectable { cursor: pointer; padding-left: 2.1rem; position: relative; }
  .history-item.print-selectable:hover { border-color: var(--accent); background: var(--bg-hover); }
  .history-item.print-selectable.selected { box-shadow: inset 3px 0 0 var(--accent); }
  .history-check {
    position: absolute; left: 0.643rem; top: 50%; transform: translateY(-50%);
    width: 1.05rem; height: 1.05rem; border: 2px solid var(--border); border-radius: 0.286rem;
    display: flex; align-items: center; justify-content: center;
    font-size: 0.72rem; font-weight: 800; color: #fff; background: var(--bg-card);
    pointer-events: none;
  }
  .history-item.print-selectable.selected .history-check { background: #6366f1; border-color: #6366f1; }

  .history-item-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .history-num {
    font-weight: 600;
    font-size: var(--text-sm);
    color: var(--text-primary);
  }
  .history-nc-badge {
    font-size: 0.6rem;
    font-weight: 700;
    background: #fef3c7;
    color: #92400e;
    padding: 0.08rem 0.3rem;
    border-radius: 0.2rem;
    white-space: nowrap;
  }
  .history-date {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .history-client {
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }
  .history-total {
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--text-primary);
    margin-top: 0.214rem;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .history-total-retirar {
    font-size: 1.35rem;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #e67e22;
    line-height: 1.15;
  }
  .history-status {
    margin-top: 0.143rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .status-paid {
    color: var(--success, #16a34a);
    font-weight: 700;
    font-size: var(--text-xs);
  }
  .status-debt {
    color: var(--danger, #dc2626);
    font-weight: 700;
    font-size: var(--text-xs);
  }
  .summary-status {
    text-align: right;
    margin-top: 0.286rem;
  }
  .summary-status .status-paid,
  .summary-status .status-debt {
    font-size: var(--text-sm);
  }
  .history-purge-row {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.12rem;
    line-height: 1;
    min-height: 0;
  }
  .purge-ttl {
    font-size: 0.58rem;
    color: var(--text-muted);
    opacity: 0.5;
    font-weight: 400;
    letter-spacing: 0.015em;
    white-space: nowrap;
    user-select: none;
  }
  .history-item:hover .purge-ttl { opacity: 0.75; }

  .history-empty {
    padding: 1.714rem 1.143rem;
    text-align: center;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .loading-overlay {
    position: absolute;
    inset: 0;
    background: var(--bg-card);
    opacity: 0.85;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
    border-radius: var(--radius-md);
  }
  .loading-text {
    color: var(--text-muted);
    font-size: var(--text-lg);
    font-weight: 600;
  }

  /* ===== ADDRESS INNER BUTTONS (▼ +) ===== */
  .input-with-address-btns {
    padding-right: 3.2rem !important;
  }
  .address-inner-btn {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    background: none;
    border: none;
    cursor: pointer;
    padding: 0.2rem 0.3rem;
    border-radius: 0.214rem;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    transition: color 0.12s, background 0.12s;
    z-index: 1;
  }
  .address-inner-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }
  .address-btn-saved {
    right: 1.5rem;
    gap: 0.2rem;
    padding: 0.2rem 0.4rem;
  }
  .addr-count-text { font-size: 11px; color: var(--text-muted); white-space: nowrap; }
  .address-btn-add { right: 0.2rem; }

  /* ===== BOTÓN DE DIRECCIÓN DEL TALLER ===== */
  .input-with-taller-btn {
    padding-right: 2.2rem !important;
  }
  .input-with-taller-count {
    padding-right: 7rem !important;
  }
  .taller-inner-btn {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    right: 0.3rem;
    background: none;
    border: none;
    cursor: pointer;
    padding: 0.2rem 0.3rem;
    border-radius: 0.214rem;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    gap: 0.25rem;
    line-height: 1;
    z-index: 1;
    transition: color 0.12s, background 0.12s;
  }
  .taller-inner-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }
  .taller-addr-count {
    font-size: var(--text-xs);
    white-space: nowrap;
  }
  .taller-addr-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .taller-addr-origin {
    margin-left: auto;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .add-address-item {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
    color: var(--accent);
  }
  .add-address-item:hover {
    background: var(--accent-light);
  }
  .addr-label {
    font-size: 0.7rem;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text-muted);
    margin-right: 0.3rem;
    white-space: nowrap;
  }
  .addr-text {
    flex: 1 1 auto;
    min-width: 0;
    font-size: var(--text-sm);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .addr-del {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 0.4rem;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--text-muted);
    font-size: 0.75rem;
    padding: 0.15rem 0.35rem;
    border-radius: 0.3rem;
  }
  .addr-del:hover {
    color: #ef4444;
    background: rgba(239, 68, 68, 0.1);
  }
  .addr-edit {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 0.4rem;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--text-muted);
    font-size: 0.75rem;
    padding: 0.15rem 0.35rem;
    border-radius: 0.3rem;
  }
  .addr-edit:hover {
    color: var(--accent);
    background: var(--accent-light);
  }
  .edit-client-item {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    appearance: none;
    -webkit-appearance: none;
    background: transparent;
    border: none;
    border-radius: 0;
    text-align: left;
    font: inherit;
    font-weight: 600;
    color: var(--text-muted);
  }
  .edit-client-item:hover {
    background: var(--bg-hover);
  }
  .input-with-edit-btn {
    padding-right: 2.1rem !important;
  }
  .client-edit-btn {
    position: absolute;
    right: 0.5rem;
    top: 50%;
    transform: translateY(-50%);
    background: none;
    border: none;
    cursor: pointer;
    font-size: 0.85rem;
    padding: 0.15rem 0.35rem;
    border-radius: 0.3rem;
    color: var(--text-muted);
    z-index: 1;
  }
  .client-edit-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }
  .addr-nominatim {
    font-size: var(--text-sm);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .addr-hint {
    margin-left: auto;
    padding-left: 0.5rem;
    font-size: 0.65rem;
    color: var(--text-muted);
    white-space: nowrap;
  }
  .searching-item {
    color: var(--text-muted);
    font-style: italic;
    font-size: var(--text-xs);
    justify-content: center;
  }
  .addr-group-label {
    padding: 0.3rem 0.7rem 0.15rem;
    font-size: 0.65rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-muted);
    background: var(--bg-hover);
  }
  .addr-none {
    display: block;
    padding: 0.55rem 0.7rem;
    font-size: var(--text-xs);
    line-height: 1.35;
    color: var(--text-secondary);
    white-space: normal;
  }

</style>
