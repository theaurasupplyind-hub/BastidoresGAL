<script lang="ts">
  import { api } from '$lib/api/client';
  import type { Cliente, Factura } from '$lib/types';
  import type { ClienteCandidato } from '$lib/utils/duplicadosClientes';
  import { motivosCoincidencia, normalizarNombre, normalizarTelefono, parKey } from '$lib/utils/duplicadosClientes';

  let { cliente, facturas, candidatos, todos, descartados, onclose, onmerge, ondiscard }: {
    cliente: Cliente;
    facturas: Factura[];
    candidatos: ClienteCandidato[];
    todos: Cliente[];
    descartados: Set<string>;
    onclose: () => void;
    onmerge: (sourceId: number, targetId: number, keepName: string) => Promise<void>;
    ondiscard: (candidateId: number) => void;
  } = $props();

  let busqueda = $state('');

  let resultadosBusqueda: ClienteCandidato[] = $derived.by(() => {
    const raw = busqueda.trim();
    if (raw.length < 2) return [];
    const qName = normalizarNombre(raw);
    const qDigits = raw.replace(/\D/g, '');
    const ya = new Set(candidatos.map(c => c.cliente.id));
    const out: ClienteCandidato[] = [];
    for (const c of todos) {
      if (c.id === cliente.id || ya.has(c.id)) continue;
      if (descartados.has(parKey(cliente.id, c.id))) continue;
      const nameMatch = qName.length > 0 && normalizarNombre(c.nombre).includes(qName);
      const phoneMatch = qDigits.length >= 2 && normalizarTelefono(c.telefono).includes(qDigits);
      if (!nameMatch && !phoneMatch) continue;
      const motivos = motivosCoincidencia(cliente, c);
      out.push({ cliente: c, motivos: motivos.length ? motivos : ['Búsqueda manual'], score: motivos.length });
    }
    return out.sort((a, b) => b.score - a.score || a.cliente.nombre.localeCompare(b.cliente.nombre)).slice(0, 30);
  });

  let selectedFacturaId = $state<number | null>(null);
  let detalle = $state<{ factura: any; items: any[] } | null>(null);
  let cargando = $state(false);
  let error = $state('');
  let reqId = 0;
  let mergingKey = $state<string | null>(null);
  let lastClienteId: number | null = null;

  $effect(() => {
    if (cliente.id !== lastClienteId) {
      lastClienteId = cliente.id;
      selectedFacturaId = facturas[0]?.id ?? null;
    }
  });

  $effect(() => {
    const id = selectedFacturaId;
    if (id == null) {
      detalle = null;
      cargando = false;
      error = '';
      return;
    }
    const req = ++reqId;
    cargando = true;
    error = '';
    api.getInvoiceDetail(id)
      .then((res) => {
        if (req !== reqId) return;
        detalle = { factura: res.factura, items: res.items ?? res.factura?.items ?? [] };
      })
      .catch((e: any) => {
        if (req !== reqId) return;
        detalle = null;
        error = e?.message || String(e);
      })
      .finally(() => {
        if (req === reqId) cargando = false;
      });
  });

  function money(n: unknown): string {
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
  }

  function fmtFecha(s?: string | null): string {
    if (!s) return '—';
    const d = new Date(s);
    if (isNaN(d.getTime())) return s;
    return d.toLocaleDateString('es-AR');
  }

  async function fusionar(sourceId: number, targetId: number, keepName: string, key: string) {
    if (mergingKey) return;
    if (!confirm(`¿Fusionar "${cliente.nombre}" y "${keepName}"?\n\nSe conservará el cliente "${keepName}": se le transferirán todas las facturas y direcciones y el otro cliente será eliminado.`)) return;
    mergingKey = key;
    try {
      await onmerge(sourceId, targetId, keepName);
    } finally {
      mergingKey = null;
    }
  }
</script>

