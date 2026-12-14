<script lang="ts">
  import { onDestroy } from 'svelte'
  import ModalLab from '../lib/ModalLab.svelte'
  import { tuning } from '../tuning.svelte.ts'

  let open = $state(false)
  let size = $state<'sm' | 'md' | 'lg'>('md')
  let loop = $state(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function show(next: 'sm' | 'md' | 'lg') {
    size = next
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
    open = true
    timer = setTimeout(() => {
      open = false
      timer = setTimeout(() => {
        if (loop) step()
      }, 640)
    }, 1100)
  }

  onDestroy(stopLoop)
</script>

<div class="scene">
  <div class="scene-head">
    <div>
      <h2>Modal canónico</h2>
      <p>
        La spec que se porta a <code>src/lib/components/Modal.svelte</code>. Cerrá con ✕, click en el
        fondo o <kbd>Esc</kbd>.
      </p>
    </div>
    <div class="actions">
      <button type="button" class="btn" onclick={() => show('sm')}>sm</button>
      <button type="button" class="btn primary" onclick={() => show('md')}>Abrir modal</button>
      <button type="button" class="btn" onclick={() => show('lg')}>lg</button>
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
    <div class="mock-grid">
      {#each Array.from({ length: 8 }) as _, i (i)}
        <div class="mock-card">
          <span class="mock-dot" style:background={`hsl(${i * 38 + 210} 72% 58%)`}></span>
          <span class="mock-line w70"></span>
          <span class="mock-line w45"></span>
          <span class="mock-line w90"></span>
        </div>
      {/each}
    </div>
  </div>

  <p class="hint">
    Autoplay abre, espera y cierra solo. Con <strong>cámara lenta</strong> activa podés ver la curva
    frame a frame; el ritmo real se juzga a velocidad normal.
  </p>
</div>

<ModalLab
  {open}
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
    max-width: 42rem;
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

  .mock-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.86rem;
    padding: 1.14rem;
  }

  .mock-card {
    display: flex;
    flex-direction: column;
    gap: 0.43rem;
    padding: 0.86rem;
    border: 1px solid var(--border-light);
    border-radius: 0.57rem;
  }

  .mock-dot {
    width: 1.71rem;
    height: 1.71rem;
    margin-bottom: 0.29rem;
    border-radius: 0.43rem;
  }

  .mock-line {
    height: 0.43rem;
    border-radius: 99rem;
    background: var(--border-light);
  }

  .mock-line.w45 {
    width: 45%;
  }

  .mock-line.w70 {
    width: 70%;
  }

  .mock-line.w90 {
    width: 90%;
  }

  .hint {
    font-size: 0.79rem;
    color: var(--text-muted);
  }

  .hint strong {
    color: var(--text-secondary);
  }

  /* Contenido del modal (se renderiza dentro del snippet). */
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
    .form-row {
      grid-template-columns: 1fr;
    }
  }
</style>
