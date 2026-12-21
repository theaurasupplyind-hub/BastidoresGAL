<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    Chart,
    BarController,
    BarElement,
    CategoryScale,
    LinearScale,
    Tooltip,
  } from 'chart.js';
  import { CHART_FONT, chartTheme, reducedMotion, tooltipStyle } from './chartTheme';
  import { fmtInt, fmtMoneyCompact } from './format';

  Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

  interface Props {
    labels: string[];
    values: number[];
    height?: number;
    color?: string;
    colors?: string[];
    formatValue?: (n: number, label: string) => string;
    formatTick?: (n: number) => string;
    ariaLabel?: string;
  }

  let {
    labels,
    values,
    height = 260,
    color,
    colors,
    formatValue = (n) => fmtInt(n),
    formatTick = (n) => fmtMoneyCompact(n),
    ariaLabel = 'Gráfico de barras',
  }: Props = $props();

  let canvas: HTMLCanvasElement | undefined = $state();
  let themeTick = $state(0);
  let chart: Chart | null = null;
  let lastKey = '';
  let lastTheme = -1;
  let observer: MutationObserver | null = null;

  function resolveColor(c: string | undefined, el: Element): string {
    if (!c) return chartTheme().accent;
    const trimmed = c.trim();
    const m = /^var\((--[\w-]+)\)$/.exec(trimmed);
    if (m) {
      const v = getComputedStyle(el).getPropertyValue(m[1]).trim();
      if (v) return v;
      return chartTheme().accent;
    }
    return trimmed;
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
          callbacks: {
            title: (items: any[]) => items[0]?.label ?? '',
            label: (ctx: any) => ` ${formatValue(Number(ctx.raw), String(ctx.label))}`,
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
            callback: (v: any) => formatTick(Number(v)),
          },
        },
      },
      elements: { bar: { borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 }, borderSkipped: 'bottom' as const } },
      datasets: { bar: { maxBarThickness: 34, categoryPercentage: 0.72, barPercentage: 0.86 } },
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
    const vs = values;
    const cs = colors;
    const tt = themeTick;
    if (!el) return;

    const t = chartTheme();
    const accent = resolveColor(color, el);
    const palette = cs?.length ? cs.map((c) => resolveColor(c, el)) : null;
    const fill = palette ?? accent;
    const key = ls.join('|') + '::' + vs.join(',') + '::' + (cs?.join('|') ?? '');
    const animate = !reducedMotion();

    if (!chart) {
      chart = new Chart(el, {
        type: 'bar',
        data: {
          labels: ls,
          datasets: [
            {
              label: 'Valor',
              data: vs,
              backgroundColor: fill as any,
              hoverBackgroundColor: fill as any,
              borderRadius: { topLeft: 6, topRight: 6, bottomLeft: 0, bottomRight: 0 },
              borderSkipped: 'bottom',
              maxBarThickness: 34,
              categoryPercentage: 0.72,
              barPercentage: 0.86,
            },
          ],
        },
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
    (chart.data.datasets[0] as any).data = vs;
    (chart.data.datasets[0] as any).backgroundColor = fill as any;
    (chart.data.datasets[0] as any).hoverBackgroundColor = fill as any;
    (chart as any).options = buildOptions(animate && !themeChanged ? true : animate && dataChanged);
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
