<script lang="ts">
  import { canUseViewTransitions, sharedUpdate } from '../lib/shared'

  interface Item {
    id: number
    title: string
    sub: string
    from: string
    to: string
    glyph: string
  }

  const items: Item[] = [
    { id: 1, title: 'Dorado', sub: 'Moldura 4 cm', from: '#f6d365', to: '#fda085', glyph: '◈' },
    { id: 2, title: 'Negro mate', sub: 'Moldura 3 cm', from: '#485563', to: '#29323c', glyph: '◆' },
    { id: 3, title: 'Roble', sub: 'Madera natural', from: '#d7b98c', to: '#a47551', glyph: '▣' },
    { id: 4, title: 'Plateado', sub: 'Aluminio', from: '#d7dde8', to: '#a3b1c6', glyph: '◇' },
    { id: 5, title: 'Blanco', sub: 'Laca', from: '#fdfbfb', to: '#ebedee', glyph: '▢' },
    { id: 6, title: 'Verde', sub: 'Terciopelo', from: '#a8e063', to: '#56ab2f', glyph: '❖' },
  ]

  const supported = canUseViewTransitions()

  let selected = $state<number | null>(null)
  let useVT = $state(true)
  let lightboxEl = $state<HTMLDivElement | null>(null)

  let current = $derived(selected === null ? null : (items.find((item) => item.id === selected) ?? null))

  async function open(id: number, card: HTMLElement) {
    if (selected !== null) return

    const key = `card-${id}`
    const from = card.querySelector<HTMLElement>('[data-shared-item]')

    await sharedUpdate({
      key,
      from,
      enabled: useVT,
      update: () => {
        selected = id
      },
      to: () => lightboxEl?.querySelector<HTMLElement>('[data-shared-item]') ?? null,
    })
  }

  async function close() {
    if (selected === null) return

    const id = selected
    const key = `card-${id}`
    const from = lightboxEl?.querySelector<HTMLElement>('[data-shared-item]') ?? null

    await sharedUpdate({
      key,
      from,
      enabled: useVT,
      update: () => {
        selected = null
      },
      to: () => document.querySelector<HTMLElement>(`.shared-grid [data-shared-item="${key}"]`),
    })
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && selected !== null) close()
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="scene">
  <div class="scene-head">
    <div>
      <h2>Shared element</h2>
      <p>
        La miniatura viaja al lightbox y vuelve. El <code>key</code> es el mismo en los dos estados;
        el estilo lo resuelve el navegador con <code>view-transition-name</code>.
      </p>
    </div>
    <div class="controls">
      <label class="switch">
        <input type="checkbox" bind:checked={useVT} disabled={!supported} />
        <span>Usar View Transitions</span>
      </label>
      <span class="status" class:ok={supported} class:bad={!supported}>
        {supported ? 'VT disponible' : 'VT no disponible'}
      </span>
    </div>
  </div>

  <div class="shared-grid">
    {#each items as item (item.id)}
      <button
        type="button"
        class="shared-card"
        onclick={(event) => open(item.id, event.currentTarget as HTMLElement)}
      >
        <div
          class="shared-thumb"
          data-shared-item={`card-${item.id}`}
          style:background={`linear-gradient(135deg, ${item.from}, ${item.to})`}
        >
          <span>{item.glyph}</span>
        </div>
        <div class="shared-meta">
          <strong>{item.title}</strong>
          <small>{item.sub}</small>
        </div>
      </button>
    {/each}
  </div>

  <p class="hint">
    Probá con el checkbox apagado para comparar contra el crossfade/fade actual. Con cámara lenta
    se ve el <em>morph</em> de tamaño y posición; el radio y el contenido se mezclan.
  </p>
</div>

{#if current}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_interactive_supports_focus -->
  <div
    class="shared-lightbox"
    class:vt={useVT && supported}
    bind:this={lightboxEl}
    role="dialog"
    aria-modal="true"
    aria-label={`Vista previa: ${current.title}`}
    tabindex="-1"
    onclick={close}
  >
    <div
      class="shared-full"
      data-shared-item={`card-${current.id}`}
      style:background={`linear-gradient(135deg, ${current.from}, ${current.to})`}
    >
      <span>{current.glyph}</span>
    </div>

    <div class="shared-caption">
      <strong>{current.title}</strong>
      <span>{current.sub}</span>
    </div>

    <button
      type="button"
      class="shared-close"
      onclick={(event) => {
        event.stopPropagation()
        close()
      }}
      aria-label="Cerrar"
    >
      ✕
    </button>
  </div>
{/if}

<style>
  .scene {
    display: flex;
    flex-direction: column;
    gap: 1.14rem;
  }

  .scene-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .scene-head h2 {
    font-size: 1.14rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .scene-head p {
    margin-top: 0.21rem;
    max-width: 46rem;
    font-size: 0.82rem;
    color: var(--text-muted);
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 0.72rem;
  }

  .switch {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    font-size: 0.82rem;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .status {
    padding: 0.14rem 0.43rem;
    border-radius: 0.29rem;
    font-family: var(--font-mono);
    font-size: 0.68rem;
  }

  .status.ok {
    background: color-mix(in srgb, var(--success) 12%, var(--bg-card));
    color: var(--success);
  }

  .status.bad {
    background: color-mix(in srgb, var(--danger) 12%, var(--bg-card));
    color: var(--danger);
  }

  .shared-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
    gap: 0.86rem;
  }

  .shared-card {
    display: flex;
    flex-direction: column;
    gap: 0.57rem;
    padding: 0.57rem;
    border: 1px solid var(--border-light);
    border-radius: 1rem;
    background: var(--bg-card);
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    box-shadow: var(--shadow-sm);
    transition:
      border-color 0.15s,
      box-shadow 0.15s,
      transform 90ms var(--ease-out);
  }

  .shared-card:hover {
    border-color: var(--border);
    box-shadow: var(--shadow-md);
  }

  .shared-card:active {
    transform: scale(var(--press-scale));
  }

  .shared-thumb {
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    border-radius: 0.72rem;
    color: rgba(255, 255, 255, 0.9);
    font-size: 2.6rem;
    text-shadow: 0 2px 12px rgba(0, 0, 0, 0.18);
  }

  .shared-meta {
    display: flex;
    flex-direction: column;
    padding: 0 0.22rem 0.14rem;
  }

  .shared-meta strong {
    font-size: 0.86rem;
    font-weight: 600;
  }

  .shared-meta small {
    font-size: 0.74rem;
    color: var(--text-muted);
  }

  .hint {
    font-size: 0.79rem;
    color: var(--text-muted);
  }

  /* ─── Lightbox ─── */
  .shared-lightbox {
    position: fixed;
    inset: 0;
    z-index: 1400;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    padding: 3rem;
    background: color-mix(in srgb, #000 74%, transparent);
    animation: lightbox-in calc(var(--motion-base) * var(--lab-scale)) var(--ease-out) both;
  }

  .shared-lightbox.vt {
    animation: none;
  }

  .shared-full {
    display: grid;
    place-items: center;
    width: min(58vw, 44rem);
    height: min(54vh, 26rem);
    overflow: hidden;
    border-radius: 1.14rem;
    color: rgba(255, 255, 255, 0.92);
    font-size: 8rem;
    text-shadow: 0 6px 30px rgba(0, 0, 0, 0.22);
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.35);
    animation: full-in calc(var(--motion-slow) * var(--lab-scale)) var(--ease-out) both;
  }

  .shared-lightbox.vt .shared-full {
    animation: none;
  }

  .shared-caption {
    display: flex;
    flex-direction: column;
    align-items: center;
    color: #fff;
    text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4);
  }

  .shared-caption strong {
    font-size: 1.14rem;
    font-weight: 600;
  }

  .shared-caption span {
    font-size: 0.86rem;
    opacity: 0.7;
  }

  .shared-close {
    position: absolute;
    top: 1.14rem;
    right: 1.14rem;
    display: grid;
    place-items: center;
    width: 2.29rem;
    height: 2.29rem;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
    font-size: 1rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      transform 90ms var(--ease-out);
  }

  .shared-close:hover {
    background: rgba(255, 255, 255, 0.22);
  }

  .shared-close:active {
    transform: scale(var(--press-scale));
  }

  @keyframes lightbox-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes full-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
