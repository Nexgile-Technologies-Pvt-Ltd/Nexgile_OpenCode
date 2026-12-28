/**
 * A Mermaid diagram as SVG text for the page itself (`MarkdownMermaidBlock`, `MermaidPreviewOverlay`).
 *
 * The SVG goes into the page itself, so it is cleaned by `sanitizeInlineSvg` first (WEB-10 step 7). `beautiful-mermaid`'s own
 * output already escapes HTML written in a label (`A["<img src=x onerror=…>"]` stays text; the test records it), so this is a
 * second layer that holds if a later version stops escaping.
 */
import { sanitizeInlineSvg } from '../../lib/sanitize-inline-svg'
import { renderRawInlineMermaidSvg } from './mermaid-raw-svg'

export { INLINE_MERMAID_COLORS, renderRawInlineMermaidSvg } from './mermaid-raw-svg'

/**
 * The diagram as cleaned SVG text; throws the parser's error when the source does not parse. `''`
 * when nothing is left after cleaning (or there is no DOM), which the block shows as its source.
 */
export function renderInlineMermaidSvg(code: string): string {
  return sanitizeInlineSvg(renderRawInlineMermaidSvg(code))
}
