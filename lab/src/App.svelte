<script lang="ts">
  import Tuning from './Tuning.svelte'
  import ModalScene from './scenes/ModalScene.svelte'
  import MorphScene from './scenes/MorphScene.svelte'
  import KanbanScene from './scenes/KanbanScene.svelte'
  import PressScene from './scenes/PressScene.svelte'
  import SharedElementScene from './scenes/SharedElementScene.svelte'
  import StatsScene from './scenes/StatsScene.svelte'
  import { EASINGS, tuning } from './tuning.svelte.ts'

  let scene = $state<'stats' | 'modal' | 'morph' | 'kanban' | 'press' | 'shared'>('stats')
  let theme = $state<'light' | 'dark'>('light')
  let copied = $state(false)

  const scenes = [
    { id: 'stats', label: 'Estadísticas' },
    { id: 'modal', label: 'Modales' },
    { id: 'morph', label: 'Morph' },
    { id: 'kanban', label: 'Kanban' },
    { id: 'press', label: 'Tacto' },
    { id: 'shared', label: 'Shared element' },
  ] as const

  $effect(() => {
    document.documentElement.dataset.theme = theme
  })

  $effect(() => {
    const root = document.documentElement.style
    root.setProperty('--motion-base', `${tuning.enter}ms`)
    root.setProperty('--exit-dur', `${tuning.exit}ms`)
    root.setProperty('--overlay-dur', `${tuning.overlay}ms`)
    root.setProperty('--modal-lift', `${tuning.lift}rem`)
    root.setProperty('--modal-scale', String(tuning.scale))
    root.setProperty('--ease-out', EASINGS[tuning.easing])
    root.setProperty('--press-scale', String(tuning.press))
    root.setProperty('--lab-scale', tuning.slowMo ? '4' : '1')
    root.setProperty('--morph-dur', `${tuning.morph}ms`)
    root.setProperty('--morph-backdrop', `${tuning.morphBackdrop}ms`)
    root.setProperty('--kanban-tilt', `${tuning.kanbanTilt}deg`)
  })

  $effect(() => {
    document.documentElement.toggleAttribute('data-reduce', tuning.reduce)
  })

  async function copySpec() {
    const css = `:root {
  --motion-fast: 120ms;
  --motion-base: ${tuning.enter}ms;
  --motion-slow: 260ms;
  --ease-out: ${EASINGS[tuning.easing]};
  --ease-in: cubic-bezier(.4, 0, 1, 1);
  --press-scale: ${tuning.press};
  --modal-lift: ${tuning.lift}rem;
  --modal-scale: ${tuning.scale};
  --overlay-dur: ${tuning.overlay}ms;
  --exit-dur: ${tuning.exit}ms;
  --morph-dur: ${tuning.morph}ms;
  --morph-blur: ${tuning.morphBlur}px;
  --morph-backdrop: ${tuning.morphBackdrop}ms;
  --kanban-flip: ${tuning.kanbanFlip}ms;
  --kanban-tilt: ${tuning.kanbanTilt}deg;
}`

    try {
      await navigator.clipboard.writeText(css)
      copied = true
      setTimeout(() => (copied = false), 1500)
    } catch {
      copied = false
    }
  }
</script>

