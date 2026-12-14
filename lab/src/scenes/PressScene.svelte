<script lang="ts">
  import { tuning } from '../tuning.svelte.ts'
</script>

<div class="scene">
  <div class="scene-head">
    <div>
      <h2>Tacto</h2>
      <p>
        Feedback al apretar: <code>scale({tuning.press})</code> en 90 ms. Mantené apretado para
        verlo; los deshabilitados no se mueven.
      </p>
    </div>
    <span class="spec">--press-scale: {tuning.press.toFixed(3)}</span>
  </div>

  <div class="surface">
    <section>
      <h3>Botones</h3>
      <div class="row">
        <button type="button" class="btn primary">Guardar</button>
        <button type="button" class="btn">Cancelar</button>
        <button type="button" class="btn danger">Eliminar</button>
        <button type="button" class="btn success">Confirmar</button>
        <button type="button" class="btn" disabled>Deshabilitado</button>
      </div>
    </section>

    <section>
      <h3>Acciones de fila</h3>
      <div class="list">
        {#each ['María González', 'Carlos Pérez', 'Lucía Fernández', 'Taller Norte'] as name, i (name)}
          <div class="list-row">
            <span class="avatar" style:background={`hsl(${i * 47 + 200} 65% 55%)`}>{name[0]}</span>
            <div class="who">
              <strong>{name}</strong>
              <small>{i + 1} factura(s) pendiente(s)</small>
            </div>
            <div class="row-actions">
              <button type="button" class="icon" aria-label="Editar">✎</button>
              <button type="button" class="icon danger" aria-label="Eliminar">✕</button>
            </div>
          </div>
        {/each}
      </div>
    </section>

    <section>
      <h3>Controles</h3>
      <div class="controls">
        <input placeholder="Buscar cliente..." />
        <div class="segmented">
          <button type="button" class="active">Todas</button>
          <button type="button">Pendientes</button>
          <button type="button">Pagadas</button>
        </div>
      </div>
    </section>
  </div>
</div>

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

  .spec {
    padding: 0.21rem 0.5rem;
    border: 1px solid var(--border-light);
    border-radius: 0.36rem;
    background: var(--bg-inset);
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .surface {
    display: flex;
    flex-direction: column;
    gap: 1.43rem;
    padding: 1.43rem;
    border: 1px solid var(--border);
    border-radius: 0.86rem;
    background: var(--bg-card);
    box-shadow: var(--shadow-md);
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 0.72rem;
  }

  h3 {
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.57rem;
  }

  .list {
    border: 1px solid var(--border-light);
    border-radius: 0.57rem;
    overflow: hidden;
  }

  .list-row {
    display: flex;
    align-items: center;
    gap: 0.72rem;
    padding: 0.57rem 0.72rem;
    border-bottom: 1px solid var(--border-light);
    transition: background-color 0.15s;
  }

  .list-row:last-child {
    border-bottom: none;
  }

  .list-row:hover {
    background: var(--bg-hover);
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 1.86rem;
    height: 1.86rem;
    flex-shrink: 0;
    border-radius: 50%;
    color: #fff;
    font-size: 0.79rem;
    font-weight: 600;
  }

  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .who strong {
    font-size: 0.86rem;
    font-weight: 550;
  }

  .who small {
    font-size: 0.74rem;
    color: var(--text-muted);
  }

  .row-actions {
    display: flex;
    gap: 0.29rem;
    margin-left: auto;
  }

  .icon {
    display: grid;
    place-items: center;
    width: 1.71rem;
    height: 1.71rem;
    border: none;
    border-radius: 0.36rem;
    background: none;
    color: var(--text-muted);
    font-size: 0.93rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      transform 90ms var(--ease-out);
  }

  .icon:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .icon:active {
    transform: scale(var(--press-scale));
  }

  .icon.danger:hover {
    background: color-mix(in srgb, var(--danger) 10%, var(--bg-card));
    color: var(--danger);
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 0.72rem;
    flex-wrap: wrap;
  }

  .controls input {
    max-width: 18rem;
  }

  .segmented {
    display: inline-flex;
    gap: 0.14rem;
    padding: 0.21rem;
    border: 1px solid var(--border-light);
    border-radius: 0.5rem;
    background: var(--bg-subtle);
  }

  .segmented button {
    padding: 0.29rem 0.64rem;
    border: none;
    border-radius: 0.36rem;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.79rem;
    cursor: pointer;
    transition:
      background-color 0.15s,
      color 0.15s,
      transform 90ms var(--ease-out);
  }

  .segmented button:hover {
    color: var(--text-primary);
  }

  .segmented button:active {
    transform: scale(var(--press-scale));
  }

  .segmented button.active {
    background: var(--bg-card);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }
</style>
