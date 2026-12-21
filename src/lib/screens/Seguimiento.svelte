<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { api } from '$lib/api/client';
  import { appStore } from '$lib/stores/appStore.svelte';
  import { decodePolyline } from '$lib/utils/geo';

  const TILES_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const TILES_ATTRIBUTION = '&copy; <a href="https://openstreetmap.org">OpenStreetMap</a>';
  const SENAL_MAX_SEG = 150;

  let mapContainer: HTMLDivElement;
  let map: any = null;
  let L: any = null;
  let capa: any = null;

  let viajes = $state<any[]>([]);
  let seleccionadoId = $state<number | null>(null);
  let cargando = $state(true);
  let error = $state('');
  let ultimaActualizacion = $state<number | null>(null);
  let ahora = $state(Date.now());
  let finalizando = $state<number | null>(null);
  let primeraVista = $state(true);

  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let destruido = false;

  const seleccionado = $derived(
    viajes.find((v) => v.id === seleccionadoId) ?? viajes[0] ?? null,
  );

  function esc(v: unknown): string {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function edadSegundos(v: any): number | null {
    if (!v?.posicion_en) return null;
    const t = Date.parse(v.posicion_en);
    if (Number.isNaN(t)) return null;
    return Math.max(0, Math.floor((ahora - t) / 1000));
  }

  function fmtAge(sec: number | null): string {
    if (sec == null) return 'sin datos';
    if (sec < 60) return `hace ${sec} s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    return `hace ${h} h ${min % 60} min`;
  }

  function fmtMin(sec: number): string {
    const m = Math.max(0, Math.round(sec / 60));
    if (m < 1) return 'menos de 1 min';
    if (m === 1) return '1 min';
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const r = m % 60;
      return r ? `${h} h ${r} min` : `${h} h`;
    }
    return `${m} min`;
  }

  function fmtDist(m: number | null | undefined): string {
    if (m == null) return '';
    if (m >= 1000) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
    return `${Math.round(m)} m`;
  }

  function hora(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  function paradaActual(v: any): any | null {
    const paradas = v?.paradas ?? [];
    return (
      paradas.find((p: any) => p.estado === 'en_camino') ??
      paradas.find((p: any) => p.estado !== 'entregada') ??
      null
    );
  }

  function etaRestante(parada: any): number | null {
    const eta = parada?.eta;
    if (!eta || typeof eta.segundos !== 'number') return null;
    const calc = eta.calculado_en ? Date.parse(eta.calculado_en) : NaN;
    if (Number.isNaN(calc)) return eta.segundos;
    return Math.max(0, eta.segundos - (ahora - calc) / 1000);
  }

  function sinSenal(v: any): boolean {
    const edad = edadSegundos(v);
    return edad == null || edad > SENAL_MAX_SEG;
  }

  function iconoAuto(rumbo: number | null | undefined): any {
    const html = `<div style="width:40px;height:40px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center">
      <svg viewBox="0 0 32 24" width="27" height="20" aria-hidden="true">
        <circle cx="14.2" cy="17.8" r="2.2" fill="#0f172a"/>
        <circle cx="28.4" cy="17.8" r="2.2" fill="#0f172a"/>
        <path fill="#ffffff" d="M5 5.4h14.5c.8 0 1.5.4 1.9 1l4.3 4.8c.3.3.6.5 1 .5h1.9c.9 0 1.6.7 1.6 1.6v2.5c0 .9-.7 1.6-1.6 1.6H5c-.9 0-1.6-.7-1.6-1.6V7c0-.9.7-1.6 1.6-1.6Z"/>
        <path fill="#0f172a" d="M19.4 7.1h1.5c.4 0 .8.2 1 .5l4.2 4.8c.3.4.1 1-.4 1h-5.6c-.5 0-.9-.4-.9-.9V8c0-.5.4-.9.8-.9Z"/>
        <path fill="#2563eb" d="M21 7.4h.8c.4 0 .8.2 1 .5l3.1 3.6c.3.3.1.9-.4.9h-3.4c-.4 0-.7-.3-.8-.7l-.7-3.4c-.1-.5.2-.9.4-.9Z"/>
        <rect x="21.8" y="13.4" width="7.9" height="2.2" rx="1.1" fill="#0f172a"/>
        <circle cx="23.6" cy="14.5" r="0.55" fill="#60a5fa"/>
        <circle cx="27.8" cy="14.5" r="0.55" fill="#60a5fa"/>
        <circle cx="8.8" cy="17.4" r="3" fill="#0f172a"/>
        <circle cx="8.8" cy="17.4" r="1.15" fill="#ffffff"/>
        <circle cx="23.9" cy="17.4" r="3" fill="#0f172a"/>
        <circle cx="23.9" cy="17.4" r="1.15" fill="#ffffff"/>
      </svg>
    </div>`;
    return L.divIcon({ className: '', html, iconSize: [40, 40], iconAnchor: [20, 20] });
  }

  function iconoParada(parada: any, index: number): any {
    const estado = parada.estado || 'pendiente';
    let bg = '#64748b';
    let texto = String(index + 1);
    if (estado === 'en_camino') { bg = '#ea580c'; texto = String(index + 1); }
    if (estado === 'entregada') { bg = '#16a34a'; texto = '✓'; }
    const html = `<div style="width:28px;height:28px;border-radius:50%;background:${bg};border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;color:#fff;font:700 12px/1 system-ui,sans-serif">${texto}</div>`;
    return L.divIcon({ className: '', html, iconSize: [28, 28], iconAnchor: [14, 14] });
  }

  function popupParadaHtml(p: any): string {
    const est = p.estado === 'entregada' ? 'Entregada' : p.estado === 'en_camino' ? 'En camino' : 'Pendiente';
    return `<div style="font-family:system-ui,sans-serif;font-size:13px;line-height:1.4;min-width:180px">
      <strong>${esc(p.cliente_nombre)}</strong><br>
      ${esc(p.destino_direccion || 'Sin dirección')}<br>
      <span style="color:#64748b">Factura #${esc(p.factura_id ?? '?')} · ${esc(est)}</span>
    </div>`;
  }

  function popupAutoHtml(v: any): string {
    const edad = edadSegundos(v);
    return `<div style="font-family:system-ui,sans-serif;font-size:13px;line-height:1.4;min-width:170px">
      <strong>${esc(v.conductor_nombre || 'Conductor')}</strong><br>
      Viaje #${esc(v.id)} · ${esc(edad != null ? `señal ${fmtAge(edad)}` : 'sin señal')}<br>
      <span style="color:#64748b">${(v.paradas || []).filter((p: any) => p.estado === 'entregada').length} de ${(v.paradas || []).length} entregadas</span>
    </div>`;
  }

  function puntosDeViaje(v: any): [number, number][] {
    const pts: [number, number][] = [];
    if (v.lat != null && v.lng != null) pts.push([v.lat, v.lng]);
    for (const p of v.paradas || []) {
      if (p.destino_lat != null && p.destino_lng != null) pts.push([p.destino_lat, p.destino_lng]);
    }
    return pts;
  }

  function centrarEn(v: any, animar = true): void {
    if (!map || !L || !v) return;
    const pts = puntosDeViaje(v);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15, { animate: animar });
    } else {
      map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 16, animate: animar });
    }
  }

  function renderMapa(): void {
    if (!map || !L || !capa) return;
    capa.clearLayers();

    for (const v of viajes) {
      const esSel = seleccionado?.id === v.id;
      const recorrido: [number, number][] = Array.isArray(v.recorrido) ? v.recorrido : [];
      if (recorrido.length > 1) {
        L.polyline(recorrido, {
          color: esSel ? '#2563eb' : '#94a3b8',
          weight: esSel ? 4 : 2,
          opacity: esSel ? 0.7 : 0.4,
        }).addTo(capa);
      }

      (v.paradas || []).forEach((p: any, i: number) => {
        if (p.destino_lat == null || p.destino_lng == null) return;
        const marker = L.marker([p.destino_lat, p.destino_lng], {
          icon: iconoParada(p, i),
          zIndexOffset: 100,
        })
          .addTo(capa)
          .bindTooltip(`<strong>${esc(p.cliente_nombre)}</strong><br>${esc(p.destino_direccion || '')}`, {
            direction: 'top',
            offset: [0, -10],
          })
          .bindPopup(popupParadaHtml(p));
        marker.on('click', () => {
          seleccionadoId = v.id;
        });
      });

      const actual = paradaActual(v);
      if (actual && actual.destino_lat != null && actual.destino_lng != null && v.lat != null && v.lng != null) {
        const ruta = typeof actual.ruta_geo === 'string' && actual.ruta_geo
          ? decodePolyline(actual.ruta_geo)
          : [];
        if (ruta.length >= 2) {
          L.polyline(ruta, {
            color: '#2563eb',
            weight: esSel ? 4 : 2.5,
            opacity: esSel ? 0.8 : 0.4,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(capa);
        } else {
          L.polyline([[v.lat, v.lng], [actual.destino_lat, actual.destino_lng]], {
            color: '#60a5fa',
            weight: 2.5,
            dashArray: '6 8',
            opacity: esSel ? 0.85 : 0.4,
          }).addTo(capa);
        }
      }

      if (v.lat != null && v.lng != null) {
        const marker = L.marker([v.lat, v.lng], {
          icon: iconoAuto(v.rumbo),
          zIndexOffset: 500,
        })
          .addTo(capa)
          .bindTooltip(`<strong>${esc(v.conductor_nombre || 'Conductor')}</strong><br>Viaje #${esc(v.id)}`, {
            direction: 'top',
            offset: [0, -14],
          })
          .bindPopup(popupAutoHtml(v));
        marker.on('click', () => {
          seleccionadoId = v.id;
        });
      }
    }

    if (primeraVista) {
      primeraVista = false;
      if (seleccionado) centrarEn(seleccionado, false);
    }
  }

  async function cargar(silencioso = false): Promise<void> {
    if (!silencioso) cargando = true;
    try {
      const data = await api.getTrackingViajesActivos();
      if (destruido) return;
      viajes = Array.isArray(data) ? data : [];
      error = '';
      ultimaActualizacion = Date.now();
      if (seleccionadoId !== null && !viajes.some((v) => v.id === seleccionadoId)) {
        seleccionadoId = null;
      }
      renderMapa();
    } catch (e: any) {
      if (destruido) return;
      error = e?.message || 'No se pudieron cargar los viajes';
    } finally {
      cargando = false;
    }
  }

  function seleccionar(v: any): void {
    if (seleccionadoId === v.id) {
      centrarEn(v);
      return;
    }
    seleccionadoId = v.id;
    renderMapa();
    centrarEn(v);
  }

  async function finalizarViaje(v: any): Promise<void> {
    const nombre = v.conductor_nombre || 'conductor';
    if (!confirm(`¿Finalizar el viaje de ${nombre}? Se dejará de compartir la ubicación.`)) return;
    finalizando = v.id;
    try {
      await api.finalizarTrackingViaje(v.id);
      appStore.showToast('Viaje finalizado', 'success');
      await cargar(true);
    } catch (e: any) {
      appStore.alert(e?.message || 'No se pudo finalizar el viaje');
    } finally {
      finalizando = null;
    }
  }

  async function initMapa(): Promise<void> {
    L = await import('leaflet');
    (window as any).L = L;
    map = L.map(mapContainer, { zoomControl: true }).setView([-34.6037, -58.3816], 12);
    L.tileLayer(TILES_URL, { attribution: TILES_ATTRIBUTION, maxZoom: 20 }).addTo(map);
    capa = L.layerGroup().addTo(map);
    renderMapa();
  }

  onMount(() => {
    void initMapa().then(() => cargar());
    pollTimer = setInterval(() => {
      void cargar(true);
    }, 4000);
    tickTimer = setInterval(() => {
      ahora = Date.now();
    }, 1000);
  });

  onDestroy(() => {
    destruido = true;
    if (pollTimer) clearInterval(pollTimer);
    if (tickTimer) clearInterval(tickTimer);
    map?.remove();
    map = null;
  });
