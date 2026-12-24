import * as React from 'react'
import { hostOffersMethod } from '@/host'

/**
 * Why a folder can never be trusted, or null when it can be (always on the desktop): in the cloud only a connected
 * repository can be, so the notice about any other folder gives the reason in place of a button that is refused.
 */
export function useTrustRefusal(folder: string | null): string | null {
  const [refusal, setRefusal] = React.useState<{ folder: string; reason: string | null }>()
  React.useEffect(() => {
    if (!folder || !window.electronAPI?.getTrustRefusal || !hostOffersMethod('getTrustRefusal')) return
    let cancelled = false
    window.electronAPI.getTrustRefusal(folder)
      .then(reason => { if (!cancelled) setRefusal({ folder, reason }) })
      .catch(() => { if (!cancelled) setRefusal({ folder, reason: null }) })
    return () => { cancelled = true }
  }, [folder])
  return folder && refusal?.folder === folder ? refusal.reason : null
}
