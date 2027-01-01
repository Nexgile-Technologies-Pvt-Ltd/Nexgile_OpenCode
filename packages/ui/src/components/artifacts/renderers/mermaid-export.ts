/**
 * A Mermaid artifact as a standalone SVG for Export (ART-36): the same renderer as the
 * viewer, with the colours written into the file (a picture cannot read the app's CSS
 * variables) and cleaned like an `svg` artifact, which also drops the renderer's web-font
 * `@import`, so the file loads nothing. Pair with `svgToPng` for a PNG.
 */
import { renderMermaidSVG } from 'beautiful-mermaid'
import { ARTIFACT_COLOR_TOKENS, type ArtifactTheme } from '@nexgile/shared/artifacts/design-tokens'
import { sanitizeSvg } from '@nexgile/shared/artifacts/svg'
import { normalizeMermaidSource } from '../../markdown/mermaid-source'

export interface MermaidExportColors {
  bg: string
  fg: string
  accent: string
  line: string
  muted: string
  surface: string
  border: string
}

/** The artifact tokens (ART-12) a diagram is drawn in, per theme. */
function exportColors(theme: ArtifactTheme): MermaidExportColors {
  const token = ARTIFACT_COLOR_TOKENS[theme]
  return { bg: token.paper, fg: token.ink, accent: token.accent, line: token['ink-muted'], muted: token['ink-muted'], surface: token.well, border: token['ink-muted'] }
}

export const MERMAID_EXPORT_COLORS: Record<ArtifactTheme, MermaidExportColors> = {
  light: exportColors('light'),
  dark: exportColors('dark'),
}

/** The diagram as SVG text in `theme`'s colours, or throws the parser's error. */
export function mermaidExportSvg(source: string, theme: ArtifactTheme = 'light', colors: MermaidExportColors = MERMAID_EXPORT_COLORS[theme]): string {
  const svg = renderMermaidSVG(normalizeMermaidSource(source), { ...colors, transparent: false })
  const clean = sanitizeSvg(svg)
  if (!clean.ok) throw new Error(clean.message)
  return clean.svg
}
