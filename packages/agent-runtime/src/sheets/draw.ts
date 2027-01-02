/** Draws a diagram from its text (TLK-1). It runs in a process of its own (`diagram-child.ts`), because how long it takes is a matter of whoever wrote the text. */
import { startOf } from '@nexgile/agent-spec/cut'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { Parser } from 'htmlparser2'
// these three files know nothing of the package they lie in, and the image of the Runtime gets them alone (infra/Dockerfile.agent-runtime)
import { looksLikeMermaidSource, normalizeMermaidSource, unreadMermaidStatement, withoutMermaidFontImports } from '@nexgile/diagram-source'

export type DrawnDiagram = { drawn: string } | { problem: string }

const TAGS = new Set(['svg', 'style', 'defs', 'marker', 'polygon', 'polyline', 'g', 'rect', 'text', 'tspan', 'line', 'ellipse', 'circle', 'path', 'title'])
const ATTRIBUTES = new Set(
  `xmlns viewBox width height id class markerWidth markerHeight refX refY orient points fill stroke stroke-width stroke-linejoin stroke-linecap stroke-dasharray x y rx ry r cx cy x1 y1 x2 y2 dx dy d transform font-size font-weight font-style text-anchor opacity fill-opacity marker-end marker-start`.split(/\s+/),
)
const KINDS = 'graph TD or flowchart LR (steps and lines), sequenceDiagram, stateDiagram-v2, classDiagram and erDiagram'
/** `#id`, or a colour, a number, a name. */
const HARMLESS = /^(?:url\(#[\w-]+\)|(?!.*(?:url|expression)\s*\()[^<>"]*)$/is

/** The colours of a chart that the library writes as variables, as they are. */
function withoutVariables(css: string): string {
  const own = new Map([...css.matchAll(/--(xychart-color-\d+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim().replace(/^var\(--accent,.*\)$/, 'var(--accent)')]))
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[\w-]+:[^;]*;/g, '')
    .replace(/fill:\s*var\(--xychart-bar-fill-(\d+)\)/g, (_, at: string) => `fill: ${own.get(`xychart-color-${at}`) ?? 'var(--accent)'}; fill-opacity: 0.35`)
    .replace(/var\(--(xychart-color-\d+)\)/g, (_, name: string) => own.get(name) ?? 'var(--accent)')
    .replace(/font-family:\s*'Inter',/g, 'font-family:')
    .replace(/\bsvg\s*\{\s*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** Only what a drawing needs: no script, no address, and no word for a program. Null: something else is in it. */
function onlyDrawing(svg: string): string | null {
  let out = ''
  let isWrong = false
  let css: string | null = null
  const open: string[] = []
  new Parser({
    onopentag(name, attributes) {
      if (!TAGS.has(name)) { isWrong = true; return }
      open.push(name)
      if (name === 'style') { css = ''; return }
      out += `<${name}${Object.entries(attributes).map(([key, value]) => (ATTRIBUTES.has(key) && HARMLESS.test(value.trim()) ? ` ${key}="${escaped(value).replaceAll('"', '&quot;')}"` : '')).join('')}>`
    },
    ontext(text) {
      if (css !== null) css += text
      else out += escaped(text)
    },
    onclosetag(name) {
      if (open.pop() !== name) return
      if (css !== null) {
        const style = withoutVariables(css)
        if (/url\s*\(|@import|expression\s*\(/i.test(style)) isWrong = true
        if (style !== '') out += `<style>${escaped(style)}</style>`
        css = null
        return
      }
      out += `</${name}>`
    },
  }, { xmlMode: true, decodeEntities: true }).end(svg)
  return isWrong || !out.startsWith('<svg') ? null : out.replace(/>\s+</g, '><').trim()
}

const inWords = (error: unknown): string => startOf((error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim(), 300)

export function draw(text: string): DrawnDiagram {
  const first = startOf(text.trim().split('\n', 1)[0]!, 60)
  if (!looksLikeMermaidSource(text)) return { problem: `Its first line says no kind of diagram: "${first}". It is written as Mermaid, and it begins with one of these: ${KINDS}.` }
  // the library leaves out what it does not know, and then a part of the diagram would be missing without a word
  const unread = unreadMermaidStatement(text)
  if (unread !== null) return { problem: `This line cannot be read: ${startOf(unread.trim(), 200)}` }
  let svg: string
  try {
    svg = renderMermaidSVG(normalizeMermaidSource(text), { bg: '#ffffff', fg: '#000000', transparent: true })
  } catch (error) {
    const said = inWords(error)
    return { problem: /^Invalid mermaid header/.test(said) ? `This kind of diagram is not known here: "${first}". There are: ${KINDS}. A chart of numbers is a sheet of the kind "chart".` : said }
  }
  const drawn = onlyDrawing(withoutMermaidFontImports(svg))
  return drawn === null ? { problem: 'Something stands in it that is no part of a diagram.' } : { drawn }
}
