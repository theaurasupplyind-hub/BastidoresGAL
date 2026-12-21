<script lang="ts">
  export interface BarItem {
    label: string;
    value: number;
    sub?: string;
    color?: string;
    title?: string;
  }

  interface Props {
    items: BarItem[];
    format: (n: number) => string;
    limit?: number;
    max?: number;
    emptyText?: string;
  }

  let { items, format, limit, max, emptyText = 'Sin datos para mostrar' }: Props = $props();

  let shown = $derived(limit != null ? items.slice(0, limit) : items);
  let maxVal = $derived(max ?? Math.max(...items.map((i) => i.value), 0) ?? 1);
  let denom = $derived(maxVal > 0 ? maxVal : 1);
</script>

{#if shown.length === 0}
  <p class="empty">{emptyText}</p>
{:else}
  <ol class="bar-list">
    {#each shown as it, i (it.label)}
      {@const w = Math.max(it.value > 0 ? 2 : 0, (it.value / denom) * 100)}
      <li class="bar-row" style:--i={i} style:--bar-color={it.color ?? 'var(--accent)'}>
        <span class="bar-rank" aria-hidden="true">{i + 1}</span>
        <div class="bar-main">
          <div class="bar-line">
            <span class="bar-label" title={it.title ?? it.label}>{it.label}</span>
            <span class="bar-value">{format(it.value)}</span>
          </div>
          <div class="bar-track">
            <span class="bar-fill" style:width="{w}%"></span>
          </div>
          {#if it.sub}
            <span class="bar-sub">{it.sub}</span>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
{/if}

<style>
  .bar-list {
    display: flex;
    flex-direction: column;
    gap: 0.72rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bar-row {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
  }
  .bar-rank {
    flex-shrink: 0;
    width: 1.35rem;
    height: 1.35rem;
    margin-top: 0.05rem;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--bg-subtle);
    color: var(--text-muted);
    font-size: 0.7rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .bar-row:first-child .bar-rank {
    background: color-mix(in srgb, var(--bar-color) 14%, var(--bg-card));
    color: var(--bar-color);
  }
  .bar-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.22rem;
  }
  .bar-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .bar-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.88rem;
    font-weight: 600;
    color: var(--text-primary);
  }
  .bar-value {
    flex-shrink: 0;
    font-size: 0.88rem;
    font-weight: 700;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }
  .bar-track {
    height: 0.46rem;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }
  .bar-fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--bar-color);
    transform-origin: left center;
    transition: width 0.55s var(--ease-out);
    animation: bar-grow 0.55s var(--ease-out) both;
    animation-delay: calc(var(--i) * 45ms);
  }
  .bar-sub {
    font-size: 0.76rem;
    color: var(--text-muted);
    line-height: 1.3;
  }
  .empty {
    padding: 0.7rem 0;
    font-size: 0.85rem;
    color: var(--text-muted);
    text-align: center;
  }
  @keyframes bar-grow {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }
  :global(html[data-reduce]) .bar-fill {
    animation: none;
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .bar-fill {
      animation: none;
      transition: none;
    }
  }
</style>
