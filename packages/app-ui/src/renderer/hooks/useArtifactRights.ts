/**
 * What the person may do with creations here: the policy in force (ART-37) and, in a shared
 * workspace, their role (WEB-16). A viewer reads them, so nothing is offered that the workspace
 * would refuse after they typed it.
 */

import * as React from 'react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import { useArtifactsPolicy } from './useArtifactsPolicy'

export interface ArtifactRights {
  /** Their role changes creations: names, versions, comments, pins, deletions. */
  mayChange: boolean
  /** Their role has the workspace build a file of one (PDF, Office, pictures) or a copy to send. */
  mayExport: boolean
  /** New creations are offered: they are on, and their role makes them. */
  mayMake: boolean
  /** A creation of `type` may be written: also read-only while creations, or its type, are off. */
  mayWrite: (type: string) => boolean
}

export function useArtifactRights(): ArtifactRights {
  const policy = useArtifactsPolicy()
  const mayChange = useRoleAllows(RPC_CHANNELS.artifacts.UPDATE)
  const mayExport = useRoleAllows(RPC_CHANNELS.artifacts.EXPORT)
  return React.useMemo(() => {
    const mayMake = policy.enabled && mayChange
    return { mayChange, mayExport, mayMake, mayWrite: type => mayMake && (policy.allowedTypes as string[]).includes(type) }
  }, [policy, mayChange, mayExport])
}
