/**
 * Makes a page harmless, whoever wrote it: a model that draws one beside a chat (TLK-1), and the template of a package with the values of a case in it (BLD-5).
 * What may stand in it is a list, and everything that is not on it goes and is named: scripts, frames, forms, and what a page wants from outside. It is never
 * passed on as it was written: it is read, and written again from what was read.
 */
import { Parser } from 'htmlparser2'
import { startOf } from '../cut/index.ts'

/** Why something was taken out. */
export type OutKind = 'script' | 'frame' | 'form' | 'style' | 'picture' | 'address' | 'link' | 'other'
export interface TakenOut {
  what: OutKind
  /** What stood there, short. */
  text: string
  times: number
  /** Where it stands first. */
  line: number
}

const ALLOWED = new Set(
  `html head title style body header footer main section article aside nav div span p br hr wbr h1 h2 h3 h4 h5 h6 hgroup address
  ul ol li dl dt dd figure figcaption picture img blockquote q cite pre code kbd samp var abbr dfn time data mark small strong b em i u s del ins sub sup ruby rt rp bdi bdo
  table caption colgroup col thead tbody tfoot tr th td details summary progress meter a center font
  svg g defs symbol path rect circle ellipse line polyline polygon text tspan textpath lineargradient radialgradient stop clippath mask pattern marker title desc use`.split(/\s+/),
)
/** Without an end of their own. */
const EMPTY = new Set(['br', 'hr', 'wbr', 'img', 'col'])
/** All that stands in one of them goes too: it is no text for people. */
const WITH_CONTENT = new Set(['script', 'noscript', 'template', 'object', 'applet', 'iframe', 'frameset', 'noframes', 'noembed', 'math', 'foreignobject', 'xmp', 'plaintext', 'audio', 'video', 'canvas', 'animate', 'animatetransform', 'animatemotion', 'set', 'handler', 'listener'])
const NAMED: Readonly<Record<string, OutKind>> = {
  script: 'script', noscript: 'script', handler: 'script', listener: 'script', canvas: 'script',
  iframe: 'frame', frame: 'frame', frameset: 'frame', object: 'frame', embed: 'frame', applet: 'frame', portal: 'frame', fencedframe: 'frame', webview: 'frame',
  form: 'form', input: 'form', button: 'form', select: 'form', textarea: 'form', option: 'form', datalist: 'form', output: 'form', keygen: 'form', isindex: 'form',
  link: 'style', base: 'address', meta: 'address', audio: 'address', video: 'address', source: 'picture', track: 'address', image: 'picture', feimage: 'picture', bgsound: 'address', foreignobject: 'other', animate: 'other', set: 'other',
}