</script>

<div class="seg-wrapper">
  <aside class="panel">
    <div class="panel-head">
      <div class="panel-title">
        <h2>Viajes en vivo</h2>
        <p class="sub">
          {#if ultimaActualizacion}
            Actualizado {fmtAge(Math.max(0, Math.floor((ahora - ultimaActualizacion) / 1000)))}
          {:else}
            Conectando…
          {/if}
        </p>
      </div>
      <button type="button" class="btn-refresh" onclick={() => cargar()} disabled={cargando}>
        Actualizar
      </button>
    </div>

    {#if error}
      <div class="banner-error">{error}</div>
    {/if}

    {#if cargando && viajes.length === 0}
      <p class="empty">Cargando viajes…</p>
    {:else if viajes.length === 0}
      <div class="empty-card">
        <strong>No hay viajes activos</strong>
        <p>
          Cuando el conductor inicie un viaje desde la app móvil (Hoy → Armar viaje de entregas),
          lo vas a ver acá en el mapa, con su recorrido, las paradas y el tiempo estimado a la próxima entrega.
        </p>
      </div>
    {:else}
      <div class="cards">
        {#each viajes as v (v.id)}
          {@const esSel = seleccionado?.id === v.id}
          {@const edad = edadSegundos(v)}
          {@const malSenal = sinSenal(v)}
          {@const actual = paradaActual(v)}
          {@const entregadas = (v.paradas || []).filter((p: any) => p.estado === 'entregada').length}
          {@const total = (v.paradas || []).length}
          <div class="viaje-card" class:sel={esSel}>
            <button type="button" class="viaje-head" onclick={() => seleccionar(v)}>
              <div class="viaje-head-top">
                <span class="dots" class:off={malSenal}></span>
                <span class="nombre">{v.conductor_nombre || 'Conductor'}</span>
                <span class="viaje-id">#{v.id}</span>
              </div>
              <div class="viaje-meta">
                Salió {hora(v.iniciado_en) || '—'} · {entregadas}/{total} entregadas
              </div>
              <div class="viaje-senal" class:off={malSenal}>
                {#if edad != null}
                  {malSenal ? 'Sin señal' : 'En señal'} · última ubicación {fmtAge(edad)}
                {:else}
                  Esperando primera ubicación…
                {/if}
              </div>
            </button>

            {#if actual}
              {@const eta = etaRestante(actual)}
              <div class="proxima">
                <div class="proxima-label">
                  {actual.estado === 'en_camino' ? 'Yendo a' : 'Próxima parada'}
                </div>
                <div class="proxima-cliente">{actual.cliente_nombre}</div>
                {#if actual.destino_direccion}
                  <div class="proxima-dir">{actual.destino_direccion}</div>
                {/if}
                {#if eta != null && actual.estado === 'en_camino'}
                  <div class="proxima-eta">
                    Llega en <strong>≈ {fmtMin(eta)}</strong>
                    {#if actual.eta?.distancia_m != null} · {fmtDist(actual.eta.distancia_m)}{/if}
                    {#if actual.eta?.fuente === 'estimado'}<span class="tag-est">estimado</span>{/if}
                  </div>
                {/if}
              </div>
            {/if}

            {#if esSel}
              <div class="paradas">
                {#each v.paradas || [] as p, i (p.id)}
                  <div class="parada" class:hecha={p.estado === 'entregada'} class:camino={p.estado === 'en_camino'}>
                    <span class="parada-num">{p.estado === 'entregada' ? '✓' : i + 1}</span>
                    <div class="parada-info">
                      <div class="parada-cliente">{p.cliente_nombre}</div>
                      {#if p.destino_direccion}
                        <div class="parada-dir">{p.destino_direccion}</div>
                      {/if}
                    </div>
                    <span class="chip {p.estado}">
                      {p.estado === 'entregada' ? 'Entregada' : p.estado === 'en_camino' ? 'En camino' : 'Pendiente'}
                    </span>
                  </div>
                {/each}
              </div>
            {/if}

            <div class="viaje-actions">
              <button type="button" class="btn-mini" onclick={() => centrarEn(v)}>Centrar en mapa</button>
              <button
                type="button"
                class="btn-mini danger"
                disabled={finalizando === v.id}
                onclick={() => finalizarViaje(v)}
              >
                {finalizando === v.id ? 'Finalizando…' : 'Finalizar'}
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </aside>

  <div class="mapa-container" bind:this={mapContainer}></div>
</div>

<style>
  .seg-wrapper {
    display: flex;
    height: 100%;
    width: 100%;
    font-family: var(--font);
  }

  .panel {
    width: 350px;
    min-width: 310px;
    background: var(--bg-card);
    border-right: 1px solid var(--border);
    padding: 0.9rem 0.85rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    z-index: 10;
    overflow-y: auto;
  }

  .panel-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem;
    flex: none;
  }

  .panel-title h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 700;
    color: var(--text-primary);
  }

  .sub {
    margin: 0.2rem 0 0;
    font-size: 0.78rem;
    color: var(--text-muted);
  }

  .btn-refresh {
    flex: none;
    padding: 0.4rem 0.7rem;
    font-size: 0.8rem;
    font-weight: 600;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-card);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .btn-refresh:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .btn-refresh:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .banner-error {
    padding: 0.5rem 0.65rem;
    border-radius: var(--radius-md);
    background: rgba(220, 38, 38, 0.1);
    color: var(--danger);
    font-size: 0.8rem;
    word-break: break-word;
  }

  .empty {
    margin: 0;
    padding: 1rem 0;
    font-size: 0.88rem;
    color: var(--text-muted);
    text-align: center;
  }

  .empty-card {
    padding: 0.9rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-page);
    color: var(--text-secondary);
  }

  .empty-card strong {
    display: block;
    font-size: 0.92rem;
    color: var(--text-primary);
  }

  .empty-card p {
    margin: 0.4rem 0 0;
    font-size: 0.8rem;
    line-height: 1.45;
  }

  .cards {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .viaje-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-card);
    padding: 0.7rem;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    box-shadow: var(--shadow-sm);
  }

  .viaje-card.sel {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-light);
  }

  .viaje-head {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0;
    cursor: pointer;
    color: var(--text-primary);
  }

  .viaje-head-top {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .dots {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--success);
    box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.15);
    flex: none;
  }

  .dots.off {
    background: #f59e0b;
    box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.18);
  }

  .nombre {
    font-weight: 700;
    font-size: 0.95rem;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .viaje-id {
    font-size: 0.72rem;
    color: var(--text-muted);
    flex: none;
  }

  .viaje-meta {
    font-size: 0.78rem;
    color: var(--text-secondary);
  }

  .viaje-senal {
    font-size: 0.75rem;
    color: var(--success);
    font-weight: 600;
  }

  .viaje-senal.off {
    color: #b45309;
  }

  .proxima {
    padding: 0.55rem 0.6rem;
    border-radius: var(--radius-md);
    background: var(--bg-page);
    border: 1px solid var(--border-light);
  }

  .proxima-label {
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .proxima-cliente {
    margin-top: 0.15rem;
    font-weight: 600;
    font-size: 0.88rem;
    color: var(--text-primary);
  }

  .proxima-dir {
    margin-top: 0.05rem;
    font-size: 0.76rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .proxima-eta {
    margin-top: 0.35rem;
    font-size: 0.82rem;
    color: var(--text-primary);
  }

  .tag-est {
    margin-left: 0.4rem;
    padding: 0.1rem 0.4rem;
    border-radius: 999px;
    background: var(--bg-active);
    color: var(--text-muted);
    font-size: 0.68rem;
    font-weight: 600;
  }

  .paradas {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding-top: 0.15rem;
  }

  .parada {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.42rem 0.5rem;
    border: 1px solid var(--border-light);
    border-radius: var(--radius-md);
    background: var(--bg-card);
  }

  .parada.hecha {
    opacity: 0.72;
  }

  .parada.camino {
    border-color: #fdba74;
    background: rgba(234, 88, 12, 0.06);
  }

  .parada-num {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--bg-page);
    border: 1px solid var(--border);
    display: grid;
    place-items: center;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .parada.camino .parada-num {
    background: #ea580c;
    border-color: #ea580c;
    color: #fff;
  }

  .parada.hecha .parada-num {
    background: rgba(22, 163, 74, 0.12);
    border-color: transparent;
    color: var(--success);
  }

  .parada-info {
    flex: 1;
    min-width: 0;
  }

  .parada-cliente {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .parada-dir {
    font-size: 0.72rem;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip {
    flex: none;
    padding: 0.14rem 0.45rem;
    border-radius: 999px;
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    background: var(--bg-active);
    color: var(--text-secondary);
  }

  .chip.en_camino {
    background: rgba(234, 88, 12, 0.12);
    color: #c2410c;
  }

  .chip.entregada {
    background: rgba(22, 163, 74, 0.12);
    color: var(--success);
  }

  .viaje-actions {
    display: flex;
    gap: 0.4rem;
  }

  .btn-mini {
    flex: 1;
    padding: 0.42rem 0.55rem;
    font-size: 0.78rem;
    font-weight: 600;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-card);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .btn-mini:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .btn-mini.danger {
    color: var(--danger);
    border-color: rgba(220, 38, 38, 0.25);
    background: rgba(220, 38, 38, 0.06);
  }

  .btn-mini.danger:hover:not(:disabled) {
    background: rgba(220, 38, 38, 0.12);
  }

  .btn-mini:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .mapa-container {
    flex: 1;
    height: 100%;
    min-width: 0;
    background: #e5e7eb;
  }
</style>
