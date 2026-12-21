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
    Filler,
  } from 'chart.js';
  import { CHART_FONT, chartTheme, reducedMotion, tooltipStyle, withAlpha } from './chartTheme';
  import { fmtInt } from './format';

  Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Filler);

  interface Props {
    labels: string[];
    history: (number | null)[];
    forecast: (number | null)[];
    bandLow?: (number | null)[];
    bandHigh?: (number | null)[];
    height?: number;
    formatValue?: (n: number) => string;
    ariaLabel?: string;
  }

  let {
    labels,
    history,
    forecast,
    bandLow,
    bandHigh,
    height = 280,
    formatValue = (n) => `${fmtInt(n)} pedidos`,
    ariaLabel = 'Histórico y pronóstico',
  }: Props = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let themeTick = $state(0);
  let chart: Chart | null = null;
  let lastKey = '';
  let lastTheme = -1;
  let observer: MutationObserver | null = null;

  function buildOptions(animate: boolean) {
    const t = chartTheme();
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: animate ? { duration: 700, easing: 'easeOutQuart' as const } : false,
      interaction: { mode: 'index' as const, intersect: false },
      layout: { padding: { top: 6, right: 4 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(t),
          filter: (item: any) => item.parsed?.y != null && item.datasetIndex < 2,
          callbacks: {
            title: (items: any[]) => items[0]?.label ?? '',
            label: (ctx: any) => {
              const v = Number(ctx.parsed.y);
              return ctx.datasetIndex === 0 ? ` Real: ${formatValue(v)}` : ` Pronóstico: ${formatValue(v)}`;
            },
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
            maxTicksLimit: 8,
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
    const hist = history;
    const fc = forecast;
    const bLow = bandLow;
    const bHigh = bandHigh;
    const tt = themeTick;
    if (!el) return;

    const t = chartTheme();
    const key =
      ls.join('|') +
      '::' +
      hist.join(',') +
      '::' +
      fc.join(',') +
      '::' +
      (bLow ? bLow.join(',') : '') +
      '::' +
      (bHigh ? bHigh.join(',') : '');
    const animate = !reducedMotion();

    function datasets() {
      const base: any[] = [
        {
          label: 'Real',
          data: hist,
          borderColor: t.accent,
          backgroundColor: withAlpha(t.accent, 0.09),
          borderWidth: 2.4,
          fill: true,
          tension: 0.35,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: t.accent,
          pointHoverBorderColor: t.card,
          pointHoverBorderWidth: 2,
          spanGaps: false,
        },
        {
          label: 'Pronóstico',
          data: fc,
          borderColor: t.warning,
          backgroundColor: t.warning,
          borderWidth: 2.4,
          borderDash: [6, 4],
          fill: false,
          tension: 0.35,
          pointRadius: 2.5,
          pointBackgroundColor: t.warning,
          pointBorderColor: t.card,
          pointBorderWidth: 1,
          pointHoverRadius: 5,
          spanGaps: false,
        },
      ];
      if (bLow && bHigh) {
        base.push(
          {
            label: 'Banda baja',
            data: bLow,
            borderColor: 'transparent',
            backgroundColor: 'transparent',
            pointRadius: 0,
            pointHoverRadius: 0,
            fill: false,
            spanGaps: false,
          },
          {
            label: 'Banda alta',
            data: bHigh,
            borderColor: 'transparent',
            backgroundColor: withAlpha(t.warning, 0.14),
            pointRadius: 0,
            pointHoverRadius: 0,
            fill: '-1',
            spanGaps: false,
          },
        );
      }
      return base;
    }

    if (!chart) {
      chart = new Chart(el, {
        type: 'line',
        data: { labels: ls, datasets: datasets() as any },
        options: buildOptions(animate) as any,
      });
      lastKey = key;
      lastTheme = tt;
      return;
    }

    const dataChanged = key !== lastKey;
    const themeChanged = tt !== lastTheme;
    if (!dataChanged && !themeChanged) return;

    chart.data.labels = ls;
    chart.data.datasets = datasets() as any;
    (chart as any).options = buildOptions(animate && !themeChanged);
    chart.update(dataChanged && animate ? undefined : 'none');
    lastKey = key;
    lastTheme = tt;
  });
</script>

<div class="chart-box" style:height="{height}px" role="img" aria-label={ariaLabel}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
</div>

<style>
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
</style>
