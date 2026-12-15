/**
 * Morph global para los modales de GAL.
 *
 * Se instala una vez desde App.svelte y observa el DOM:
 *  - Cuando aparece un overlay (`.modal-overlay`, `.overlay`,
 *    `.confirm-overlay`, `.foda-overlay`, etc.) con un `[role="dialog"]`
 *    adentro, lo anima desde el último elemento clickeado (scale + blur +
 *    opacidad + radio).
 *  - Cuando el overlay se desmonta, clona el DOM ya pintado y anima el clon
 *    de vuelta al origen. El original ya no existe, así que el clon es lo que
 *    da el cierre tipo stepbro.
 *
 * No requiere modificar cada modal. Los tokens se leen de src/theme.css.
 * Para desactivarlo: localStorage.setItem('gal-morph', 'off') y recargar.
 */

const CARD_SELECTOR = '[role="dialog"], .modal, .modal-base'

let installed = false
let observer: MutationObserver | null = null
let lastPointer: { el: HTMLElement; at: number } | null = null

// Overlays manejados (para saber si hay que animar el cierre) y origen de cada uno.
const handled = new WeakSet<HTMLElement>()
const origins = new WeakMap<HTMLElement, HTMLElement | null>()

function reduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

function cssTime(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (!raw) return fallback
  const value = parseFloat(raw)
  if (!Number.isFinite(value)) return fallback
  return raw.endsWith('ms') ? value : value * 1000
}

function cssPx(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const value = parseFloat(raw)
  return Number.isFinite(value) ? value : fallback
}

function cssValue(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isOverlay(el: Element): el is HTMLElement {
  return (
    el instanceof HTMLElement &&
    typeof el.className === 'string' &&
    /overlay/i.test(el.className) &&
    !el.hasAttribute('data-no-morph')
  )
}

function findCard(overlay: HTMLElement): HTMLElement | null {
  // La tarjeta casi siempre es hija directa: evitamos recorrer todo el modal.
  for (const child of Array.from(overlay.children)) {
    if (child !== overlay && child.matches(CARD_SELECTOR)) return child as HTMLElement
  }
  const cards = overlay.querySelectorAll<HTMLElement>(CARD_SELECTOR)
  for (const card of cards) {
    if (card !== overlay) return card
  }
  return null
}

function collect(root: Element): HTMLElement[] {
  // Camino rápido: el nodo agregado/quitado ya es el overlay.
  if (isOverlay(root) && findCard(root)) return [root]

  if (!root.childElementCount) return []
  const found: HTMLElement[] = []
  root.querySelectorAll<HTMLElement>('[class*="overlay"]').forEach((el) => {
    if (el !== root && isOverlay(el) && findCard(el)) found.push(el)
  })
  return found
}

function takeOrigin(): HTMLElement | null {
  if (lastPointer?.el.isConnected && performance.now() - lastPointer.at < 2500) {
    return lastPointer.el
  }
  const active = document.activeElement
  if (active instanceof HTMLElement && active !== document.body && active.isConnected) {
    return active
  }
  return null
}

function geometry(card: HTMLElement, origin: HTMLElement | null) {
  const cardRect = card.getBoundingClientRect()
  const originRect = origin?.isConnected ? origin.getBoundingClientRect() : null
  if (!originRect) {
    return { sx: 0.94, sy: 0.94, dx: 0, dy: 10 }
  }
  return {
    sx: clamp(originRect.width / Math.max(1, cardRect.width), 0.05, 1),
    sy: clamp(originRect.height / Math.max(1, cardRect.height), 0.05, 1),
    dx: originRect.left + originRect.width / 2 - (cardRect.left + cardRect.width / 2),
    dy: originRect.top + originRect.height / 2 - (cardRect.top + cardRect.height / 2),
  }
}

function intro(overlay: HTMLElement) {
  if (handled.has(overlay)) return
  const card = findCard(overlay)
  if (!card) return

  handled.add(overlay)
  origins.set(overlay, takeOrigin())
  if (reduced()) return

  const origin = origins.get(overlay) ?? null
  const { sx, sy, dx, dy } = geometry(card, origin)
  const radius = getComputedStyle(card).borderRadius || '0.857rem'
  const duration = cssTime('--morph-dur', 500)
  const overlayDuration = cssTime('--morph-backdrop', 260)
  const blur = cssPx('--morph-blur', 0)
  const ease = cssValue('--morph-ease', 'cubic-bezier(.2, .85, .2, 1)')
  const easeOut = cssValue('--ease-out', 'cubic-bezier(.4, 0, .2, 1)')

  // Los modales viejos tienen keyframes propios de entrada; el morph los reemplaza.
  overlay.style.animation = 'none'
  card.style.animation = 'none'
  card.style.transformOrigin = 'center center'

  const start: Keyframe = {
    transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
    opacity: 0,
    borderRadius: '999px',
  }
  const end: Keyframe = {
    transform: 'translate(0, 0) scale(1, 1)',
    opacity: 1,
    borderRadius: radius,
  }
  // El blur animado es lo más caro en GPU; solo se usa si el token no es 0.
  if (blur > 0) {
    start.filter = `blur(${blur}px)`
    end.filter = 'blur(0px)'
  }

  card.animate([start, end], { duration, easing: ease, fill: 'both' })

  overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: overlayDuration,
    easing: easeOut,
    fill: 'both',
  })
}

