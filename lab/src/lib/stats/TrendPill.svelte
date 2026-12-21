<script lang="ts">
  import { fmtDec, fmtSignedDays, fmtSignedPct } from './format';

  interface Props {
    delta: number | null | undefined;
    goodWhen?: 'up' | 'down' | 'neutral';
    unit?: 'pct' | 'dias' | 'pp';
    size?: 'sm' | 'md';
    emptyLabel?: string;
  }

  let { delta, goodWhen = 'up', unit = 'pct', size = 'sm', emptyLabel = '—' }: Props = $props();

  let info = $derived.by(() => {
    if (delta == null || !Number.isFinite(delta)) {
      return { tone: 'neutral' as const, dir: 0, text: emptyLabel, title: 'Sin comparación disponible' };
    }
    const zero = Math.abs(delta) < 0.05;
    const dir = zero ? 0 : delta > 0 ? 1 : -1;
    let tone: 'good' | 'bad' | 'neutral' = 'neutral';
    if (!zero && goodWhen !== 'neutral') {
      const bueno = goodWhen === 'up' ? delta > 0 : delta < 0;
      tone = bueno ? 'good' : 'bad';
    }
    let text: string;
    if (unit === 'dias') text = fmtSignedDays(delta);
    else if (unit === 'pp') {
      const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
      text = `${sign}${fmtDec(Math.abs(delta))} pp`;
    } else text = fmtSignedPct(delta);
    return { tone, dir, text, title: 'Comparado con el período anterior' };
  });
</script>

<span
  class="pill {info.tone} {size}"
  title={info.title}
  aria-label="{info.title}: {info.text}"
>
  {#if info.dir > 0}
    <svg viewBox="0 0 10 8" width="9" height="8" aria-hidden="true"><path d="M5 1l4 6H1z" fill="currentColor" /></svg>
  {:else if info.dir < 0}
    <svg viewBox="0 0 10 8" width="9" height="8" aria-hidden="true"><path d="M5 7L1 1h8z" fill="currentColor" /></svg>
  {:else}
    <span class="flat" aria-hidden="true">–</span>
  {/if}
  <span>{info.text}</span>
</span>

<style>
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.16rem 0.46rem;
    border-radius: 999px;
    font-size: 0.76rem;
    font-weight: 700;
    line-height: 1.3;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    border: 1px solid transparent;
  }
  .pill.md {
    font-size: 0.9rem;
    padding: 0.28rem 0.65rem;
    gap: 0.35rem;
  }
  .pill.good {
    color: var(--success);
    background: color-mix(in srgb, var(--success) 12%, var(--bg-card));
    border-color: color-mix(in srgb, var(--success) 28%, transparent);
  }
  .pill.bad {
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 10%, var(--bg-card));
    border-color: color-mix(in srgb, var(--danger) 28%, transparent);
  }
  .pill.neutral {
    color: var(--text-secondary);
    background: var(--bg-subtle);
    border-color: var(--border-light);
  }
  .flat {
    line-height: 1;
    font-weight: 700;
  }
  svg {
    display: block;
    flex-shrink: 0;
  }
</style>
