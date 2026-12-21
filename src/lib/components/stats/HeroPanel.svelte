<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    eyebrow: string;
    periodLabel: string;
    children: Snippet;
    viz?: Snippet;
  }

  let { eyebrow, periodLabel, children, viz }: Props = $props();
</script>

<section class="hero">
  <div class="hero-copy">
    <div class="hero-meta">
      <span class="hero-eyebrow">{eyebrow}</span>
      <span class="hero-sep" aria-hidden="true">·</span>
      <span class="hero-period">{periodLabel}</span>
    </div>
    {@render children()}
  </div>
  {#if viz}
    <div class="hero-viz">{@render viz()}</div>
  {/if}
</section>

<style>
  .hero {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
    align-items: center;
    gap: 1.25rem 2rem;
    padding: 0.25rem 0.1rem 0.2rem;
    background: transparent;
    animation: hero-in 0.45s var(--ease-out) both;
  }
  .hero-copy {
    position: relative;
    z-index: 1;
    min-width: 0;
  }
  .hero-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-muted);
  }
  .hero-eyebrow {
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--accent);
  }
  .hero-sep {
    opacity: 0.6;
  }
  .hero-viz {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: stretch;
    width: 100%;
    min-width: 0;
  }
  @keyframes hero-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  :global(html[data-reduce]) .hero {
    animation: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .hero {
      animation: none;
    }
  }
  @media (max-width: 820px) {
    .hero {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.1rem;
    }
    .hero-viz {
      justify-content: flex-start;
    }
  }
</style>