<div class="lab">
  <header class="lab-head">
    <div class="brand">
      <span class="brand-dot" aria-hidden="true"></span>
      <div>
        <h1>GAL Motion Lab</h1>
        <p>Prototipos de movimiento · no entra al build</p>
      </div>
    </div>

    <nav class="tabs" aria-label="Escenas">
      {#each scenes as s (s.id)}
        <button type="button" class:active={scene === s.id} onclick={() => (scene = s.id)}>
          {s.label}
        </button>
      {/each}
    </nav>

    <div class="head-actions">
      <span class="dev-badge">DEV ONLY</span>
      <button
        type="button"
        class="theme-btn"
        onclick={() => (theme = theme === 'light' ? 'dark' : 'light')}
        aria-label={theme === 'light' ? 'Activar tema oscuro' : 'Activar tema claro'}
        title={theme === 'light' ? 'Tema oscuro' : 'Tema claro'}
      >
        {#if theme === 'light'}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          </svg>
        {:else}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </svg>
        {/if}
      </button>
    </div>
  </header>

  <div class="lab-body">
    <main class="stage">
      <div class="stage-inner" class:wider={scene === 'stats'}>
        {#if scene === 'stats'}
          <StatsScene />
        {:else if scene === 'modal'}
          <ModalScene />
        {:else if scene === 'morph'}
          <MorphScene />
        {:else if scene === 'kanban'}
          <KanbanScene />
        {:else if scene === 'press'}
          <PressScene />
        {:else}
          <SharedElementScene />
        {/if}
      </div>
    </main>

    <aside class="panel" aria-label="Ajustes de motion">
      <Tuning />
      <button type="button" class="copy-btn" onclick={copySpec}>
        {copied ? 'Copiado ✔' : 'Copiar CSS de la spec'}
      </button>
      <p class="panel-note">
        Los sliders solo mueven variables CSS en esta página. Para que lleguen a la app hay que
        promover los valores a <code>src/theme.css</code>.
      </p>
    </aside>
  </div>
</div>

<style>
  .lab {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
  }

  .lab-head {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    padding: 0.86rem 1.29rem;
    border-bottom: 1px solid var(--border);
    background: var(--bg-card);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.72rem;
    min-width: 0;
  }

  .brand-dot {
    width: 0.86rem;
    height: 0.86rem;
    flex-shrink: 0;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 0.29rem color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .brand h1 {
    font-size: 1.05rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .brand p {
    font-size: 0.76rem;
    color: var(--text-muted);
  }

  .tabs {
    display: flex;
    gap: 0.29rem;
    margin-left: auto;
    padding: 0.22rem;
    border: 1px solid var(--border-light);
    border-radius: 0.57rem;
    background: var(--bg-subtle);
    flex-wrap: wrap;
  }

  .tabs button {
    padding: 0.36rem 0.79rem;
    border: none;
    border-radius: 0.43rem;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.86rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s;
  }

  .tabs button:hover {
    color: var(--text-primary);
  }

  .tabs button.active {
    background: var(--bg-card);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 0.57rem;
  }

  .dev-badge {
    padding: 0.14rem 0.43rem;
    border-radius: 0.29rem;
    background: color-mix(in srgb, var(--warning) 14%, var(--bg-card));
    color: var(--warning);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.04em;
  }

  .theme-btn {
    display: grid;
    place-items: center;
    width: 1.86rem;
    height: 1.86rem;
    border: 1px solid var(--border);
    border-radius: 0.43rem;
    background: var(--bg-card);
    color: var(--text-secondary);
    font-size: 0.95rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s;
  }

  .theme-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .theme-btn :global(svg) {
    display: block;
  }

  .lab-body {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 21rem;
    min-height: 0;
  }

  .stage {
    min-width: 0;
    overflow: auto;
    padding: 1.71rem;
  }

  .stage-inner {
    max-width: 64rem;
    margin: 0 auto;
  }

  .stage-inner.wider {
    max-width: 74rem;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.86rem;
    overflow: auto;
    padding: 1.14rem;
    border-left: 1px solid var(--border);
    background: var(--bg-card);
  }

  .copy-btn {
    padding: 0.57rem 0.86rem;
    border: 1px solid var(--accent);
    border-radius: 0.43rem;
    background: var(--accent);
    color: #fff;
    font: inherit;
    font-size: 0.86rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s,
      transform 90ms var(--ease-out);
  }

  .copy-btn:hover {
    background: var(--accent-hover);
  }

  .copy-btn:active {
    transform: scale(var(--press-scale));
  }

  .panel-note {
    font-size: 0.74rem;
    line-height: 1.45;
    color: var(--text-muted);
  }

  @media (max-width: 900px) {
    .lab-body {
      grid-template-columns: minmax(0, 1fr);
    }

    .panel {
      border-top: 1px solid var(--border);
      border-left: none;
    }

    .lab-head {
      flex-wrap: wrap;
      row-gap: 0.72rem;
    }

    .brand {
      flex: 1 1 auto;
    }

    .head-actions {
      margin-left: auto;
    }

    .tabs {
      order: 3;
      width: 100%;
      margin-left: 0;
      justify-content: center;
    }
  }
</style>
