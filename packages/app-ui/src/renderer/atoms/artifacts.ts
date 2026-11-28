/**
 * Jotai atoms for artifacts (ART-08 #241, ART-16 #249).
 *
 * `artifactsAtom` is the one list every surface reads (gallery, viewer, chat cards, side panel,
 * project tab). `useArtifacts` fills it from `artifacts:list` and keeps it current from the
 * `artifacts:changed` push, so an agent's update shows everywhere without a reload.
 */

import { atom } from 'jotai'
import type { ArtifactConfig } from '@nexgile/core/types'

export const artifactsAtom = atom<ArtifactConfig[]>([])

/** True once the first `artifacts:list` for the workspace has answered. */
export const artifactsLoadedAtom = atom(false)

/**
 * An artifact to open straight into editing (ART-29 #262: Blank Doc). The viewer starts editing
 * when it opens this id and can edit it, then clears it.
 */
export const artifactEditOnOpenAtom = atom<string | null>(null)
