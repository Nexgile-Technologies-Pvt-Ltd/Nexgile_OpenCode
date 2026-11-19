/**
 * Where an artifact opens from a card (ART-21 #254): **Open** asks the side panel (ART-22 #255)
 * once it has registered itself, else the full page view; **Open full page** always goes to the
 * page (`artifacts/<id>/v/<n>`).
 */

import { navigate, routes } from '@/lib/navigate'

export interface ArtifactOpenTarget {
  id: string
  /** The version to show; the latest when absent */
  version?: number
}

/** Opens the target in the side panel; false when it can't (the full page is used instead). */
export type ArtifactPanelOpener = (target: ArtifactOpenTarget) => boolean

let panelOpener: ArtifactPanelOpener | null = null

/** The side panel registers how it opens an artifact. Returns an unregister. */
export function registerArtifactPanelOpener(opener: ArtifactPanelOpener): () => void {
  panelOpener = opener
  return () => {
    if (panelOpener === opener) panelOpener = null
  }
}

/** Opens the artifact in the full page view, at `version` when given. */
export function openArtifactPage(target: ArtifactOpenTarget): void {
  navigate(routes.view.artifacts(target.id, target.version))
}

/** Opens the artifact beside the chat when the panel is there, else in the full page view. */
export function openArtifact(target: ArtifactOpenTarget): void {
  if (panelOpener?.(target)) return
  openArtifactPage(target)
}
