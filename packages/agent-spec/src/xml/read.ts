/**
 * Reads XML as strictly as a rule deserves: a file that is not well formed is refused, and nothing in it is guessed. It knows no document
 * types and no entities beside the five of XML itself, so a file can neither grow while it is read nor ask for another file.
 */
export interface XmlAttribute {
  /** Without its prefix. */
  name: string
  /** The namespace of its prefix. Empty when it has none: then it belongs to its element. */
  space: string
  value: string
}
export interface XmlElement {
  /** Without its prefix. */
  name: string
  /** Empty when it has none. */
  prefix: string
  /** The namespace that its prefix stands for. */
  space: string
  /** Without those that name a namespace. */
  attributes: readonly XmlAttribute[]
  children: XmlElement[]
  /** The text directly in it, as it stands there. */
  text: string
  /** Only when it was asked for: what a prefix stands for here, for values such as `type="f:Weight"`. */
  spaces?: XmlSpaces
}
export type XmlRead = { ok: true; root: XmlElement } | { ok: false; why: 'doctype' | 'not_xml' | 'too_large'; line: number }

/** The value of an attribute without a prefix. */
export const attributeOf = ({ attributes }: XmlElement, name: string): string | undefined => attributes.find((one) => one.name === name && one.space === '')?.value
export const childrenOf = ({ children }: XmlElement, name: string, space?: string): XmlElement[] => children.filter((one) => one.name === name && (space === undefined || one.space === space))

const MOST_DEPTH = 100
const MOST_ELEMENTS = 300_000
const AT_ONCE = 2_000
const NAME = String.raw`[\p{L}_][\p{L}\p{N}_.\-\u00b7]*(?::[\p{L}_][\p{L}\p{N}_.\-\u00b7]*)?`
const TAG = new RegExp(String.raw`<(${NAME})((?:\s+${NAME}\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(/?)>`, 'uy')
const END = new RegExp(String.raw`</(${NAME})\s*>`, 'uy')
const ATTRIBUTE = new RegExp(String.raw`(${NAME})\s*=\s*(?:"([^"]*)"|'([^']*)')`, 'gu')
const BUILT_IN: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** The prefixes that hold in an element: its own, then those around it. A copy for each element would let a small file take minutes. */
export interface XmlSpaces {
  own: ReadonlyMap<string, string>
  around: XmlSpaces | null
}
const XML_SPACE: XmlSpaces = { own: new Map([['xml', 'http://www.w3.org/XML/1998/namespace']]), around: null }
function spaceOf(prefix: string, spaces: XmlSpaces): string | undefined {
  for (let at: XmlSpaces | null = spaces; at !== null; at = at.around) {
    const space = at.own.get(prefix)
    if (space !== undefined) return space
  }
  return undefined
}
const NONE: XmlAttribute[] = []
const isOfSpace = (name: string): boolean => name === 'xmlns' || name.startsWith('xmlns:')
const partsOf = (name: string): [prefix: string, local: string] => {
  const colon = name.indexOf(':')
  return colon < 0 ? ['', name] : [name.slice(0, colon), name.slice(colon + 1)]
}
/** What XML 1.0 lets into a file. */
const isAllowed = (code: number): boolean => code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff)

class NotXml extends Error {
  readonly at: number
  readonly why: 'doctype' | 'not_xml' | 'too_large'
  constructor(at: number, why: 'doctype' | 'not_xml' | 'too_large' = 'not_xml') {
    super(why)
    this.at = at
    this.why = why
  }
}

function plain(text: string, at: number): string {
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/.test(text) || text.includes(']]>')) throw new NotXml(at)
  return text.replaceAll(/&(#x?)?([0-9a-zA-Z]+);/g, (_, number: string | undefined, name: string) => {
    if (number === undefined) return BUILT_IN[name]!
    const code = Number.parseInt(name, number === '#x' ? 16 : 10)
    if (!isAllowed(code)) throw new NotXml(at)
    return String.fromCodePoint(code)
  })
}

export interface ReadXmlOptions {
  /** Each element says what the prefixes stand for in it (`qualifiedName`). */
  keepSpaces?: boolean
  /** Elements that a file can have. 300,000 when nothing is said. */
  most?: number
}

export function readXml(whole: string, options?: ReadXmlOptions): XmlRead {
  const work = readingXml(whole, options)
  for (;;) {
    const { done, value } = work.next()
    if (done) return value
  }
}

/** The same in pieces, for a text that can have 10 MB: it hands over now and then, so that whoever reads it can let others go on. */
export function* readingXml(whole: string, { keepSpaces = false, most = MOST_ELEMENTS }: ReadXmlOptions = {}): Generator<undefined, XmlRead> {
  const source = whole.replace(/^\ufeff/, '').replaceAll(/\r\n?/g, '\n')
  try {
    return { ok: true, root: yield* read(source, keepSpaces, most) }
  } catch (error) {
    if (!(error instanceof NotXml)) throw error
    return { ok: false, why: error.why, line: source.slice(0, error.at).split('\n').length }
  }
}

