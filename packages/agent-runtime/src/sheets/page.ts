/**
 * A page that a model has written, made harmless before anybody keeps it (TLK-1, docs/agents/sheets.md#pages). It has no scripts at all: what may stand in it is
 * a list, and everything that is not on it goes. What a page wants from outside is taken out and named, so that the person and the agent know it. This is the
 * first wall. The second one is the place where it is shown: a closed frame without scripts, without an origin and without a network.
 */
import { type Refused, SHEET_LIMITS } from '@nexgile/agent-spec/sheets'
import { Parser } from 'htmlparser2'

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
const NAMED: Readonly<Record<string, Refused['what']>> = {
  script: 'script', noscript: 'script', handler: 'script', listener: 'script', canvas: 'script',
  iframe: 'frame', frame: 'frame', frameset: 'frame', object: 'frame', embed: 'frame', applet: 'frame', portal: 'frame', fencedframe: 'frame', webview: 'frame',
  form: 'form', input: 'form', button: 'form', select: 'form', textarea: 'form', option: 'form', datalist: 'form', output: 'form', keygen: 'form', isindex: 'form',
  link: 'style', base: 'address', meta: 'address', audio: 'address', video: 'address', source: 'address', track: 'address', image: 'address', feimage: 'address', bgsound: 'address', foreignobject: 'other', animate: 'other', set: 'other',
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

const escapedText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const escapedValue = (text: string): string => escapedText(text).replaceAll('"', '&quot;')
/** Characters that a browser leaves out of an address: `java\nscript:`. */
// eslint-disable-next-line no-control-regex -- they are what is looked for
const HIDDEN = /[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028-\u202f\ufeff]/g

/** What a style says after its own way to hide letters is undone: `\75 rl(` is `url(`, and so is `u/**​/rl(` to some readers. */
const shownStyle = (css: string): string =>
  css
    .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, digits: string) => { const code = Number.parseInt(digits, 16); return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd' })
    .replace(/\\([^\r\n\f])/g, '$1')
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
const OF_OUTSIDE = /@import\b|@charset\b|@namespace\b|@font-face\b|\bexpression\s*\(|-moz-binding|\bbehavior\s*:|javascript\s*:/i
const FETCHES = /(?:\burl|\bsrc|\bimage-set|\bimage|\bcross-fade|\belement|\bpaint)\s*\(/i
const URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi
const OWN = /^#[\w-]+$/

export interface CleanPage {
  /** The whole page, from its first tag to its last. */
  html: string
  title: string | null
  refused: Refused[]
}

class Refusals {
  private readonly all = new Map<string, Refused>()

  add(what: Refused['what'], text: string): void {
    const short = text.replace(/\s+/g, ' ').trim().slice(0, 120)
    const key = `${what} ${short}`
    const there = this.all.get(key)
    if (there) there.times++
    // whoever writes a thousand of them needs to hear of the first ones alone
    else if (this.all.size < 60) this.all.set(key, { what, text: short, times: 1 })
  }

  list(): Refused[] {
    return [...this.all.values()]
  }
}

/** A style without anything from outside. Empty: nothing of it is left. */
function cleanStyle(css: string, refused: Refusals): string {
  const shown = shownStyle(css)
  let text = css
  if (/\\/.test(css) && (OF_OUTSIDE.test(shown) || FETCHES.test(shown)) && !OF_OUTSIDE.test(css) && !FETCHES.test(css)) {
    refused.add('style', shown.trim())
    return ''
  }
  if (OF_OUTSIDE.test(shown)) {
    text = shown
      .replace(/@(?:import|charset|namespace)\b[^;{}]*(?:;|$)/gi, (rule) => { refused.add('style', rule); return '' })
      .replace(/@font-face\b\s*\{[^}]*\}?/gi, (rule) => { refused.add('style', rule); return '' })
      .replace(/[^;{}]*(?:\bexpression\s*\(|-moz-binding|\bbehavior\s*:|javascript\s*:)[^;}]*/gi, (rule) => { refused.add('script', rule); return '' })
    if (OF_OUTSIDE.test(text)) { refused.add('style', text); return '' }
  }
  if (FETCHES.test(shown)) {
    text = shownStyle(text).replace(URL, (whole, double?: string, single?: string, bare?: string) => {
      const address = (double ?? single ?? bare ?? '').replace(HIDDEN, '')
      if (OWN.test(address)) return `url(${address})`
      if (PICTURE.test(address)) return `url("${address.replace(/["\\]/g, '')}")`
      refused.add('address', address || whole)
      return 'none'
    })
    // `image-set("https://…")` names an address without `url`
    const left = text.replace(URL, '')
    if (FETCHES.test(left)) { refused.add('style', left); return '' }
  }
  // a style ends at the first "<" that looks like its end, so it has none
  return text.replaceAll('<', '')
}

/** The page with only what may stand in it. */
export function cleanPage(source: string): CleanPage {
  const refused = new Refusals()
  let title: string | null = null
  const [head, body]: [string[], string[]] = [[], []]
  let language: string | null = null
  let bodyTag = '<body>'
  /** Each open tag, and what closes it: nothing for one that is not in the page. */
  const open: Array<{ name: string; end: string }> = []
  let leftOut = 0
  let within: 'title' | 'style' | null = null
  let text = ''
  /** In an SVG, `title` is a part of the picture. */
  let inSvg = 0

  const attributesOf = (name: string, attributes: Readonly<Record<string, string>>): string => {
    const isSvg = SVG.has(name)
    let all = ''
    for (const [written, value] of Object.entries(attributes)) {
      const key = written.toLowerCase()
      if (key.startsWith('on')) { refused.add('script', `${key}="${value}"`); continue }
      if (key === 'srcdoc') { refused.add('frame', value); continue }
      const isKnown = ANYWHERE.has(key) || OF[name]?.has(key) === true || key.startsWith('aria-') || key.startsWith('data-') || (isSvg && OF_SVG.has(key))
      if (ADDRESSES.has(key) && !(name === 'a' && key === 'href')) {
        const address = value.replace(HIDDEN, '')
        const isOwn = (isSvg && (key === 'href' || key === 'xlink:href') && OWN.test(address)) || (name === 'img' && key === 'src' && PICTURE.test(address))
        if (!isOwn) {
          if (address !== '') refused.add(/^(?:javascript|vbscript):/i.test(address) ? 'script' : 'address', address)
          continue
        }
        all += ` ${key}="${escapedValue(address)}"`
        continue
      }
      if (name === 'a' && key === 'href') {
        const address = value.replace(HIDDEN, '')
        // a link into the page itself works; every other one would lead out of the closed frame
        if (/^#[^"'<>]*$/.test(address)) all += ` href="${escapedValue(address)}"`
        else if (address !== '') refused.add(/^(?:javascript|vbscript|data):/i.test(address) ? 'script' : 'link', address)
        continue
      }
      if (!isKnown) continue
      if (key === 'style') {
        const style = cleanStyle(value, refused).trim()
        if (style !== '') all += ` style="${escapedValue(style)}"`
        continue
      }
      // `fill="url(https://…)"`
      if (isSvg && FETCHES.test(shownStyle(value)) && !/^\s*url\(\s*["']?#[\w-]+["']?\s*\)\s*$/i.test(value)) { refused.add('address', value); continue }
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
      if (leftOut > 0) { leftOut++; open.push({ name, end: '' }); return }
      if (!ALLOWED.has(name) || (name === 'use' && inSvg === 0)) {
        const what = NAMED[name]
        const from = Object.entries(attributes).find(([key]) => ADDRESSES.has(key.toLowerCase()) || key === 'http-equiv' || key === 'content')?.[1]
        // the signs of a page that say nothing about the outside
        const isHarmless = name === 'meta' && !/refresh|set-cookie|content-security-policy/i.test(attributes['http-equiv'] ?? '')
        if (what && !isHarmless) refused.add(what, `<${name}>${from ? ` ${from}` : ''}`)
        for (const [key, value] of Object.entries(attributes)) if (key.toLowerCase().startsWith('on')) refused.add('script', `${key}="${value}"`)
        open.push({ name, end: '' })
        if (WITH_CONTENT.has(name)) leftOut = 1
        return
      }
      if (name === 'title' && inSvg === 0) { within = 'title'; text = ''; open.push({ name, end: '' }); return }
      if (name === 'style') { within = 'style'; text = ''; open.push({ name, end: '' }); return }
      if (name === 'html' || name === 'head' || name === 'body') {
        if (name === 'html') language = attributes.lang ?? null
        if (name === 'body') bodyTag = `<body${attributesOf(name, attributes)}>`
        if (name === 'head') inHead = true
        if (name === 'body') inBody = true
        open.push({ name, end: '' })
        return
      }
      if (name === 'svg') inSvg++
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
      if (within !== null && (name === 'title' || name === 'style')) {
        if (within === 'title') title = text.replace(/\s+/g, ' ').trim() || null
        else {
          const style = cleanStyle(text, refused)
          if (style.trim() !== '') head.push(`<style>${style}</style>`)
        }
        within = null
        return
      }
      if (last.end !== '') write(last.end)
    },
  }, { lowerCaseTags: true, lowerCaseAttributeNames: true, decodeEntities: true, recognizeSelfClosing: true })
  parser.end(source)

  const lang = (language as string | null)?.trim()
  const html = `<!doctype html><html${lang ? ` lang="${escapedValue(lang)}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${title === null ? '' : `<title>${escapedText(title)}</title>`}${head.join('')}</head>${bodyTag}${body.join('').trim()}</body></html>`
  return { html, title, refused: refused.list() }
}

/** Whether something of the page can be seen: text, a picture or a drawing. */
export const saysSomething = (html: string): boolean => /<(?:img|svg|hr|progress|meter)\b/.test(html) || html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]*>/g, '').trim() !== ''

export const isTooLarge = (text: string): boolean => Buffer.byteLength(text) > SHEET_LIMITS.bytes

/** What a closed page may do, wherever it is shown: nothing but be looked at. The frame has no script, no origin of its own and no network. */
export const PAGE_POLICY =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
