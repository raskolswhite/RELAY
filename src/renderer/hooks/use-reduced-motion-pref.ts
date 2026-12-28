import { useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'

/** Respect both OS prefers-reduced-motion and Relay's in-app reducedMotion setting. */
export function useReducedMotionPref(): boolean {
  const osReduced = useReducedMotion()
  const [appReduced, setAppReduced] = useState(
    () => typeof document !== 'undefined' && document.documentElement.dataset.reducedMotion === 'true'
  )

  useEffect(() => {
    if (typeof document === 'undefined') return
    const observer = new MutationObserver(() => {
      setAppReduced(document.documentElement.dataset.reducedMotion === 'true')
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduced-motion'] })
    return () => observer.disconnect()
  }, [])

  return Boolean(osReduced) || appReduced
}
