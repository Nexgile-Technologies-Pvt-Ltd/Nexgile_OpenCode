/**
 * Makes the own HTML of a design harmless (STP-3). What may stand in an email is a list, and everything that is not on it goes: scripts, forms, pictures from
 * other places, whatever nobody sees, and links that look like the button. Each thing that went is named with its line. The page is never passed on as it was
 * written: it is read into a tree, and written again from that.
 *
 * The places of the email have to be there, once each, where everybody can read them: on a phone and on a computer, light and dark.
 */
import { Parser } from 'htmlparser2'
import { startOf } from '../cut/index.ts'
import { nameOfSign, withoutStrange } from '../signs/index.ts'
import { type Colour, contrastOf, INK, WHITE } from './colours.ts'
import { colourOf, type Declaration, HIDING, isAlways, MOST_RULES, MOST_WIDTHS, pixelsOf, readDeclarations, type Reader, readSheet, type Rule, Sheet, widthsOf } from './css.ts'
import { isPlace, MAIL_DESIGN_LIMITS, type MailPlace, NEEDED_PLACES, type NeededPlace } from './design.ts'

/** Why something was taken out. The words for people are those of the page that shows it. */
export const TAKEN_OUT = ['script', 'form', 'frame', 'picture', 'hidden', 'button', 'address', 'style', 'comment', 'place', 'sign', 'other'] as const
export type TakenOut = (typeof TAKEN_OUT)[number]
export interface Finding {
  line: number
  what: TakenOut
  /** What stood there, short. */
  text: string
}
/** Why a design cannot be used. `missing`: the place is not there. `unreadable`: some readers cannot read what stands in it, because of the colour or the size. */
export type PlaceProblem = { place: NeededPlace; why: 'missing' } | { place: MailPlace; why: 'unreadable'; line: number }

export interface Element {
  tag: string
  attributes: Record<string, string>
  classes: string[]
  style: Declaration[]
  children: MailNode[]
  line: number
}
export type MailNode = Element | { text: string; line: number } | { place: MailPlace; line: number }
export const isElement = (node: MailNode): node is Element => 'tag' in node

export interface CleanHtml {
  nodes: MailNode[]
  rules: Rule[]
  /** The same as text. Read once more, it stays as it is. */
  html: string
  /** Whether it says itself how it looks on a dark screen. */
  hasDark: boolean
  taken: Finding[]
  problems: PlaceProblem[]
}

const TAGS = new Set('div p span br hr table thead tbody tfoot tr td th h1 h2 h3 h4 h5 h6 b strong i em u small sub sup ul ol li blockquote center a img'.split(' '))
const EMPTY = new Set(['br', 'hr', 'img'])
/** Around everything, and written by us. */
const FRAME = new Set(['html', 'head', 'title', 'body'])
/** All that stands in one of them goes too: it is no text for people. */
const WITH_CONTENT = new Set(['script', 'noscript', 'template', 'object', 'applet', 'iframe', 'frameset', 'noframes', 'noembed', 'math', 'svg', 'xmp', 'plaintext', 'audio', 'video', 'canvas', 'select', 'textarea', 'datalist', 'title', 'xml', 'head-title'])
const NAMED: Readonly<Record<string, TakenOut>> = {
  script: 'script', noscript: 'script', canvas: 'script', template: 'hidden',
  iframe: 'frame', frame: 'frame', frameset: 'frame', noframes: 'frame', object: 'frame', embed: 'frame', applet: 'frame', portal: 'frame',
  form: 'form', input: 'form', button: 'form', select: 'form', textarea: 'form', option: 'form', datalist: 'form', label: 'form', fieldset: 'form', output: 'form',
  svg: 'picture', picture: 'picture', source: 'picture', image: 'picture', video: 'picture', audio: 'picture', math: 'other', link: 'style', base: 'address', area: 'address', map: 'address',
}
/** Names of the head that say nothing for an email, and that every page has. */
const QUIET_META = /^(?:viewport|color-scheme|supported-color-schemes|x-apple-disable-message-reformatting|format-detection|generator|author)$/i

