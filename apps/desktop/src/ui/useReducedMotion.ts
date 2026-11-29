import { useEffect, useState } from 'react'

/**
 * ONE prefers-reduced-motion subscription for the clicker surfaces. `motion`
 * reads the query at module load, which misses a runtime stub and leaves the
 * test's reduced-motion contract unobservable; this hook reads it on mount.
 */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduce
}
