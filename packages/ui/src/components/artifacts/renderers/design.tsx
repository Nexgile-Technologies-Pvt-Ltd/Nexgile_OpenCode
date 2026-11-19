/**
 * Viewer registration for `design` artifacts (ART-42, #275): every frame side by side on the pan
 * and zoom canvas (`DesignArtifactRenderer`), with the design rules' findings and PNG, SVG and
 * PowerPoint exports. The viewer and the side panel fill their pane; the chat card shows the
 * frames small and inert.
 *
 * A design that sets no `"theme"` is drawn in the viewer's light or dark scheme (ART-12); the
 * agent writes the design system's colours (ART-32) into the content itself. The agent changes a
 * design one frame at a time (`update_artifact` edits `frames.<id>…`), so the person edits it by
 * asking; there is no hand editor here.
 */

import * as React from 'react'
import { CANVAS_THEMES } from '../../canvas/canvas-spec'
import { DesignArtifactRenderer } from '../design/DesignArtifactRenderer'
import { registerArtifactRenderer, type ArtifactRendererProps } from '../renderer-registry'

export function DesignViewerRenderer({ content, theme, surface }: ArtifactRendererProps) {
  const card = surface === 'card'
  return (
    <div className={card ? 'p-2' : 'h-full p-2'} data-testid="design-artifact">
      <DesignArtifactRenderer content={content} defaultTheme={CANVAS_THEMES[theme]} fill={!card} height={card ? 240 : undefined} />
    </div>
  )
}

/** Registers the design renderer; returns a function that removes it. */
export function registerDesignRenderer(): () => void {
  return registerArtifactRenderer('design', DesignViewerRenderer, { label: 'Design', extension: 'json' })
}
