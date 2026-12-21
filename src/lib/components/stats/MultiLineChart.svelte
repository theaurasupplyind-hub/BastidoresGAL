<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    Chart,
    LineController,
    LineElement,
    PointElement,
    LinearScale,
    CategoryScale,
    Tooltip,
  } from 'chart.js';
  import { CHART_FONT, chartTheme, reducedMotion, tooltipStyle } from './chartTheme';
  import { fmtInt } from './format';

  Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip);

  export interface MultiSeries {
    label: string;
    color: string;
    hist: number[];
    fc: number[];
  }

  interface Props {
    labels: string[];
    series: MultiSeries[];
    histCount: number;
    height?: number;
    formatValue?: (n: number) => string;
    ariaLabel?: string;
  }

  let {
    labels,
    series,
    histCount,
    height = 280,
    formatValue = (n: number) => `${fmtInt(n)} u.`,
    ariaLabel = 'Series históricas y pronóstico',
  }: Props = $props();

  let hidden = $state<Set<number>>(new Set());

  function toggle(i: number) {
    const next = new Set(hidden);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    hidden = next;
  }

  let canvas: HTMLCanvasElement | undefined = $state();
  let themeTick = $state(0);
  let chart: Chart | null = null;
  let lastKey = '';
  let lastHidden = '';
  let lastTheme = -1;
  let observer: MutationObserver | null = null;

  function buildDatasets(t: ReturnType<typeof chartTheme>) {
    const fcCount = Math.max(0, labels.length - histCount);
    const out: any[] = [];
    series.forEach((s, gi) => {
      const histData = [...s.hist, ...new Array(fcCount).fill(null)];
      const fcData = [
        ...new Array(Math.max(0, histCount - 1)).fill(null),
        ...(s.hist.length ? [s.hist[s.hist.length - 1]] : []),
        ...s.fc,
      ];
      out.push({
        label: s.label,
        data: histData,
        borderColor: s.color,
        backgroundColor: s.color,
        borderWidth: 1.8,
        tension: 0.32,
        fill: false,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBorderWidth: 1.5,
        pointHoverBorderColor: t.card,
        spanGaps: false,
        hidden: hidden.has(gi),
        _grupo: gi,
        _part: 'hist',
      });
      out.push({
        label: `${s.label} (proy.)`,
        data: fcData,
        borderColor: s.color,
        backgroundColor: s.color,
        borderWidth: 1.6,
        borderDash: [5, 4],
        tension: 0.32,
        fill: false,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBorderColor: t.card,
        spanGaps: false,
        hidden: hidden.has(gi),
        _grupo: gi,
        _part: 'fc',
      });
    });
    return out;
  }

  function buildOptions(animate: boolean) {
    const t = chartTheme();
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: animate ? { duration: 650, easing: 'easeOutQuart' as const } : false,
      interaction: { mode: 'index' as const, intersect: false },
      layout: { padding: { top: 6 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(t),
          displayColors: true,
          usePointStyle: true,
          boxWidth: 8,
          boxHeight: 8,
          boxPadding: 3,
          bodySpacing: 3,
          bodyFont: { family: CHART_FONT, size: 11, weight: 600 as const },
          filter: (item: any) => {
            if (item.parsed?.y == null) return false;
            if (item.dataset?._part === 'fc' && item.dataIndex === histCount - 1) return false;
            return true;
          },
          callbacks: {
            title: (items: any[]) => items[0]?.label ?? '',
            label: (ctx: any) => ` ${ctx.dataset.label}: ${formatValue(Number(ctx.parsed.y))}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: t.textSecondary,
            font: { family: CHART_FONT, size: 11, weight: 500 as const },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: labels.length > 24 ? 8 : 12,
            padding: 6,
          },
        },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: t.grid, drawTicks: false },
          ticks: {
            color: t.textMuted,
            font: { family: CHART_FONT, size: 11 },
            padding: 8,
            maxTicksLimit: 5,
            precision: 0,
            callback: (v: any) => fmtInt(Number(v)),
          },
        },
      },
    };
  }

  onMount(() => {
    observer = new MutationObserver(() => {
      themeTick += 1;
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-reduce'] });
  });

  onDestroy(() => {
    observer?.disconnect();
    chart?.destroy();
    chart = null;
  });

  $effect(() => {
    const el = canvas;
    const ls = labels;
    const ss = series;
    const hc = histCount;
    const tt = themeTick;
    const hiddenKey = [...hidden].sort((a, b) => a - b).join(',');
    if (!el) return;

    const t = chartTheme();
    const key =
      ls.join('|') +
      '::' +
      hc +
      '::' +
      ss.map((s) => `${s.label}:${s.hist.join(',')}:${s.fc.join(',')}`).join('||');
    const animate = !reducedMotion();

    if (!chart) {
      chart = new Chart(el, {
        type: 'line',
        data: { labels: ls, datasets: buildDatasets(t) },
        options: buildOptions(animate) as any,
      });
      lastKey = key;
      lastHidden = hiddenKey;
      lastTheme = tt;
      return;
    }

    const dataChanged = key !== lastKey;
    const themeChanged = tt !== lastTheme;
    const hiddenChanged = hiddenKey !== lastHidden;
    if (!dataChanged && !themeChanged && !hiddenChanged) return;

    if (dataChanged || themeChanged) {
      chart.data.labels = ls;
      chart.data.datasets = buildDatasets(t);
      (chart as any).options = buildOptions(animate && !themeChanged);
      chart.update(dataChanged && animate ? undefined : 'none');
    } else {
      chart.data.datasets.forEach((ds: any) => {
        if (typeof ds._grupo === 'number') ds.hidden = hidden.has(ds._grupo);
      });
      chart.update('none');
    }
    lastKey = key;
    lastHidden = hiddenKey;
    lastTheme = tt;
  });
</script>

<div class="multi-chart">
  <div
    class="chart-box"
    style:height="{height}px"
    role="img"
    aria-label="{ariaLabel}. {series.map((s) => s.label).join(', ')}"
  >
    <canvas bind:this={canvas} aria-hidden="true"></canvas>
  </div>

  <div class="series-legend" role="group" aria-label="Series del gráfico: clic para mostrar u ocultar">
    {#each series as s, i (s.label)}
      <button
        type="button"
        class="legend-btn"
        class:off={hidden.has(i)}
        aria-pressed={!hidden.has(i)}
        title="{hidden.has(i) ? 'Mostrar' : 'Ocultar'} {s.label}"
        onclick={() => toggle(i)}
      >
        <span class="swatch" style:background={s.color}></span>
        <span class="legend-name">{s.label}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .multi-chart {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    min-width: 0;
  }
  .chart-box {
    position: relative;
    width: 100%;
    min-width: 0;
  }
  canvas {
    display: block;
    width: 100% !important;
    height: 100% !important;
  }
  .series-legend {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr));
    gap: 0.28rem 0.7rem;
    padding-top: 0.15rem;
  }
  .legend-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.16rem 0.2rem;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.74rem;
    line-height: 1.3;
    text-align: left;
    cursor: pointer;
    transition:
      background-color 0.14s var(--ease-out),
      color 0.14s var(--ease-out),
      opacity 0.14s var(--ease-out);
  }
  .legend-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .legend-btn.off {
    opacity: 0.45;
  }
  .legend-btn.off .legend-name {
    text-decoration: line-through;
  }
  .swatch {
    flex-shrink: 0;
    width: 0.52rem;
    height: 0.52rem;
    border-radius: 50%;
  }
  .legend-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
