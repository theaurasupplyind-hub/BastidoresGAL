<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    sub?: string;
    hint?: string;
    delay?: number;
    tools?: Snippet;
    children: Snippet;
    details?: Snippet;
    detailsLabel?: string;
  }

  const uid = $props.id();
  let {
    title,
    sub,
    hint,
    delay = 0,
    tools,
    children,
    details,
    detailsLabel = `Ver datos exactos de ${title}`,
  }: Props = $props();

  let open = $state(false);
</script>

<section class="panel-card" style:--enter-delay="{delay}ms">
  <div class="panel-body-wrap">
    <header class="panel-head">
      <div class="panel-title-row">
        <h3>{title}</h3>
        {#if sub}
          <p class="panel-sub">{sub}</p>
        {/if}
        {#if hint}
          <p class="panel-hint">{hint}</p>
        {/if}
      </div>

      <div class="panel-actions">
        {@render tools?.()}
        {#if details}
          <button
            type="button"
            class="data-toggle"
            class:open
            aria-expanded={open}
            aria-controls="data-{uid}"
            aria-label={open ? `Ocultar detalle de ${title}` : detailsLabel}
            title={open ? 'Ocultar detalle' : 'Ver datos exactos'}
            onclick={() => (open = !open)}
          >
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M10 4.5v11M4.5 10h11" />
            </svg>
          </button>
        {/if}
      </div>
    </header>

    {@render children()}
  </div>

  {#if details}
    <div id="data-{uid}" class="inline-data" class:open>
      <div class="inline-clip" inert={!open}>
        <div class="inline-inner">
          {@render details()}
        </div>
      </div>
    </div>
  {/if}
</section>

<style>
  .panel-body-wrap {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    min-width: 0;
  }

  .panel-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.45rem 0.55rem;
    margin-left: auto;
  }

  .data-toggle {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid var(--border-light);
    border-radius: 9px;
    background: var(--bg-card);
    color: var(--text-muted);
    cursor: pointer;
    transition:
      border-color 0.15s var(--ease-out),
      color 0.15s var(--ease-out),
      background-color 0.15s var(--ease-out);
  }

  .data-toggle:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
    background: color-mix(in srgb, var(--accent) 6%, var(--bg-card));
    color: var(--accent);
  }

  .data-toggle.open {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-card));
    color: var(--accent);
  }

  .data-toggle svg {
    display: block;
    transition: transform 0.24s var(--ease-out);
  }

  .data-toggle.open svg {
    transform: rotate(45deg);
  }

  .inline-data {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows 0.3s var(--ease-out);
  }

  .inline-data.open {
    grid-template-rows: 1fr;
  }

  .inline-clip {
    min-height: 0;
    overflow: hidden;
  }

  .inline-inner {
    padding-top: 0.9rem;
    margin-top: 0.85rem;
    border-top: 1px solid var(--border-light);
  }

  :global(html[data-reduce]) .inline-data,
  :global(html[data-reduce]) .data-toggle svg {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .inline-data,
    .data-toggle svg {
      transition: none;
    }
  }
</style>
