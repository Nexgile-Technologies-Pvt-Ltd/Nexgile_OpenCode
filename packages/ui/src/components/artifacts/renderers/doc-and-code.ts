/**
 * Viewer registrations for `doc` and `code` (ART-17, #250). The app imports this module once
 * from its renderer list, so the viewer, the side panel and the chat card all draw them.
 *
 * `doc` downloads as `.md`; `code` names no extension, so Download takes it from the
 * artifact's language (`artifactDownloadExtension` → `codeFileExtension`).
 */
import { registerArtifactRenderer } from '../renderer-registry'
import { CodeArtifactRenderer } from './CodeArtifactRenderer'
import { DocArtifactRenderer } from './DocArtifactRenderer'

/** Register both; returns a function that removes them. */
export function registerDocAndCodeRenderers(): () => void {
  const offDoc = registerArtifactRenderer('doc', DocArtifactRenderer, { label: 'Document', extension: 'md' })
  const offCode = registerArtifactRenderer('code', CodeArtifactRenderer, { label: 'Code' })
  return () => {
    offDoc()
    offCode()
  }
}
