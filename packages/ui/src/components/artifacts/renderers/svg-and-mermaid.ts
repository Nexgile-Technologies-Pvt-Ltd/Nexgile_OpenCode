/**
 * Viewer registrations for `svg` and `mermaid` (ART-18, #251). The app imports this module
 * once from its renderer list, so the viewer, the side panel and the chat card all draw them.
 * Each downloads as its own source (`.svg`, `.mmd`).
 */
import { registerArtifactRenderer } from '../renderer-registry'
import { MermaidArtifactRenderer } from './MermaidArtifactRenderer'
import { SvgArtifactRenderer } from './SvgArtifactRenderer'

/** Register both; returns a function that removes them. */
export function registerSvgAndMermaidRenderers(): () => void {
  const offSvg = registerArtifactRenderer('svg', SvgArtifactRenderer, { label: 'Image', extension: 'svg' })
  const offMermaid = registerArtifactRenderer('mermaid', MermaidArtifactRenderer, { label: 'Diagram', extension: 'mmd' })
  return () => {
    offSvg()
    offMermaid()
  }
}