<div class="dup-overlay" role="presentation" onclick={onclose}>
  <div class="dup-modal" role="dialog" aria-label="Revisar posible cliente duplicado" onclick={(e) => e.stopPropagation()}>
    <div class="dup-header">
      <div>
        <h3>¿Este cliente tiene una copia?</h3>
        <p class="dup-sub">Compará la factura con los posibles candidatos y decidí vos.</p>
      </div>
      <button class="dup-close" onclick={onclose} aria-label="Cerrar">✕</button>
    </div>

    <div class="dup-body">
      <!-- Factura estática (solo lectura) -->
      <section class="dup-pane dup-invoice-pane" aria-label="Vista previa de la factura">
        <div class="dup-pane-head">
          <h4>Factura del cliente</h4>
          <span class="dup-readonly">Solo lectura</span>
          {#if facturas.length > 1}
            <select class="dup-inv-select" bind:value={selectedFacturaId} aria-label="Elegir factura">
              {#each facturas as f (f.id)}
                <option value={f.id}>
                  {f.numero_factura || f.numero_presupuesto || `#${f.id}`} · {f.fecha || 'sin fecha'} · {money(f.total)}
                </option>
              {/each}
            </select>
          {/if}
        </div>

        <div class="dup-invoice-scroll">
          {#if facturas.length === 0}
            <div class="dup-empty">Este cliente no tiene facturas para mostrar.</div>
          {:else if cargando && !detalle}
            <div class="dup-empty">Cargando factura…</div>
          {:else if error}
            <div class="dup-empty">⚠️ No se pudo cargar la factura: {error}</div>
          {:else if detalle}
            {@const f = detalle.factura}
            <article class="dup-invoice">
              <div class="inv-top">
                <div>
                  <div class="inv-title">{f.tipo === 'PRESUPUESTO' ? 'PRESUPUESTO' : 'FACTURA'}</div>
                  <div class="inv-num">{f.numero_factura || f.numero_presupuesto || `#${f.id}`}</div>
                </div>
                <div class="inv-date">Fecha: {fmtFecha(f.fecha)}</div>
              </div>

              <div class="inv-client">
                <div class="inv-label">Cliente</div>
                <div class="inv-client-name">{f.cliente_nombre || cliente.nombre}</div>
                {#if f.cliente_telefono || cliente.telefono}
                  <div class="inv-line">Tel: {f.cliente_telefono || cliente.telefono}</div>
                {/if}
                {#if f.cliente_domicilio}
                  <div class="inv-line">
                    {f.cliente_domicilio}{#if f.cliente_piso_depto} · {f.cliente_piso_depto}{/if}
                  </div>
                {/if}
              </div>

              <table class="inv-items">
                <thead>
                  <tr>
                    <th class="inv-r">Cant.</th>
                    <th>Descripción</th>
                    <th class="inv-r">P. unit.</th>
                    <th class="inv-r">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {#each detalle.items as it, i (i)}
                    <tr>
                      <td class="inv-r">{it.cantidad ?? 1}</td>
                      <td>{it.descripcion ?? it.nombre ?? ''}</td>
                      <td class="inv-r">{money(it.precio_unitario ?? it.precio ?? 0)}</td>
                      <td class="inv-r">{money(it.total ?? (Number(it.cantidad) || 1) * Number(it.precio_unitario ?? it.precio ?? 0))}</td>
                    </tr>
                  {/each}
                  {#if detalle.items.length === 0}
                    <tr><td colspan="4" class="inv-empty">Sin ítems</td></tr>
                  {/if}
                </tbody>
              </table>

              <div class="inv-totals">
                {#if Number(f.envio) > 0}
                  <div class="inv-total-row"><span>Envío</span><span>{money(f.envio)}</span></div>
                {/if}
                <div class="inv-total-row inv-grand"><span>Total</span><span>{money(f.total)}</span></div>
              </div>
            </article>
          {/if}
        </div>
      </section>

      <!-- Candidatos y decisión -->
      <section class="dup-pane dup-candidates-pane" aria-label="Posibles duplicados">
        <div class="dup-pane-head">
          <h4>Posibles candidatos</h4>
        </div>

        <div class="dup-current">
          <div class="dup-client-name">{cliente.nombre}</div>
          <div class="dup-meta">
            Tel: {cliente.telefono || '—'}
            {#if cliente.domicilio} · {cliente.domicilio}{/if}
          </div>
        </div>

        <div class="dup-search">
          <input
            type="search"
            placeholder="Buscar otro cliente por nombre o teléfono…"
            aria-label="Buscar otro cliente que creas que es el mismo"
            bind:value={busqueda}
          />
        </div>

        <div class="dup-cand-scroll">
          {#snippet candidatoCard(cand: ClienteCandidato)}
            {@const keyBase = `${cliente.id}-${cand.cliente.id}`}
            <div class="dup-cand">
              <div class="dup-cand-head">
                <div class="dup-client-name">{cand.cliente.nombre}</div>
                <div class="dup-motivos">
                  {#each cand.motivos as m}
                    <span class="dup-motivo">{m}</span>
                  {/each}
                </div>
              </div>
              <div class="dup-meta">
                Tel: {cand.cliente.telefono || '—'}
                {#if cand.cliente.domicilio} · {cand.cliente.domicilio}{/if}
              </div>
              <div class="dup-actions">
                <button
                  class="dup-btn dup-btn-primary"
                  disabled={mergingKey !== null}
                  onclick={() => fusionar(cand.cliente.id, cliente.id, cliente.nombre, `${keyBase}-keep-current`)}
                >
                  {mergingKey === `${keyBase}-keep-current` ? 'Fusionando…' : `Fusionar y conservar "${cliente.nombre}"`}
                </button>
                <button
                  class="dup-btn"
                  disabled={mergingKey !== null}
                  onclick={() => fusionar(cliente.id, cand.cliente.id, cand.cliente.nombre, `${keyBase}-keep-cand`)}
                >
                  {mergingKey === `${keyBase}-keep-cand` ? 'Fusionando…' : `Fusionar y conservar "${cand.cliente.nombre}"`}
                </button>
                <button
                  class="dup-btn dup-btn-ghost"
                  disabled={mergingKey !== null}
                  onclick={() => ondiscard(cand.cliente.id)}
                >
                  No es duplicado
                </button>
              </div>
            </div>
          {/snippet}

          {#if busqueda.trim().length >= 2}
            <div class="dup-section-title">Resultados de la búsqueda</div>
            {#if resultadosBusqueda.length === 0}
              <div class="dup-empty">No se encontró otro cliente con esa búsqueda.</div>
            {:else}
              {#each resultadosBusqueda as cand (cand.cliente.id)}
                {@render candidatoCard(cand)}
              {/each}
            {/if}
            <div class="dup-section-title">Coincidencias detectadas</div>
          {/if}

          {#if candidatos.length === 0}
            <div class="dup-empty">
              No se encontraron otros clientes con el mismo teléfono ni nombre parecido. Podés buscarlo arriba.
            </div>
          {:else}
            {#each candidatos as cand (cand.cliente.id)}
              {@render candidatoCard(cand)}
            {/each}
          {/if}
        </div>
      </section>
    </div>
  </div>
</div>

<style>
  .dup-overlay {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1100;
    padding: 1rem;
  }
  .dup-modal {
    background: var(--bg-card, #fff);
    border-radius: 0.714rem;
    width: 1060px;
    max-width: 96vw;
    height: 86vh;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 0.714rem 2rem rgba(0, 0, 0, 0.25);
  }
  .dup-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1rem;
    padding: 1rem 1.286rem;
    border-bottom: 1px solid var(--border, #e5e7eb);
  }
  .dup-header h3 { margin: 0; font-size: 1.08rem; color: var(--text-primary); }
  .dup-sub { margin: 0.214rem 0 0; font-size: 0.8rem; color: var(--text-muted); }
  .dup-close {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 1.1rem;
    color: var(--text-muted);
    padding: 0.2rem 0.4rem;
    border-radius: 0.357rem;
  }
  .dup-close:hover { background: var(--bg-hover, #f0f1f5); color: var(--text-primary); }
  .dup-body {
    display: grid;
    grid-template-columns: 1.15fr 0.85fr;
    gap: 0;
    flex: 1;
    min-height: 0;
  }
  .dup-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0.9rem 1.1rem;
  }
  .dup-invoice-pane { border-right: 1px solid var(--border, #e5e7eb); background: var(--bg-page, #f7f8fa); }
  .dup-pane-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-bottom: 0.6rem;
  }
  .dup-pane-head h4 { margin: 0; font-size: 0.88rem; color: var(--text-primary); }
  .dup-readonly {
    font-size: 0.64rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03rem;
    background: var(--bg-hover, #eef0f4);
    color: var(--text-muted);
    padding: 0.1rem 0.45rem;
    border-radius: 1rem;
  }
  .dup-inv-select {
    margin-left: auto;
    max-width: 60%;
    font-size: 0.75rem;
    padding: 0.2rem 0.4rem;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.357rem;
    background: var(--bg-card, #fff);
    color: var(--text-secondary);
  }
  .dup-invoice-scroll, .dup-cand-scroll { overflow: auto; flex: 1; min-height: 0; }
  .dup-empty {
    padding: 1.2rem;
    text-align: center;
    color: var(--text-muted);
    font-size: 0.85rem;
    background: var(--bg-card, #fff);
    border: 1px dashed var(--border, #e5e7eb);
    border-radius: 0.5rem;
  }

  /* Factura tipo papel (solo lectura) */
  .dup-invoice {
    background: #fff;
    color: #1f2937;
    border: 1px solid #e5e7eb;
    border-radius: 0.429rem;
    padding: 1.2rem 1.3rem;
    box-shadow: 0 0.143rem 0.5rem rgba(0, 0, 0, 0.06);
    font-size: 0.82rem;
    user-select: text;
  }
  .inv-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; border-bottom: 1px solid #e5e7eb; padding-bottom: 0.6rem; }
  .inv-title { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.06rem; color: #6b7280; }
  .inv-num { font-size: 1.05rem; font-weight: 700; }
  .inv-date { font-size: 0.78rem; color: #4b5563; white-space: nowrap; }
  .inv-client { padding: 0.65rem 0; border-bottom: 1px solid #f0f1f5; }
  .inv-label { font-size: 0.64rem; font-weight: 700; text-transform: uppercase; color: #9ca3af; letter-spacing: 0.04rem; }
  .inv-client-name { font-weight: 700; font-size: 0.9rem; margin-top: 0.1rem; }
  .inv-line { font-size: 0.78rem; color: #4b5563; margin-top: 0.1rem; }
  .inv-items { width: 100%; border-collapse: collapse; margin-top: 0.5rem; font-size: 0.78rem; }
  .inv-items th { text-align: left; font-size: 0.64rem; text-transform: uppercase; color: #6b7280; padding: 0.3rem 0.25rem; border-bottom: 1px solid #e5e7eb; }
  .inv-items td { padding: 0.32rem 0.25rem; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  .inv-r { text-align: right; white-space: nowrap; font-family: monospace; }
  .inv-empty { text-align: center; color: #9ca3af; padding: 0.6rem; }
  .inv-totals { margin-top: 0.55rem; margin-left: auto; width: 55%; }
  .inv-total-row { display: flex; justify-content: space-between; font-size: 0.78rem; padding: 0.15rem 0; color: #4b5563; }
  .inv-grand { font-size: 0.95rem; font-weight: 700; color: #111827; border-top: 1px solid #e5e7eb; margin-top: 0.25rem; padding-top: 0.35rem; }

  /* Candidatos */
  .dup-current {
    background: var(--bg-page, #f7f8fa);
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.5rem;
    padding: 0.7rem 0.85rem;
    margin-bottom: 0.65rem;
  }
  .dup-client-name { font-weight: 700; font-size: 0.9rem; color: var(--text-primary); }
  .dup-meta { font-size: 0.78rem; color: var(--text-muted); margin-top: 0.15rem; }
  .dup-cand {
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.5rem;
    padding: 0.75rem 0.85rem;
    margin-bottom: 0.65rem;
    background: var(--bg-card, #fff);
  }
  .dup-cand-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.5rem; flex-wrap: wrap; }
  .dup-motivos { display: flex; gap: 0.3rem; flex-wrap: wrap; }
  .dup-motivo {
    font-size: 0.66rem;
    font-weight: 700;
    padding: 0.1rem 0.45rem;
    border-radius: 1rem;
    background: color-mix(in srgb, #e67e22 15%, var(--bg-card, #fff));
    color: #b25f16;
    white-space: nowrap;
  }
  .dup-search { margin-bottom: 0.6rem; }
  .dup-search input {
    width: 100%;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.429rem;
    font-size: 0.8rem;
    font-family: inherit;
    background: var(--bg-card, #fff);
    color: var(--text-primary);
    box-sizing: border-box;
  }
  .dup-section-title {
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03rem;
    color: var(--text-muted);
    margin: 0.2rem 0 0.4rem;
  }
  .dup-actions { display: flex; flex-direction: column; gap: 0.35rem; margin-top: 0.6rem; }
  .dup-btn {
    border: 1px solid var(--border, #e5e7eb);
    background: var(--bg-card, #fff);
    color: var(--text-secondary);
    border-radius: 0.4rem;
    padding: 0.4rem 0.6rem;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    text-align: left;
  }
  .dup-btn:hover:not(:disabled) { border-color: var(--accent, #4361ee); color: var(--accent, #4361ee); }
  .dup-btn:disabled { opacity: 0.55; cursor: default; }
  .dup-btn-primary { background: var(--accent, #4361ee); border-color: var(--accent, #4361ee); color: #fff; }
  .dup-btn-primary:hover:not(:disabled) { background: var(--accent-hover, #3a56d4); color: #fff; border-color: var(--accent-hover, #3a56d4); }
  .dup-btn-ghost { background: transparent; color: var(--text-muted); }
  .dup-btn-ghost:hover:not(:disabled) { border-color: #e74c3c; color: #e74c3c; }

  @media (max-width: 760px) {
    .dup-modal { height: 92vh; }
    .dup-body { grid-template-columns: 1fr; overflow: auto; }
    .dup-invoice-pane { border-right: none; border-bottom: 1px solid var(--border, #e5e7eb); }
    .dup-invoice-scroll, .dup-cand-scroll { overflow: visible; }
  }
</style>
