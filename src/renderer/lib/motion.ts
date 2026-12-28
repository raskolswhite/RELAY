import type { Transition } from 'motion/react'

/**
 * Apple-derived spring tokens (apple-design §4): critically damped by default,
 * with bounce reserved for motion that carried momentum. `duration` is the
 * spring's response, not a fixed animation length.
 */
export function spring(momentum = false): Transition {
  return momentum
    ? { type: 'spring', duration: 0.4, bounce: 0.2 }
    : { type: 'spring', duration: 0.35, bounce: 0 }
}

/** Non-vestibular replacement under prefers-reduced-motion: a flat, short fade. */
export const reducedFade: Transition = { duration: 0.15, ease: 'easeOut' }
