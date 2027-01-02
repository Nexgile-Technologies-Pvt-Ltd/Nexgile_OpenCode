/**
 * Reading and cleaning an `svg` artifact (ART-18, #251). Browser-safe and pure: the
 * renderer cleans the SVG before it draws it, and `create_artifact` refuses one that does
 * not parse (`content-checks.ts`).
 *
 * The SVG is read as XML by a small parser of its own (no DOM needed), then written out
 * again keeping only what draws a picture:
 * - elements on the SVG allowlist; `<script>`, `<foreignObject>`, `<iframe>`, media and any
 *   element not on the list go, with their content;
 * - no `on*` attribute, no `javascript:` anywhere, no `xml:base`;
 * - `href` / `xlink:href` / `src` only to a fragment of the same file (`#id`) or an
 *   embedded raster picture (`data:image/png;base64,…`); nothing that would load a file;
 * - in `<style>` and `style=""`: no `@import`, no `url()` to anything but `#id` or such a
 *   picture, no `expression()`;
 * - an animation that targets an `href` or an `on*` attribute goes; a DOCTYPE (and with it
 *   any entity it declares) goes; comments and processing instructions go.
 *
 * The renderer also draws the result in a frame with no scripts and no network, so a gap
 * here is not a way into the app; the cleaning is what keeps the picture quiet (no blocked
 * script in the console, no broken image).
 */

export interface SvgSize {
  width?: number
  height?: number
  /** `[minX, minY, width, height]` */
  viewBox?: [number, number, number, number]
}

export type SvgSanitizeResult =
  | { ok: true; svg: string; removed: string[]; size: SvgSize }
  | { ok: false; message: string }

interface ElementNode {
  kind: 'element'
  name: string
  attrs: Array<[string, string]>
  children: SvgNode[]
}
interface TextNode {
  kind: 'text'
  /** Decoded text. */
  text: string
}
type SvgNode = ElementNode | TextNode

class SvgParseError extends Error {}

const ALLOWED_ELEMENTS = [
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'switch', 'view',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath',
  'image', 'a',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'marker',
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix',
  'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA',
  'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode',
  'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
  'style', 'animate', 'animateTransform', 'animateMotion', 'mpath',
]
/** Lower-cased name → the SVG spelling. */
const ELEMENT_NAMES = new Map(ALLOWED_ELEMENTS.map(name => [name.toLowerCase(), name]))
const ANIMATIONS = new Set(['animate', 'animateTransform', 'animateMotion'])

/** Namespaced attributes kept as they are. */
const KEPT_PREFIXED = new Set(['xlink:href', 'xml:space', 'xml:lang', 'xlink:title'])
const LINK_ATTRIBUTES = new Set(['href', 'xlink:href', 'src'])
const SAFE_PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]*$/i

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    // A named entity XML does not predefine would need a DOCTYPE, which is never kept: drop it.
    return XML_ENTITIES[ref.toLowerCase()] ?? ''
  })
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, '&quot;')

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y

