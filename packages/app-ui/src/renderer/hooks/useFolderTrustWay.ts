import * as React from 'react'
import type { TrustThroughRepository } from '@nexgile/shared/protocol'
import { hostOffersMethod } from '@/host'

/** How a folder that is not trusted can be: `refusal` is why nobody can trust it, `repository` the one to trust in its place. */
export interface FolderTrustWay {
  refusal: string | null
  repository: TrustThroughRepository | null
}

const ITSELF: FolderTrustWay = { refusal: null, repository: null }

/**
 * On the desktop every folder can be trusted itself. In the cloud only a connected repository can be: a folder in one
 * is trusted with it, and the notice about any other folder gives the reason in place of a button that is refused.
 */
export function useFolderTrustWay(folder: string | null): FolderTrustWay {
  const [found, setFound] = React.useState<{ folder: string; way: FolderTrustWay }>()
  React.useEffect(() => {
    if (!folder || !window.electronAPI?.getTrustRefusal || !hostOffersMethod('getTrustRefusal')) return
    let cancelled = false
    window.electronAPI.getTrustRefusal(folder, { repository: true })
      .then(answer => { if (!cancelled) setFound({ folder, way: typeof answer === 'string' || !answer ? { refusal: answer, repository: null } : { refusal: null, repository: answer } }) })
      .catch(() => { if (!cancelled) setFound({ folder, way: ITSELF }) })
    return () => { cancelled = true }
  }, [folder])
  return folder && found?.folder === folder ? found.way : ITSELF
}
