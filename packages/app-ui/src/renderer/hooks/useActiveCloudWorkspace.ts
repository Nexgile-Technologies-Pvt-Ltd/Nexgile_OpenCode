import { useEffect, useState } from 'react'
import type { CloudWorkspaceTarget } from '@nexgile/core/types'

/**
 * HND-05 (#470): the cloud workspace this window shows (opened from Nexgile Cloud), or null for a workspace on this
 * computer and in hosts without cloud workspaces. Follows workspace switches.
 */
export function useActiveCloudWorkspace(): CloudWorkspaceTarget | null {
  const [cloud, setCloud] = useState<CloudWorkspaceTarget | null>(() => window.electronAPI.getActiveCloudWorkspace?.() ?? null)

  useEffect(() => {
    setCloud(window.electronAPI.getActiveCloudWorkspace?.() ?? null)
    return window.electronAPI.onActiveCloudWorkspaceChanged?.((next) => setCloud(next))
  }, [])

  return cloud
}
