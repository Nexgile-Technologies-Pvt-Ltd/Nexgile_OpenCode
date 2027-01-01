import { useRef } from 'react'
import type { Loaded } from '../../components/use-loaded'

/** What was read last stays, paler, while the next one is read: the page does not jump with each filter. After a failure nothing old stands under new filters. */
export function useKept<T>(state: Loaded<T>): { data: T | null; isOld: boolean; error: unknown } {
  const last = useRef<T | null>(null)
  if (state.status === 'ready') last.current = state.data
  if (state.status === 'error') last.current = null
  return { data: last.current, isOld: state.status === 'loading' && last.current !== null, error: state.status === 'error' ? state.error : null }
}
