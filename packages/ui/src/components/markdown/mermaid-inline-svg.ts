/**
 * A Mermaid diagram as SVG text for the page itself (`MarkdownMermaidBlock`, `MermaidPreviewOverlay`).
 *
 * Colours are CSS variable references, so the SVG inherits the app's theme through the cascade and a
 * theme switch needs no new render. The SVG goes into the page itself, so it is cleaned by
 * `sanitizeInlineSvg` first (WEB-10 step 7). `beautiful-mermaid`'s own output already escapes HTML
 * written in a label (`A["<img src=x onerror=…>"]` stays text; the test records it), so this is a
 * second layer that holds if a later version stops escaping.
 */
import { renderMermaidSVG } from 'beautiful-mermaid'
import { sanitizeInlineSvg } from '../../lib/sanitize-inline-svg'
import { normalizeMermaidSource, withoutMermaidFontImports } from './mermaid-source'

export const INLINE_MERMAID_COLORS = {
  bg: 'var(--background)',
  fg: 'var(--foreground)',
  accent: 'var(--accent)',
  line: 'var(--foreground-30)',
  muted: 'var(--muted-foreground)',
  surface: 'var(--foreground-3)',
  border: 'var(--foreground-20)',
} as const

/** The SVG as `beautiful-mermaid` draws it (web-font imports removed), before cleaning. */
export function renderRawInlineMermaidSvg(code: string): string {
  return withoutMermaidFontImports(renderMermaidSVG(normalizeMermaidSource(code), {
    ...INLINE_MERMAID_COLORS,
    transparent: true,
    interactive: true,
  }))
}

/**
 * The diagram as cleaned SVG text; throws the parser's error when the source does not parse. `''`
 * when nothing is left after cleaning (or there is no DOM), which the block shows as its source.
 */
export function renderInlineMermaidSvg(code: string): string {
  return sanitizeInlineSvg(renderRawInlineMermaidSvg(code))
}
