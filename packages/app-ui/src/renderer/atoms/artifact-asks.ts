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

/**
 * Whether the version now shown is the answer to `ask`: the first one after the version the person
 * selected in, and by the agent. A later version, or one the person saved in between, holds other
 * changes too: naming the asked part for it would be wrong, and Undo would take those back as well.
 */
export function answersArtifactAsk(
  ask: Pick<PendingArtifactAsk, 'base'> | undefined,
  current: number,
  versions: ReadonlyArray<{ n: number; author: string }>,
): boolean {
  if (!ask || current <= ask.base) return false
  const first = versions.filter(v => v.n > ask.base).reduce<{ n: number; author: string } | null>((least, v) => (!least || v.n < least.n ? v : least), null)
  return first?.n === current && first.author === 'agent'
}
