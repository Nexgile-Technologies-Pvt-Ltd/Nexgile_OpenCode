/**
 * Artifacts in the renderer (ART-08).
 *
 * `artifactsAtom` is the one list every surface reads (chat card, side panel, gallery, project,
 * thread). `useArtifacts` fills it from `artifacts:list` and keeps it current with the
 * `artifacts:changed` push, so an update made in another window or by an agent shows in place.
 */

import { atom } from 'jotai'
import type { ArtifactChangedEvent, ArtifactConfig } from '@nexgile/core/types'

export const artifactsAtom = atom<ArtifactConfig[]>([])

/** The list after one change: the record replaced or added (newest change first), or removed. */
export function applyArtifactChange(list: readonly ArtifactConfig[], event: ArtifactChangedEvent): ArtifactConfig[] {
  const rest = list.filter(artifact => artifact.id !== event.id)
  if (event.change === 'deleted' || !event.artifact) return rest
  return [event.artifact, ...rest].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
