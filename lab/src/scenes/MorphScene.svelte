<script lang="ts">
  import { onDestroy } from 'svelte'
  import ModalLab from '../lib/ModalLab.svelte'
  import { tuning } from '../tuning.svelte.ts'

  let open = $state(false)
  let size = $state<'sm' | 'md' | 'lg'>('md')
  let origin = $state<HTMLElement | null>(null)
  let mainTrigger = $state<HTMLButtonElement | null>(null)
  let loop = $state(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function show(next: 'sm' | 'md' | 'lg', el: HTMLElement | null) {
    size = next
    origin = el
    open = true
  }

  function stopLoop() {
    clearTimeout(timer)
  }

  function toggleLoop() {
    loop = !loop
    if (loop) step()
    else stopLoop()
  }

  function step() {
    if (!loop) return
    size = 'md'
    origin = mainTrigger
    open = true
    timer = setTimeout(() => {
      open = false
      timer = setTimeout(() => {
        if (loop) step()
      }, 760)
    }, 1200)
  }

  onDestroy(stopLoop)
</script>

<div class="scene">
  <div class="scene-head">
    <div>
      <h2>Morph desde el botón</h2>
      <p>
        Copia del modal de stepbro: vuela desde el origen con scale, blur y radio, y vuelve al
        cerrar. <code>{tuning.morph} ms</code>, blur <code>{tuning.morphBlur}px</code>.
      </p>
    </div>
    <div class="actions">
      <button type="button" class="btn" onclick={(event) => show('sm', event.currentTarget as HTMLElement)}>sm</button>
      <button type="button" class="btn primary" onclick={(event) => show('md', event.currentTarget as HTMLElement)}>md</button>
      <button type="button" class="btn" onclick={(event) => show('lg', event.currentTarget as HTMLElement)}>lg</button>
      <button type="button" class="btn" onclick={() => show('md', null)}>Sin origen</button>
      <button type="button" class="btn toggle" class:active={loop} onclick={toggleLoop}>
        {loop ? '◼ Detener' : '▶ Autoplay'}
      </button>
    </div>
  </div>

  <div class="mock" aria-hidden="true">
    <div class="mock-bar">
      <span class="mock-logo"></span>
      <span class="mock-pill"></span>
      <span class="mock-pill short"></span>
      <span class="mock-avatar"></span>
    </div>

    <div class="mock-body">
      <div class="mock-editor">
        <span class="mock-line w55"></span>
        <span class="mock-line w90"></span>
        <span class="mock-line w80"></span>
        <span class="mock-line w40"></span>
        <span class="mock-line w70"></span>
      </div>

      <div class="mock-tasks">
        <div class="mock-tasks-head">
          <span class="mock-line w45"></span>
          <span class="mock-chip"></span>
        </div>
        <div class="mock-empty">
          <span class="mock-empty-icon">☑</span>
          <span class="mock-line w70"></span>
          <button
            type="button"
            class="btn primary trigger"
            bind:this={mainTrigger}
            onclick={(event) => show('md', event.currentTarget as HTMLElement)}
          >
            Crear tarea
          </button>
        </div>
      </div>
    </div>
  </div>

  <p class="hint">
    El botón de origen se atenúa mientras el modal viaja. <strong>Sin origen</strong> muestra el
    fallback: entra desde una píldora y sale colapsando en el lugar.
  </p>
</div>

<ModalLab
  {open}
  {origin}
  morph
  title="Nueva factura"
  subtitle="Cliente, ítems y entrega"
  {size}
  onclose={() => (open = false)}
>
  <div class="form">
    <label>
      <span>Cliente</span>
      <input value="María González" readonly />
    </label>

    <div class="form-row">
      <label>
        <span>Entrega</span>
        <input type="date" value="2026-12-20" />
      </label>
      <label>
        <span>Seña</span>
        <input value="$ 15.000" />
      </label>
    </div>

    <label>
      <span>Notas</span>
      <textarea rows="3">Sin marco, vidrio común.</textarea>
    </label>

    <div class="chips">
      <span class="chip">1 × 30×40</span>
      <span class="chip">2 × 20×30</span>
      <span class="chip">Retiro en taller</span>
    </div>
  </div>

  {#snippet footer()}
    <button type="button" class="btn" onclick={() => (open = false)}>Cancelar</button>
    <button type="button" class="btn primary" onclick={() => (open = false)}>Guardar</button>
  {/snippet}
</ModalLab>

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

  .actions {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    flex-wrap: wrap;
  }

  .mock {
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 0.86rem;
    background: var(--bg-card);
    box-shadow: var(--shadow-md);
  }

  .mock-bar {
    display: flex;
    align-items: center;
    gap: 0.57rem;
    padding: 0.72rem 1rem;
    border-bottom: 1px solid var(--border-light);
    background: var(--bg-inset);
  }

  .mock-logo {
    width: 1.43rem;
    height: 1.43rem;
    border-radius: 0.36rem;
    background: var(--accent);
  }

  .mock-pill {
    width: 7rem;
    height: 0.57rem;
    border-radius: 99rem;
    background: var(--border-light);
  }

  .mock-pill.short {
    width: 4rem;
  }

  .mock-avatar {
    width: 1.43rem;
    height: 1.43rem;
    margin-left: auto;
    border-radius: 50%;
    background: var(--border);
  }

  .mock-body {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(14rem, 1fr);
    gap: 0.86rem;
    padding: 1rem;
  }

  .mock-editor,
  .mock-tasks {
    min-height: 15rem;
    padding: 1rem;
    border: 1px solid var(--border-light);
    border-radius: 0.72rem;
    background: var(--bg-inset);
  }

  .mock-editor {
    display: flex;
    flex-direction: column;
    gap: 0.57rem;
  }

  .mock-line {
    height: 0.43rem;
    border-radius: 99rem;
    background: var(--border-light);
  }

  .mock-line.w40 { width: 40%; }
  .mock-line.w45 { width: 45%; }
  .mock-line.w55 { width: 55%; }
  .mock-line.w70 { width: 70%; }
  .mock-line.w80 { width: 80%; }
  .mock-line.w90 { width: 90%; }

  .mock-tasks {
    display: flex;
    flex-direction: column;
    gap: 0.86rem;
  }

  .mock-tasks-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.57rem;
  }

  .mock-chip {
    width: 4rem;
    height: 1.14rem;
    border-radius: 99rem;
    background: var(--bg-card);
    border: 1px solid var(--border-light);
  }

  .mock-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.72rem;
  }

  .mock-empty-icon {
    display: grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 50%;
    background: var(--bg-card);
    border: 1px solid var(--border-light);
    color: var(--text-muted);
    font-size: 1.2rem;
  }

  .trigger {
    margin-top: 0.21rem;
  }

  .hint {
    font-size: 0.79rem;
    color: var(--text-muted);
  }

  .hint strong {
    color: var(--text-secondary);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 0.86rem;
    padding-top: 0.43rem;
  }

  .form label {
    display: flex;
    flex-direction: column;
    gap: 0.29rem;
  }

  .form label span {
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .form-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.72rem;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.43rem;
    padding-top: 0.14rem;
  }

  .chip {
    padding: 0.21rem 0.57rem;
    border: 1px solid var(--border-light);
    border-radius: 99rem;
    background: var(--bg-inset);
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  @media (max-width: 640px) {
    .mock-body {
      grid-template-columns: 1fr;
    }

    .form-row {
      grid-template-columns: 1fr;
    }
  }
</style>
