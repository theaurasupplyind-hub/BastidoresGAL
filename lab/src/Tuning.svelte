<script lang="ts">
  import { EASINGS, resetTuning, tuning, type EasingKey } from './tuning.svelte.ts'

  const easeList = Object.keys(EASINGS) as EasingKey[]
</script>

<div class="tuning">
  <section class="group">
    <h2>Entrada</h2>

    <label class="row">
      <span class="row-head"><span>Duración</span><output>{tuning.enter} ms</output></span>
      <input type="range" min="120" max="320" step="5" bind:value={tuning.enter} />
    </label>

    <label class="row">
      <span class="row-head"><span>Desplazamiento</span><output>{tuning.lift.toFixed(2)} rem</output></span>
      <input type="range" min="0" max="1" step="0.01" bind:value={tuning.lift} />
    </label>

    <label class="row">
      <span class="row-head"><span>Escala inicial</span><output>{tuning.scale.toFixed(3)}</output></span>
      <input type="range" min="0.96" max="1" step="0.001" bind:value={tuning.scale} />
    </label>

    <label class="row">
      <span class="row-head"><span>Curva</span></span>
      <select bind:value={tuning.easing}>
        {#each easeList as key (key)}
          <option value={key}>{key}</option>
        {/each}
      </select>
    </label>
  </section>

  <section class="group">
    <h2>Salida</h2>

    <label class="row">
      <span class="row-head"><span>Duración</span><output>{tuning.exit} ms</output></span>
      <input type="range" min="60" max="220" step="5" bind:value={tuning.exit} />
    </label>

    <label class="row">
      <span class="row-head"><span>Fade del fondo</span><output>{tuning.overlay} ms</output></span>
      <input type="range" min="60" max="220" step="5" bind:value={tuning.overlay} />
    </label>
  </section>

  <section class="group">
    <h2>Tacto</h2>

    <label class="row">
      <span class="row-head"><span>Escala al apretar</span><output>{tuning.press.toFixed(3)}</output></span>
      <input type="range" min="0.94" max="1" step="0.001" bind:value={tuning.press} />
    </label>
  </section>

  <section class="group">
    <h2>Morph (stepbro)</h2>

    <label class="row">
      <span class="row-head"><span>Duración</span><output>{tuning.morph} ms</output></span>
      <input type="range" min="300" max="1200" step="20" bind:value={tuning.morph} />
    </label>

    <label class="row">
      <span class="row-head"><span>Blur inicial</span><output>{tuning.morphBlur} px</output></span>
      <input type="range" min="0" max="32" step="1" bind:value={tuning.morphBlur} />
    </label>

    <label class="row">
      <span class="row-head"><span>Fade del fondo</span><output>{tuning.morphBackdrop} ms</output></span>
      <input type="range" min="200" max="1000" step="20" bind:value={tuning.morphBackdrop} />
    </label>
  </section>

  <section class="group">
    <h2>Kanban</h2>

    <label class="row">
      <span class="row-head"><span>FLIP al soltar</span><output>{tuning.kanbanFlip} ms</output></span>
      <input type="range" min="300" max="1000" step="20" bind:value={tuning.kanbanFlip} />
    </label>

    <label class="row">
      <span class="row-head"><span>Tilt máximo</span><output>{tuning.kanbanTilt}°</output></span>
      <input type="range" min="0" max="12" step="1" bind:value={tuning.kanbanTilt} />
    </label>
  </section>

  <section class="group">
    <h2>Simulación</h2>

    <label class="check">
      <input type="checkbox" bind:checked={tuning.slowMo} />
      <span><strong>Cámara lenta</strong> <small>(4×)</small></span>
    </label>

    <label class="check">
      <input type="checkbox" bind:checked={tuning.reduce} />
      <span><strong>Reducir movimiento</strong> <small>(instantáneo)</small></span>
    </label>
  </section>

  <button type="button" class="reset" onclick={resetTuning}>Volver a la spec por defecto</button>
</div>

<style>
  .tuning {
    display: flex;
    flex-direction: column;
    gap: 1.14rem;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 0.72rem;
  }

  .group h2 {
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .row {
    display: flex;
    flex-direction: column;
    gap: 0.29rem;
  }

  .row-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.57rem;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .row-head output {
    font-family: var(--font-mono);
    font-size: 0.74rem;
    color: var(--text-primary);
  }

  .check {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.82rem;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .check small {
    color: var(--text-muted);
    font-size: 0.74rem;
  }

  .reset {
    padding: 0.5rem 0.72rem;
    border: 1px solid var(--border);
    border-radius: 0.43rem;
    background: var(--bg-card);
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.79rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s;
  }

  .reset:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
</style>
