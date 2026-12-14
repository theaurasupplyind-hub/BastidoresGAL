/**
 * Estado compartido del lab.
 * Los sliders escriben acá y App.svelte vuelca los valores a CSS vars
 * sobre documentElement, así las escenas y los ::view-transition-* leen
 * exactamente lo mismo.
 */

export const EASINGS = {
  outQuint: 'cubic-bezier(.22, 1, .36, 1)',
  outQuart: 'cubic-bezier(.25, 1, .5, 1)',
  outCubic: 'cubic-bezier(.33, 1, .68, 1)',
  standard: 'cubic-bezier(.4, 0, .2, 1)',
  overshoot: 'cubic-bezier(.34, 1.56, .64, 1)',
  linear: 'linear',
} as const

export type EasingKey = keyof typeof EASINGS

export const DEFAULT_TUNING = {
  enter: 160,
  exit: 120,
  overlay: 140,
  lift: 0.36,
  scale: 0.984,
  easing: 'standard' as EasingKey,
  press: 0.96,
  morph: 500,
  morphBlur: 9,
  morphBackdrop: 260,
  kanbanFlip: 620,
  kanbanTilt: 6,
  slowMo: false,
  reduce: false,
}

export const tuning = $state({ ...DEFAULT_TUNING })

export function resetTuning() {
  Object.assign(tuning, DEFAULT_TUNING)
}

/** Duración efectiva para timers JS: respeta slow-mo y reduced-motion. */
export function dur(ms: number): number {
  return tuning.reduce ? 0 : Math.round(ms * (tuning.slowMo ? 4 : 1))
}
