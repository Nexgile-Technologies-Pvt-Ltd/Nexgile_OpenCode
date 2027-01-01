/** What stands behind `#` in the address, wherever a page of Cowork shows a place that it names. */
import { useSyncExternalStore } from 'react'
import { onEveryMove } from '../shell/router'

const onHash = (tell: () => void) => {
  const stop = onEveryMove(tell)
  window.addEventListener('hashchange', tell)
  return () => {
    stop()
    window.removeEventListener('hashchange', tell)
  }
}
export const useHash = (): string => useSyncExternalStore(onHash, () => window.location.hash, () => '')
