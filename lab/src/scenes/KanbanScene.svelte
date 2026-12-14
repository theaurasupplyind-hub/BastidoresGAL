<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import { dur, tuning } from '../tuning.svelte.ts'

  type Status = 'todo' | 'doing' | 'done'

  interface Card {
    id: number
    title: string
    status: Status
    tag: string
  }

  interface DragState {
    id: number
    fromStatus: Status
    targetStatus: Status
    targetIndex: number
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

  const columns: Array<{ id: Status; title: string; color: string }> = [
    { id: 'todo', title: 'Pendiente', color: '#d97706' },
    { id: 'doing', title: 'En proceso', color: '#2563eb' },
    { id: 'done', title: 'Hecha', color: '#16a34a' },
  ]

  function initialCards(): Card[] {
    return [
      { id: 1, title: 'Llamar a María por el marco', status: 'todo', tag: 'entrega' },
      { id: 2, title: 'Presupuesto bastidor 40×50', status: 'todo', tag: 'presupuesto' },
      { id: 3, title: 'Cortar vidrio 3 mm', status: 'doing', tag: 'taller' },
      { id: 4, title: 'Entregar pedido de Carlos', status: 'done', tag: 'entrega' },
    ]
  }

  let cards = $state<Card[]>(initialCards())
  let drag = $state<DragState | null>(null)
  let boardEl = $state<HTMLDivElement | null>(null)

  let draggedCard = $derived(drag ? (cards.find((card) => card.id === drag!.id) ?? null) : null)

  function cardsIn(status: Status) {
    return cards.filter((card) => card.status === status)
  }

  // Cuando el destino es la misma columna, la carta se representa con el slot.
  function renderCards(status: Status) {
    return cards.filter(
      (card) =>
        card.status === status &&
        !(drag && card.id === drag.id && drag.fromStatus === status && drag.targetStatus === status)
    )
  }

  function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value))
  }

  function columnUnder(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>('.kanban-column') ?? null
  }

  function onPointerDown(event: PointerEvent, card: Card) {
    if (event.button !== 0) return
    const el = event.currentTarget as HTMLElement
    const rect = el.getBoundingClientRect()
    const index = cardsIn(card.status).findIndex((item) => item.id === card.id)
    drag = {
      id: card.id,
      fromStatus: card.status,
      targetStatus: card.status,
      targetIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      grabX: event.clientX - rect.left,
      grabY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      tilt: 0,
      lift: 0,
    }
    event.preventDefault()
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    drag.x = event.clientX
    drag.y = event.clientY
    drag.tilt = clamp(dx * 0.06, -tuning.kanbanTilt, tuning.kanbanTilt)
    drag.lift = Math.min(1, Math.hypot(dx, dy) / 36)

    const column = columnUnder(event.clientX, event.clientY)
    if (!column) return
    const status = column.dataset.status as Status
    const cardsEl = [...column.querySelectorAll<HTMLElement>('[data-card-id]')].filter(
      (el) => Number(el.dataset.cardId) !== drag!.id
    )
    let index = cardsEl.findIndex((el) => {
      const rect = el.getBoundingClientRect()
      return event.clientY < rect.top + rect.height / 2
    })
    if (index === -1) index = cardsEl.length
    drag.targetStatus = status
    drag.targetIndex = index
  }

  function captureCardRects() {
    const map = new Map<string, DOMRect>()
    boardEl?.querySelectorAll<HTMLElement>('[data-card-id]').forEach((el) => {
      map.set(el.dataset.cardId!, el.getBoundingClientRect())
    })
    return map
  }

  function moveCard(id: number, status: Status, index: number) {
    const card = cards.find((item) => item.id === id)
    if (!card) return
    const rest = cards.filter((item) => item.id !== id)
    const targetCards = rest.filter((item) => item.status === status)
    const beforeId = targetCards[Math.min(index, targetCards.length)]?.id ?? null
    let at: number
    if (beforeId != null) {
      at = rest.findIndex((item) => item.id === beforeId)
    } else if (targetCards.length > 0) {
      at = rest.findIndex((item) => item.id === targetCards[targetCards.length - 1].id) + 1
    } else {
      at = rest.length
    }
    const next = [...rest]
    next.splice(at, 0, { ...card, status })
    cards = next
  }

  function onPointerUp() {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    if (!drag) return

    const state = drag
    const over = columnUnder(state.x, state.y)
    const cloneRect = {
      left: state.x - state.grabX,
      top: state.y - state.grabY,
      width: state.width,
      height: state.height,
    }
    const before = captureCardRects()

    if (over) moveCard(state.id, state.targetStatus, state.targetIndex)
    drag = null

    tick().then(() => {
      flipCards(
        before,
        over
          ? {
              id: state.id,
              rect: cloneRect,
              tilt: state.tilt,
              grabX: state.grabX,
              grabY: state.grabY,
            }
          : null
      )
    })
  }

  interface DropInfo {
    id: number
    rect: { left: number; top: number; width: number; height: number }
    tilt: number
    grabX: number
    grabY: number
  }

  function flipCards(before: Map<string, DOMRect>, dropped: DropInfo | null) {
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
          { transform: 'translate(0, 0) rotate(0deg) scale(1, 1)', transformOrigin: `${originX}px ${originY}px` },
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

  function demoMove() {
    const card = cards.find((item) => item.status === 'todo')
    if (!card) return
    const el = boardEl?.querySelector<HTMLElement>(`[data-card-id="${card.id}"]`)
    const rect = el?.getBoundingClientRect()
    const before = captureCardRects()
    moveCard(card.id, 'doing', 0)
    tick().then(() => {
      flipCards(
        before,
        rect
          ? {
              id: card.id,
              rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
              tilt: 0,
              grabX: rect.width / 2,
              grabY: rect.height / 2,
            }
          : null
      )
    })
  }

  function reset() {
    drag = null
    cards = initialCards()
  }

  onDestroy(() => {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
  })
</script>

{#snippet cardBody(card: Card)}
  <span class="kanban-grip" aria-hidden="true">⠿</span>
  <span class="kanban-title">{card.title}</span>
  <span class="kanban-tag">{card.tag}</span>
{/snippet}

<div class="scene">
  <div class="scene-head">
    <div>
      <h2>Kanban: levantar y soltar</h2>
      <p>
        Copia del board de stepbro: la carta se levanta con tilt y sombra, el original queda como
        hueco y al soltar se acomoda con FLIP de <code>{tuning.kanbanFlip} ms</code>.
      </p>
    </div>
    <div class="actions">
      <button type="button" class="btn" onclick={demoMove}>Mover una (demo)</button>
      <button type="button" class="btn" onclick={reset}>Reiniciar</button>
    </div>
  </div>

  <div class="board" class:is-dragging={!!drag} bind:this={boardEl}>
    {#each columns as column (column.id)}
      <section
        class="kanban-column"
        class:is-target={drag?.targetStatus === column.id}
        data-status={column.id}
      >
        <header class="kanban-column-head">
          <span class="kanban-dot" style:background={column.color}></span>
          <span class="kanban-column-title">{column.title}</span>
          <span class="kanban-count">{cardsIn(column.id).length}</span>
        </header>

        <div class="kanban-cards">
          {#each renderCards(column.id) as card, index (card.id)}
            {#if drag && drag.targetStatus === column.id && drag.targetIndex === index}
              <div class="kanban-slot" style:height="{drag.height}px"></div>
            {/if}

            <div
              class="kanban-card"
              class:is-placeholder={drag?.id === card.id}
              data-card-id={card.id}
              tabindex="0"
              role="button"
              aria-label={`Mover ${card.title}`}
              onpointerdown={(event) => onPointerDown(event, card)}
            >
              {@render cardBody(card)}
            </div>
          {/each}

          {#if drag && drag.targetStatus === column.id && drag.targetIndex >= renderCards(column.id).length}
            <div class="kanban-slot" style:height="{drag.height}px"></div>
          {/if}

          {#if cardsIn(column.id).length === 0 && !(drag && drag.targetStatus === column.id)}
            <div class="kanban-empty">Soltá una tarea</div>
          {/if}
        </div>
      </section>
    {/each}
  </div>

  <p class="hint">
    Arrastrá desde cualquier carta. <strong>Mover una (demo)</strong> dispara el mismo FLIP sin
    drag. Los valores salen del board real: <code>0.62 s</code>, tilt y <code>scale(1.03)</code>.
  </p>
</div>

{#if drag && draggedCard}
  <div
    class="kanban-floating"
    style:width="{drag.width}px"
    style:height="{drag.height}px"
    style:transform={`translate3d(${drag.x - drag.grabX}px, ${drag.y - drag.grabY}px, 0) rotate(${drag.tilt}deg) scale(${1 + drag.lift * 0.03})`}
    style:transform-origin="{drag.grabX}px {drag.grabY}px"
    style:--lift={drag.lift}
  >
    <div class="kanban-card floating-card">
      {@render cardBody(draggedCard)}
    </div>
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
    max-width: 48rem;
    font-size: 0.82rem;
    color: var(--text-muted);
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    flex-wrap: wrap;
  }

  .board {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.86rem;
    align-items: start;
    user-select: none;
  }

  .board.is-dragging {
    cursor: grabbing;
  }

  .kanban-column {
    display: flex;
    flex-direction: column;
    gap: 0.72rem;
    min-height: 18rem;
    padding: 0.72rem;
    border: 1px solid var(--border-light);
    border-radius: 0.86rem;
    background: var(--bg-card);
    box-shadow: var(--shadow-sm);
    transition:
      border-color 0.2s,
      background-color 0.2s,
      box-shadow 0.2s;
  }

  .kanban-column.is-target {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
    background: color-mix(in srgb, var(--accent) 4%, var(--bg-card));
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .kanban-column-head {
    display: flex;
    align-items: center;
    gap: 0.43rem;
    padding: 0.14rem 0.21rem;
  }

  .kanban-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
  }

  .kanban-column-title {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .kanban-count {
    margin-left: auto;
    padding: 0.07rem 0.43rem;
    border-radius: 99rem;
    background: var(--bg-subtle);
    font-family: var(--font-mono);
    font-size: 0.68rem;
    color: var(--text-muted);
  }

  .kanban-cards {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 3.5rem;
  }

  .kanban-card {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.64rem 0.72rem;
    border: 1px solid var(--border-light);
    border-radius: 0.72rem;
    background: var(--bg-card);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
    cursor: grab;
    touch-action: none;
    transition:
      border-color 0.15s,
      box-shadow 0.2s,
      opacity 0.15s;
  }

  .kanban-card:hover {
    border-color: var(--border);
    box-shadow: var(--shadow-md);
  }

  .kanban-card.is-placeholder {
    border-style: dashed;
    border-color: var(--border);
    background: var(--bg-inset);
    box-shadow: none;
    opacity: 0.3;
    cursor: grabbing;
  }

  .kanban-grip {
    color: var(--text-muted);
    font-size: 0.86rem;
    letter-spacing: -0.08em;
  }

  .kanban-title {
    flex: 1;
    min-width: 0;
    font-size: 0.84rem;
    font-weight: 500;
    line-height: 1.35;
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .kanban-tag {
    flex-shrink: 0;
    padding: 0.07rem 0.43rem;
    border: 1px solid var(--border-light);
    border-radius: 99rem;
    background: var(--bg-inset);
    font-size: 0.66rem;
    color: var(--text-muted);
  }

  .kanban-slot {
    border: 1px dashed color-mix(in srgb, var(--accent) 55%, var(--border));
    border-radius: 0.72rem;
    background: color-mix(in srgb, var(--accent) 6%, transparent);
  }

  .kanban-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 5rem;
    border: 1px dashed var(--border);
    border-radius: 0.72rem;
    color: var(--text-muted);
    font-size: 0.76rem;
  }

  .kanban-floating {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 80;
    pointer-events: none;
    will-change: transform;
  }

  .floating-card {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    cursor: grabbing;
    border-color: color-mix(in srgb, var(--accent) 30%, var(--border));
    box-shadow:
      0 calc(12px * var(--lift, 1)) calc(32px * var(--lift, 1)) rgba(0, 0, 0, calc(0.22 * var(--lift, 1))),
      0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent);
  }

  .hint {
    font-size: 0.79rem;
    color: var(--text-muted);
  }

  .hint strong {
    color: var(--text-secondary);
  }

  @media (max-width: 760px) {
    .board {
      grid-template-columns: 1fr;
    }
  }
</style>