function syncTree(source: Element, clone: Element) {
  if (source instanceof HTMLInputElement && clone instanceof HTMLInputElement) {
    try {
      clone.value = source.value
      clone.checked = source.checked
    } catch { }
  } else if (source instanceof HTMLTextAreaElement && clone instanceof HTMLTextAreaElement) {
    clone.value = source.value
  } else if (source instanceof HTMLSelectElement && clone instanceof HTMLSelectElement) {
    clone.value = source.value
  }

  if (source instanceof HTMLElement && clone instanceof HTMLElement) {
    if (source.scrollTop) clone.scrollTop = source.scrollTop
    if (source.scrollLeft) clone.scrollLeft = source.scrollLeft
  }

  const sourceChildren = source.children
  const cloneChildren = clone.children
  const count = Math.min(sourceChildren.length, cloneChildren.length)
  for (let index = 0; index < count; index++) {
    syncTree(sourceChildren[index], cloneChildren[index])
  }
}

function outro(overlay: HTMLElement) {
  if (!handled.has(overlay)) return
  const origin = origins.get(overlay) ?? null
  handled.delete(overlay)
  origins.delete(overlay)

  if (reduced()) return
  const originalCard = findCard(overlay)
  if (!originalCard) return
  // Modales pesados no se clonan: el cierre queda instantáneo para no gastar
  // layout/pintura en un DOM grande ni en canvas/video.
  if (overlay.getElementsByTagName('*').length > 500) return
  if (overlay.querySelector('canvas, video, iframe')) return

  let clone: HTMLElement
  try {
    clone = overlay.cloneNode(true) as HTMLElement
  } catch {
    return
  }

  const cloneCard = findCard(clone)
  if (!cloneCard) return

  clone.setAttribute('aria-hidden', 'true')
  // El clon NO debe ser detectado como un modal nuevo (produciría un loop
  // intro→clon→intro→clon al removerlo).
  clone.setAttribute('data-no-morph', '')
  clone.querySelectorAll('[class*="overlay"]').forEach((el) => el.setAttribute('data-no-morph', ''))
  try {
    ;(clone as HTMLElement & { inert: boolean }).inert = true
  } catch { }
  clone.style.position = 'fixed'
  clone.style.inset = '0'
  clone.style.zIndex = '2000'
  clone.style.margin = '0'
  clone.style.pointerEvents = 'none'
  clone.style.animation = 'none'

  syncTree(overlay, clone)

  const overlayBackground = getComputedStyle(overlay).backgroundColor
  clone.style.background = 'transparent'

  const backdrop = document.createElement('div')
  Object.assign(backdrop.style, {
    position: 'absolute',
    inset: '0',
    background: overlayBackground && overlayBackground !== 'rgba(0, 0, 0, 0)' ? overlayBackground : 'var(--overlay)',
    pointerEvents: 'none',
    zIndex: '0',
  })
  clone.prepend(backdrop)

  cloneCard.style.animation = 'none'
  cloneCard.style.transformOrigin = 'center center'
  if (getComputedStyle(cloneCard).position === 'static') cloneCard.style.position = 'relative'
  cloneCard.style.zIndex = '1'

  document.body.appendChild(clone)

  const { sx, sy, dx, dy } = geometry(cloneCard, origin)
  const radius = getComputedStyle(cloneCard).borderRadius || '0.857rem'
  const duration = cssTime('--morph-dur', 500)
  const overlayDuration = cssTime('--morph-backdrop', 260)
  const blur = cssPx('--morph-blur', 0)
  const ease = cssValue('--morph-ease', 'cubic-bezier(.2, .85, .2, 1)')
  const easeOut = cssValue('--ease-out', 'cubic-bezier(.4, 0, .2, 1)')

  backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: overlayDuration,
    easing: easeOut,
    fill: 'both',
  })

  const start: Keyframe = {
    transform: 'translate(0, 0) scale(1, 1)',
    opacity: 1,
    borderRadius: radius,
  }
  const end: Keyframe = {
    transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
    opacity: 0,
    borderRadius: '999px',
  }
  if (blur > 0) {
    start.filter = 'blur(0px)'
    end.filter = `blur(${blur}px)`
  }

  cloneCard.animate([start, end], { duration, easing: ease, fill: 'both' })

  setTimeout(() => clone.remove(), duration + 40)
}

function onMutations(mutations: MutationRecord[]) {
  try {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof HTMLElement) {
          for (const overlay of collect(node)) intro(overlay)
        }
      }
      for (const node of mutation.removedNodes) {
        if (node instanceof HTMLElement) {
          for (const overlay of collect(node)) outro(overlay)
        }
      }
    }
  } catch (error) {
    console.warn('[morph] error', error)
  }
}

export function installModalMorph(): () => void {
  if (installed || typeof document === 'undefined') return () => { }
  if (typeof localStorage !== 'undefined' && localStorage.getItem('gal-morph') === 'off') {
    return () => { }
  }

  installed = true

  const onPointerDown = (event: PointerEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const element = target.closest<HTMLElement>(
      'button, a, [role="button"], input, select, textarea, summary, label, tr, [data-entity], [data-id], [data-morph-origin]'
    )
    if (element) lastPointer = { el: element, at: performance.now() }
  }

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
  observer = new MutationObserver(onMutations)
  observer.observe(document.body, { childList: true, subtree: true })

  console.info(
    '[GAL motion] morph de modales activo · localStorage.setItem("gal-morph", "off") para desactivar'
  )

  return () => {
    installed = false
    document.removeEventListener('pointerdown', onPointerDown, true)
    observer?.disconnect()
    observer = null
  }
}