/** Where an element stands that is one too many, or nothing. It is looked for first: until then, all those before it would fill the memory. */
function tooMany(source: string, most: number): number | undefined {
  let count = 0
  for (let at = source.indexOf('<'); at >= 0; at = source.indexOf('<', at + 1)) {
    const next = source[at + 1]
    if (next === '/' || next === '?') continue
    if (next !== '!') {
      if (++count > most) return at
      continue
    }
    // what stands in these two is a text
    const end = source.startsWith('<!--', at) ? source.indexOf('-->', at + 4) : source.startsWith('<![CDATA[', at) ? source.indexOf(']]>', at) : at
    if (end < 0) return undefined
    at = end
  }
  return undefined
}

function* read(source: string, keepSpaces: boolean, most: number): Generator<undefined, XmlElement> {
  const extra = tooMany(source, most)
  if (extra !== undefined) throw new NotXml(extra, 'too_large')
  yield
  for (const { index, 0: sign } of source.matchAll(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g)) if (sign) throw new NotXml(index)
  yield
  let root: XmlElement | null = null
  let count = 0
  const open: Array<{ element: XmlElement; tag: string; spaces: XmlSpaces }> = []
  const text = (from: number, to: number) => {
    const piece = plain(source.slice(from, to), from)
    const inside = open.at(-1)
    if (inside) inside.element.text += piece
    else if (piece.trim() !== '') throw new NotXml(from)
  }
  const until = (end: string, from: number): number => {
    const at = source.indexOf(end, from)
    if (at < 0) throw new NotXml(from)
    return at
  }
  for (let at = 0; at < source.length;) {
    const next = source.indexOf('<', at)
    if (next < 0) {
      text(at, source.length)
      break
    }
    text(at, next)
    if (source.startsWith('<!--', next)) at = until('-->', next + 4) + 3
    else if (source.startsWith('<?', next)) at = until('?>', next) + 2
    else if (source.startsWith('<![CDATA[', next)) {
      const end = until(']]>', next)
      const inside = open.at(-1)
      if (!inside) throw new NotXml(next)
      inside.element.text += source.slice(next + 9, end)
      at = end + 3
    } else if (source.startsWith('<!', next)) throw new NotXml(next, /^<!DOCTYPE/i.test(source.slice(next, next + 9)) ? 'doctype' : 'not_xml')
    else if (source.startsWith('</', next)) {
      END.lastIndex = next
      const found = END.exec(source)
      if (!found || open.pop()?.tag !== found[1]) throw new NotXml(next)
      at = END.lastIndex
    } else {
      TAG.lastIndex = next
      const found = TAG.exec(source)
      if (!found || (root && open.length === 0)) throw new NotXml(next)
      if (open.length >= MOST_DEPTH) throw new NotXml(next, 'too_large')
      // before it rests: another text that is read meanwhile moves the place of the pattern, which all of them share
      at = TAG.lastIndex
      if (++count % AT_ONCE === 0) yield
      const [, tag = '', said = '', closed] = found
      const before = open.at(-1)?.spaces ?? XML_SPACE
      let spaces = before
      let attributes: XmlAttribute[] = NONE
      if (said !== '') {
        const written = new Map<string, string>()
        for (const [, name = '', double, single] of said.matchAll(ATTRIBUTE)) {
          if (written.has(name)) throw new NotXml(next)
          written.set(name, plain((double ?? single ?? '').replaceAll(/[\t\n]/g, ' '), next))
        }
        const own = [...written].filter(([name]) => isOfSpace(name)).map(([name, value]) => [name.slice(6), value] as const)
        if (own.length > 0) spaces = { own: new Map(own), around: before }
        attributes = [...written].filter(([name]) => !isOfSpace(name)).map(([name, value]) => {
          const [prefix, local] = partsOf(name)
          // without a prefix it is in no namespace, whatever the one of the element is
          const space = prefix === '' ? '' : spaceOf(prefix, spaces)
          if (space === undefined) throw new NotXml(next)
          return { name: local, space, value }
        })
      }
      const [prefix, local] = partsOf(tag)
      const space = spaceOf(prefix, spaces)
      if (prefix !== '' && space === undefined) throw new NotXml(next)
      const element: XmlElement = { name: local, prefix, space: space ?? '', attributes, children: [], text: '', ...(keepSpaces ? { spaces } : {}) }
      open.at(-1)?.element.children.push(element)
      root ??= element
      if (closed === '') open.push({ element, tag, spaces })
    }
  }
  if (!root || open.length > 0) throw new NotXml(source.length)
  return root
}

/** A value that names something in a namespace, such as `f:Weight`. Without a prefix it is in the one that has no prefix. Null: nothing says what the prefix is. */
export function qualifiedName({ spaces = XML_SPACE }: XmlElement, value: string): { name: string; space: string } | null {
  const [prefix, name] = partsOf(value.trim())
  const space = spaceOf(prefix, spaces)
  return prefix !== '' && space === undefined ? null : { name, space: space ?? '' }
}

/** For a text and for the value of an attribute. */
export const asXml = (text: string): string =>
  text.replaceAll(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;').replaceAll('\n', '&#10;').replaceAll('\t', '&#9;')
