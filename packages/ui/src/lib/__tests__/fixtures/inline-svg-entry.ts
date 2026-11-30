/**
 * Browser entry of the inline SVG tests: the production functions, on `window.__svg` (then
 * `__sandboxReady`, which `openSandbox` waits for).
 */
import { sanitizeInlineSvg } from '../../sanitize-inline-svg'
import { renderInlineMermaidSvg, renderRawInlineMermaidSvg } from '../../../components/markdown/mermaid-inline-svg'

;(window as unknown as { __svg: unknown }).__svg = { sanitizeInlineSvg, renderInlineMermaidSvg, renderRawInlineMermaidSvg }
;(window as unknown as { __sandboxReady: boolean }).__sandboxReady = true
