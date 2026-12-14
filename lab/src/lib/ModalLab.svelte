<script lang="ts">
  import { onDestroy, tick, untrack, type Snippet } from 'svelte'
  import { dur, tuning } from '../tuning.svelte.ts'

  interface Props {
    open: boolean
    title: string
    subtitle?: string
    size?: 'sm' | 'md' | 'lg'
    onclose: () => void
    children?: Snippet
    footer?: Snippet
    closeOnBackdrop?: boolean
    /** Morph tipo stepbro: vuela desde `origin` con scale + blur + radio. */
    morph?: boolean
    origin?: HTMLElement | null
  }

  let {
    open,
    title,
    subtitle = '',
    size = 'md',
    onclose,
    children,
    footer,
    closeOnBackdrop = true,
    morph = false,
    origin = null,
  }: Props = $props()

  // `visible` mantiene el DOM montado durante la salida; `closing` dispara
  // los keyframes de salida. Es el patrón que después se porta al Modal real.
  let visible = $state(false)
  let closing = $state(false)
  let cardEl = $state<HTMLDivElement | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  let anim: Animation | null = null
  let runId = 0

  function morphFrames(rect: DOMRect, dir: 'in' | 'out'): Keyframe[] {
    const target = origin?.isConnected ? origin.getBoundingClientRect() : null
    const sx = target ? Math.max(0.05, target.width / rect.width) : 0.5
    const sy = target ? Math.max(0.05, target.height / rect.height) : 0.5
    const dx = target ? target.left + target.width / 2 - (rect.left + rect.width / 2) : 0
    const dy = target ? target.top + target.height / 2 - (rect.top + rect.height / 2) : 12
    const collapsed: Keyframe = {
      transform: target
        ? `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
        : 'translateY(12px) scale(.6, .6)',
      opacity: 0,
      filter: `blur(${tuning.morphBlur}px)`,
      borderRadius: target ? '50%' : '999px',
    }
    const rest: Keyframe = {
      transform: 'translate(0, 0) scale(1, 1)',
      opacity: 1,
      filter: 'blur(0px)',
      borderRadius: '0.86rem',
    }
    return dir === 'in' ? [collapsed, rest] : [rest, collapsed]
  }

  async function playOpen() {
    if (!cardEl) return
    anim?.cancel()
    const ms = dur(tuning.morph)
    if (!ms) return
    const rect = cardEl.getBoundingClientRect()
    origin?.classList.add('morph-origin')
    anim = cardEl.animate(morphFrames(rect, 'in'), {
      duration: ms,
      easing: 'cubic-bezier(.2, .85, .2, 1)',
      fill: 'both',
    })
    try {
      await anim.finished
    } catch { }
    origin?.classList.remove('morph-origin')
  }

  async function playClose() {
    if (!cardEl) return
    anim?.cancel()
    const ms = dur(tuning.morph)
    if (!ms) return
    const rect = cardEl.getBoundingClientRect()
    anim = cardEl.animate(morphFrames(rect, 'out'), {
      duration: ms,
      easing: 'cubic-bezier(.4, 0, .7, 1)',
      fill: 'both',
    })
    try {
      await anim.finished
    } catch { }
    origin?.classList.remove('morph-origin')
  }

  $effect(() => {
    const id = ++runId
    if (open) {
      clearTimeout(timer)
      closing = false
      visible = true
      tick().then(() => {
        if (id !== runId || !cardEl) return
        cardEl.focus({ preventScroll: true })
        if (morph) untrack(() => { void playOpen() })
      })
    } else if (visible) {
      if (morph) {
        closing = true
        untrack(() => {
          void playClose().then(() => {
            if (id !== runId) return
            visible = false
            closing = false
          })
        })
      } else {
        closing = true
        clearTimeout(timer)
        const ms = untrack(() => dur(tuning.exit))
        timer = setTimeout(() => {
          visible = false
          closing = false
        }, ms)
      }
    }
  })

  onDestroy(() => {
    clearTimeout(timer)
    anim?.cancel()
    origin?.classList.remove('morph-origin')
  })

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !visible) return
    event.preventDefault()
    onclose()
  }

  function onBackdrop(event: MouseEvent) {
    if (!closeOnBackdrop) return
    if (event.target !== event.currentTarget) return
    onclose()
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if visible}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="lab-overlay" class:closing class:morph role="presentation" onclick={onBackdrop}>
    <div
      class="lab-card size-{size}"
      class:closing
      class:morph
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabindex="-1"
      bind:this={cardEl}
      onclick={(event) => event.stopPropagation()}
    >
      <header class="lab-card-head">
        <div class="lab-card-heading">
          <h2>{title}</h2>
          {#if subtitle}
            <p>{subtitle}</p>
          {/if}
        </div>
        <button type="button" class="lab-close" onclick={onclose} aria-label="Cerrar">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </header>

      <div class="lab-card-body">
        {@render children?.()}
      </div>

      {#if footer}
        <footer class="lab-card-foot">
          {@render footer()}
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .lab-overlay {
    position: fixed;
    inset: 0;
    z-index: 1300;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1.5rem;
    background: var(--overlay);
    animation: lab-overlay-in calc(var(--overlay-dur) * var(--lab-scale)) var(--ease-out) both;
  }

  .lab-overlay.closing {
    animation: lab-overlay-out calc(var(--exit-dur) * var(--lab-scale)) var(--ease-in) both;
  }

  /* Morph tipo stepbro: el fondo entra con un spring muestreado (linear())
     tomado de la app real; el modal lo anima WAAPI desde el origen. */
  .lab-overlay.morph {
    animation-name: lab-overlay-in;
    animation-duration: calc(var(--morph-backdrop) * var(--lab-scale));
    animation-timing-function: linear(
      0,
      0.017 2.5%,
      0.037 5%,
      0.061 7.5%,
      0.091 10%,
      0.13 12.5%,
      0.184 15%,
      0.275 17.5%,
      0.562 20%,
      0.733 22.5%,
      0.803 25%,
      0.848 27.5%,
      0.88 30%,
      0.902 32.5%,
      0.942 40%,
      0.97 50%,
      0.985 60%,
      0.993 70%,
      0.998 80%,
      1 90%,
      1 100%
    );
    animation-fill-mode: both;
  }

  .lab-overlay.morph.closing {
    animation-name: lab-overlay-out;
    animation-duration: calc(var(--morph-dur) * var(--lab-scale));
    animation-timing-function: var(--ease-in);
    animation-fill-mode: both;
  }

  .lab-card {
    display: flex;
    flex-direction: column;
    width: min(30rem, 100%);
    max-height: min(85vh, 46rem);
    min-height: 0;
    overflow: hidden;
    border-radius: 0.86rem;
    background: var(--bg-card);
    color: var(--text-primary);
    box-shadow: var(--shadow-lg);
    outline: none;
    animation: lab-card-in calc(var(--motion-base) * var(--lab-scale)) var(--ease-out) both;
  }

  .lab-card.closing {
    animation: lab-card-out calc(var(--exit-dur) * var(--lab-scale)) var(--ease-in) both;
  }

  /* En modo morph la tarjeta la anima WAAPI desde el origen. */
  .lab-card.morph {
    animation: none;
  }

  .lab-card.size-sm {
    width: min(24rem, 100%);
  }

  .lab-card.size-lg {
    width: min(40rem, 100%);
  }

  .lab-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.14rem 1.43rem 0.57rem;
  }

  .lab-card-heading {
    min-width: 0;
  }

  .lab-card-heading h2 {
    font-size: 1.14rem;
    line-height: 1.3;
  }

  .lab-card-heading p {
    margin-top: 0.21rem;
    font-size: 0.86rem;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .lab-close {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 1.86rem;
    height: 1.86rem;
    padding: 0;
    border: none;
    border-radius: 0.43rem;
    background: none;
    color: var(--text-muted);
    cursor: pointer;
    transition:
      background-color 0.12s,
      color 0.12s,
      transform 90ms var(--ease-out);
  }

  .lab-close:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .lab-close:active {
    transform: scale(var(--press-scale));
  }

  .lab-card-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.43rem 1.43rem 1rem;
  }

  .lab-card-foot {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.57rem;
    padding: 0.86rem 1.43rem 1.14rem;
    border-top: 1px solid var(--border-light);
  }

  @keyframes lab-overlay-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes lab-overlay-out {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }

  @keyframes lab-card-in {
    from {
      opacity: 0;
      transform: translateY(var(--modal-lift)) scale(var(--modal-scale));
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  @keyframes lab-card-out {
    from {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    to {
      opacity: 0;
      transform: translateY(calc(var(--modal-lift) * 0.5)) scale(calc(var(--modal-scale) + 0.005));
    }
  }

  @media (max-width: 640px) {
    .lab-overlay {
      align-items: flex-end;
      padding: 0.75rem;
    }

    .lab-card {
      width: 100%;
      max-height: 92vh;
    }
  }

  /* El origen se atenúa mientras el modal viaja. */
  :global(.morph-origin) {
    opacity: 0.15;
    transition: opacity 0.2s ease;
  }
</style>
