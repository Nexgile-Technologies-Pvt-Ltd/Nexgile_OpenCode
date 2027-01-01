/**
 * A Mermaid diagram as `beautiful-mermaid` draws it, before cleaning. It needs no page, so a worker can draw it
 * (`apps/web/src/specs/design-docs/diagram-worker.ts`); what goes into a page is cleaned first (`mermaid-inline-svg.ts`).
 *
 * Colours are CSS variable references, so the SVG inherits the app's theme through the cascade and a theme switch needs no new
 * render.
 */
import { renderMermaidSVG } from 'beautiful-mermaid'
import { normalizeMermaidSource, withoutMermaidFontImports } from './mermaid-source'

/** An arrow and the edge of a box say something without words, so they have 3 to 1 in every theme. */
export const INLINE_MERMAID_COLORS = {
  bg: 'var(--background)',
  fg: 'var(--foreground)',
  accent: 'var(--accent)',
  line: 'var(--border-control)',
  muted: 'var(--muted-foreground)',
  surface: 'var(--foreground-3)',
  border: 'var(--border-control)',
} as const

/** The SVG with its web-font imports removed; throws the parser's error when the source does not parse. */
export function renderRawInlineMermaidSvg(code: string): string {
  return withoutMermaidFontImports(renderMermaidSVG(normalizeMermaidSource(code), {
    ...INLINE_MERMAID_COLORS,
    transparent: true,
    interactive: true,
  // its faintest words, such as "(no attributes)", have less than 2 to 1: they take the colour of the quiet ones
  })).replace(/--_text-faint:[^;]*;/, '--_text-faint: var(--_text-muted);')
}
