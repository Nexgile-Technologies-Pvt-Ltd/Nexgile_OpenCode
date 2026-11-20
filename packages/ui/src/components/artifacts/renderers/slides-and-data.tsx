/**
 * Viewer registrations for the types whose renderers live in this package (ART-16 #249):
 * `slides` (ART-33 #266) and `data` (ART-34 #267). The app imports this module once from its
 * renderer list, so the viewer, the side panel and the chat card all draw them.
 */

import * as React from 'react'
import { SlidesArtifactRenderer, SlidesCardStrip } from '../../canvas/SlidesArtifactRenderer'
import { DataArtifactRenderer } from '../../charts/DataArtifactRenderer'
import { registerArtifactRenderer, type ArtifactRendererProps } from '../renderer-registry'

export function SlidesViewerRenderer({ artifact, content, surface }: ArtifactRendererProps) {
  // A chat card shows the first slides, not the viewer's toolbar
  if (surface === 'card') return <SlidesCardStrip content={content} title={artifact.name} />
  return (
    <SlidesArtifactRenderer
      content={content}
      title={artifact.name}
      keyboard="focus"
      notesOpen={surface === 'viewer'}
    />
  )
}

export function DataViewerRenderer({ artifact, content, theme }: ArtifactRendererProps) {
  return <DataArtifactRenderer content={content} title={artifact.name} scheme={theme} />
}

/** Register both; returns a function that removes them. */
export function registerSlidesAndDataRenderers(): () => void {
  const offSlides = registerArtifactRenderer('slides', SlidesViewerRenderer, { label: 'Slides', extension: 'json' })
  const offData = registerArtifactRenderer('data', DataViewerRenderer, { label: 'Data' })
  return () => {
    offSlides()
    offData()
  }
}
