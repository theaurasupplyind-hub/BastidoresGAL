<script lang="ts">
  interface Props {
    values: number[];
    color?: string;
    variant?: 'line' | 'bars';
    width?: number;
    height?: number;
    fill?: boolean;
    showEndDot?: boolean;
    ariaLabel?: string;
  }

  let {
    values,
    color = 'var(--accent)',
    variant = 'line',
    width = 240,
    height = 64,
    fill = true,
    showEndDot = false,
    ariaLabel = 'Tendencia',
  }: Props = $props();

  const uid = $props.id();
  let measured = $state(0);
  let w = $derived(measured > 0 ? measured : width);

  let pts = $derived.by(() => {
    const vals = values.length ? values : [0, 0];
    const n = vals.length;
    const padX = 3;
    const padY = 7;
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (max === min) {
      max = min + 1;
      min = min - 1;
    }
    return vals.map((v, i) => ({
      x: padX + (n === 1 ? (w - padX * 2) / 2 : (i * (w - padX * 2)) / (n - 1)),
      y: padY + (1 - (v - min) / (max - min)) * (height - padY * 2),
      v,
    }));
  });

  let linePath = $derived.by(() => {
    const p = pts;
    if (!p.length) return '';
    if (p.length === 1) return `M ${p[0].x} ${p[0].y}`;
    let d = `M ${p[0].x.toFixed(2)} ${p[0].y.toFixed(2)}`;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1];
      const b = p[i];
      const cx = (a.x + b.x) / 2;
      d += ` C ${cx.toFixed(2)} ${a.y.toFixed(2)}, ${cx.toFixed(2)} ${b.y.toFixed(2)}, ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
    }
    return d;
  });

  let areaPath = $derived.by(() => {
    if (!pts.length) return '';
    const p = pts;
    const base = height - 2;
    return `${linePath} L ${p[p.length - 1].x.toFixed(2)} ${base} L ${p[0].x.toFixed(2)} ${base} Z`;
  });

  let last = $derived(pts[pts.length - 1]);
  let key = $derived(values.join('|'));

  let bars = $derived.by(() => {
    const vals = values.length ? values : [];
    const n = vals.length || 1;
    const max = Math.max(...vals, 0) || 1;
    const gap = n > 24 ? 1 : 3;
    const usable = w - 4;
    const bw = Math.max(1.5, (usable - gap * (n - 1)) / n);
    return vals.map((v, i) => {
      const h = Math.max(1.5, (v / max) * (height - 6));
      return { x: 2 + i * (bw + gap), y: height - h, w: bw, h };
    });
  });
</script>

<div class="spark-wrap" bind:clientWidth={measured}>
  <svg
    class="spark"
    viewBox="0 0 {w} {height}"
    role="img"
    aria-label={ariaLabel}
    style="height: {height}px"
  >
  {#key key}
    {#if variant === 'bars'}
      {#each bars as b, i (i)}
        <rect
          class="bar"
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          rx={Math.min(3, b.w / 2)}
          fill={color}
          style="animation-delay: {Math.min(i * 16, 320)}ms"
        />
      {/each}
    {:else}
      <defs>
        <linearGradient id="sg-{uid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color={color} stop-opacity="0.26" />
          <stop offset="100%" stop-color={color} stop-opacity="0" />
        </linearGradient>
      </defs>
      {#if fill}
        <path class="area" d={areaPath} fill="url(#sg-{uid})" />
      {/if}
      <path
        class="line"
        d={linePath}
        fill="none"
        stroke={color}
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        pathLength="1"
        vector-effect="non-scaling-stroke"
      />
      {#if showEndDot && last}
        <circle class="dot" cx={last.x} cy={last.y} r="3.4" fill={color} stroke="var(--bg-card)" stroke-width="1.6" />
      {/if}
    {/if}
  {/key}
  </svg>
</div>

<style>
  .spark-wrap {
    width: 100%;
    min-width: 0;
  }
  .spark {
    display: block;
    width: 100%;
    overflow: visible;
  }
  .line {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    animation: draw 0.85s var(--ease-out) forwards;
  }
  .area {
    animation: fade-in 0.6s var(--ease-out) both;
  }
  .dot {
    animation: pop 0.4s var(--ease-out) 0.45s both;
    transform-box: fill-box;
    transform-origin: center;
  }
  .bar {
    transform-box: fill-box;
    transform-origin: bottom;
    animation: grow-y 0.55s var(--ease-out) both;
  }
  @keyframes draw {
    to {
      stroke-dashoffset: 0;
    }
  }
  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes pop {
    from {
      transform: scale(0);
      opacity: 0;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }
  @keyframes grow-y {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }
  :global(html[data-reduce]) .line,
  :global(html[data-reduce]) .bar,
  :global(html[data-reduce]) .dot,
  :global(html[data-reduce]) .area {
    animation: none;
    stroke-dashoffset: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .line,
    .bar,
    .dot,
    .area {
      animation: none;
      stroke-dashoffset: 0;
    }
  }
</style>
