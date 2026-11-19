/**
 * The doc and code (ART-17, #250) artifact renderers, and what they read. The app
 * registers them with the viewer's registry (ART-16) in
 * apps/electron/src/renderer/components/artifacts/renderers/.
 */
export { DocArtifactRenderer, DOC_TITLE_ID } from './DocArtifactRenderer'
export { CodeArtifactRenderer } from './CodeArtifactRenderer'
export { extractDocContents, contentsEntries, DOC_HEADING_PREFIX, type DocContents, type DocHeading } from './doc-contents'
export { codeFileExtension, codeFileName } from './code-extensions'
export { CODE_CHUNK_LINES, splitCodeLines, shikiLanguageOf } from './code-tokens'
export type { ArtifactRendererProps, ArtifactRendererSurface } from './types'
