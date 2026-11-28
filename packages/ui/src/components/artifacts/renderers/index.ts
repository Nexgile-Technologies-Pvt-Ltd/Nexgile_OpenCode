/**
 * The doc and code (ART-17, #250) and SVG and Mermaid (ART-18, #251) artifact renderers, and what they read. The app
 * registers them with the viewer's registry (ART-16) in
 * packages/app-ui/src/renderer/components/artifacts/renderers/.
 */
export { DocArtifactRenderer, DOC_TITLE_ID } from './DocArtifactRenderer'
export { CodeArtifactRenderer } from './CodeArtifactRenderer'
export { extractDocContents, contentsEntries, DOC_HEADING_PREFIX, type DocContents, type DocHeading } from './doc-contents'
export { codeFileExtension, codeFileName } from './code-extensions'
export { CODE_CHUNK_LINES, splitCodeLines, shikiLanguageOf } from './code-tokens'
export type { ArtifactRendererProps, ArtifactRendererSurface } from './types'
export { SvgArtifactRenderer } from './SvgArtifactRenderer'
export { MermaidArtifactRenderer } from './MermaidArtifactRenderer'
export { svgToPng, svgFrameDocument, svgNaturalSize, svgDrawnSize, SVG_FRAME_CSP } from './svg-frame'
export { mermaidExportSvg, MERMAID_EXPORT_COLORS, type MermaidExportColors } from './mermaid-export'
