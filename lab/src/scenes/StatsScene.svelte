<script lang="ts">
  import '../lib/stats/stats.css';
  import { crearDataset, type Dataset } from '../lib/stats/data';
  import {
    computeCiclo,
    computeDemanda,
    computeEntregas,
    computePagos,
    computeVentas,
    rangoPrevio,
    type CicloClienteRow,
    type DateRange,
    type DemVentana,
    type EstadoCiclo,
    type GranUser,
    type Granularidad,
  } from '../lib/stats/compute';
  import {
    addDays,
    dayKey,
    diffDays,
    endOfDay,
    fmtDateNumeric,
    fmtDayShort,
    fmtDays,
    fmtDec,
    fmtInt,
    fmtMoney,
    fmtMoneyCompact,
    fmtPct,
    fmtRange,
    fmtSignedPct,
    norm,
    parseDayKey,
    startOfDay,
  } from '../lib/stats/format';
  import AnimatedNumber from '../lib/stats/AnimatedNumber.svelte';
  import BarChart from '../lib/stats/BarChart.svelte';
  import BarList from '../lib/stats/BarList.svelte';
  import DonutRing from '../lib/stats/DonutRing.svelte';
  import HeroPanel from '../lib/stats/HeroPanel.svelte';
  import LineChart from '../lib/stats/LineChart.svelte';
  import MultiLineChart from '../lib/stats/MultiLineChart.svelte';
  import SectionPanel from '../lib/stats/SectionPanel.svelte';
  import Sparkline from '../lib/stats/Sparkline.svelte';
  import StatCard from '../lib/stats/StatCard.svelte';
  import TrendPill from '../lib/stats/TrendPill.svelte';
  import WeekStrip from '../lib/stats/WeekStrip.svelte';

  // ── Datos y navegación ───────────────────────────────────────────────────

  const ds: Dataset = crearDataset();
  const hoyKey = dayKey(ds.hoy);
  const minKey = dayKey(ds.inicio);

  type TabId = 'ventas' | 'entregas' | 'pagos' | 'demanda' | 'ciclo';

  const TABS: { id: TabId; label: string; icon: string }[] = [
    {
      id: 'ventas',
      label: 'Ventas',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5M4 19h16M8 15l4-4 3 3 5-6"/></svg>',
    },
    {
      id: 'entregas',
      label: 'Entregas',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/></svg>',
    },
    {
      id: 'pagos',
      label: 'Formas de pago',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2.2"/><path d="M3 10h18M7 14.5h4"/></svg>',
    },
    {
      id: 'demanda',
      label: 'Demanda',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 7-8"/><path d="M14 7h6v6"/></svg>',
    },
    {
      id: 'ciclo',
      label: 'Ciclo de compra',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.4 6.4"/><path d="M20 4v7h-7"/></svg>',
    },
  ];

  let tab = $state<TabId>('ventas');

  function setTab(id: TabId) {
    tab = id;
  }

  // ── Rango de fechas (global a todas las pestañas) ────────────────────────

  type PresetId = '7d' | '30d' | '90d' | '365d' | 'todo' | 'custom';
  const PRESETS: { id: PresetId; label: string; dias: number | null }[] = [
    { id: '7d', label: '7 días', dias: 7 },
    { id: '30d', label: '30 días', dias: 30 },
    { id: '90d', label: '90 días', dias: 90 },
    { id: '365d', label: '12 meses', dias: 365 },
    { id: 'todo', label: 'Todo', dias: null },
  ];

  let preset = $state<PresetId>('30d');
  let desde = $state(dayKey(addDays(ds.hoy, -29)));
  let hasta = $state(hoyKey);

  function aplicarPreset(p: { id: PresetId; dias: number | null }) {
    preset = p.id;
    if (p.dias == null) {
      desde = minKey;
      hasta = hoyKey;
    } else {
      desde = dayKey(addDays(ds.hoy, -(p.dias - 1)));
      hasta = hoyKey;
    }
  }

  function onDesdeChange(e: Event) {
    let v = (e.currentTarget as HTMLInputElement).value;
    if (!v) return;
    if (v < minKey) v = minKey;
    if (v > hoyKey) v = hoyKey;
    desde = v;
    if (v > hasta) hasta = v;
    preset = 'custom';
  }

  function onHastaChange(e: Event) {
    let v = (e.currentTarget as HTMLInputElement).value;
    if (!v) return;
    if (v > hoyKey) v = hoyKey;
    if (v < minKey) v = minKey;
    hasta = v;
    if (v < desde) desde = v;
    preset = 'custom';
  }

  let range = $derived<DateRange>({
    start: startOfDay(parseDayKey(desde)),
    end: endOfDay(parseDayKey(hasta)),
  });
  let prevRange = $derived(rangoPrevio(range, ds.inicio));
  let diasRango = $derived(diffDays(range.start, range.end) + 1);
  let periodLabel = $derived(fmtRange(range.start, range.end));
  let prevLabel = $derived(prevRange ? fmtRange(prevRange.start, prevRange.end) : 'sin período anterior');

  // ── Filtros propios de cada pestaña ──────────────────────────────────────

  let granVentas = $state<GranUser>('auto');

  let entSearch = $state('');
  let entMinN = $state(3);
  let entSort = $state<'prom' | 'facturas'>('prom');

  let pagoSearch = $state('');
  let pagoSort = $state<'total' | 'pagos' | 'ultimo'>('total');

  let demWindow = $state<DemVentana>('12m');
  let demSearch = $state('');

  let cicloSearch = $state('');
  let cicloEstado = $state<'todos' | EstadoCiclo>('todos');

  let tieneFiltrosTab = $derived(
    tab === 'ventas'
      ? granVentas !== 'auto'
      : tab === 'entregas'
        ? entSearch.trim() !== '' || entMinN !== 3 || entSort !== 'prom'
        : tab === 'pagos'
          ? pagoSearch.trim() !== '' || pagoSort !== 'total'
          : tab === 'demanda'
            ? demWindow !== '12m' || demSearch.trim() !== ''
            : cicloSearch.trim() !== '' || cicloEstado !== 'todos',
  );

  function limpiarFiltrosTab() {
    if (tab === 'ventas') granVentas = 'auto';
    else if (tab === 'entregas') {
      entSearch = '';
      entMinN = 3;
      entSort = 'prom';
    } else if (tab === 'pagos') {
      pagoSearch = '';
      pagoSort = 'total';
    } else if (tab === 'demanda') {
      demWindow = '12m';
      demSearch = '';
    } else {
      cicloSearch = '';
      cicloEstado = 'todos';
    }
  }

  // ── Cálculos por pestaña (solo se evalúa la activa) ──────────────────────

  let ventas = $derived(tab === 'ventas' ? computeVentas(ds, range, prevRange, granVentas) : null);
  let entregas = $derived(
    tab === 'entregas'
      ? computeEntregas(ds, range, prevRange, { search: entSearch, minN: entMinN, sort: entSort })
      : null,
  );
  let pagos = $derived(
    tab === 'pagos' ? computePagos(ds, range, prevRange, { search: pagoSearch, sort: pagoSort }) : null,
  );
  let demanda = $derived(
    tab === 'demanda' ? computeDemanda(ds, range, { ventana: demWindow, search: demSearch }) : null,
  );
  let ciclo = $derived(tab === 'ciclo' ? computeCiclo(ds, range, prevRange) : null);

  let cicloClientesFiltrados = $derived.by(() => {
    if (!ciclo) return [];
    const q = norm(cicloSearch);
    return ciclo.clientes.filter(
      (c) => (cicloEstado === 'todos' || c.estado === cicloEstado) && (!q || norm(c.cliente).includes(q)),
    );
  });

  const GRAN_OPTS: { id: GranUser; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'semana', label: 'Semana' },
    { id: 'mes', label: 'Mes' },
  ];
  const GRAN_LABEL: Record<Granularidad, string> = {
    dia: 'por día',
    semana: 'por semana',
    mes: 'por mes',
  };
  const VENTANA_OPTS: { id: DemVentana; label: string }[] = [
    { id: '6m', label: '6 meses' },
    { id: '12m', label: '12 meses' },
    { id: '24m', label: '24 meses' },
  ];
  const VENTANA_LABEL: Record<DemVentana, string> = {
    '6m': '6 meses',
    '12m': '12 meses',
    '24m': '24 meses',
  };
  const ESTADOS: { id: 'todos' | EstadoCiclo; label: string }[] = [
    { id: 'todos', label: 'Todos' },
    { id: 'al-dia', label: 'Al día' },
    { id: 'por-vencer', label: 'Por vencer' },
    { id: 'vencido', label: 'Vencidos' },
    { id: 'unica', label: 'Única compra' },
  ];
  const ESTADO_LABEL: Record<EstadoCiclo, string> = {
    'al-dia': 'Al día',
    'por-vencer': 'Por vencer',
    vencido: 'Vencido',
    unica: 'Única compra',
  };
  const ESTADO_HEX: Record<EstadoCiclo, string> = {
    'al-dia': '#16a34a',
    'por-vencer': '#d97706',
    vencido: '#dc2626',
    unica: '#94a3b8',
  };
  const ACCION_LABEL: Record<'mas' | 'normal' | 'menos', string> = {
    mas: 'Producir más',
    normal: 'Ritmo normal',
    menos: 'No conviene',
  };
  const ACCION_COLOR: Record<'mas' | 'normal' | 'menos', string> = {
    mas: 'var(--st-green)',
    normal: 'var(--st-blue)',
    menos: 'var(--st-red)',
  };

  const fmtPct1 = (n: number) => fmtPct(n, 1);
  const fmtDias1 = (n: number) => fmtDays(n, 1);
  const fmtDias0 = (n: number) => fmtDays(n, 0);
  const fmtDiasHero = (n: number) => `${Math.round(n)} d`;
  const fmtUnidades = (n: number) => `~${fmtInt(n)} u.`;

  let donutEntregas = $derived(
    entregas ? entregas.buckets.map((b) => ({ label: b.label, value: b.n, color: b.color })) : [],
  );
  let donutPagos = $derived(
    pagos ? pagos.metodos.map((m) => ({ label: m.label, value: m.count, color: m.color })) : [],
  );
  let donutCiclo = $derived(
    ciclo
      ? [
          { label: 'Al día', value: ciclo.counts['al-dia'], color: ESTADO_HEX['al-dia'] },
          { label: 'Por vencer', value: ciclo.counts['por-vencer'], color: ESTADO_HEX['por-vencer'] },
          { label: 'Vencidos', value: ciclo.counts.vencido, color: ESTADO_HEX.vencido },
          { label: 'Única compra', value: ciclo.counts.unica, color: ESTADO_HEX.unica },
        ]
      : [],
  );

  function conteoEstado(id: 'todos' | EstadoCiclo): number {
    if (!ciclo) return 0;
    return id === 'todos' ? ciclo.activos : ciclo.counts[id];
  }

  function pctCiclo(v: number): number {
    return ciclo && ciclo.activos > 0 ? (v / ciclo.activos) * 100 : 0;
  }

  function progresoCiclo(c: CicloClienteRow): number {
    if (c.ratio == null) return 0;
    return Math.max(5, Math.min(100, (c.ratio / 1.5) * 100));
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

<div class="stats-scene">
  <header class="stats-head">
    <div class="stats-title-wrap">
      <span class="stats-eyebrow">Panel de control</span>
      <h2>Estadísticas</h2>
      <p class="stats-subtitle">
        {periodLabel}
        <span class="dot-sep" aria-hidden="true">·</span>
        comparado con {prevLabel}
      </p>
    </div>
    <span class="demo-badge" title="Prototipo del lab: los datos son simulados y los filtros recalculan todo en vivo.">
      Prototipo · datos de ejemplo
    </span>
  </header>

  <div class="control-shell">
    <div class="tabbar" role="tablist" aria-label="Secciones de estadísticas">
      {#each TABS as t (t.id)}
        <button
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          class="tab-btn"
          class:active={tab === t.id}
          onclick={() => setTab(t.id)}
        >
          <span class="tab-ico" aria-hidden="true">{@html t.icon}</span>
          <span>{t.label}</span>
        </button>
      {/each}
    </div>

    <div class="filter-bar">
      <div class="presets" role="group" aria-label="Rango rápido">
        {#each PRESETS as p (p.id)}
          <button
            type="button"
            class="preset-btn"
            class:active={preset === p.id}
            aria-pressed={preset === p.id}
            onclick={() => aplicarPreset(p)}
          >
            {p.label}
          </button>
        {/each}
      </div>

      <div class="date-range">
        <label class="date-field">
          <span>Desde</span>
          <input type="date" value={desde} min={minKey} max={hoyKey} onchange={onDesdeChange} />
        </label>
        <label class="date-field">
          <span>Hasta</span>
          <input type="date" value={hasta} min={minKey} max={hoyKey} onchange={onHastaChange} />
        </label>
      </div>

      <div class="filter-spacer"></div>

      <span class="range-sum">{fmtInt(diasRango)} días</span>
      {#if tieneFiltrosTab}
        <button type="button" class="clear-btn" onclick={limpiarFiltrosTab}>Limpiar filtros de la pestaña</button>
      {/if}
    </div>
  </div>

  {#key tab}
    <div class="tab-panel" role="tabpanel">
      {#if tab === 'ventas' && ventas}
        <HeroPanel eyebrow="Resumen de ventas" {periodLabel}>
          <p class="hero-kicker">Vendiste en el período</p>
          <div class="hero-number">
            <AnimatedNumber value={ventas.total} format={fmtMoney} delay={40} />
          </div>
          <div class="hero-context">
            <TrendPill delta={ventas.deltaTotal} goodWhen="up" size="md" />
            <span>
              {#if ventas.prevTotal != null}
                vs. {fmtMoney(ventas.prevTotal)} del período anterior
              {:else}
                sin período anterior comparable
              {/if}
            </span>
          </div>
          <p class="hero-note">
            {#if ventas.sinDatos}
              No hay ventas confirmadas en este rango. Probá ampliar las fechas.
            {:else}
              {fmtInt(ventas.cantidad)} ventas confirmadas · ticket promedio {fmtMoney(ventas.ticket)} · {fmtInt(ventas.clientesActivos)} clientes activos.
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-spark">
              <div class="hero-spark-head">
                <span>Evolución de ventas</span>
                <span class="hero-spark-unit">{GRAN_LABEL[ventas.granularidadSpark]}</span>
              </div>
              <Sparkline
                values={ventas.spark}
                color="var(--accent)"
                height={84}
                width={290}
                showEndDot
                ariaLabel="Evolución de las ventas en el período"
              />
              <div class="hero-spark-foot">
                <span>{fmtDayShort(range.start)}</span>
                <span>{fmtDayShort(range.end)}</span>
              </div>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard
            label="Ticket promedio"
            value={ventas.ticket}
            format={fmtMoney}
            delta={ventas.deltaTicket}
            deltaGood="up"
            sub="{fmtInt(ventas.cantidad)} ventas en el período"
            accent="var(--st-blue)"
            delay={40}
          >
            {#snippet viz()}
              <Sparkline values={ventas.sparkTicket} color="var(--st-blue)" height={34} width={220} fill={false} ariaLabel="Evolución del ticket promedio" />
            {/snippet}
          </StatCard>
          <StatCard
            label="Ventas confirmadas"
            value={ventas.cantidad}
            format={fmtInt}
            delta={ventas.deltaCantidad}
            deltaGood="up"
            sub="{fmtDec(ventas.cantidad / Math.max(1, diasRango), 1)} por día en promedio"
            accent="var(--st-teal)"
            delay={90}
          >
            {#snippet viz()}
              <Sparkline values={ventas.sparkCount} color="var(--st-teal)" variant="bars" height={34} width={220} ariaLabel="Ventas por período" />
            {/snippet}
          </StatCard>
          <StatCard
            label="Unidades vendidas"
            value={ventas.unidades}
            format={fmtInt}
            delta={ventas.deltaUnidades}
            deltaGood="up"
            sub="prom. {fmtDec(ventas.unidades / Math.max(1, ventas.cantidad), 1)} u. por venta"
            accent="var(--st-violet)"
            delay={140}
          />
          <StatCard
            label="Clientes activos"
            value={ventas.clientesActivos}
            format={fmtInt}
            delta={ventas.deltaClientes}
            deltaGood="up"
            sub="de {ds.clientes.length} clientes en cartera"
            accent="var(--st-amber)"
            delay={190}
          />
        </div>

        <SectionPanel
          title={`Ventas ${GRAN_LABEL[ventas.granularidad]}`}
          sub={ventas.mejorBucket
            ? `El pico fue ${ventas.mejorBucket.label} con ${fmtMoney(ventas.mejorBucket.total)}.`
            : 'Sin ventas para graficar en este rango.'}
          delay={200}
          detailsLabel={`Ver tabla de ventas ${GRAN_LABEL[ventas.granularidad]}`}
        >
          {#snippet tools()}
            <div class="seg" role="group" aria-label="Agrupar ventas">
              {#each GRAN_OPTS as g (g.id)}
                <button type="button" class:active={granVentas === g.id} aria-pressed={granVentas === g.id} onclick={() => (granVentas = g.id)}>
                  {g.label}
                </button>
              {/each}
            </div>
          {/snippet}

          {#if ventas.sinDatos}
            {@render emptyState('No hay ventas confirmadas en este rango.')}
          {:else}
            <BarChart
              labels={ventas.buckets.map((b) => b.label)}
              values={ventas.buckets.map((b) => b.total)}
              formatValue={(n, l) => `${l}: ${fmtMoney(n)}`}
              formatTick={fmtMoneyCompact}
              ariaLabel="Ventas agrupadas por período"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Ventas {GRAN_LABEL[ventas.granularidad]} · detalle por período</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Período</th>
                      <th class="num">Ventas</th>
                      <th class="num">Unidades</th>
                      <th class="num">Total</th>
                      <th class="num">Ticket prom.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each ventas.buckets.filter((b) => b.count > 0) as b (b.key)}
                      <tr>
                        <td>{b.label}</td>
                        <td class="num">{fmtInt(b.count)}</td>
                        <td class="num">{fmtInt(b.unidades)}</td>
                        <td class="num">{fmtMoney(b.total)}</td>
                        <td class="num">{fmtMoney(b.ticket)}</td>
                      </tr>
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
          <SectionPanel
            title="Top clientes"
            sub="Quiénes sostienen la facturación del período."
            delay={260}
            detailsLabel="Ver tabla completa de clientes"
          >
            <BarList
              items={ventas.topClientes.map((c) => ({
                label: c.nombre,
                value: c.total,
                sub: `${fmtInt(c.facturas)} ventas · ${fmtInt(c.unidades)} u.`,
                color: 'var(--st-blue)',
              }))}
              format={fmtMoney}
              limit={5}
              emptyText="Sin ventas en el período."
            />
            {#if ventas.topClientes.length > 5}
              <p class="panel-foot">Mostrando 5 de {ventas.topClientes.length} clientes · el + muestra la tabla completa.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Clientes ({ventas.topClientes.length})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th class="num">Ventas</th>
                        <th class="num">Unid.</th>
                        <th class="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each ventas.topClientes as c (c.nombre)}
                        <tr>
                          <td>{c.nombre}</td>
                          <td class="num">{fmtInt(c.facturas)}</td>
                          <td class="num">{fmtInt(c.unidades)}</td>
                          <td class="num">{fmtMoney(c.total)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="4" class="muted">Sin clientes con ventas.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="Top productos"
            sub="Los que más facturaron en el período."
            delay={310}
            detailsLabel="Ver tabla completa de productos"
          >
            <BarList
              items={ventas.topProductos.map((p) => ({
                label: p.producto,
                value: p.total,
                sub: `${fmtInt(p.unidades)} u. · ${fmtPct(p.participacion, 1)} de la venta`,
                color: p.color,
              }))}
              format={fmtMoney}
              limit={5}
              emptyText="Sin productos vendidos en el período."
            />
            {#if ventas.topProductos.length > 5}
              <p class="panel-foot">Mostrando 5 de {ventas.topProductos.length} productos · el + muestra la tabla completa.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Productos ({ventas.topProductos.length})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Producto</th>
                        <th class="num">Unid.</th>
                        <th class="num">Total</th>
                        <th class="num">% venta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each ventas.topProductos as p (p.producto)}
                        <tr>
                          <td>{p.producto}</td>
                          <td class="num">{fmtInt(p.unidades)}</td>
                          <td class="num">{fmtMoney(p.total)}</td>
                          <td class="num">{fmtPct(p.participacion, 1)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="4" class="muted">Sin productos vendidos.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        </div>

      {:else if tab === 'entregas' && entregas}
        <HeroPanel eyebrow="Tiempos de entrega" {periodLabel}>
          <p class="hero-kicker">Pedidos entregados en 7 días o menos</p>
          <div class="hero-number">
            {#if entregas.n > 0}
              <AnimatedNumber value={entregas.pctLe7} format={fmtPct1} delay={40} />
            {:else}
              —
            {/if}
          </div>
          <div class="hero-context">
            {#if entregas.n > 0}
              <TrendPill delta={entregas.deltaPctLe7Pp} unit="pp" goodWhen="up" size="md" />
            {/if}
            <span>
              {#if entregas.prevPctLe7 != null}
                vs. {fmtPct(entregas.prevPctLe7)} del período anterior
              {:else}
                sin período anterior comparable
              {/if}
            </span>
          </div>
          <p class="hero-note">
            {#if entregas.n > 0}
              {fmtInt(entregas.le7)} de {fmtInt(entregas.n)} pedidos entregados · promedio {fmtDays(entregas.prom)} · {fmtInt(entregas.pendientes)} pendientes de entrega.
            {:else}
              No hay entregas registradas en este rango. Probá ampliar las fechas.
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-donut">
              <DonutRing
                segments={donutEntregas}
                size={150}
                thickness={17}
                centerValue={entregas.n > 0 ? fmtPct(entregas.pctLe7, 0) : '—'}
                centerLabel="≤ 7 días"
                ariaLabel="Distribución de demoras"
              />
              <ul class="mini-legend">
                {#each entregas.buckets as b (b.label)}
                  <li>
                    <span class="legend-dot" style:--dot={b.color}></span>
                    <span class="legend-label">{b.label}</span>
                    <span class="legend-val">{fmtPct(b.pct, 0)}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard
            label="Promedio de entrega"
            value={entregas.prom ?? 0}
            format={(n) => (entregas.prom == null ? '—' : fmtDays(n))}
            delta={entregas.deltaProm}
            deltaGood="down"
            deltaUnit="dias"
            sub="{fmtInt(entregas.n)} entregas analizadas"
            accent="var(--st-blue)"
            delay={40}
          />
          <StatCard
            label="Pedido típico (mediana)"
            value={entregas.med ?? 0}
            format={(n) => (entregas.med == null ? '—' : fmtDays(n))}
            sub="La mitad de los pedidos tardó menos que esto"
            accent="var(--st-teal)"
            delay={90}
          />
          <StatCard
            label="Peor 10% (p90)"
            value={entregas.p90 ?? 0}
            format={(n) => (entregas.p90 == null ? '—' : fmtDays(n, 0))}
            sub="9 de cada 10 pedidos se entregaron antes"
            accent="var(--st-amber)"
            delay={140}
          />
          <StatCard
            label="Entregas > 30 días"
            value={entregas.gt30}
            format={fmtInt}
            sub="{entregas.n > 0 ? fmtPct((entregas.gt30 / entregas.n) * 100, 1) : '—'} del total · {fmtInt(entregas.pendientes)} pendientes"
            accent="var(--st-red)"
            delay={190}
          />
        </div>

        <div class="grid-2">
          <SectionPanel
            title="Distribución de demoras"
            sub={entregas.n > 0
              ? `${fmtInt(entregas.n)} entregas en el período; ${fmtPct(entregas.buckets[0]?.pct ?? 0, 1)} llegaron en 7 días o menos.`
              : 'Sin entregas para distribuir.'}
            delay={220}
            detailsLabel="Ver entregas por rango, tipo y factura"
          >
            <BarList
              items={entregas.buckets.map((b) => ({
                label: b.label,
                value: b.n,
                sub: `${fmtPct(b.pct, 1)} de las entregas`,
                color: b.color,
              }))}
              format={fmtInt}
              emptyText="Sin entregas en el período."
            />
            {#if entregas.tipos.length}
              <div class="type-strip">
                <span class="type-strip-title">Por tipo de pedido</span>
                <ul>
                  {#each entregas.tipos as t (t.key)}
                    <li>
                      <span class="legend-dot" style:--dot={t.color}></span>
                      <span>{t.label}</span>
                      <strong>{fmtDays(t.prom, 1)}</strong>
                      <span class="muted">({fmtInt(t.facturas)})</span>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}

            {#snippet details()}
              <div class="detail-stack">
                <div class="tables-2">
                  <div class="data-block">
                    <h4>Entregas por rango</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead>
                          <tr>
                            <th>Rango</th>
                            <th class="num">Entregas</th>
                            <th class="num">% del total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {#each entregas.buckets as b (b.label)}
                            <tr>
                              <td><span class="table-tag"><i style:background={b.color}></i>{b.label}</span></td>
                              <td class="num">{fmtInt(b.n)}</td>
                              <td class="num">{fmtPct(b.pct, 1)}</td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div class="data-block">
                    <h4>Por tipo de pedido</h4>
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead>
                          <tr>
                            <th>Tipo</th>
                            <th class="num">Facturas</th>
                            <th class="num">Prom.</th>
                            <th class="num">Mediana</th>
                          </tr>
                        </thead>
                        <tbody>
                          {#each entregas.tipos as t (t.key)}
                            <tr>
                              <td><span class="table-tag"><i style:background={t.color}></i>{t.label}</span></td>
                              <td class="num">{fmtInt(t.facturas)}</td>
                              <td class="num">{fmtDays(t.prom)}</td>
                              <td class="num">{fmtDays(t.med)}</td>
                            </tr>
                          {:else}
                            <tr><td colspan="4" class="muted">Sin entregas por tipo.</td></tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <div class="data-block">
                  <h4>Entregas por factura ({fmtInt(entregas.rows.length)})</h4>
                  <div class="table-scroll">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Factura</th>
                          <th>Cliente</th>
                          <th>Facturada</th>
                          <th>Entregada</th>
                          <th class="num">Días</th>
                          <th class="num">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each entregas.rows.slice(0, 80) as r (r.id)}
                          <tr>
                            <td class="mono">{r.numero}</td>
                            <td>{r.cliente}</td>
                            <td>{fmtDateNumeric(r.fecha)}</td>
                            <td>{fmtDateNumeric(r.entregado)}</td>
                            <td class="num">{fmtDays(r.dias)}</td>
                            <td class="num">{fmtMoney(r.total)}</td>
                          </tr>
                        {:else}
                          <tr><td colspan="6" class="muted">Sin entregas en el período.</td></tr>
                        {/each}
                      </tbody>
                    </table>
                  </div>
                  {#if entregas.rows.length > 80}
                    <p class="table-note">Mostrando las 80 entregas más recientes de {fmtInt(entregas.rows.length)}. Achicá el rango para ver el resto.</p>
                  {/if}
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="Productos que más demoran"
            sub="Promedio de días desde la factura hasta la entrega."
            delay={280}
            detailsLabel="Ver tabla detallada por producto"
          >
            <div class="filter-row">
              <label class="field search-field">
                <span class="sr-only">Buscar producto</span>
                <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg>
                <input type="search" placeholder="Buscar producto…" bind:value={entSearch} />
              </label>
              <label class="field inline-field">
                <span>Mín. facturas</span>
                <select bind:value={entMinN}>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                </select>
              </label>
              <div class="seg sm" role="group" aria-label="Ordenar productos">
                <button type="button" class:active={entSort === 'prom'} aria-pressed={entSort === 'prom'} onclick={() => (entSort = 'prom')}>Más lentos</button>
                <button type="button" class:active={entSort === 'facturas'} aria-pressed={entSort === 'facturas'} onclick={() => (entSort = 'facturas')}>Más facturados</button>
              </div>
            </div>
            <BarList
              items={entregas.productos.map((p) => ({
                label: p.producto,
                value: p.prom,
                sub: `${fmtInt(p.facturas)} facturas · mediana ${fmtDays(p.med)} · p90 ${fmtDays(p.p90, 0)}`,
                color: p.color,
              }))}
              format={fmtDias1}
              limit={6}
              emptyText="Ningún producto cumple con el filtro."
            />
            {#if entregas.productos.length > 6}
              <p class="panel-foot">Mostrando 6 de {entregas.productos.length} productos · el + muestra la tabla completa.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Detalle por producto ({fmtInt(entregas.productos.length)})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Producto</th>
                        <th>Tipo</th>
                        <th class="num">Facturas</th>
                        <th class="num">Unid.</th>
                        <th class="num">Prom.</th>
                        <th class="num">Mediana</th>
                        <th class="num">P90</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each entregas.productos as p (p.producto)}
                        <tr>
                          <td>{p.producto}</td>
                          <td><span class="table-tag"><i style:background={p.color}></i>{entregas.tipos.find((t) => t.key === p.categoria)?.label ?? p.categoria}</span></td>
                          <td class="num">{fmtInt(p.facturas)}</td>
                          <td class="num">{fmtInt(p.unidades)}</td>
                          <td class="num">{fmtDays(p.prom)}</td>
                          <td class="num">{fmtDays(p.med)}</td>
                          <td class="num">{fmtDays(p.p90, 0)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="7" class="muted">Ningún producto cumple con el filtro.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        </div>

      {:else if tab === 'pagos' && pagos}
        <HeroPanel eyebrow="Formas de pago" {periodLabel}>
          <p class="hero-kicker">Cobraste en el período</p>
          <div class="hero-number">
            <AnimatedNumber value={pagos.total} format={fmtMoney} delay={40} />
          </div>
          <div class="hero-context">
            <TrendPill delta={pagos.deltaTotal} goodWhen="up" size="md" />
            <span>
              {#if pagos.prevTotal != null}
                vs. {fmtMoney(pagos.prevTotal)} del período anterior
              {:else}
                sin período anterior comparable
              {/if}
            </span>
          </div>
          <p class="hero-note">
            {#if pagos.sinDatos}
              No hay pagos registrados en este rango.
            {:else}
              {fmtInt(pagos.count)} pagos de {fmtInt(pagos.clientes)} clientes · promedio {fmtMoney(pagos.promedio)} por pago.
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-donut">
              <DonutRing segments={donutPagos} size={150} thickness={17} ariaLabel="Pagos por método">
                {#snippet center()}
                  <span class="donut-center-big"><AnimatedNumber value={pagos.total} format={fmtMoneyCompact} /></span>
                  <span class="donut-center-cap">cobrado</span>
                {/snippet}
              </DonutRing>
              <ul class="mini-legend">
                {#each pagos.metodos as m (m.metodo)}
                  <li>
                    <span class="legend-dot" style:--dot={m.color}></span>
                    <span class="legend-label">{m.label}</span>
                    <span class="legend-val">{fmtPct(m.pct, 0)}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard
            label="Pagos recibidos"
            value={pagos.count}
            format={fmtInt}
            delta={pagos.deltaCount}
            deltaGood="up"
            sub="{fmtDec(pagos.count / Math.max(1, diasRango), 1)} pagos por día en promedio"
            accent="var(--st-blue)"
            delay={40}
          >
            {#snippet viz()}
              <Sparkline values={pagos.spark} color="var(--st-blue)" variant="bars" height={34} width={220} ariaLabel="Cobranza por período" />
            {/snippet}
          </StatCard>
          <StatCard
            label="Promedio por pago"
            value={pagos.promedio}
            format={fmtMoney}
            delta={pagos.deltaPromedio}
            deltaGood="up"
            sub="Ticket medio cobrado en el período"
            accent="var(--st-teal)"
            delay={90}
          />
          <StatCard
            label="Clientes que pagaron"
            value={pagos.clientes}
            format={fmtInt}
            delta={pagos.deltaClientes}
            deltaGood="up"
            sub="de {ds.clientes.length} clientes en cartera"
            accent="var(--st-violet)"
            delay={140}
          />
          <StatCard
            label="Método principal"
            text={pagos.metodoPrincipal?.label ?? '—'}
            sub="{pagos.metodoPrincipal ? fmtPct(pagos.metodoPrincipal.pct, 1) : '—'} de los pagos · {pagos.metodoPrincipal ? fmtMoney(pagos.metodoPrincipal.total) : '—'}"
            accent={pagos.metodoPrincipal?.color ?? 'var(--st-amber)'}
            delay={190}
          />
        </div>

        <SectionPanel
          title="Cobranza por período"
          sub={pagos.sinDatos
            ? 'Sin cobranzas en el rango.'
            : `Se cobraron ${fmtMoney(pagos.total)} en ${fmtInt(pagos.count)} pagos durante ${fmtInt(diasRango)} días.`}
          delay={220}
          detailsLabel="Ver cobranza por período"
        >
          {#if pagos.sinDatos}
            {@render emptyState('No hay pagos registrados en este rango.')}
          {:else}
            <BarChart
              labels={pagos.buckets.map((b) => b.label)}
              values={pagos.buckets.map((b) => b.total)}
              formatValue={(n, l) => `${l}: ${fmtMoney(n)}`}
              formatTick={fmtMoneyCompact}
              color="var(--st-teal)"
              ariaLabel="Cobranza por período"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Cobranza por período · detalle</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Período</th>
                      <th class="num">Pagos</th>
                      <th class="num">Cobrado</th>
                      <th class="num">Promedio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each pagos.buckets.filter((b) => b.count > 0) as b (b.key)}
                      <tr>
                        <td>{b.label}</td>
                        <td class="num">{fmtInt(b.count)}</td>
                        <td class="num">{fmtMoney(b.total)}</td>
                        <td class="num">{fmtMoney(b.count ? b.total / b.count : 0)}</td>
                      </tr>
                    {:else}
                      <tr><td colspan="4" class="muted">Sin pagos en el período.</td></tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </div>
          {/snippet}
        </SectionPanel>

        <div class="grid-2">
          <SectionPanel
            title="Métodos de pago"
            sub="Participación por cantidad de pagos y monto cobrado."
            delay={280}
            detailsLabel="Ver tabla de métodos de pago"
          >
            {#if pagos.metodos.length === 0}
              {@render emptyState('Sin pagos en el período.')}
            {:else}
              <div class="method-layout">
                <DonutRing
                  segments={donutPagos}
                  size={150}
                  thickness={17}
                  centerValue={fmtInt(pagos.count)}
                  centerLabel="pagos"
                  ariaLabel="Distribución de métodos de pago"
                />
                <ul class="method-legend">
                  {#each pagos.metodos as m (m.metodo)}
                    <li>
                      <span class="legend-dot" style:--dot={m.color}></span>
                      <div class="method-copy">
                        <div class="method-top">
                          <strong>{m.label}</strong>
                          <span>{fmtPct(m.pct, 1)}</span>
                        </div>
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
                    <thead>
                      <tr>
                        <th>Método</th>
                        <th class="num">Pagos</th>
                        <th class="num">% pagos</th>
                        <th class="num">Monto</th>
                        <th class="num">% monto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each pagos.metodos as m (m.metodo)}
                        <tr>
                          <td><span class="table-tag"><i style:background={m.color}></i>{m.label}</span></td>
                          <td class="num">{fmtInt(m.count)}</td>
                          <td class="num">{fmtPct(m.pct, 1)}</td>
                          <td class="num">{fmtMoney(m.total)}</td>
                          <td class="num">{fmtPct(m.pctMonto, 1)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="5" class="muted">Sin pagos en el período.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="Clientes que más pagaron"
            sub="Ranking según el filtro de búsqueda y orden."
            delay={330}
            detailsLabel="Ver tabla completa de clientes"
          >
            <div class="filter-row">
              <label class="field search-field">
                <span class="sr-only">Buscar cliente</span>
                <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg>
                <input type="search" placeholder="Buscar cliente…" bind:value={pagoSearch} />
              </label>
              <label class="field inline-field">
                <span>Ordenar por</span>
                <select bind:value={pagoSort}>
                  <option value="total">Total pagado</option>
                  <option value="pagos">Cantidad de pagos</option>
                  <option value="ultimo">Último pago</option>
                </select>
              </label>
            </div>
            <BarList
              items={pagos.clientesRows.map((c) => ({
                label: c.cliente,
                value: c.total,
                sub: `${fmtInt(c.count)} pagos · último ${fmtDateNumeric(c.ultimo)}`,
                color: 'var(--st-blue)',
              }))}
              format={fmtMoney}
              limit={6}
              emptyText="Ningún cliente coincide con la búsqueda."
            />
            {#if pagos.clientesRows.length > 6}
              <p class="panel-foot">Mostrando 6 de {pagos.clientesRows.length} clientes filtrados · el + muestra la tabla completa.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Detalle por cliente ({fmtInt(pagos.clientesRows.length)})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th class="num">Pagos</th>
                        <th class="num">Último pago</th>
                        <th class="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each pagos.clientesRows as c (c.cliente)}
                        <tr>
                          <td>{c.cliente}</td>
                          <td class="num">{fmtInt(c.count)}</td>
                          <td class="num">{fmtDateNumeric(c.ultimo)}</td>
                          <td class="num">{fmtMoney(c.total)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="4" class="muted">Ningún cliente coincide con la búsqueda.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        </div>
      {:else if tab === 'demanda' && demanda}
        <HeroPanel
          eyebrow="Plan de producción"
          periodLabel={demanda.sinDatos
            ? periodLabel
            : `${VENTANA_LABEL[demWindow]} de historia hasta el ${fmtDayShort(range.end)}`}
        >
          <p class="hero-kicker">
            {#if demanda.sinDatos || demanda.semanasMas.length === 0}
              Sin semanas con pico claro en este rango
            {:else}
              Producí más para la semana del
            {/if}
          </p>
          <div class="hero-number">
            {#if demanda.sinDatos || demanda.semanasMas.length === 0}
              —
            {:else}
              {demanda.semanasMas[0].label}
            {/if}
          </div>
          <div class="hero-context">
            {#if !demanda.sinDatos && demanda.semanasMas.length > 0}
              <span class="action-tag good">Producir más</span>
              {#if demanda.semanasMas.length > 1}
                <span>También: {demanda.semanasMas.slice(1).map((w) => w.label).join(' · ')}</span>
              {:else}
                <span>Es la semana con más unidades previstas</span>
              {/if}
            {/if}
          </div>
          <p class="hero-note">
            {#if demanda.sinDatos || demanda.unidades12 <= 0}
              No hay pedidos confirmados en este rango: ampliá las fechas para armar el plan de producción.
            {:else}
              {#if demanda.productos.length > 0}
                Priorizá {demanda.productos.slice(0, 2).map((p) => p.producto).join(' y ')}.
              {/if}
              {#if demanda.semanasMenos.length > 0}
                No conviene producir de más las semanas del {demanda.semanasMenos.map((w) => w.label).join(', ')}.
              {/if}
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-spark">
              <div class="hero-spark-head">
                <span>Próximas 12 semanas</span>
                <span class="hero-spark-unit">unidades a producir</span>
              </div>
              <WeekStrip
                weeks={demanda.fc}
                max={demanda.maxUnidadesSemana}
                ariaLabel="Semanas para producir más, ritmo normal y semanas para frenar"
              />
              <div class="hero-spark-foot hero-legend">
                <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-green)"></i>Producir más</span>
                <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-blue)"></i>Normal</span>
                <span class="hero-legend-item"><i class="legend-dot" style:--dot="var(--st-red)"></i>No conviene</span>
              </div>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard
            label="Semana pico"
            text={demanda.sinDatos || demanda.semanasMas.length === 0 ? '—' : demanda.semanasMas[0].label}
            sub={demanda.semanasMas.length > 0
              ? `~${fmtInt(demanda.semanasMas[0].unidades)} unidades a producir`
              : 'Sin semanas con producción prevista'}
            accent="var(--st-green)"
            delay={40}
          />
          <StatCard
            label="Semanas para producir más"
            value={demanda.semanasMas.length}
            format={fmtInt}
            sub={demanda.semanasMas.length > 0
              ? `Semanas del ${demanda.semanasMas.map((w) => w.label).join(' · ')}`
              : 'Sin picos claros'}
            accent="var(--st-green)"
            delay={90}
          />
          <StatCard
            label="Semanas para frenar"
            value={demanda.semanasMenos.length}
            format={fmtInt}
            sub={demanda.semanasMenos.length > 0
              ? `Semanas del ${demanda.semanasMenos.map((w) => w.label).join(' · ')}`
              : 'Demanda estable'}
            accent="var(--st-red)"
            delay={140}
          />
          <StatCard
            label="Error estimado"
            value={demanda.errorPct ?? 0}
            format={(n) => (demanda.errorPct == null ? '—' : `±${fmtPct(n, 0)}`)}
            sub="Backtest del método · menor es mejor"
            accent="var(--st-violet)"
            delay={190}
          />
        </div>

        <SectionPanel
          title="Curva de demanda · histórico y pronóstico"
          sub={demanda.sinDatos
            ? 'Sin historia en la ventana seleccionada.'
            : `Ventana de ${VENTANA_LABEL[demWindow]} hasta el ${fmtDayShort(range.end)}: se esperan ~${fmtInt(demanda.pedidos12)} pedidos (${fmtSignedPct(demanda.deltaPedidosPct)} vs. las últimas 12 semanas).`}
          hint={!demanda.sinDatos && demanda.semanasHist < demanda.ventanaSemanas
            ? `La ventana pide ${demanda.ventanaSemanas} semanas y hay ${demanda.semanasHist} disponibles hasta la fecha de corte.`
            : undefined}
          delay={220}
          detailsLabel="Ver pronóstico semanal de pedidos"
        >
          {#snippet tools()}
            <div class="chart-legend" aria-hidden="true">
              <span><i class="legend-line solid"></i>Real</span>
              <span><i class="legend-line dashed"></i>Pronóstico</span>
            </div>
            <div class="seg" role="group" aria-label="Ventana de análisis">
              {#each VENTANA_OPTS as v (v.id)}
                <button type="button" class:active={demWindow === v.id} aria-pressed={demWindow === v.id} onclick={() => (demWindow = v.id)}>{v.label}</button>
              {/each}
            </div>
          {/snippet}

          {#if demanda.sinDatos}
            {@render emptyState('No hay pedidos confirmados hasta la fecha de corte para proyectar.')}
          {:else}
            <LineChart
              labels={demanda.labels}
              history={demanda.histValues}
              forecast={demanda.fcValues}
              formatValue={(n) => `${fmtInt(n)} pedidos`}
              ariaLabel="Histórico y pronóstico de pedidos por semana"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Pronóstico semanal · próximas 12 semanas</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Semana del</th>
                      <th class="num">Pedidos est.</th>
                      <th class="num">Mín.</th>
                      <th class="num">Máx.</th>
                      <th class="num">Unidades est.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each demanda.fc as w (w.key)}
                      <tr>
                        <td>{w.label}</td>
                        <td class="num">{fmtInt(w.pedidos)}</td>
                        <td class="num">{fmtInt(w.low)}</td>
                        <td class="num">{fmtInt(w.high)}</td>
                        <td class="num">{fmtInt(w.unidades)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            </div>
          {/snippet}
        </SectionPanel>

        <SectionPanel
          title="Unidades por tipo de pedido"
          sub={demanda.sinDatos
            ? 'Sin historia para proyectar por tipo.'
            : `Cada tipo se pronostica por separado. Próximas 4 semanas: ${demanda.tipos4.map((t) => `${t.label} ~${fmtInt(t.unidades)}`).join(' · ')}.`}
          delay={250}
          detailsLabel="Ver tabla de unidades por tipo"
        >
          {#if demanda.sinDatos || !demanda.tiposSeries.some((t) => t.fc12 > 0 || t.hist.some((v) => v > 0))}
            {@render emptyState('No hay unidades por tipo para graficar en esta ventana.')}
          {:else}
            <MultiLineChart
              labels={demanda.labels}
              histCount={demanda.hist.length}
              series={demanda.tiposSeries.map((t) => ({ label: t.label, color: t.color, hist: t.hist, fc: t.fc }))}
              formatValue={(n) => `${fmtInt(n)} u.`}
              ariaLabel="Unidades por tipo de pedido: histórico y pronóstico"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Unidades por tipo de pedido</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th class="num">Últimas 4 sem</th>
                      <th class="num">Próx. 4 sem</th>
                      <th class="num">Próx. 12 sem</th>
                      <th class="num">% 12 sem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each demanda.tiposSeries as t (t.key)}
                      <tr>
                        <td><span class="table-tag"><i style:background={t.color}></i>{t.label}</span></td>
                        <td class="num">{fmtInt(t.hist4)}</td>
                        <td class="num">{fmtInt(t.fc4)}</td>
                        <td class="num">{fmtInt(t.fc12)}</td>
                        <td class="num">{fmtPct(t.pct12, 1)}</td>
                      </tr>
                    {:else}
                      <tr><td colspan="5" class="muted">Sin datos por tipo.</td></tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              <p class="table-note">Línea sólida = historia de la ventana; punteada = próximas 12 semanas. Tocá una serie de la leyenda para ocultarla o mostrarla.</p>
            </div>
          {/snippet}
        </SectionPanel>

        <SectionPanel
          title="Productos que más se van a mover (top 10)"
          sub={demanda.sinDatos
            ? 'Sin productos elegibles en esta ventana.'
            : 'Productos exactos con mayor producción proyectada para las próximas 12 semanas. Línea sólida = historia; punteada = pronóstico.'}
          delay={280}
          detailsLabel="Ver tabla del top 10 de productos"
        >
          {#if demanda.topProductosSeries.length === 0}
            {@render emptyState('No hay productos con historia suficiente para proyectar.')}
          {:else}
            <MultiLineChart
              labels={demanda.labels}
              histCount={demanda.hist.length}
              series={demanda.topProductosSeries.map((p) => ({ label: p.producto, color: p.color, hist: p.hist, fc: p.fc }))}
              height={300}
              formatValue={(n) => `${fmtInt(n)} u.`}
              ariaLabel="Productos que más se van a mover: histórico y pronóstico top 10"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Top 10 de productos · historia y pronóstico</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Producto</th>
                      <th>Tipo</th>
                      <th class="num">Últimas 4 sem</th>
                      <th class="num">Próx. 4 sem</th>
                      <th class="num">Próx. 12 sem</th>
                      <th class="num">Variación</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each demanda.topProductosSeries as p (p.producto)}
                      <tr>
                        <td><span class="table-tag"><i style:background={p.color}></i>{p.producto}</span></td>
                        <td>{p.categoria === 'sin_tela' ? 'Sin tela' : p.categoria === 'otros' ? 'Otros' : p.categoria[0].toUpperCase() + p.categoria.slice(1)}</td>
                        <td class="num">{fmtInt(p.hist4)}</td>
                        <td class="num">{fmtInt(p.fc4)}</td>
                        <td class="num">{fmtInt(p.fc12)}</td>
                        <td class="num">{p.deltaPct != null ? fmtSignedPct(p.deltaPct) : '—'}</td>
                      </tr>
                    {:else}
                      <tr><td colspan="6" class="muted">Sin productos para mostrar.</td></tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              <p class="table-note">Variación: próximas 12 semanas vs. las últimas 12 semanas de historia. Tocá una serie en la leyenda del gráfico para ocultarla o mostrarla.</p>
            </div>
          {/snippet}
        </SectionPanel>

        <SectionPanel
          title="Plan de producción · próximas 12 semanas"
          sub={demanda.sinDatos || demanda.unidades12 <= 0
            ? 'Sin demanda confirmada para proyectar.'
            : 'Unidades a producir por semana: empujá las semanas verdes y frená en las rojas.'}
          delay={260}
          detailsLabel="Ver plan semanal de producción"
        >
          {#if demanda.sinDatos || demanda.unidades12 <= 0}
            {@render emptyState('No hay pedidos confirmados en este rango para armar el plan.')}
          {:else}
            <div class="plan-legend" aria-hidden="true">
              <span><i class="legend-dot" style:--dot="var(--st-green)"></i>Producir más</span>
              <span><i class="legend-dot" style:--dot="var(--st-blue)"></i>Ritmo normal</span>
              <span><i class="legend-dot" style:--dot="var(--st-red)"></i>No conviene producir de más</span>
            </div>
            <BarChart
              labels={demanda.fc.map((w) => w.label)}
              values={demanda.fc.map((w) => w.unidades)}
              colors={demanda.fc.map((w) => ACCION_COLOR[w.accion])}
              formatValue={(n, l) => `${l}: ${fmtInt(n)} u.`}
              formatTick={(n) => `${fmtInt(n)} u.`}
              ariaLabel="Unidades a producir por semana según el plan"
            />
          {/if}

          {#snippet details()}
            <div class="data-block">
              <h4>Plan semanal de producción</h4>
              <div class="table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Semana del</th>
                      <th>Acción</th>
                      <th class="num">Unidades a producir</th>
                      <th class="num">Vs. promedio</th>
                      <th class="num">Pedidos est.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each demanda.fc as w (w.key)}
                      <tr>
                        <td>{w.label}</td>
                        <td><span class="table-tag"><i style:background={ACCION_COLOR[w.accion]}></i>{ACCION_LABEL[w.accion]}</span></td>
                        <td class="num">{fmtInt(w.unidades)}</td>
                        <td class="num">{demanda.promedioUnidadesSemana > 0 ? fmtSignedPct(((w.unidades - demanda.promedioUnidadesSemana) / demanda.promedioUnidadesSemana) * 100) : '—'}</td>
                        <td class="num">{fmtInt(w.pedidos)}</td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
              <p class="table-note">Semanas verdes: las 3 con más unidades previstas. Semanas rojas: las 3 con menos. El resto mantiene ritmo normal.</p>
            </div>
          {/snippet}
        </SectionPanel>

        <div class="grid-2">
          <SectionPanel
            title="Producir más en estas semanas"
            sub="Las 3 semanas con más unidades previstas. Adelantá stock y coordiná entregas."
            delay={280}
            detailsLabel="Ver detalle de semanas para producir más"
          >
            {#if demanda.semanasMas.length === 0}
              {@render emptyState('No hay semanas con pico claro en este rango.')}
            {:else}
              <BarList
                items={demanda.semanasMas.map((w) => ({
                  label: `Semana del ${w.label}`,
                  value: w.unidades,
                  sub: demanda.productos.length
                    ? `Priorizá: ${demanda.productos.slice(0, 2).map((p) => p.producto).join(' · ')}`
                    : 'Producí de más',
                  color: 'var(--st-green)',
                }))}
                format={fmtUnidades}
                max={demanda.maxUnidadesSemana}
              />
              <p class="panel-foot">El botón + muestra el detalle de estas semanas.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Semanas para producir más</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Semana del</th>
                        <th class="num">Unidades a producir</th>
                        <th>Productos a priorizar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each demanda.semanasMas as w (w.key)}
                        <tr>
                          <td>{w.label}</td>
                          <td class="num">{fmtInt(w.unidades)}</td>
                          <td>{demanda.productos.length ? demanda.productos.slice(0, 2).map((p) => p.producto).join(' · ') : '—'}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="3" class="muted">Sin semanas con pico claro.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="No conviene producir de más"
            sub="Las 3 semanas con menos demanda prevista. Evitá acumular stock y aprovechá para terminaciones o pedidos especiales."
            delay={330}
            detailsLabel="Ver detalle de semanas para frenar"
          >
            {#if demanda.semanasMenos.length === 0}
              {@render emptyState('No hay semanas flojas claras: la demanda se mantiene estable.')}
            {:else}
              <BarList
                items={demanda.semanasMenos.map((w) => ({
                  label: `Semana del ${w.label}`,
                  value: w.unidades,
                  sub: demanda.promedioUnidadesSemana > 0
                    ? `${fmtPct(Math.max(0, (1 - w.unidades / demanda.promedioUnidadesSemana) * 100), 0)} por debajo del promedio semanal`
                    : 'Ritmo bajo de producción',
                  color: 'var(--st-red)',
                }))}
                format={fmtUnidades}
                max={demanda.maxUnidadesSemana}
              />
              <p class="panel-foot">Barras más cortas = semanas con menos unidades previstas.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Semanas para frenar</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Semana del</th>
                        <th class="num">Unidades a producir</th>
                        <th class="num">Vs. promedio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each demanda.semanasMenos as w (w.key)}
                        <tr>
                          <td>{w.label}</td>
                          <td class="num">{fmtInt(w.unidades)}</td>
                          <td class="num">{demanda.promedioUnidadesSemana > 0 ? fmtSignedPct(((w.unidades - demanda.promedioUnidadesSemana) / demanda.promedioUnidadesSemana) * 100) : '—'}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="3" class="muted">Sin semanas flojas claras.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        </div>

        <div class="grid-2">
          <SectionPanel
            title="Productos a priorizar"
            sub="Los que más unidades van a necesitar en las próximas 12 semanas."
            delay={280}
            detailsLabel="Ver tabla de productos a priorizar"
          >
            <div class="filter-row">
              <label class="field search-field">
                <span class="sr-only">Buscar producto</span>
                <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg>
                <input type="search" placeholder="Buscar producto…" bind:value={demSearch} />
              </label>
            </div>
            <BarList
              items={demanda.productos.map((p) => ({
                label: p.producto,
                value: p.forecast12,
                sub: `${fmtPct(p.participacion, 1)} de lo que vas a producir${p.deltaPct != null ? ` · ${fmtSignedPct(p.deltaPct)} vs. últimas 12 sem` : ''}`,
                color: p.color,
              }))}
              format={fmtUnidades}
              limit={6}
              emptyText="Ningún producto coincide con la búsqueda."
            />
            {#if demanda.productos.length > 6}
              <p class="panel-foot">Mostrando 6 de {demanda.productos.length} productos filtrados · el + muestra la tabla completa.</p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Productos a priorizar ({fmtInt(demanda.productos.length)})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Producto</th>
                        <th>Tipo</th>
                        <th class="num">Unid. período</th>
                        <th class="num">A producir 12 sem</th>
                        <th class="num">Variación</th>
                        <th class="num">Participación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each demanda.productos as p (p.producto)}
                        <tr>
                          <td>{p.producto}</td>
                          <td><span class="table-tag"><i style:background={p.color}></i>{p.categoria === 'sin_tela' ? 'Sin tela' : p.categoria === 'otros' ? 'Otros' : p.categoria[0].toUpperCase() + p.categoria.slice(1)}</span></td>
                          <td class="num">{fmtInt(p.unidadesPeriodo)}</td>
                          <td class="num">{fmtInt(p.forecast12)}</td>
                          <td class="num">{p.deltaPct != null ? fmtSignedPct(p.deltaPct) : '—'}</td>
                          <td class="num">{fmtPct(p.participacion, 1)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="6" class="muted">Sin productos para mostrar.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="Mix por tipo · próximas 4 semanas"
            sub="Participación estimada según las últimas 4 semanas de historia."
            delay={330}
            detailsLabel="Ver tabla del mix por tipo"
          >
            <BarList
              items={demanda.tipos4.map((t) => ({
                label: t.label,
                value: t.unidades,
                sub: `${fmtPct(t.pct, 0)} de las unidades pronosticadas`,
                color: t.color,
              }))}
              format={fmtUnidades}
              emptyText="Sin unidades para estimar el mix."
            />
            <p class="panel-foot">Sobre ~{fmtInt(demanda.totalTipos4)} unidades estimadas para las próximas 4 semanas.</p>

            {#snippet details()}
              <div class="data-block">
                <h4>Mix por tipo · próximas 4 semanas</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Tipo</th>
                        <th class="num">Unidades est.</th>
                        <th class="num">% del mix</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each demanda.tipos4 as t (t.key)}
                        <tr>
                          <td><span class="table-tag"><i style:background={t.color}></i>{t.label}</span></td>
                          <td class="num">{fmtInt(t.unidades)}</td>
                          <td class="num">{fmtPct(t.pct, 1)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="3" class="muted">Sin unidades para estimar el mix.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
                <p class="table-note">Estimado sobre ~{fmtInt(demanda.totalTipos4)} unidades para las próximas 4 semanas.</p>
              </div>
            {/snippet}
          </SectionPanel>
        </div>
      {:else if tab === 'ciclo' && ciclo}
        <HeroPanel eyebrow="Ciclo de compra" {periodLabel}>
          <p class="hero-kicker">Cada cuánto te compra un cliente típico</p>
          <div class="hero-number">
            {#if ciclo.intervaloMediana != null}
              <AnimatedNumber value={ciclo.intervaloMediana} format={fmtDiasHero} delay={40} />
            {:else}
              —
            {/if}
          </div>
          <div class="hero-context">
            {#if ciclo.intervaloMediana != null}
              <TrendPill delta={ciclo.deltaMedianaDias} unit="dias" goodWhen="neutral" size="md" />
            {/if}
            <span>
              {#if ciclo.intervalosN > 0}
                mediana de {fmtInt(ciclo.intervalosN)} intervalos cerrados en el período
              {:else}
                sin intervalos cerrados en este rango
              {/if}
            </span>
          </div>
          <p class="hero-note">
            {#if ciclo.sinDatos}
              No hay clientes con compras confirmadas en este rango.
            {:else}
              {fmtInt(ciclo.clientesConCiclo)} de {fmtInt(ciclo.activos)} clientes activos tienen ciclo definido · promedio {fmtDays(ciclo.intervaloPromedio)} · 90% de los ciclos entre {fmtDias0(ciclo.p10 ?? 0)} y {fmtDias0(ciclo.p90 ?? 0)}.
            {/if}
          </p>
          {#snippet viz()}
            <div class="hero-donut">
              <DonutRing
                segments={donutCiclo}
                size={150}
                thickness={17}
                centerValue={fmtInt(ciclo.activos)}
                centerLabel="clientes activos"
                ariaLabel="Clientes por estado de ciclo"
              />
              <ul class="mini-legend">
                {#each donutCiclo as s (s.label)}
                  <li>
                    <span class="legend-dot" style:--dot={s.color}></span>
                    <span class="legend-label">{s.label}</span>
                    <span class="legend-val">{fmtInt(s.value)} · {fmtPct(pctCiclo(s.value), 0)}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/snippet}
        </HeroPanel>

        <div class="stats-cards">
          <StatCard
            label="Intervalos ≤ 30 días"
            value={ciclo.pctLe30}
            format={fmtPct1}
            sub="{fmtInt(ciclo.intervalosN)} intervalos cerrados en el período"
            accent="var(--st-blue)"
            delay={40}
          />
          <StatCard
            label="Rango típico (p10–p90)"
            text={ciclo.p10 != null && ciclo.p90 != null ? `${Math.round(ciclo.p10)}–${Math.round(ciclo.p90)} d` : '—'}
            sub="90% de los ciclos caen dentro de este rango"
            accent="var(--st-teal)"
            delay={90}
          />
          <StatCard
            label="Por vencer"
            value={ciclo.counts['por-vencer']}
            format={fmtInt}
            sub="{fmtMoney(ciclo.facturadoPorVencer)} facturados en el período"
            accent="var(--st-amber)"
            delay={140}
          />
          <StatCard
            label="Vencidos"
            value={ciclo.counts.vencido}
            format={fmtInt}
            sub="{fmtMoney(ciclo.facturadoVencido)} facturados en el período"
            accent="var(--st-red)"
            delay={190}
          />
        </div>

        <div class="grid-2">
          <SectionPanel
            title="Duración de los ciclos"
            sub={ciclo.intervalosN > 0
              ? 'Intervalos entre compras consecutivas cerrados en el período.'
              : 'Sin intervalos cerrados en el período.'}
            delay={220}
            detailsLabel="Ver intervalos por rango"
          >
            {#if ciclo.intervalosN === 0}
              {@render emptyState('Sin intervalos cerrados en este rango. Probá un período más amplio.')}
            {:else}
              <BarList
                items={ciclo.buckets.map((b) => ({
                  label: b.label,
                  value: b.n,
                  sub: `${fmtPct(b.pct, 1)} de los intervalos`,
                  color: b.color,
                }))}
                format={fmtInt}
              />
              <p class="panel-foot">
                Mediana {fmtDays(ciclo.intervaloMediana, 0)} · promedio {fmtDays(ciclo.intervaloPromedio)} · p10–p90: {fmtDias0(ciclo.p10 ?? 0)}–{fmtDias0(ciclo.p90 ?? 0)}.
              </p>
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Intervalos por rango</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Rango</th>
                        <th class="num">Intervalos</th>
                        <th class="num">% del total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each ciclo.buckets as b (b.label)}
                        <tr>
                          <td><span class="table-tag"><i style:background={b.color}></i>{b.label}</span></td>
                          <td class="num">{fmtInt(b.n)}</td>
                          <td class="num">{fmtPct(b.pct, 1)}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
                <p class="table-note">
                  Mediana {fmtDays(ciclo.intervaloMediana, 0)} · promedio {fmtDays(ciclo.intervaloPromedio)} · p10 {fmtDias0(ciclo.p10 ?? 0)} · p90 {fmtDias0(ciclo.p90 ?? 0)} · {fmtInt(ciclo.intervalosN)} intervalos.
                </p>
              </div>
            {/snippet}
          </SectionPanel>

          <SectionPanel
            title="Clientes por estado"
            sub="Prioridad según cuánto pasó desde su última compra versus su ciclo típico."
            delay={280}
            detailsLabel="Ver tabla completa de clientes y ciclo"
          >
            <div class="filter-row">
              <label class="field search-field">
                <span class="sr-only">Buscar cliente</span>
                <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></svg>
                <input type="search" placeholder="Buscar cliente…" bind:value={cicloSearch} />
              </label>
            </div>
            <div class="chip-row" role="group" aria-label="Filtrar por estado">
              {#each ESTADOS as e (e.id)}
                <button
                  type="button"
                  class="chip"
                  class:active={cicloEstado === e.id}
                  aria-pressed={cicloEstado === e.id}
                  onclick={() => (cicloEstado = e.id)}
                >
                  {e.label} <span class="chip-count">{conteoEstado(e.id)}</span>
                </button>
              {/each}
            </div>

            {#if cicloClientesFiltrados.length === 0}
              {@render emptyState('Ningún cliente coincide con el filtro.')}
            {:else}
              <ul class="client-list">
                {#each cicloClientesFiltrados.slice(0, 6) as c (c.clienteId)}
                  <li class="client-row">
                    <div class="client-line">
                      <span class="client-name" title={c.cliente}>{c.cliente}</span>
                      <span class="estado-pill" style:--estado={ESTADO_HEX[c.estado]}>{ESTADO_LABEL[c.estado]}</span>
                    </div>
                    <div class="client-track" aria-hidden="true">
                      <span
                        class="client-fill"
                        style:width="{progresoCiclo(c)}%"
                        style:--estado={ESTADO_HEX[c.estado]}
                      ></span>
                    </div>
                    <div class="client-sub">
                      {#if c.ciclo != null}
                        Compra cada {fmtDays(c.ciclo, 0)} · hace {fmtInt(c.diasDesde)} d · {fmtInt(c.compras)} {c.compras === 1 ? 'compra' : 'compras'} en el período · {fmtMoney(c.facturado)}
                      {:else}
                        {fmtInt(c.compras)} {c.compras === 1 ? 'compra' : 'compras'} en el período · sin ciclo definido · {fmtMoney(c.facturado)}
                      {/if}
                    </div>
                  </li>
                {/each}
              </ul>
              {#if cicloClientesFiltrados.length > 6}
                <p class="panel-foot">Mostrando 6 de {cicloClientesFiltrados.length} clientes filtrados · el + muestra la tabla completa.</p>
              {/if}
            {/if}

            {#snippet details()}
              <div class="data-block">
                <h4>Clientes y ciclo de compra ({cicloClientesFiltrados.length})</h4>
                <div class="table-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th class="num">Compras</th>
                        <th class="num">Ciclo típico</th>
                        <th class="num">Última compra</th>
                        <th class="num">Días desde</th>
                        <th>Estado</th>
                        <th class="num">Facturado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each cicloClientesFiltrados as c (c.clienteId)}
                        <tr>
                          <td>{c.cliente}</td>
                          <td class="num">{fmtInt(c.compras)}</td>
                          <td class="num">{c.ciclo != null ? fmtDays(c.ciclo, 0) : '—'}</td>
                          <td class="num">{fmtDateNumeric(c.ultima)}</td>
                          <td class="num">{fmtInt(c.diasDesde)}</td>
                          <td><span class="table-tag"><i style:background={ESTADO_HEX[c.estado]}></i>{ESTADO_LABEL[c.estado]}</span></td>
                          <td class="num">{fmtMoney(c.facturado)}</td>
                        </tr>
                      {:else}
                        <tr><td colspan="7" class="muted">Ningún cliente coincide con el filtro.</td></tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </div>
            {/snippet}
          </SectionPanel>
        </div>
      {/if}
    </div>
  {/key}
</div>
