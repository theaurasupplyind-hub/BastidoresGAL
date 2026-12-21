<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';

  export interface DonutSegment {
    label: string;
    value: number;
    color: string;
  }

  interface Props {
    segments: DonutSegment[];
    size?: number;
    thickness?: number;
    centerValue?: string;
    centerLabel?: string;
    center?: Snippet;
    ariaLabel?: string;
  }

  let {
    segments,
    size = 156,
    thickness = 18,
    centerValue,
    centerLabel,
    center,
    ariaLabel = 'Distribución',
  }: Props = $props();

  let ready = $state(false);
  onMount(() => {
    const id = requestAnimationFrame(() => {
      ready = true;
    });
    return () => cancelAnimationFrame(id);
  });

  let total = $derived(segments.reduce((s, x) => s + Math.max(0, x.value), 0));
  let radius = $derived((size - thickness) / 2);
  let circ = $derived(2 * Math.PI * radius);

  let arcs = $derived.by(() => {
    let offset = 0;
    const valid = segments.filter((s) => s.value > 0);
    return segments.map((s, i) => {
      const frac = total > 0 ? Math.max(0, s.value) / total : 0;
      const full = frac * circ;
      const gap = valid.length > 1 ? Math.min(5, full * 0.18) : 0;
      const len = Math.max(0, full - gap);
      const arc = { ...s, i, dash: len, offset, frac };
      offset += full;
      return arc;
    });
  });
</script>

<div
  class="donut"
  style:width="{size}px"
  style:height="{size}px"
  role="img"
  aria-label="{ariaLabel}: {segments.map((s) => `${s.label} ${total > 0 ? Math.round((s.value / total) * 100) : 0}%`).join(', ')}"
>
  <svg viewBox="0 0 {size} {size}" width={size} height={size} aria-hidden="true">
    <circle
      cx={size / 2}
      cy={size / 2}
      r={radius}
      fill="none"
      stroke="var(--bg-subtle)"
      stroke-width={thickness}
    />
    <g transform="rotate(-90 {size / 2} {size / 2})">
      {#each arcs as arc (arc.label)}
        <circle
          class="arc"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={arc.color}
          stroke-width={thickness}
          stroke-dasharray="{ready ? arc.dash : 0} {circ}"
          stroke-dashoffset={-arc.offset}
        >
          <title>{arc.label}: {arc.i >= 0 ? Math.round(arc.frac * 100) : 0}%</title>
        </circle>
      {/each}
    </g>
  </svg>
  <div class="donut-center">
    {#if center}
      {@render center()}
    {:else if centerValue}
      <span class="donut-value">{centerValue}</span>
      {#if centerLabel}<span class="donut-label">{centerLabel}</span>{/if}
    {/if}
  </div>
</div>

<style>
  .donut {
    position: relative;
    flex-shrink: 0;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .arc {
    transition:
      stroke-dasharray 0.65s var(--ease-out),
      stroke-dashoffset 0.65s var(--ease-out);
  }
  .donut-center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 18%;
    pointer-events: none;
  }
  .donut-value {
    font-size: 1.65rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.05;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }
  .donut-label {
    margin-top: 0.15rem;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-muted);
    line-height: 1.2;
  }
  :global(html[data-reduce]) .arc {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .arc {
      transition: none;
    }
  }
</style>