const LENGTH = /^\d{1,4}%?$/
const SPAN = /^\d{1,2}$/
const ATTRIBUTES: Readonly<Record<string, (value: string, tag: string) => string | null>> = {
  align: (value) => (/^(?:left|right|center)$/i.test(value) ? value.toLowerCase() : null), valign: (value) => (/^(?:top|middle|bottom|baseline)$/i.test(value) ? value.toLowerCase() : null),
  dir: (value) => (/^(?:ltr|rtl|auto)$/i.test(value) ? value.toLowerCase() : null), lang: (value) => (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value) ? value : null), role: (value) => (value === 'presentation' || value === 'none' ? 'presentation' : null),
  width: (value) => (LENGTH.test(value.replace(/px$/, '')) && (value.endsWith('%') || Number.parseInt(value) >= 16) ? value.replace(/px$/, '') : null),
  cellpadding: (value) => (/^\d{1,2}$/.test(value) ? value : null), cellspacing: (value) => (/^\d{1,2}$/.test(value) ? value : null), border: (value) => (/^\d$/.test(value) ? value : null),
  colspan: (value) => (SPAN.test(value) ? value : null), rowspan: (value) => (SPAN.test(value) ? value : null), start: (value) => (/^\d{1,4}$/.test(value) ? value : null),
}
const OF_ALL = new Set(['align', 'dir', 'lang'])
const OF: Readonly<Record<string, readonly string[]>> = { table: ['role', 'width', 'cellpadding', 'cellspacing', 'border'], tr: ['valign'], td: ['valign', 'width', 'colspan', 'rowspan'], th: ['valign', 'width', 'colspan', 'rowspan'], ol: ['start'], hr: ['width'], img: ['width'] }
/** What names something that a program would fetch. */
const FETCHED = new Set(['src', 'srcset', 'background', 'poster', 'data', 'lowsrc', 'dynsrc', 'longdesc', 'imagesrcset', 'icon'])
/** What some programs read out or show, and others do not. */
const UNSEEN = new Set(['title', 'aria-label', 'aria-description', 'summary', 'placeholder', 'hidden'])

const DEEPEST = 60
const MOST_NODES = 3_000
/** Smaller letters are there for nobody, and the ones in a place of the email for everybody. */
const SMALLEST_TEXT = 8
const SMALLEST_IN_PLACE = 11
/** Below this nobody sees that there is a text. */
const SEEN = 2
const READ = 4.5

/** What stands around the name is cut away afterwards: an expression that does it takes long on a line of spaces. */
const PLACE = /\{\{([^{}]*)\}\}/g
const LONGEST_NAME = 60
const hasWords = (text: string): boolean => /[^\s\u00a0\u200b-\u200d\u2060\ufeff]/.test(text)

class Findings {
  readonly all: Finding[] = []
  add(line: number, what: TakenOut, text: string): void {
    const short = text.replace(/\s+/g, ' ').trim()
    this.all.push({ line, what, text: short.length > 100 ? `${startOf(short, 99)}…` : short })
  }
}

/** From a place in the text to its line. */
function linesOf(text: string): (at: number) => number {
  const ends: number[] = []
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) ends.push(at)
  return (at) => {
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (ends[middle]! < at) low = middle + 1
      else high = middle
    }
    return low + 1
  }
}

