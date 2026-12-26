/**
 * What the viewer and the side panel tell the renderer they draw, beyond `ArtifactRendererProps`
 * (ART-68, #310): whether the person may change the artifact, and the chat the panel is beside, so
 * an app's Ask to fix goes where Ask to change goes (ART-49). Absent on a card.
 */
import * as React from 'react'

export interface ArtifactViewActions {
  /** The person may change it: artifacts are on and its type is allowed (ART-37). */
  writable: boolean
  /** The chat the side panel is beside (it gets requests about the person's own artifacts). */
  besideSessionId?: string
  /** Edit in place or Comment is on: the person points at a part of the content. */
  pointing?: boolean
}

export const ArtifactViewActionsContext = React.createContext<ArtifactViewActions | null>(null)

export function useArtifactViewActions(): ArtifactViewActions | null {
  return React.useContext(ArtifactViewActionsContext)
}
