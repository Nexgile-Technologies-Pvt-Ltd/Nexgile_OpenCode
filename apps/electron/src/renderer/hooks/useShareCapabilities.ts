/**
 * What the app may publish (server-evaluated feature flags, stable for the process):
 * - `sharingEnabled` — Pages publish / update
 * - `sessionSharingEnabled` — session share / update
 * Opening, copying and revoking what is already published stay available either way, so turning
 * sharing off never strands a published page or session.
 */

import * as React from 'react'

export interface ShareCapabilities {
  sharingEnabled: boolean
  sessionSharingEnabled: boolean
}

const NONE: ShareCapabilities = { sharingEnabled: false, sessionSharingEnabled: false }

// Module-level cache: the flags are server-evaluated and process-stable.
let capabilitiesPromise: Promise<ShareCapabilities> | null = null

export function useShareCapabilities(): ShareCapabilities & { loaded: boolean } {
  const [state, setState] = React.useState<ShareCapabilities & { loaded: boolean }>({ ...NONE, loaded: false })
  React.useEffect(() => {
    let stale = false
    if (!capabilitiesPromise) {
      capabilitiesPromise = window.electronAPI.getPageShareCapabilities()
        .then(caps => ({ sharingEnabled: !!caps.sharingEnabled, sessionSharingEnabled: !!caps.sessionSharingEnabled }))
        .catch(() => {
          capabilitiesPromise = null
          return NONE
        })
    }
    void capabilitiesPromise.then(caps => {
      if (!stale) setState({ ...caps, loaded: true })
    })
    return () => { stale = true }
  }, [])
  return state
}