/** The words of a link that say an address: `www.example.com/offers`. */
const SAID_ADDRESS = /(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(?=[/:?#\s]|$)/iu
const hostOf = (href: string): string | null => { const url = URL.canParse(href) ? new URL(href) : null; return url && (url.protocol === 'mailto:' ? (url.pathname.split('@')[1] ?? null) : url.hostname) }
const plain = (host: string): string => host.toLowerCase().replace(/^www\./, '')
function readLink(raw: string): string | null {
  const said = raw.replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028-\u202f\ufeff]/g, '')
  if (!/^(?:https:\/\/|mailto:|tel:)/i.test(said) || said.length > MAIL_DESIGN_LIMITS.address || !URL.canParse(said)) return null
  const url = new URL(said)
  if (url.username !== '' || url.password !== '') return null
  // "mailto:" can write a whole email in the name of the reader
  if (url.protocol === 'mailto:') return /^[^\s?&,;%]+@[^\s?&,;%]+$/.test(url.pathname) ? `mailto:${url.pathname}` : null
  if (url.protocol === 'tel:') return /^\+?[\d().-]{3,30}$/.test(url.pathname) ? `tel:${url.pathname}` : null
  return url.href
}

/** Reads the page into a tree of what may be there. */
function read(source: string, pictures: ReadonlySet<string>, out: Findings): { root: Element; rules: Rule[] } {
  const lineAt = linesOf(source)
  const root: Element = { tag: 'div', attributes: {}, classes: [], style: [], children: [], line: 1 }
  const open: Element[] = [root]
  const rules: Rule[] = []
  /** Where the last text ends, and where each attribute of the tag that is read now does. */
  let [textEnd, attributeEnds] = [-1, new Map<string, number>()]
  /** The line of the first letter of an attribute's value. */
  const lineOfValue = (tagAt: number, name: string): number => {
    const until = source.slice(tagAt, attributeEnds.get(name) ?? tagAt)
    const begin = until.toLowerCase().lastIndexOf(name)
    return lineAt(tagAt + begin + (/^[\w-]+\s*=\s*["']?/.exec(until.slice(begin))?.[0].length ?? 0))
  }
  /** How deep we are in something that goes with all its content, and which it is. */
  let [gone, goneTag, sheet, nodes] = [0, '', null as { at: number; text: string } | null, 0]
  const top = () => open.at(-1)!
  const mayStand = (tag: string, parent: string): boolean => {
    if (parent === 'table') return /^(?:thead|tbody|tfoot|tr)$/.test(tag)
    if (/^(?:thead|tbody|tfoot)$/.test(parent)) return tag === 'tr'
    if (parent === 'tr') return tag === 'td' || tag === 'th'
    return !/^(?:thead|tbody|tfoot|tr|td|th)$/.test(tag)
  }
  const takesText = () => !/^(?:table|thead|tbody|tfoot|tr)$/.test(top().tag)

  const styleOf = (text: string, line: number): Declaration[] => readDeclarations(text, (at, what, said) => out.add(line + (text.slice(0, at).match(/\n/g)?.length ?? 0), what, said))
  const parser: Parser = new Parser(
    {
      onattribute(name) {
        attributeEnds.set(name, parser.endIndex)
      },
      onopentag(tag, attributes) {
        const at = parser.startIndex
        const line = lineAt(at)
        const lineOf = (name: string): number => (attributeEnds.has(name) ? lineOfValue(at, name) : line)
        if (gone > 0) return void (tag === goneTag && gone++)
        if (tag === 'style') return void (sheet = { at: parser.endIndex + 1, text: '' })
        if (tag === 'title') return void ([gone, goneTag] = [1, tag])
        if (tag === 'meta') {
          if (attributes['http-equiv'] !== undefined && !/^(?:content-type|x-ua-compatible)$/i.test(attributes['http-equiv'])) out.add(line, 'address', `<meta http-equiv="${attributes['http-equiv']}">`)
          else if (attributes.name !== undefined && !QUIET_META.test(attributes.name)) out.add(line, 'other', `<meta name="${attributes.name}">`)
          return
        }
        if (FRAME.has(tag) && tag !== 'body') return
        const isBody = tag === 'body'
        if (!TAGS.has(tag) && !isBody) {
          out.add(line, NAMED[tag] ?? 'other', `<${tag}>`)
          if (WITH_CONTENT.has(tag)) [gone, goneTag] = [1, tag]
          return
        }
        if (++nodes > MOST_NODES || open.length > DEEPEST || (!isBody && !mayStand(tag, top().tag))) return out.add(line, 'other', `<${tag}>`)
        const one: Element = { tag: isBody ? 'div' : tag, attributes: {}, classes: [], style: [], children: [], line }
        for (const [name, value] of Object.entries(attributes)) keep(one, name, value, lineOf(name))
        attributeEnds = new Map()
        if (tag === 'img') {
          const [, name] = /^(?:picture:)?([a-z0-9-]+)(?:\.(?:png|jpe?g|gif))?$/.exec(attributes.src?.trim().toLowerCase() ?? '') ?? []
          if (name === undefined || !pictures.has(name)) return out.add(line, 'picture', attributes.src?.trim() || '<img>')
          one.attributes.src = `picture:${name}`
        }
        if (isBody) {
          // the page of somebody who sends us a whole one: its ground is the ground of the email
          root.attributes = { ...root.attributes, ...one.attributes }
          root.style.push(...one.style)
          root.classes.push(...one.classes)
          return
        }
        top().children.push(one)
        if (!EMPTY.has(tag)) open.push(one)
      },
      ontext(text) {
        if (sheet) return void (sheet.text += text)
        if (gone > 0) return
        const line = lineAt(parser.startIndex)
        if (!takesText()) {
          if (hasWords(text)) out.add(line, 'other', text)
          return
        }
        const last = top().children.at(-1)
        // the parser gives a text in pieces, one for each sign that is written as "&amp;"
        if (last && 'text' in last && textEnd === parser.startIndex) last.text += text
        else top().children.push({ text, line })
        textEnd = parser.endIndex + 1
      },
      onclosetag(tag, isImplied) {
        if (sheet) {
          if (tag === 'style') {
            const { at, text } = sheet
            for (const rule of readSheet(text, (inAt, what, said) => out.add(lineAt(at + inAt), what, said))) {
              const isTooMany = rules.length >= MOST_RULES || new Set([...rules, rule].flatMap(widthsOf)).size > 2 * MOST_WIDTHS
              if (isTooMany) out.add(lineAt(at), 'style', sheetText([rule], (tagName, className) => `${tagName ?? ''}${className === null ? '' : `.${className}`}`))
              else rules.push(rule)
            }
            sheet = null
          }
          return
        }
        if (gone > 0) return void (tag === goneTag && gone--)
        void isImplied
        if (EMPTY.has(tag)) return
        const at = open.findLastIndex((one, index) => index > 0 && one.tag === tag)
        if (at > 0) open.length = at
      },
      oncomment(text) {
        if (gone === 0) out.add(lineAt(parser.startIndex), 'comment', `<!--${text}-->`)
      },
      onprocessinginstruction(name, text) {
        if (gone === 0 && !/^!doctype$/i.test(name)) out.add(lineAt(parser.startIndex), 'other', `<${text}>`)
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: false },
  )

  function keep(one: Element, name: string, raw: string, line: number): void {
    const value = raw.trim()
    const refuse = (what: TakenOut) => out.add(line, what, `${name}="${value}"`)
    if (/\{\{/.test(raw)) return refuse('place')
    if (name === 'style') return void one.style.push(...styleOf(raw, line))
    if (name === 'class') return void one.classes.push(...value.split(/\s+/).filter((word) => /^[A-Za-z][\w-]{0,60}$/.test(word)))
    if (name.startsWith('on')) return refuse('script')
    if (name === 'bgcolor' || (name === 'color' && one.tag === 'hr')) {
      const read = colourOf(value)
      return read ? void one.style.unshift(...readDeclarations(`background-color:${value}`, () => {})) : refuse('style')
    }
    if (one.tag === 'a' && name === 'href') {
      const href = readLink(value)
      return href === null ? refuse('address') : void (one.attributes.href = href)
    }
    if (one.tag === 'a' && (name === 'target' || name === 'rel')) return
    if (one.tag === 'img' && name === 'src') return
    if (one.tag === 'img' && name === 'alt') return void (one.attributes.alt = startOf(value, MAIL_DESIGN_LIMITS.header))
    if (one.tag === 'img' && (name === 'height' || (name === 'border' && value === '0'))) return
    if (name === 'height') return
    if (UNSEEN.has(name)) return refuse('hidden')
    if (FETCHED.has(name)) return refuse('picture')
    const known = OF_ALL.has(name) || OF[one.tag]?.includes(name) ? (ATTRIBUTES[name]?.(value, one.tag) ?? null) : null
    if (known === null) return void (name === 'id' || name.startsWith('data-') || name.startsWith('xmlns') ? undefined : refuse('other'))
    one.attributes[name] = known
  }

  parser.write(source)
  parser.end()
  return { root, rules }
}

/** Texts become places and texts, and what cannot be seen goes out of the texts. */
function placed(root: Element, out: Findings): void {
  const seen = new Set<MailPlace>()
  const walk = (one: Element, inLink: boolean): void => {
    one.children = one.children.flatMap((child): MailNode[] => {
      if (isElement(child)) {
        walk(child, inLink || child.tag === 'a')
        return [child]
      }
      if ('place' in child) return [child]
      const found: MailNode[] = []
      let [from, line] = [0, child.line]
      const words = (text: string): void => {
        if (text === '') return
        const shown = withoutStrange(text, (sign) => {
          out.add(line, 'sign', nameOfSign(sign))
          return ''
        })
        found.push({ text: shown, line })
        line += text.match(/\n/g)?.length ?? 0
      }
      for (const match of child.text.matchAll(PLACE)) {
        const name = match[1]!.trim().toLowerCase()
        if (name.length > LONGEST_NAME) continue
        words(child.text.slice(from, match.index))
        if (!isPlace(name) || inLink || seen.has(name)) out.add(line, 'place', match[0])
        else {
          seen.add(name)
          found.push({ place: name, line })
        }
        from = match.index + match[0].length
        line += match[0].match(/\n/g)?.length ?? 0
      }
      words(child.text.slice(from))
      return found
    })
  }
  walk(root, false)
}

interface Look {
  /** Of the letters, and of what is behind them. */
  colour: Colour
  ground: Colour
  size: number
}
const STARTS: Look = { colour: INK, ground: WHITE, size: 16 }
const HEADINGS: Readonly<Record<string, number>> = { h1: 2, h2: 1.5, h3: 1.17, h4: 1, h5: 0.83, h6: 0.67, small: 0.83, sub: 0.83, sup: 0.83 }

function sizeOf(value: string | undefined, tag: string, around: number): number {
  if (value === undefined) return around * (HEADINGS[tag] ?? 1)
  const [, share, unit] = /^(\d+(?:\.\d+)?)(em|%)$/.exec(value) ?? []
  return share === undefined ? (pixelsOf(value) ?? 0) : Number(share) * around * (unit === '%' ? 0.01 : 1)
}
/** What the style of an element does to all that stands in it. Null: it hides it. */
function lookIn(one: Element, sheet: Sheet, reader: Reader, around: Look): Look | null {
  const values = sheet.valuesOf(one, reader)
  if (values.get('display') === 'none' || /hidden|collapse/.test(values.get('visibility') ?? '') || values.get('max-height')?.startsWith('0') || values.get('height')?.startsWith('0')) return null
  const opacity = values.get('opacity') ?? '1'
  if ((opacity.endsWith('%') ? Number.parseFloat(opacity) / 100 : Number(opacity)) < 0.5) return null
  return { colour: colourOf(values.get('color')) ?? around.colour, ground: colourOf(values.get('background-color')) ?? around.ground, size: sizeOf(values.get('font-size'), one.tag, around.size) }
}

const wordsIn = (node: MailNode): string => (isElement(node) ? node.children.map(wordsIn).join(' ') : 'text' in node ? node.text : `{{${node.place}}}`).replace(/\s+/g, ' ').trim()
const hasPicture = (node: MailNode): boolean => isElement(node) && (node.tag === 'img' || node.children.some(hasPicture))

/** Takes out what some reader does not see, and says which places are hard to read. */
function seen(root: Element, sheet: Sheet, out: Findings): PlaceProblem[] {
  const { readers } = sheet
  const problems: PlaceProblem[] = []
  const walk = (one: Element, around: readonly Look[]): boolean => {
    const looks = readers.map((reader, index) => lookIn(one, sheet, reader, around[index]!))
    if (looks.some((look) => look === null)) {
      // what holds nothing hides nothing
      if (wordsIn(one) !== '' || hasPicture(one)) out.add(one.line, 'hidden', wordsIn(one) || '<img>')
      return false
    }
    const known = looks as Look[]
    one.children = one.children.filter((child) => {
      if (isElement(child)) return walk(child, known)
      if ('text' in child) {
        if (!hasWords(child.text) || known.every(({ colour, ground, size }) => contrastOf(colour, ground) >= SEEN && size >= SMALLEST_TEXT)) return true
        out.add(child.line, 'hidden', child.text)
        return false
      }
      // the button has its own colours and its own size, and the logo is a picture
      if (child.place !== 'button' && child.place !== 'logo' && !known.every(({ colour, ground, size }) => contrastOf(colour, ground) >= READ && size >= SMALLEST_IN_PLACE)) problems.push({ place: child.place, why: 'unreadable', line: child.line })
      return true
    })
    return true
  }
  if (!walk(root, readers.map(() => STARTS))) root.children = []
  return problems
}

/** Leaves the links that are links, and makes text of the ones that look like a button or say another address than theirs. */
function linked(root: Element, sheet: Sheet, out: Findings): void {
  const { readers } = sheet
  const isBox = (one: Element): boolean =>
    readers.some((reader) => {
      const values = sheet.valuesOf(one, reader)
      return values.has('background-color') || [...values].some(([name, value]) => name.startsWith('border') && !/radius|collapse|spacing/.test(name) && value !== 'none')
    })
  const looksPressed = (one: Element): boolean =>
    isBox(one) || readers.some((reader) => { const values = sheet.valuesOf(one, reader); return [...values].some(([name]) => /^(?:padding|border-radius|width|height)/.test(name)) || /block|table/.test(values.get('display') ?? '') })
  const problemOf = (link: Element, around: readonly Element[]): TakenOut | null => {
    const words = wordsIn(link)
    if (hasPicture(link) || /\{\{/.test(words)) return 'button'
    const inside = (node: MailNode): Element[] => (isElement(node) ? [node, ...node.children.flatMap(inside)] : [])
    if (inside(link).some(looksPressed)) return 'button'
    // a coloured cell with nothing in it but this link
    if (around.some((one) => wordsIn(one) === words && isBox(one))) return 'button'
    const said = SAID_ADDRESS.exec(words.replace(/^\S+@/, ''))?.[1]
    const goal = hostOf(link.attributes.href!)
    return said !== undefined && goal !== null && plain(said) !== plain(goal) ? 'address' : null
  }
  const walk = (one: Element, around: readonly Element[]): void => {
    one.children = one.children.flatMap((child): MailNode[] => {
      if (!isElement(child)) return [child]
      if (child.tag !== 'a') {
        walk(child, [...around, child])
        return [child]
      }
      if (child.attributes.href === undefined) return child.children
      if (wordsIn(child) === '' && !hasPicture(child)) return []
      const problem = problemOf(child, around)
      if (problem === null) return [child]
      out.add(child.line, problem, `${wordsIn(child)} (${child.attributes.href})`)
      return [{ ...child, tag: 'span', attributes: {}, classes: [], style: [] }]
    })
  }
  walk(root, [])
}

/** What a style says only to hide, and what it says in vain. */
const written = (declarations: readonly Declaration[]): Declaration[] => declarations.filter(({ name, value }) => !(HIDING as readonly string[]).includes(name) || (name === 'display' && value !== 'none') || (name === 'height' && !value.startsWith('0')))

export const escapedText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export const escapedValue = (text: string): string => escapedText(text).replaceAll('"', '&quot;')
export const styleText = (declarations: readonly Declaration[]): string => declarations.map(({ name, value, isImportant }) => `${name}:${value}${isImportant ? '!important' : ''}`).join(';')
export function sheetText(rules: readonly Rule[], selectorOf: (tag: string | null, className: string | null) => string): string {
  return rules.map(({ selectors, declarations, when }) => {
    const rule = `${selectors.map(({ tag, className }) => selectorOf(tag, className)).join(',')}{${styleText(declarations)}}`
    if (isAlways(when)) return rule
    const asks = [...(when.dark === null ? [] : [`(prefers-color-scheme:${when.dark ? 'dark' : 'light'})`]), ...(when.most === null ? [] : [`(max-width:${when.most}px)`]), ...(when.least === null ? [] : [`(min-width:${when.least}px)`])]
    return `@media ${asks.join(' and ')}{${rule}}`
  }).join('\n')
}

function textOfNode(node: MailNode): string {
  if ('text' in node) return escapedText(node.text)
  if ('place' in node) return `{{${node.place}}}`
  const { tag, attributes, classes, style, children } = node
  const all = Object.entries({ ...(classes.length > 0 && { class: classes.join(' ') }), ...attributes, ...(style.length > 0 && { style: styleText(style) }) })
  return `<${tag}${all.map(([name, value]) => ` ${name}="${escapedValue(value)}"`).join('')}>${EMPTY.has(tag) ? '' : `${children.map(textOfNode).join('')}</${tag}>`}`
}

/** `pictures`: the names of those that the design has. */
export function cleanMailHtml(source: string, { pictures }: { pictures: Iterable<string> }): CleanHtml {
  const out = new Findings()
  const { root, rules } = read(source.replaceAll('\r\n', '\n'), new Set(pictures), out)
  placed(root, out)
  const sheet = new Sheet(rules)
  linked(root, sheet, out)
  const problems = seen(root, sheet, out)
  const used = new Set<string>()
  const tidy = (node: MailNode): void => {
    if (!isElement(node)) return
    // a height that is too small lets a text run into the next one
    node.style = written(node.style).filter(({ name }) => name !== 'height' || /^(?:table|tr|td|th)$/.test(node.tag) || wordsIn(node) === '')
    for (const child of node.children) tidy(child)
  }
  tidy(root)
  const known = rules.map((rule) => ({ ...rule, declarations: written(rule.declarations).filter(({ name }) => name !== 'height') })).filter(({ declarations }) => declarations.length > 0)
  for (const { selectors } of known) for (const { className } of selectors) if (className !== null) used.add(className)
  const named = (node: MailNode): void => {
    if (!isElement(node)) return
    node.classes = [...new Set(node.classes)].filter((one) => used.has(one))
    for (const child of node.children) named(child)
  }
  named(root)
  const there = new Set<MailPlace>()
  const find = (node: MailNode): void => { if (isElement(node)) node.children.forEach(find); else if ('place' in node) there.add(node.place) }
  find(root)
  const isBare = Object.keys(root.attributes).length === 0 && root.style.length === 0 && root.classes.length === 0
  const nodes = isBare ? root.children : [root]
  return {
    nodes, rules: known, hasDark: known.some(({ when }) => when.dark === true),
    html: `${known.length > 0 ? `<style>\n${sheetText(known, (tag, className) => `${tag ?? ''}${className === null ? '' : `.${className}`}`)}\n</style>\n` : ''}${nodes.map(textOfNode).join('').trim()}\n`,
    taken: out.all.toSorted((one, other) => one.line - other.line),
    problems: [...NEEDED_PLACES.filter((place) => !there.has(place)).map((place) => ({ place, why: 'missing' as const })), ...problems],
  }
}
