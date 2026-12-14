import { tick } from 'svelte'

/**
 * Shared element transition, versión mínima sobre View Transitions.
 *
 * La idea del video: el mismo `key` existe en el estado viejo y en el nuevo.
 * Acá no usamos `data-shared-item` para buscar el destino a ciegas, porque el
 * origen sigue en el DOM detrás del modal y habría dos coincidencias. En su
 * lugar el llamador entrega `from` y una función `to()` que busca el destino
 * dentro del contenedor correcto después del update.
 *
 * Gotcha central: `view-transition-name` tiene que ser único en cada snapshot.
 * Por eso el nombre se libera del origen dentro del callback, después de que el
 * navegador tomó la foto vieja y antes de tomar la nueva.
 */

type ViewTransitionLike = {
  finished: Promise<void>
  skipTransition: () => void
}

type DocumentWithVT = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionLike
}

let busy = false

export function canUseViewTransitions(): boolean {
  return typeof document !== 'undefined' && typeof (document as DocumentWithVT).startViewTransition === 'function'
}

export interface SharedUpdateOptions {
  key: string
  from: HTMLElement | null
  update: () => void | Promise<void>
  to: () => HTMLElement | null
  enabled?: boolean
}

export async function sharedUpdate({
  key,
  from,
  update,
  to,
  enabled = true,
}: SharedUpdateOptions): Promise<void> {
  const doc = document as DocumentWithVT
  if (!enabled || !from || busy || !canUseViewTransitions()) {
    await update()
    return
  }

  busy = true
  const name = `shared-${key}`
  from.style.setProperty('view-transition-name', name)

  try {
    const transition = doc.startViewTransition!(async () => {
      await update()
      await tick()

      const target = to()
      if (target) target.style.setProperty('view-transition-name', name)
      from.style.setProperty('view-transition-name', 'none')
    })

    await transition.finished.catch(() => {})
  } finally {
    from.style.removeProperty('view-transition-name')
    to()?.style.removeProperty('view-transition-name')
    busy = false
  }
}
