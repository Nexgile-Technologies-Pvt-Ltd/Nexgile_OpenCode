/**
 * Ask to change a part (ART-49, #282): the requests the person sent from an artifact, by artifact
 * id, until the change they asked for has been looked at (Undo, Show change or dismissed). The
 * viewer and the side panel share them, so the change shows wherever the artifact is open.
 */

import { atom } from 'jotai'

export interface PendingArtifactAsk {
  /** The version the person selected in: the new version is compared with it, and Undo restores it. */
  base: number
  /** The part in words, as the server located it ("line 3", "slide 2 (id \"s2\")"). */
  where: string
  /** The type of selection, for how the change is shown. */
  kind: 'text' | 'slide' | 'cells' | 'frame' | 'element' | 'error'
  at: number
}

export const artifactAsksAtom = atom<Record<string, PendingArtifactAsk>>({})