/** Parses `source` as XML into a node list. Throws `SvgParseError` with a short reason. */
function parseXml(source: string): { nodes: SvgNode[]; dropped: string[] } {
  const dropped: string[] = []
  const root: ElementNode = { kind: 'element', name: '#root', attrs: [], children: [] }
  const stack: ElementNode[] = [root]
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0
  const top = () => stack[stack.length - 1]!
  const readName = (): string => {
    NAME.lastIndex = i
    const match = NAME.exec(source)
    if (!match) throw new SvgParseError(`a tag name was expected at character ${i + 1}`)
    i += match[0].length
    return match[0]
  }
  const skipSpace = () => { while (i < source.length && /\s/.test(source[i]!)) i++ }

  while (i < source.length) {
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4)
      if (end < 0) throw new SvgParseError('a comment is not closed')
      i = end + 3
    } else if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9)
      if (end < 0) throw new SvgParseError('a CDATA section is not closed')
      top().children.push({ kind: 'text', text: source.slice(i + 9, end) })
      i = end + 3
    } else if (source.startsWith('<?', i)) {
      const end = source.indexOf('?>', i + 2)
      if (end < 0) throw new SvgParseError('a processing instruction is not closed')
      i = end + 2
    } else if (source.startsWith('<!', i)) {
      // A DOCTYPE, with its internal subset in [ ]: entity declarations are never kept.
      let depth = 0
      let j = i + 2
      for (; j < source.length; j++) {
        const c = source[j]
        if (c === '[') depth++
        else if (c === ']') depth--
        else if (c === '>' && depth <= 0) break
      }
      if (j >= source.length) throw new SvgParseError('a DOCTYPE is not closed')
      dropped.push('doctype')
      i = j + 1
    } else if (source.startsWith('</', i)) {
      i += 2
      const name = readName()
      skipSpace()
      if (source[i] !== '>') throw new SvgParseError(`the closing tag </${name}> is not closed`)
      i++
      const open = top()
      if (open === root || open.name !== name) throw new SvgParseError(`</${name}> does not close <${open === root ? '' : open.name}>`)
      stack.pop()
    } else if (source[i] === '<') {
      i++
      const name = readName()
      const element: ElementNode = { kind: 'element', name, attrs: [], children: [] }
      const seen = new Set<string>()
      for (;;) {
        const before = i
        skipSpace()
        if (source.startsWith('/>', i)) { i += 2; top().children.push(element); break }
        if (source[i] === '>') { i++; top().children.push(element); stack.push(element); break }
        if (i >= source.length) throw new SvgParseError(`the tag <${name}> is not closed`)
        if (i === before) throw new SvgParseError(`<${name}> needs a space between its attributes`)
        const attr = readName()
        skipSpace()
        let value = ''
        if (source[i] === '=') {
          i++
          skipSpace()
          const quote = source[i]
          if (quote === '"' || quote === "'") {
            const end = source.indexOf(quote, i + 1)
            if (end < 0) throw new SvgParseError(`the value of ${attr} is not closed`)
            value = source.slice(i + 1, end)
            i = end + 1
          } else {
            const match = /[^\s>]+/y
            match.lastIndex = i
            const unquoted = match.exec(source)?.[0] ?? ''
            value = unquoted.endsWith('/') && source[i + unquoted.length] === '>' ? unquoted.slice(0, -1) : unquoted
            i += value.length
          }
        }
        if (seen.has(attr)) throw new SvgParseError(`<${name}> has ${attr} twice`)
        seen.add(attr)
        element.attrs.push([attr, decodeEntities(value)])
      }
    } else {
      const end = source.indexOf('<', i)
      const raw = source.slice(i, end < 0 ? source.length : end)
      top().children.push({ kind: 'text', text: decodeEntities(raw) })
      i += raw.length
    }
  }
  if (stack.length > 1) throw new SvgParseError(`<${top().name}> is not closed`)
  return { nodes: root.children, dropped }
}

