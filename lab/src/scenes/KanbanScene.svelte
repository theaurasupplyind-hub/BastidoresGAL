<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import { dur, tuning } from '../tuning.svelte.ts'

  type ColKey = 'PEDIDO' | 'EN_PROCESO' | 'LISTO' | 'ENTREGADO' | 'EN_ESPERA'
  type MainKey = Exclude<ColKey, 'EN_ESPERA'>

  interface Item {
    cantidad: number
    descripcion: string
  }

  interface FacturaCard {
    id: number
    numero: string
    cliente: string
    domicilio: string
    fecha: string
    tipo: 'Retira' | 'Envio' | 'Retiro y Envio'
    entrega: string
    col: ColKey
    items: Item[]
    noConfirmado?: boolean
    impresa?: boolean
    entregadoAt?: number
  }

  interface Pending {
    id: number
    source: ColKey
    startX: number
    startY: number
    wasSelected: boolean
    grabX: number
    grabY: number
    width: number
    height: number
  }

  interface DragState {
    id: number
    ids: number[]
    source: ColKey
    target: ColKey | null
    startX: number
    startY: number
    x: number
    y: number
    grabX: number
    grabY: number
    width: number
    height: number
    tilt: number
    lift: number
  }

  interface DropInfo {
    id: number
    rect: { left: number; top: number; width: number; height: number }
    tilt: number
    grabX: number
    grabY: number
  }

  const COLUMNS: Array<{ key: ColKey; title: string; icon: string; color: string }> = [
    { key: 'PEDIDO', title: 'Pedidos', icon: '📋', color: '#dc3545' },
    { key: 'EN_PROCESO', title: 'En Proceso', icon: '⚙', color: '#0dcaf0' },
    { key: 'LISTO', title: 'Listo', icon: '✅', color: '#198754' },
    { key: 'ENTREGADO', title: 'Entregados', icon: '🚚', color: '#6c757d' },
  ]
  const MAIN: MainKey[] = ['PEDIDO', 'EN_PROCESO', 'LISTO', 'ENTREGADO']
  const ESPERA_COLOR = '#3b82f6'

  function pad(n: number) {
    return String(n).padStart(2, '0')
  }

  function dateOffset(offset: number) {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
  }

  function parseFecha(s: string): Date {
    if (!s) return new Date(0)
    const [d, m, y] = s.split('/').map(Number)
    return new Date(y, m - 1, d)
  }

  function shortDate(s: string) {
    const p = s.split('/')
    return p.length === 3 ? `${p[0]}/${p[1]}` : s
  }

  function shortDia(s: string) {
    const d = parseFecha(s)
    if (!d.getTime()) return ''
    const dias = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
    return `${dias[d.getDay()]} ${d.getDate()}`
  }

  function getTipoBadge(tipo: string) {
    const labels: Record<string, string> = { Retira: 'Retira', Envio: 'Envío', 'Retiro y Envio': 'Ret+Env' }
    const colors: Record<string, string> = { Retira: '#6c757d', Envio: '#0d6efd', 'Retiro y Envio': '#6f42c1' }
    return { label: labels[tipo] || tipo, color: colors[tipo] || '#999' }
  }

  function getUrgencia(card: FacturaCard) {
    if (!card.entrega) return null
    const fe = parseFecha(card.entrega)
    if (!fe.getTime()) return null
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const days = Math.ceil((fe.getTime() - today.getTime()) / 86400000)
    if (days < 0) return { label: 'VENCIDO', color: '#fff', bg: '#dc3545' }
    if (days <= 3) return { label: 'URGENTE', color: '#fff', bg: '#e67e22' }
    if (days <= 7) return { label: 'PRONTO', color: '#854d0e', bg: '#fff3cd' }
    return { label: 'OK', color: '#fff', bg: '#16a34a' }
  }

  function colorOf(col: ColKey) {
    if (col === 'EN_ESPERA') return ESPERA_COLOR
    return COLUMNS.find((c) => c.key === col)?.color ?? '#6c757d'
  }

  function initialCards(): FacturaCard[] {
    return [
      {
        id: 1,
        numero: '0001-00001231',
        cliente: 'María González',
        domicilio: 'Av. Siempre Viva 742',
        fecha: dateOffset(-3),
        tipo: 'Retira',
        entrega: dateOffset(-2),
        col: 'PEDIDO',
        items: [
          { cantidad: 1, descripcion: 'Bastidor 30×40' },
          { cantidad: 2, descripcion: 'Vidrio 3 mm' },
        ],
      },
      {
        id: 2,
        numero: '0001-00001232',
        cliente: 'Carlos Pérez',
        domicilio: 'San Martín 1234 - 2° B',
        fecha: dateOffset(-2),
        tipo: 'Envio',
        entrega: dateOffset(2),
        col: 'PEDIDO',
        items: [{ cantidad: 1, descripcion: 'Espejo biselado 40×60' }],
      },
      {
        id: 3,
        numero: '0001-00001233',
        cliente: 'Lucía Fernández',
        domicilio: 'Belgrano 567',
        fecha: dateOffset(-1),
        tipo: 'Retiro y Envio',
        entrega: dateOffset(5),
        col: 'PEDIDO',
        items: [{ cantidad: 3, descripcion: 'Marco dorado 20×30' }],
        impresa: true,
      },
      {
        id: 4,
        numero: '0001-00001234',
        cliente: 'Taller Norte',
        domicilio: 'Ruta 9 km 12',
        fecha: dateOffset(0),
        tipo: 'Envio',
        entrega: dateOffset(15),
        col: 'PEDIDO',
        items: [{ cantidad: 1, descripcion: 'Cuadro 50×70' }],
        noConfirmado: true,
      },
      {
        id: 5,
        numero: '0001-00001228',
        cliente: 'Estudio Sur',
        domicilio: 'Mitre 890',
        fecha: dateOffset(-5),
        tipo: 'Retira',
        entrega: dateOffset(3),
        col: 'EN_PROCESO',
        items: [
          { cantidad: 2, descripcion: 'Bastidor 40×50' },
          { cantidad: 1, descripcion: 'Vidrio 4 mm' },
          { cantidad: 1, descripcion: 'Marco negro' },
        ],
      },
      {
        id: 6,
        numero: '0001-00001229',
        cliente: 'Julián Ríos',
        domicilio: 'Alsina 45',
        fecha: dateOffset(-4),
        tipo: 'Envio',
        entrega: dateOffset(6),
        col: 'EN_PROCESO',
        items: [{ cantidad: 1, descripcion: 'Bastidor 60×80' }],
      },
      {
        id: 7,
        numero: '0001-00001235',
        cliente: 'Ana Martínez',
        domicilio: 'Sarmiento 210',
        fecha: dateOffset(-6),
        tipo: 'Retira',
        entrega: dateOffset(1),
        col: 'LISTO',
        items: [{ cantidad: 1, descripcion: 'Espejo 30×40' }],
      },
      {
        id: 8,
        numero: '0001-00001236',
        cliente: 'Federico López',
        domicilio: 'Rivadavia 100',
        fecha: dateOffset(-9),
        tipo: 'Retira',
        entrega: dateOffset(0),
        col: 'ENTREGADO',
        items: [{ cantidad: 1, descripcion: 'Bastidor 80×100' }],
        entregadoAt: Date.now() - 86400000,
      },
      {
        id: 9,
        numero: '0001-00001237',
        cliente: 'Marta Silva',
        domicilio: 'Corrientes 555',
        fecha: dateOffset(-12),
        tipo: 'Envio',
        entrega: dateOffset(-2),
        col: 'ENTREGADO',
        items: [{ cantidad: 2, descripcion: 'Cuadro 30×40' }],
        entregadoAt: Date.now() - 3 * 86400000,
      },
      {
        id: 10,
        numero: '0001-00001238',
        cliente: 'Pablo Gómez',
        domicilio: '9 de Julio 333',
        fecha: dateOffset(-1),
        tipo: 'Envio',
        entrega: dateOffset(10),
        col: 'EN_ESPERA',
        items: [{ cantidad: 1, descripcion: 'Marco plateado 40×50' }],
      },
    ]
  }

  function sortCards(list: FacturaCard[], col: ColKey) {
    const result = [...list]
    if (col === 'ENTREGADO') {
      result.sort((a, b) => (b.entregadoAt ?? 0) - (a.entregadoAt ?? 0))
    } else if (col === 'PEDIDO') {
      result.sort(
        (a, b) =>
          Number(!!a.noConfirmado) - Number(!!b.noConfirmado) ||
          parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime()
      )
    } else {
      result.sort((a, b) => parseFecha(a.fecha).getTime() - parseFecha(b.fecha).getTime())
    }
    return result
  }

  let cards = $state<FacturaCard[]>(initialCards())
  let selected = $state<Set<number>>(new Set())
  let enEsperaOpen = $state(true)
  let helpOpen = $state(true)
  let boardEl = $state<HTMLDivElement | null>(null)
  let drag = $state<DragState | null>(null)
  let pending: Pending | null = null
  let demoTimer: ReturnType<typeof setTimeout> | undefined

  let draggedCard = $derived(drag ? (cards.find((card) => card.id === drag!.id) ?? null) : null)
  let draggedColor = $derived(drag ? colorOf(drag.source) : '#999')

  type CountStyle = 'actual' | 'fraccion' | 'burbuja' | 'barra'
  const COUNT_STYLES: Array<{ id: CountStyle; label: string }> = [
    { id: 'actual', label: 'Actual' },
    { id: 'fraccion', label: 'X / Y' },
    { id: 'burbuja', label: 'Burbuja' },
    { id: 'barra', label: 'Barra flotante' },
  ]
  const BREAKDOWN_COLS: Array<{ key: ColKey; title: string; color: string }> = [
    ...COLUMNS.map((c) => ({ key: c.key, title: c.title, color: c.color })),
    { key: 'EN_ESPERA', title: 'En espera', color: ESPERA_COLOR },
  ]

  let countStyle = $state<CountStyle>('actual')

  // Número de orden de cada tarjeta seleccionada (1, 2, 3...) según el orden de selección.
  let selectedOrder = $derived(new Map(Array.from(selected).map((id, index) => [id, index + 1])))
  let breakdown = $derived(
    BREAKDOWN_COLS.map((col) => ({
      ...col,
      count: cards.filter((card) => card.col === col.key && selected.has(card.id)).length,
    })).filter((col) => col.count > 0)
  )

  function selectedIn(col: ColKey) {
    return cards.filter((card) => card.col === col && selected.has(card.id)).length
  }

  function colTitle(col: ColKey) {
    return BREAKDOWN_COLS.find((c) => c.key === col)?.title ?? col
  }

  function cardsFor(col: ColKey) {
    return sortCards(
      cards.filter((card) => card.col === col),
      col
    )
  }

  function toggle(id: number) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected = next
  }

  function clearSelection() {
    if (selected.size > 0) selected = new Set()
  }

  function canMove(from: ColKey, to: ColKey) {
    if (from === to) return false
    if (from === 'EN_ESPERA') return to === 'LISTO' || to === 'ENTREGADO'
    if (to === 'EN_ESPERA') return from === 'LISTO' || from === 'ENTREGADO'
    return true
  }

  function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value))
  }

  function columnUnder(x: number, y: number): ColKey | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-col]')
    return (el?.dataset.col as ColKey) ?? null
  }

  function captureRects() {
    const map = new Map<string, DOMRect>()
    boardEl?.querySelectorAll<HTMLElement>('[data-card-id]').forEach((el) => {
      map.set(el.dataset.cardId!, el.getBoundingClientRect())
    })
    return map
  }

  function applyMove(ids: number[], to: ColKey) {
    const now = Date.now()
    cards = cards.map((card) =>
      ids.includes(card.id)
        ? { ...card, col: to, entregadoAt: to === 'ENTREGADO' ? now : undefined }
        : card
    )
  }

  function flip(before: Map<string, DOMRect>, dropped: DropInfo | null) {
    const ms = dur(tuning.kanbanFlip)
    if (!ms) return
    const easing = 'cubic-bezier(.22, 1, .36, 1)'

    boardEl?.querySelectorAll<HTMLElement>('[data-card-id]').forEach((el) => {
      const id = Number(el.dataset.cardId)
      const now = el.getBoundingClientRect()
      const from = dropped?.id === id ? dropped.rect : before.get(String(id))

      if (!from) {
        el.animate(
          [
            { opacity: 0, transform: 'scale(.94)' },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: ms * 0.55, easing, fill: 'both' }
        )
        return
      }

      const dx = from.left - now.left
      const dy = from.top - now.top
      const sx = now.width > 0 ? from.width / now.width : 1
      const sy = now.height > 0 ? from.height / now.height : 1
      const tilt = dropped?.id === id ? dropped.tilt : 0
      const originX = dropped?.id === id ? dropped.grabX : 0
      const originY = dropped?.id === id ? dropped.grabY : 0

      if (
        Math.abs(dx) < 0.5 &&
        Math.abs(dy) < 0.5 &&
        Math.abs(sx - 1) < 0.005 &&
        Math.abs(sy - 1) < 0.005 &&
        Math.abs(tilt) < 0.1
      ) {
        return
      }

      el.style.position = 'relative'
      el.style.zIndex = '3'
      const anim = el.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) rotate(${tilt}deg) scale(${sx}, ${sy})`,
            transformOrigin: `${originX}px ${originY}px`,
          },
          {
            transform: 'translate(0, 0) rotate(0deg) scale(1, 1)',
            transformOrigin: `${originX}px ${originY}px`,
          },
        ],
        { duration: ms, easing, fill: 'both' }
      )
      anim.finished
        .catch(() => {})
        .finally(() => {
          el.style.position = ''
          el.style.zIndex = ''
        })
    })
  }

  function moveSelected(from: ColKey, to: ColKey) {
    if (!canMove(from, to)) return
    const ids = cards.filter((card) => card.col === from && selected.has(card.id)).map((card) => card.id)
    if (ids.length === 0) return
    const before = captureRects()
    applyMove(ids, to)
    if (to === 'EN_ESPERA') enEsperaOpen = true
    tick().then(() => flip(before, null))
  }

  function onPointerDown(event: PointerEvent, card: FacturaCard) {
    if (event.button !== 0) return
    const el = event.currentTarget as HTMLElement
    const rect = el.getBoundingClientRect()
    const wasSelected = selected.has(card.id)

    pending = {
      id: card.id,
      source: card.col,
      startX: event.clientX,
      startY: event.clientY,
      wasSelected,
      grabX: event.clientX - rect.left,
      grabY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    }
    event.preventDefault()
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  }

  function onPointerMove(event: PointerEvent) {
    if (pending && !drag) {
      const dx = event.clientX - pending.startX
      const dy = event.clientY - pending.startY
      if (Math.hypot(dx, dy) < 5) return

      const state = pending
      // Igual que el dragstart real: si la tarjeta no estaba seleccionada,
      // el arrastre arranca con esa única selección.
      if (!state.wasSelected) selected = new Set([state.id])

      const ids = cards
        .filter((card) => card.col === state.source && selected.has(card.id))
        .map((card) => card.id)
      if (!ids.includes(state.id)) ids.push(state.id)

      drag = {
        id: state.id,
        ids,
        source: state.source,
        target: null,
        startX: state.startX,
        startY: state.startY,
        x: event.clientX,
        y: event.clientY,
        grabX: state.grabX,
        grabY: state.grabY,
        width: state.width,
        height: state.height,
        tilt: 0,
        lift: 0,
      }
      pending = null
    }

    if (!drag) return

    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    drag.x = event.clientX
    drag.y = event.clientY
    drag.tilt = clamp(dx * 0.06, -tuning.kanbanTilt, tuning.kanbanTilt)
    drag.lift = Math.min(1, Math.hypot(dx, dy) / 36)

    const over = columnUnder(event.clientX, event.clientY)
    drag.target = over && canMove(drag.source, over) ? over : null
  }

  function removeListeners() {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
  }

  function onPointerUp() {
    removeListeners()

    if (!drag) {
      if (pending) {
        toggle(pending.id)
        pending = null
      }
      return
    }

    const state = drag
    const over = columnUnder(state.x, state.y)
    const target = over && canMove(state.source, over) ? over : null
    const before = captureRects()
    const cloneRect = {
      left: state.x - state.grabX,
      top: state.y - state.grabY,
      width: state.width,
      height: state.height,
    }

    if (target) {
      applyMove(state.ids, target)
      if (target === 'EN_ESPERA') enEsperaOpen = true
    }

    drag = null
    tick().then(() => {
      flip(before, {
        id: state.id,
        rect: cloneRect,
        tilt: state.tilt,
        grabX: state.grabX,
        grabY: state.grabY,
      })
    })
  }

  function selectMixed() {
    const pedido = cardsFor('PEDIDO').slice(0, 2).map((card) => card.id)
    const proceso = cardsFor('EN_PROCESO').slice(0, 1).map((card) => card.id)
    selected = new Set([...pedido, ...proceso])
  }

  function demoMulti() {
    if (drag) return
    selected = new Set(cardsFor('PEDIDO').slice(0, 3).map((card) => card.id))
    clearTimeout(demoTimer)
    demoTimer = setTimeout(() => {
      moveSelected('PEDIDO', 'EN_PROCESO')
    }, 500)
  }

  function reset() {
    clearTimeout(demoTimer)
    removeListeners()
    drag = null
    pending = null
    cards = initialCards()
    selected = new Set()
    enEsperaOpen = true
    helpOpen = true
  }

  onDestroy(() => {
    clearTimeout(demoTimer)
    removeListeners()
  })
</script>

{#snippet cardInner(card: FacturaCard)}
  {@const tipo = getTipoBadge(card.tipo)}
  {@const urgencia = getUrgencia(card)}
  <div class="card-body">
    <div class="card-header-row">
      <span class="card-cliente">{card.cliente}</span>
      <span class="card-fecha">{shortDate(card.fecha)}</span>
    </div>

    {#if card.noConfirmado}
      <div class="card-no-confirmado-badge">⏳ No Confirmado</div>
    {/if}

    {#if card.domicilio}
      <div class="card-addr">{card.domicilio}</div>
    {/if}

    <div class="card-entrega">
      <span class="badge" style="background: {tipo.color};">{tipo.label}</span>
      {#if card.entrega}
        <span class="badge badge-fecha">📅 {shortDia(card.entrega)}</span>
      {/if}
      {#if card.col === 'ENTREGADO'}
        <span class="badge badge-entregado">✓ ENTREGADO</span>
      {:else if urgencia}
        <span class="badge" style="background: {urgencia.bg}; color: {urgencia.color};">{urgencia.label}</span>
      {/if}
      {#if card.impresa}
        <span class="badge-print" title="Impresa">🖨</span>
      {/if}
    </div>

    {#if card.items.length > 0}
      <div class="card-items">
        <span class="item-preview">{card.items[0].cantidad}x {card.items[0].descripcion}</span>
        {#if card.items.length > 1}
          <span class="item-more">Ver +{card.items.length - 1}</span>
        {/if}
      </div>
    {:else}
      <div class="card-items empty">(sin items)</div>
    {/if}

    <div class="card-sep"></div>
    <div class="card-footer">
      <span class="card-num">N° {card.numero}</span>
      <span class="card-open">→</span>
    </div>
  </div>
{/snippet}

{#snippet colCount(col: ColKey, total: number)}
  {@const sel = selectedIn(col)}
  {#if countStyle !== 'actual' && sel > 0}
    <span class="gal-count gal-count-sel style-{countStyle}">
      {#if countStyle === 'burbuja'}
        <b class="c-circle">{sel}</b><span>/{total}</span>
      {:else if countStyle === 'barra'}
        <i class="c-pulse"></i><b>{sel}</b><span>/{total}</span>
      {:else}
        <b>{sel}</b><span>/{total}</span>
      {/if}
    </span>
  {:else}
    <span class="gal-count">{total}</span>
  {/if}
{/snippet}

{#snippet cardItem(card: FacturaCard)}
  <div
    class="gal-card"
    class:selected={selected.has(card.id)}
    class:no-confirmado={card.noConfirmado}
    data-card-id={card.id}
    data-count={selectedOrder.get(card.id) ?? ''}
    style="--col-color: {colorOf(card.col)};"
    role="button"
    tabindex="0"
    onpointerdown={(event) => onPointerDown(event, card)}
    onclick={(event) => event.stopPropagation()}
    onkeydown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault()
        toggle(card.id)
      } else if (event.key === 'Escape') {
        clearSelection()
      }
    }}
  >
    {@render cardInner(card)}
  </div>
{/snippet}

<div
  class="scene"
  class:style-fraccion={countStyle === 'fraccion'}
  class:style-burbuja={countStyle === 'burbuja'}
  class:style-barra={countStyle === 'barra'}
>
  <div class="scene-head">
    <div>
      <h2>Kanban real: multifunción</h2>
      <p>
        Mismas columnas, tarjetas y selección múltiple que <code>Kanban.svelte</code>. Probá las
        distintas formas de mostrar las cantidades al multiseleccionar.
      </p>
    </div>
    <div class="actions">
      <button type="button" class="btn" onclick={selectMixed}>Selección mixta</button>
      <button type="button" class="btn primary" onclick={demoMulti}>Demo multifunción</button>
      <button type="button" class="btn" onclick={reset}>Reiniciar</button>
    </div>
  </div>

  <div class="count-picker">
    <span class="count-picker-label">Cantidades al multiseleccionar</span>
    {#each COUNT_STYLES as style (style.id)}
      <button type="button" class:active={countStyle === style.id} onclick={() => (countStyle = style.id)}>
        {style.label}
      </button>
    {/each}
    <span class="count-picker-hint">Seleccioná varias para comparar</span>
  </div>

  {#if helpOpen}
    <div class="gal-help">
      <div class="gal-help-body">
        <span class="gal-help-icon">🖱</span>
        <div class="gal-help-texts">
          <p><strong>Click</strong> en cualquier tarjeta para seleccionarla</p>
          <p>Hacé <strong>click en varias</strong> para seleccionar múltiples</p>
          <p><strong>Arrastralas</strong> a otra columna para moverlas juntas</p>
        </div>
      </div>
      <div class="gal-help-actions">
        <button type="button" class="gal-help-btn" onclick={() => (helpOpen = false)}>Entendido</button>
        <button type="button" class="gal-help-btn ghost" onclick={() => (helpOpen = false)}>No mostrar más</button>
      </div>
    </div>
  {/if}

  <div class="gal-board-scroll">
    <div class="gal-board" class:is-dragging={!!drag} bind:this={boardEl}>
      {#each COLUMNS.slice(0, 3) as col, i (col.key)}
        <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
        <section
          class="gal-col"
          class:is-target={drag?.target === col.key}
          data-col={col.key}
          style="grid-column: {i * 2 + 1}; grid-row: 1 / 3; --col-color: {col.color};"
          onclick={clearSelection}
        >
          <header class="gal-col-head">
            <span class="gal-col-title">{col.icon} {col.title}</span>
            {@render colCount(col.key, cardsFor(col.key).length)}
          </header>
          <div class="gal-col-body">
            {#each cardsFor(col.key) as card (card.id)}
              {@render cardItem(card)}
            {/each}
            {#if cardsFor(col.key).length === 0}
              <div class="gal-empty">Sin facturas</div>
            {/if}
          </div>
        </section>

        <div class="gal-nav" style="grid-column: {i * 2 + 2}; grid-row: 1 / 3;">
          <button
            type="button"
            class="gal-nav-btn"
            title="Mover seleccionados a {COLUMNS[i + 1].title}"
            disabled={selected.size === 0}
            onclick={() => moveSelected(MAIN[i], MAIN[i + 1])}
          >›</button>
          <button
            type="button"
            class="gal-nav-btn"
            title="Mover seleccionados a {col.title}"
            disabled={selected.size === 0}
            onclick={() => moveSelected(MAIN[i + 1], MAIN[i])}
          >‹</button>
        </div>
      {/each}

      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <section
        class="gal-col"
        class:is-target={drag?.target === 'ENTREGADO'}
        data-col="ENTREGADO"
        style="grid-column: 7; grid-row: {enEsperaOpen ? '1 / 2' : '1 / 3'}; --col-color: #6c757d;"
        onclick={clearSelection}
      >
        <header class="gal-col-head">
          <span class="gal-col-title">🚚 Entregados</span>
          {@render colCount('ENTREGADO', cardsFor('ENTREGADO').length)}
        </header>
        <div class="gal-col-body">
          {#each cardsFor('ENTREGADO') as card (card.id)}
            {@render cardItem(card)}
          {/each}
          {#if cardsFor('ENTREGADO').length === 0}
            <div class="gal-empty">Sin facturas</div>
          {/if}
        </div>
      </section>

      <section
        class="gal-col en-espera"
        class:collapsed={!enEsperaOpen}
        class:is-target={drag?.target === 'EN_ESPERA'}
        data-col="EN_ESPERA"
        style="grid-column: 7; grid-row: 2 / 3; --col-color: #3b82f6;"
      >
        <header
          class="gal-col-head en-espera-head"
          onclick={(event) => {
            event.stopPropagation()
            enEsperaOpen = !enEsperaOpen
          }}
          role="button"
          tabindex="0"
          onkeydown={(event) => {
            if (event.key === 'Enter') enEsperaOpen = !enEsperaOpen
          }}
        >
          <span class="gal-col-title">{enEsperaOpen ? '▼' : '▶'} ⏳ En espera</span>
          {@render colCount('EN_ESPERA', cardsFor('EN_ESPERA').length)}
        </header>
        {#if enEsperaOpen}
          <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
          <div class="gal-col-body" onclick={clearSelection}>
            {#each cardsFor('EN_ESPERA') as card (card.id)}
              {@render cardItem(card)}
            {/each}
            {#if cardsFor('EN_ESPERA').length === 0}
              <div class="gal-empty">Sin facturas en espera</div>
            {/if}
          </div>
        {/if}
      </section>
    </div>
  </div>

  {#if selected.size > 0}
    <div class="gal-footer" class:is-floating={countStyle === 'barra'} class:is-bubble={countStyle === 'burbuja'}>
      {#if countStyle === 'burbuja' || countStyle === 'barra'}
        <span class="gal-footer-bubble">{selected.size}</span>
        <span class="gal-footer-label">seleccionada(s)</span>
      {:else}
        <span class="gal-footer-count">{selected.size} seleccionada(s)</span>
      {/if}

      {#if countStyle !== 'actual'}
        <div class="gal-breakdown">
          {#each breakdown as item (item.key)}
            <span class="gal-breakdown-chip" style="--chip: {item.color};"><i></i>{item.count} {item.title}</span>
          {/each}
        </div>
      {/if}

      {#if countStyle === 'actual' || countStyle === 'fraccion'}
        <span class="gal-footer-hint">Arrastrá o usá ‹ › para moverlas</span>
      {/if}

      <button type="button" class="gal-footer-deselect" onclick={clearSelection}>✕ Deseleccionar</button>
    </div>
  {/if}

  <p class="hint">
    Selección múltiple real: click en varias, se mueven juntas a otra columna. Las tarjetas, columnas
    y badges son los de <code>Kanban.svelte</code>; el FLIP de <code>{tuning.kanbanFlip} ms</code> y
    el tilt son la capa nueva.
  </p>
</div>

{#if drag && draggedCard}
  <div
    class="gal-floating"
    class:multi={drag.ids.length > 1}
    class:style-fraccion={countStyle === 'fraccion'}
    class:style-burbuja={countStyle === 'burbuja'}
    class:style-barra={countStyle === 'barra'}
    style="width: {drag.width}px; height: {drag.height}px; --col-color: {draggedColor}; --lift: {drag.lift}; transform: translate3d({drag.x - drag.grabX}px, {drag.y - drag.grabY}px, 0) rotate({drag.tilt}deg) scale({1 + drag.lift * 0.03}); transform-origin: {drag.grabX}px {drag.grabY}px;"
  >
    <div class="gal-card selected floating-card" data-count={selectedOrder.get(draggedCard.id) ?? ''}>
      {@render cardInner(draggedCard)}
    </div>
    {#if drag.ids.length > 1 || countStyle !== 'actual'}
      {#if countStyle === 'burbuja'}
        <span class="gal-floating-count bubble">{drag.ids.length}</span>
      {:else if countStyle === 'barra'}
        <span class="gal-floating-count bar"><b>{drag.ids.length}</b> → {drag.target ? colTitle(drag.target) : 'soltá en una columna'}</span>
      {:else if countStyle === 'fraccion'}
        <span class="gal-floating-count frac">
          <b>{drag.ids.length}</b>
          {#if selected.size !== drag.ids.length}de {selected.size}{:else}tarjeta{drag.ids.length === 1 ? '' : 's'}{/if}
        </span>
      {:else}
        <span class="gal-floating-count">{drag.ids.length} tarjeta{drag.ids.length === 1 ? '' : 's'}</span>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .scene {
    display: flex;
    flex-direction: column;
    gap: 0.86rem;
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
    max-width: 50rem;
    font-size: 0.82rem;
    color: var(--text-muted);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    flex-wrap: wrap;
  }

  .count-picker {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    flex-wrap: wrap;
    padding: 0.36rem 0.57rem;
    border: 1px solid var(--border-light);
    border-radius: 0.57rem;
    background: var(--bg-card);
  }

  .count-picker-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .count-picker button {
    padding: 0.21rem 0.64rem;
    border: 1px solid var(--border-light);
    border-radius: 99rem;
    background: var(--bg-inset);
    color: var(--text-secondary);
    font: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s,
      border-color 0.15s,
      color 0.15s,
      transform 90ms var(--ease-out);
  }

  .count-picker button:hover {
    color: var(--text-primary);
  }

  .count-picker button.active {
    border-color: var(--accent);
    background: var(--accent);
    color: #fff;
  }

  .count-picker button:active {
    transform: scale(var(--press-scale));
  }

  .count-picker-hint {
    margin-left: auto;
    font-size: 0.72rem;
    color: var(--text-muted);
  }

  .gal-help {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.64rem 0.86rem;
    background: #dbeafe;
    border: 1px solid #93c5fd;
    border-radius: 0.57rem;
    color: #1e40af;
    font-size: 0.82rem;
    line-height: 1.45;
  }

  .gal-help-body {
    display: flex;
    gap: 0.64rem;
  }

  .gal-help-icon {
    font-size: 1rem;
    line-height: 1.3;
  }

  .gal-help-texts p {
    margin: 0;
  }

  .gal-help-actions {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    flex-shrink: 0;
  }

  .gal-help-btn {
    padding: 0.29rem 0.64rem;
    border: 1px solid #60a5fa;
    border-radius: 0.36rem;
    background: #eff6ff;
    color: #1e40af;
    font: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s,
      transform 90ms var(--ease-out);
  }

  .gal-help-btn:hover {
    background: #dbeafe;
  }

  .gal-help-btn:active {
    transform: scale(var(--press-scale));
  }

  .gal-help-btn.ghost {
    background: transparent;
    border-color: #93c5fd;
  }

  .gal-board-scroll {
    overflow-x: auto;
    padding-bottom: 0.29rem;
  }

  .gal-board {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1.12fr);
    grid-template-rows: 1fr 1fr;
    height: 34rem;
    min-width: 56rem;
    gap: 0;
    user-select: none;
  }

  .gal-board.is-dragging {
    cursor: grabbing;
  }

  .gal-nav {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.29rem;
    padding: 0 0.29rem;
  }

  .gal-nav-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.71rem;
    height: 1.71rem;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 0.29rem;
    background: var(--bg-card);
    color: var(--text-secondary);
    font-size: 1.1rem;
    line-height: 1;
    cursor: pointer;
    transition:
      background-color 0.12s,
      border-color 0.12s,
      color 0.12s,
      transform 90ms var(--ease-out);
  }

  .gal-nav-btn:hover:not(:disabled) {
    background: var(--accent-light);
    border-color: var(--accent);
    color: var(--accent);
  }

  .gal-nav-btn:active:not(:disabled) {
    transform: scale(var(--press-scale));
  }

  .gal-nav-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .gal-col {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    border: 2px solid transparent;
    border-radius: 0.57rem;
    background: var(--bg-hover);
    transition:
      border-color 0.15s,
      box-shadow 0.15s,
      background-color 0.15s;
  }

  .gal-col.is-target {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 15%, transparent);
    background: var(--accent-light);
  }

  .gal-col.en-espera.collapsed {
    align-self: end;
    height: min-content;
  }

  .gal-col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.43rem;
    padding: 0.64rem 0.72rem;
    background: var(--col-color);
    color: #fff;
    font-size: 0.92rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .en-espera-head {
    cursor: pointer;
  }

  .gal-col-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .gal-count {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0.07rem 0.5rem;
    border-radius: 99rem;
    background: rgba(255, 255, 255, 0.25);
    font-size: 0.78rem;
    font-weight: 700;
  }

  .gal-count-sel {
    background: #fff;
    color: var(--col-color);
    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
  }

  .gal-count-sel b {
    font-size: 0.86rem;
    font-weight: 800;
  }

  .style-burbuja .gal-count-sel {
    padding-left: 2px;
  }

  .c-circle {
    display: grid;
    place-items: center;
    width: 1.2rem;
    height: 1.2rem;
    border-radius: 50%;
    background: var(--col-color);
    color: #fff;
    font-size: 0.72rem;
    font-weight: 800;
  }

  .c-pulse {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--col-color);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--col-color) 22%, transparent);
  }

  .gal-col-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0.36rem;
    display: flex;
    flex-direction: column;
    gap: 0.36rem;
  }

  .gal-empty {
    padding: 1rem;
    text-align: center;
    color: var(--text-muted);
    font-size: 0.76rem;
  }

  .gal-card {
    position: relative;
    flex-shrink: 0;
    min-height: 6.43rem;
    overflow: hidden;
    border: 2px solid var(--border);
    border-radius: 0.43rem;
    background: var(--bg-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
    cursor: grab;
    user-select: none;
    touch-action: none;
    transition:
      border-color 0.12s,
      box-shadow 0.12s,
      opacity 0.15s,
      transform 90ms var(--ease-out);
  }

  .gal-card:hover {
    border-color: var(--text-muted);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  }

  .gal-card:active {
    cursor: grabbing;
  }

  .gal-card.selected {
    border-color: var(--col-color);
    box-shadow: 0 0 0 2px var(--col-color);
  }

  .gal-card.selected::after {
    content: '✓';
    position: absolute;
    top: 3px;
    right: 3px;
    width: 1.14rem;
    height: 1.14rem;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--col-color);
    color: #fff;
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 1;
  }

  /* Opciones de “cantidades”: el check pasa a ser el número de orden. */
  .style-fraccion .gal-card.selected::after,
  .style-barra .gal-card.selected::after {
    content: attr(data-count);
    font-size: 0.72rem;
  }

  .style-burbuja .gal-card.selected::after {
    width: 1.45rem;
    height: 1.45rem;
    border: 2px solid #fff;
    font-size: 0.78rem;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
  }

  .style-barra .gal-card.selected::after {
    box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.4);
  }

  .gal-card.no-confirmado {
    opacity: 0.55;
  }

  .card-body {
    display: flex;
    flex-direction: column;
    gap: 0.29rem;
    padding: 0.43rem 0.57rem;
  }

  .card-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.43rem;
  }

  .card-cliente {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.02rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .card-fecha {
    flex-shrink: 0;
    font-size: 0.78rem;
    color: var(--text-muted);
  }

  .card-addr {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.78rem;
    color: var(--text-muted);
  }

  .card-entrega {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.36rem;
  }

  .badge {
    display: inline-block;
    padding: 0.07rem 0.43rem;
    border-radius: 0.21rem;
    font-size: 0.68rem;
    font-weight: 700;
    color: #fff;
    white-space: nowrap;
    line-height: 1.4;
  }

  .badge-fecha {
    background: var(--bg-hover);
    color: var(--text-secondary);
  }

  .badge-entregado {
    background: #16a34a;
    color: #fff;
  }

  .badge-print {
    font-size: 0.8rem;
    opacity: 0.7;
  }

  .card-no-confirmado-badge {
    width: fit-content;
    padding: 0.07rem 0.36rem;
    border-radius: 0.21rem;
    background: #fef3c7;
    color: #92400e;
    font-size: 0.66rem;
    font-weight: 700;
  }

  .card-items {
    display: flex;
    align-items: center;
    gap: 0.29rem;
    font-size: 0.84rem;
  }

  .card-items.empty {
    color: var(--text-muted);
    font-style: italic;
  }

  .item-preview {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    color: var(--text-primary);
  }

  .item-more {
    flex-shrink: 0;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--accent);
    white-space: nowrap;
  }

  .card-sep {
    height: 1px;
    margin: 0.14rem 0;
    background: var(--border-light);
  }

  .card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .card-num {
    font-size: 0.68rem;
    color: var(--text-muted);
  }

  .card-open {
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .gal-footer {
    display: flex;
    align-items: center;
    gap: 0.57rem;
    padding: 0.5rem 0.86rem;
    border: 1px solid var(--border);
    border-radius: 0.57rem;
    background: var(--bg-card);
  }

  .gal-footer-count {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--accent);
  }

  .gal-footer-hint {
    margin-left: auto;
    font-size: 0.76rem;
    color: var(--text-muted);
  }

  .gal-footer-deselect {
    padding: 0.36rem 0.79rem;
    border: 1px solid var(--border);
    border-radius: 0.36rem;
    background: var(--bg-card);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.12s,
      border-color 0.12s,
      transform 90ms var(--ease-out);
  }

  .gal-footer-deselect:hover {
    background: var(--bg-hover);
    border-color: var(--border-focus);
  }

  .gal-footer-deselect:active {
    transform: scale(var(--press-scale));
  }

  .gal-footer.is-bubble {
    border-radius: 0.86rem;
  }

  .gal-footer-bubble {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font-size: 0.9rem;
    font-weight: 800;
  }

  .gal-footer-label {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--accent);
  }

  .gal-breakdown {
    display: flex;
    flex-wrap: wrap;
    gap: 0.36rem;
    margin-left: 0.29rem;
  }

  .gal-breakdown-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.29rem;
    padding: 0.14rem 0.5rem;
    border: 1px solid var(--border-light);
    border-radius: 99rem;
    background: var(--bg-inset);
    font-size: 0.74rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .gal-breakdown-chip i {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--chip);
  }

  /* Barra flotante: queda fija abajo del escenario, centrada en el área del lab. */
  .gal-footer.is-floating {
    position: fixed;
    left: calc((100vw - 21rem) / 2);
    bottom: 1.14rem;
    z-index: 60;
    max-width: calc(100vw - 2rem);
    padding: 0.5rem 1rem;
    border-radius: 99rem;
    box-shadow: var(--shadow-lg);
    transform: translateX(-50%);
    flex-wrap: wrap;
  }

  @media (max-width: 900px) {
    .gal-footer.is-floating {
      left: 50%;
    }
  }

  .gal-floating {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 80;
    pointer-events: none;
    will-change: transform;
  }

  .gal-floating.multi::before,
  .gal-floating.multi::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border: 2px solid var(--border);
    border-radius: 0.43rem;
    background: var(--bg-card);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  }

  .gal-floating.multi::before {
    transform: translate(4px, 4px) rotate(1.6deg);
  }

  .gal-floating.multi::after {
    transform: translate(8px, 8px) rotate(3.2deg);
  }

  .floating-card {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    cursor: grabbing;
    border-color: var(--col-color);
    box-shadow: 0 calc(12px * var(--lift, 1)) calc(32px * var(--lift, 1)) rgba(0, 0, 0, calc(0.22 * var(--lift, 1)));
  }

  .gal-floating-count {
    position: absolute;
    top: -12px;
    left: 50%;
    transform: translateX(-50%);
    padding: 0.14rem 0.5rem;
    border-radius: 99rem;
    background: var(--accent);
    color: #fff;
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
  }

  .gal-floating-count.frac b {
    font-weight: 800;
  }

  .gal-floating-count.bubble {
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: grid;
    place-items: center;
    width: 2.7rem;
    height: 2.7rem;
    padding: 0;
    border: 2px solid #fff;
    border-radius: 50%;
    font-size: 1.05rem;
    font-weight: 800;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
  }

  .gal-floating-count.bar {
    padding: 0.21rem 0.64rem;
    background: var(--accent);
    font-size: 0.74rem;
  }

  .hint {
    font-size: 0.79rem;
    color: var(--text-muted);
  }
</style>