const ANYWHERE = new Set(`id class style title lang dir role hidden tabindex align valign width height bgcolor color translate`.split(' '))
const OF: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries({
    a: 'href', img: 'src alt', td: 'colspan rowspan headers', th: 'colspan rowspan headers scope abbr', col: 'span', colgroup: 'span', ol: 'start reversed type', ul: 'type', li: 'value', time: 'datetime', data: 'value', del: 'datetime', ins: 'datetime',
    details: 'open', progress: 'value max', meter: 'value min max low high optimum', table: 'border cellpadding cellspacing summary', font: 'face size', bdo: 'dir', html: 'lang',
  }).map(([name, list]) => [name, new Set(list.split(' '))]),
)
const SVG = new Set(['svg', 'g', 'defs', 'symbol', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textpath', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'marker', 'desc', 'use'])
const OF_SVG = new Set(
  `viewbox preserveaspectratio xmlns d x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy points pathlength transform rotate opacity fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit
  font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline letter-spacing word-spacing textlength lengthadjust startoffset offset stop-color stop-opacity gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform
  clip-path clip-rule clippathunits mask maskunits maskcontentunits marker-start marker-mid marker-end markerwidth markerheight markerunits refx refy orient vector-effect visibility display href xlink:href`.split(/\s+/),
)
/** A browser reads the names of an SVG in an HTML page without regard to their letters, but whoever saves the page as a picture does not. */
const WRITTEN: Readonly<Record<string, string>> = {
  viewbox: 'viewBox', preserveaspectratio: 'preserveAspectRatio', pathlength: 'pathLength', textlength: 'textLength', lengthadjust: 'lengthAdjust', startoffset: 'startOffset', gradientunits: 'gradientUnits', gradienttransform: 'gradientTransform', spreadmethod: 'spreadMethod',
  patternunits: 'patternUnits', patterncontentunits: 'patternContentUnits', patterntransform: 'patternTransform', clippathunits: 'clipPathUnits', maskunits: 'maskUnits', maskcontentunits: 'maskContentUnits', markerwidth: 'markerWidth', markerheight: 'markerHeight', markerunits: 'markerUnits',
  refx: 'refX', refy: 'refY', lineargradient: 'linearGradient', radialgradient: 'radialGradient', clippath: 'clipPath', textpath: 'textPath',
}
/** What names something that a browser would fetch, open or send. */
const ADDRESSES = new Set(['src', 'srcset', 'href', 'xlink:href', 'action', 'formaction', 'poster', 'background', 'data', 'codebase', 'ping', 'manifest', 'longdesc', 'cite', 'icon', 'lowsrc', 'dynsrc', 'profile', 'usemap', 'classid', 'archive', 'imagesrcset'])
/** Pictures that stand in the page itself. An SVG in an `img` runs no script and fetches nothing. */
const PICTURE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i

export const escapedText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export const escapedValue = (text: string): string => escapedText(text).replaceAll('"', '&quot;')
/** Characters that a browser leaves out of an address: `java\nscript:`. */
const HIDDEN = /[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028-\u202f\ufeff]/g
/** What no address has, also in its middle. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\ufeff]/g

/** What a style says after its own way to hide letters is undone: `\75 rl(` is `url(`, and so is `u/**​/rl(` to some readers. */
const shownStyle = (css: string): string =>
  css
    .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, digits: string) => { const code = Number.parseInt(digits, 16); return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd' })
    .replace(/\\([^\r\n\f])/g, '$1')
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
const OF_OUTSIDE = /@import\b|@charset\b|@namespace\b|@font-face\b|\bexpression\s*\(|-moz-binding|\bbehavior\s*:|javascript\s*:/i
const FETCHES = /(?:\burl|\bsrc|\bimage-set|\bimage|\bcross-fade|\belement|\bpaint)\s*\(/i
const URL_IN_STYLE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi
const OWN = /^#[\w-]+$/

/** A script that somebody has written into the page: its text, or what an attribute such as `onclick` holds. */
export type Script = { text: string } | { attribute: string; value: string }

export interface CleanOptions {
  /** How the address of a link stands in the page, or null when it goes. Without it, only a link into the page itself stays. */
  link?(address: string): string | null
  /** The same for a picture that does not stand in the page itself. Without it, each of them goes. */
  picture?(address: string): string | null
  /** A picture that goes takes its tag along, and its words stand there. Without it, the tag stays with nothing to show. */
  wordsForPictures?: true
  /** Whether this script stays. Without it, none does. One from another address never does. */
  script?(script: Script): boolean
}

export interface CleanedPage {
  title: string | null
  language: string | null
  direction: string | null
  /** The styles and the scripts of its head, each with its tag. */
  head: string
  /** `<body class="…">`. */
  bodyTag: string
  body: string
  out: TakenOut[]
  /** The lines of the pictures that say nothing to whoever cannot see them: they have no `alt`, also not an empty one. */
  withoutWords: number[]
}

/** The scheme of an address, as a browser reads it. Null: it has none, so it leads to where the page itself is. */
export const schemeOf = (address: string): string | null => /^([a-z][a-z0-9+.-]*):/i.exec(address.replace(HIDDEN, ''))?.[1]?.toLowerCase() ?? null

class Out {
  private readonly all = new Map<string, TakenOut>()
  line = 1

  add(what: OutKind, text: string): void {
    const short = startOf(text.replace(/\s+/g, ' ').trim(), 120)
    const key = `${what} ${short}`
    const there = this.all.get(key)
    if (there) there.times++
    // whoever writes a thousand of them needs to hear of the first ones alone
    else if (this.all.size < 60) this.all.set(key, { what, text: short, times: 1, line: this.line })
  }

  list(): TakenOut[] {
    return [...this.all.values()]
  }
}

/** From a place in the text to its line. */
function linesOf(text: string): (at: number) => number {
  const nextFrom = (from: number): number => { const at = text.indexOf('\n', from); return at < 0 ? Infinity : at }
  let [line, end] = [1, nextFrom(0)]
  // the parser only goes on, so nobody counts from the beginning again
  return (at) => {
    while (end < at) [line, end] = [line + 1, nextFrom(end + 1)]
    return line
  }
}

/** A style without anything from outside. Empty: nothing of it is left. */
function cleanStyle(css: string, out: Out, { picture }: CleanOptions): string {
  const shown = shownStyle(css)
  let text = css
  if (/\\/.test(css) && (OF_OUTSIDE.test(shown) || FETCHES.test(shown)) && !OF_OUTSIDE.test(css) && !FETCHES.test(css)) {
    out.add('style', shown.trim())
    return ''
  }
  if (OF_OUTSIDE.test(shown)) {
    text = shown
      .replace(/@(?:import|charset|namespace)\b[^;{}]*(?:;|$)/gi, (rule) => { out.add('style', rule); return '' })
      .replace(/@font-face\b\s*\{[^}]*\}?/gi, (rule) => { out.add('style', rule); return '' })
      .replace(/[^;{}]*(?:\bexpression\s*\(|-moz-binding|\bbehavior\s*:|javascript\s*:)[^;}]*/gi, (rule) => { out.add('script', rule); return '' })
    if (OF_OUTSIDE.test(text)) { out.add('style', text); return '' }
  }
  if (FETCHES.test(shown)) {
    text = shownStyle(text).replace(URL_IN_STYLE, (whole, double?: string, single?: string, bare?: string) => {
      const address = (double ?? single ?? bare ?? '').replace(HIDDEN, '')
      if (OWN.test(address)) return `url(${address})`
      const own = PICTURE.test(address) ? address : (picture?.(address) ?? null)
      if (own !== null) return `url("${own.replace(/["\\]/g, '')}")`
      out.add('address', address || whole)
      return 'none'
    })
    // `image-set("https://…")` names an address without `url`
    const left = text.replace(URL_IN_STYLE, '')
    if (FETCHES.test(left)) { out.add('style', left); return '' }
  }
  // a style ends at the first "<" that looks like its end, so it has none
  return text.replaceAll('<', '')
}

/** The page with only what may stand in it. */
export function cleanHtml(source: string, options: CleanOptions = {}): CleanedPage {
  const lineAt = linesOf(source)
  const out = new Out()
  let title: string | null = null
  const [head, body]: [string[], string[]] = [[], []]
  let [language, direction]: [string | null, string | null] = [null, null]
  let bodyTag = '<body>'
  /** Each open tag, and what closes it: nothing for one that is not in the page. */
  const open: Array<{ name: string; end: string }> = []
  let leftOut = 0
  const withoutWords: number[] = []
  let within: 'title' | 'style' | 'script' | null = null
  let scriptType = ''
  let text = ''
  /** In an SVG, `title` is a part of the picture. */
  let inSvg = 0

  const attributesOf = (name: string, attributes: Readonly<Record<string, string>>): string => {
    const isSvg = SVG.has(name)
    let all = ''
    for (const [written, value] of Object.entries(attributes)) {
      const key = written.toLowerCase()
      if (key.startsWith('on')) {
        if (/^on[a-z]+$/.test(key) && options.script?.({ attribute: key, value })) all += ` ${key}="${escapedValue(value)}"`
        else out.add('script', `${key}="${value}"`)
        continue
      }
      if (key === 'srcdoc') { out.add('frame', value); continue }
      const isKnown = ANYWHERE.has(key) || OF[name]?.has(key) === true || key.startsWith('aria-') || key.startsWith('data-') || (isSvg && OF_SVG.has(key))
      if (ADDRESSES.has(key) && !(name === 'a' && key === 'href')) {
        const address = value.replace(HIDDEN, '')
        const isPicture = name === 'img' && key === 'src'
        const own = (isSvg && (key === 'href' || key === 'xlink:href') && OWN.test(address)) || (isPicture && PICTURE.test(address)) ? address : isPicture ? (options.picture?.(address) ?? null) : null
        if (own !== null) all += ` ${key}="${escapedValue(own)}"`
        else if (address !== '') out.add(/^(?:javascript|vbscript):/i.test(address) ? 'script' : name === 'img' ? 'picture' : 'address', address)
        continue
      }
      if (name === 'a' && key === 'href') {
        const address = value.replace(HIDDEN, '')
        // a link into the page itself works; every other one would lead out of the closed frame
        const own = /^#[^"'<>]*$/.test(address) ? address : (options.link?.(value.replace(CONTROLS, '').trim()) ?? null)
        if (own !== null) all += ` href="${escapedValue(own)}"`
        else if (address !== '') out.add(/^(?:javascript|vbscript|data):/i.test(address) ? 'script' : 'link', address)
        continue
      }
      if (!isKnown) continue
      if (key === 'style') {
        const style = cleanStyle(value, out, options).trim()
        if (style !== '') all += ` style="${escapedValue(style)}"`
        continue
      }
      // `fill="url(https://…)"`
      if (isSvg && FETCHES.test(shownStyle(value)) && !/^\s*url\(\s*["']?#[\w-]+["']?\s*\)\s*$/i.test(value)) { out.add('address', value); continue }
      all += ` ${WRITTEN[key] ?? key}="${escapedValue(value)}"`
    }
    return all
  }
  let [inHead, inBody] = [false, false]
  const isInHead = (): boolean => inHead && !inBody
  const write = (part: string): void => void (isInHead() ? head : body).push(part)

  const parser = new Parser({
    onopentag(written, attributes) {
      const name = written.toLowerCase()
      out.line = lineAt(parser.startIndex)
      if (leftOut > 0) { leftOut++; open.push({ name, end: '' }); return }
      if (name === 'script' && options.script && attributes.src === undefined && inSvg === 0) { within = 'script'; scriptType = attributes.type ?? ''; text = ''; open.push({ name, end: '' }); return }
      if (!ALLOWED.has(name) || (name === 'use' && inSvg === 0)) {
        const what = NAMED[name]
        const from = Object.entries(attributes).find(([key]) => ADDRESSES.has(key.toLowerCase()) || key === 'http-equiv' || key === 'content')?.[1]
        // the signs of a page that say nothing about the outside
        const isHarmless = name === 'meta' && !/refresh|set-cookie|content-security-policy/i.test(attributes['http-equiv'] ?? '')
        if (what && !isHarmless) out.add(what, `<${name}>${from ? ` ${from}` : ''}`)
        for (const [key, value] of Object.entries(attributes)) if (key.toLowerCase().startsWith('on')) out.add('script', `${key}="${value}"`)
        open.push({ name, end: '' })
        if (WITH_CONTENT.has(name)) leftOut = 1
        return
      }
      if (name === 'title' && inSvg === 0) { within = 'title'; text = ''; open.push({ name, end: '' }); return }
      if (name === 'style') { within = 'style'; text = ''; open.push({ name, end: '' }); return }
      if (name === 'html' || name === 'head' || name === 'body') {
        if (name === 'html') [language, direction] = [attributes.lang ?? null, /^(?:ltr|rtl|auto)$/i.exec(attributes.dir ?? '')?.[0].toLowerCase() ?? null]
        if (name === 'body') bodyTag = `<body${attributesOf(name, attributes)}>`
        if (name === 'head') inHead = true
        if (name === 'body') inBody = true
        open.push({ name, end: '' })
        return
      }
      if (name === 'svg') inSvg++
      if (name === 'img' && attributes.alt === undefined) withoutWords.push(out.line)
      if (name === 'img' && options.wordsForPictures) {
        const all = attributesOf(name, attributes)
        write(/ src="/.test(all) ? `<img${/ alt="/.test(all) ? '' : ' alt=""'}${all}>` : escapedText(attributes.alt ?? ''))
        open.push({ name, end: '' })
        return
      }
      const tag = WRITTEN[name] ?? name
      write(`<${tag}${attributesOf(name, attributes)}>`)
      open.push({ name, end: EMPTY.has(name) ? '' : `</${tag}>` })
    },
    ontext(part) {
      if (leftOut > 0) return
      if (within !== null) text += part
      else if (isInHead()) { if (part.trim() !== '') body.push(escapedText(part)) }
      else if (open.length > 0 || part.trim() !== '') body.push(escapedText(part))
    },
    onclosetag(written) {
      const name = written.toLowerCase()
      const last = open.pop()
      if (last === undefined) return
      if (leftOut > 0) { leftOut--; return }
      if (name === 'svg') inSvg--
      if (name === 'head') inHead = false
      if (name === 'body') inBody = false
      if (within === 'script' && name === 'script') {
        if (options.script?.({ text })) write(`<script${scriptType === '' ? '' : ` type="${escapedValue(scriptType)}"`}>${text}</script>`)
        else if (text.trim() !== '') out.add('script', text)
        within = null
        return
      }
      if (within !== null && (name === 'title' || name === 'style')) {
        if (within === 'title') title = text.replace(/\s+/g, ' ').trim() || null
        else {
          const style = cleanStyle(text, out, options)
          if (style.trim() !== '') head.push(`<style>${style}</style>`)
        }
        within = null
        return
      }
      if (last.end !== '') write(last.end)
    },
  }, { lowerCaseTags: true, lowerCaseAttributeNames: true, decodeEntities: true, recognizeSelfClosing: true })
  parser.end(source)

  return { title, language: (language as string | null)?.trim() || null, direction, head: head.join(''), bodyTag, body: body.join('').trim(), out: out.list(), withoutWords }
}
