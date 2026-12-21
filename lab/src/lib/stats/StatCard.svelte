<script lang="ts">
  import type { Snippet } from 'svelte';
  import AnimatedNumber from './AnimatedNumber.svelte';
  import TrendPill from './TrendPill.svelte';

  interface Props {
    label: string;
    value?: number;
    format?: (n: number) => string;
    text?: string;
    sub?: string;
    delta?: number | null;
    deltaGood?: 'up' | 'down' | 'neutral';
    deltaUnit?: 'pct' | 'dias' | 'pp';
    accent?: string;
    delay?: number;
    viz?: Snippet;
  }

  let {
    label,
    value = 0,
    format = (n: number) => Math.round(n).toLocaleString('es-AR'),
    text,
    sub,
    delta,
    deltaGood = 'up',
    deltaUnit = 'pct',
    accent = 'var(--accent)',
    delay = 0,
    viz,
  }: Props = $props();
</script>

<article class="stat-card" style:--enter-delay="{delay}ms" style:--card-accent={accent}>
  <div class="stat-top">
    <span class="stat-label">{label}</span>
    {#if delta !== undefined}
      <TrendPill {delta} goodWhen={deltaGood} unit={deltaUnit} />
    {/if}
  </div>

  <div class="stat-value" class:is-text={text != null}>
    {#if text != null}
      {text}
    {:else}
      <AnimatedNumber {value} {format} delay={delay + 40} />
    {/if}
  </div>

  {#if sub}
    <p class="stat-sub">{sub}</p>
  {/if}

  {#if viz}
    <div class="stat-viz">{@render viz()}</div>
  {/if}
</article>

<style>
  .stat-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 1rem 1.1rem 1.05rem;
    border: 1px solid var(--border-light);
    border-radius: 14px;
    background: var(--bg-card);
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    animation: card-in 0.42s var(--ease-out) both;
    animation-delay: var(--enter-delay, 0ms);
    transition: border-color 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out);
  }
  .stat-card:hover {
    border-color: color-mix(in srgb, var(--card-accent) 32%, var(--border-light));
    box-shadow: 0 6px 18px -10px rgba(15, 23, 42, 0.22);
  }
  .stat-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    min-height: 1.5rem;
  }
  .stat-label {
    min-width: 0;
    font-size: 0.86rem;
    font-weight: 600;
    color: var(--text-secondary);
    line-height: 1.25;
  }
  .stat-value {
    margin-top: 0.55rem;
    font-size: clamp(1.7rem, 2.6vw, 2.2rem);
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.08;
    color: var(--text-primary);
    white-space: nowrap;
  }
  .stat-value.is-text {
    font-size: clamp(1.35rem, 2vw, 1.8rem);
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.15;
  }
  .stat-sub {
    margin-top: 0.35rem;
    font-size: 0.82rem;
    line-height: 1.35;
    color: var(--text-muted);
  }
  .stat-viz {
    margin-top: 0.7rem;
  }
  @keyframes card-in {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  :global(html[data-reduce]) .stat-card {
    animation: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .stat-card {
      animation: none;
    }
  }
</style>