/** A `url(…)` that loads nothing: a fragment of this file or an embedded raster picture. */
function safeUrl(target: string): boolean {
  const value = target.trim().replace(/^['"]|['"]$/g, '').trim()
  return value.startsWith('#') || SAFE_PICTURE.test(value)
}

/** CSS with nothing that loads or runs: no @import, no outside url(), no expression(). */
export function sanitizeSvgCss(css: string): { css: string; changed: boolean } {
  let changed = false
  let out = css.replace(/@import[^;]*;?/gi, () => { changed = true; return '' })
  out = out.replace(/url\(\s*([^)]*)\)/gi, (whole, target: string) => {
    if (safeUrl(target)) return whole
    changed = true
    return 'none'
  })
  out = out.replace(/expression\s*\(/gi, () => { changed = true; return '(' })
  out = out.replace(/javascript\s*:/gi, () => { changed = true; return '' })
  return { css: out, changed }
}

function cleanElement(node: ElementNode, removed: Set<string>): ElementNode | null {
  const name = ELEMENT_NAMES.get(node.name.toLowerCase())
  if (!name) {
    removed.add(`<${node.name}>`)
    return null
  }
  const attrs: Array<[string, string]> = []
  for (const [attr, value] of node.attrs) {
    const lower = attr.toLowerCase()
    if (lower.startsWith('on')) { removed.add(`${attr}=`); continue }
    if (/javascript\s*:|vbscript\s*:/i.test(value)) { removed.add(`${attr}=`); continue }
    if (lower === 'xml:base') { removed.add(`${attr}=`); continue }
    if (lower.includes(':') && !lower.startsWith('xmlns') && !KEPT_PREFIXED.has(lower)) continue
    if (LINK_ATTRIBUTES.has(lower) && !safeUrl(value)) { removed.add(`${attr}=`); continue }
    if (lower === 'style') {
      const { css, changed } = sanitizeSvgCss(value)
      if (changed) removed.add('style url()')
      attrs.push([attr, css])
      continue
    }
    if ((lower === 'attributename' || lower === 'values' || lower === 'to' || lower === 'from' || lower === 'by') && ANIMATIONS.has(name)) {
      const target = node.attrs.find(([a]) => a.toLowerCase() === 'attributename')?.[1].trim().toLowerCase() ?? ''
      if (target.includes('href') || target.startsWith('on')) {
        removed.add(`<${name}> of ${target}`)
        return null
      }
    }
    attrs.push([attr, value])
  }
  const children: SvgNode[] = []
  for (const child of node.children) {
    if (child.kind === 'text') {
      if (name === 'style') {
        const { css, changed } = sanitizeSvgCss(child.text)
        if (changed) removed.add('style url()')
        children.push({ kind: 'text', text: css })
      } else {
        children.push(child)
      }
    } else {
      const clean = cleanElement(child, removed)
      if (clean) children.push(clean)
    }
  }
  // A link only wraps what it shows: keep the picture, never the destination.
  if (name === 'a') {
    const kept = attrs.filter(([attr]) => !LINK_ATTRIBUTES.has(attr.toLowerCase()) && attr.toLowerCase() !== 'target')
    return { kind: 'element', name: 'g', attrs: kept, children }
  }
  return { kind: 'element', name, attrs, children }
}

function serialize(node: SvgNode, inStyle = false): string {
  if (node.kind === 'text') return inStyle ? node.text.replace(/<\//g, '<\\/') : escapeText(node.text)
  const attrs = node.attrs.map(([attr, value]) => ` ${attr}="${escapeAttribute(value)}"`).join('')
  if (node.children.length === 0) return `<${node.name}${attrs}/>`
  const style = node.name === 'style'
  return `<${node.name}${attrs}>${node.children.map(child => serialize(child, style)).join('')}</${node.name}>`
}

const number = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const match = /^\s*([0-9]*\.[0-9]+|[0-9]+)\s*(?:(px)\s*)?$/i.exec(value)
  return match ? Number(match[1]) : undefined
}

function sizeOf(root: ElementNode): SvgSize {
  const attr = (name: string) => root.attrs.find(([a]) => a === name)?.[1]
  const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number)
  return {
    width: number(attr('width')),
    height: number(attr('height')),
    viewBox: box && box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0 ? (box as [number, number, number, number]) : undefined,
  }
}

/** The SVG's one root element, or why there is none. */
function rootOf(nodes: SvgNode[]): ElementNode {
  const elements = nodes.filter((node): node is ElementNode => node.kind === 'element')
  const stray = nodes.find(node => node.kind === 'text' && node.text.trim())
  if (stray) throw new SvgParseError('there is text outside the <svg> element')
  if (elements.length === 0) throw new SvgParseError('there is no <svg> element')
  if (elements.length > 1) throw new SvgParseError('there is more than one root element')
  const root = elements[0]!
  if (root.name.replace(/^.*:/, '').toLowerCase() !== 'svg') throw new SvgParseError(`the root element is <${root.name}>, not <svg>`)
  return root
}

/** Parses and cleans an SVG. */
export function sanitizeSvg(source: string): SvgSanitizeResult {
  try {
    const { nodes, dropped } = parseXml(source)
    const root = rootOf(nodes)
    const removed = new Set<string>(dropped)
    const clean = cleanElement({ ...root, name: 'svg' }, removed)!
    if (!clean.attrs.some(([a]) => a === 'xmlns')) clean.attrs.unshift(['xmlns', 'http://www.w3.org/2000/svg'])
    return { ok: true, svg: serialize(clean), removed: [...removed], size: sizeOf(clean) }
  } catch (error) {
    if (error instanceof SvgParseError) return { ok: false, message: `The SVG does not parse: ${error.message}.` }
    throw error
  }
}

/** Whether `source` is one well-formed `<svg>` element (what `create_artifact` checks). */
export function checkSvg(source: string): { ok: true } | { ok: false; message: string } {
  const result = sanitizeSvg(source)
  return result.ok ? { ok: true } : result
}
