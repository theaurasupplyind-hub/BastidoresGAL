<script lang="ts">
  interface WeekItem {
    label: string;
    unidades: number;
    accion: 'mas' | 'normal' | 'menos';
  }

  interface Props {
    weeks: WeekItem[];
    max?: number;
    ariaLabel?: string;
  }

  let { weeks, max, ariaLabel = 'Plan de producción semanal' }: Props = $props();

  let maxVal = $derived(max ?? Math.max(...weeks.map((w) => w.unidades), 0));
  let denom = $derived(maxVal > 0 ? maxVal : 1);

  const ETIQUETA: Record<WeekItem['accion'], string> = {
    mas: 'Producir más',
    normal: 'Ritmo normal',
    menos: 'No conviene producir de más',
  };
</script>

<div class="week-strip" role="img" aria-label={ariaLabel}>
  {#each weeks as w, i (w.label)}
    <div
      class="ws-col"
      title={`Semana del ${w.label}: ${Math.round(w.unidades).toLocaleString('es-AR')} u. · ${ETIQUETA[w.accion]}`}
    >
      <span
        class="ws-bar {w.accion}"
        style:height="{Math.max(8, (w.unidades / denom) * 100)}%"
        style:animation-delay="{i * 28}ms"
      ></span>
    </div>
  {/each}
</div>

<style>
  .week-strip {
    display: flex;
    align-items: flex-end;
    gap: 4px;
    height: 66px;
    width: 100%;
  }
  .ws-col {
    flex: 1;
    height: 100%;
    min-width: 0;
    display: flex;
    align-items: flex-end;
  }
  .ws-bar {
    display: block;
    width: 100%;
    border-radius: 4px 4px 2px 2px;
    transform-origin: bottom center;
    animation: ws-grow 0.5s var(--ease-out) both;
    transition: height 0.45s var(--ease-out);
  }
  .ws-bar.mas {
    background: var(--st-green, #16a34a);
  }
  .ws-bar.normal {
    background: color-mix(in srgb, var(--accent) 42%, var(--bg-subtle));
  }
  .ws-bar.menos {
    background: var(--st-red, #dc2626);
  }
  @keyframes ws-grow {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }
  :global(html[data-reduce]) .ws-bar {
    animation: none;
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .ws-bar {
      animation: none;
      transition: none;
    }
  }
</style>
