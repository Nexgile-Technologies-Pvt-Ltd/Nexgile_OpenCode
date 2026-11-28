/**
 * Places in the viewer that later issues fill (ART-16 #249).
 *
 * - Checks tab (ART-20 #253): `registerArtifactChecksPanel(Component)`; until one is registered
 *   the tab shows "No checks yet".
 */

import type { ComponentType } from 'react'
import { useSyncExternalStore } from 'react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'

export interface ArtifactChecksPanelProps {
  workspaceId: string
  artifact: ArtifactConfig
  version: ArtifactVersion
}

let checksPanel: ComponentType<ArtifactChecksPanelProps> | null = null
const listeners = new Set<() => void>()

export function registerArtifactChecksPanel(component: ComponentType<ArtifactChecksPanelProps>): () => void {
  checksPanel = component
  for (const l of listeners) l()
  return () => {
    if (checksPanel === component) {
      checksPanel = null
      for (const l of listeners) l()
    }
  }
}

export function useArtifactChecksPanel(): ComponentType<ArtifactChecksPanelProps> | null {
  return useSyncExternalStore(
    l => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => checksPanel,
    () => checksPanel,
  )
}
