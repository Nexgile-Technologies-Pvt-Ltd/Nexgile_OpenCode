import * as React from 'react'
import { hostOffersMethod } from '@/host'
import { useReconnectCount } from './useReconnectCount'

/**
 * Whether the folder of a chat is trusted. It is asked again when trust changes, here or on another member's page, and
 * after a lost connection. Without a folder, and while nothing is known, it reads as trusted: no notice shows.
 */
export function useFolderTrusted(folder: string | undefined): { trusted: boolean; setTrusted: (trusted: boolean) => void } {
  const [trusted, setTrusted] = React.useState(true)
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    if (!folder || !window.electronAPI?.isFolderTrusted || !hostOffersMethod('isFolderTrusted')) {
      setTrusted(true)
      return
    }
    let cancelled = false
    const ask = () => {
      window.electronAPI.isFolderTrusted(folder)
        .then(answer => { if (!cancelled) setTrusted(answer) })
        .catch(() => { if (!cancelled) setTrusted(true) })
    }
    ask()
    const off = window.electronAPI.onTrustChanged?.(ask)
    return () => { cancelled = true; off?.() }
  }, [folder, reconnects])
  return { trusted, setTrusted }
}
