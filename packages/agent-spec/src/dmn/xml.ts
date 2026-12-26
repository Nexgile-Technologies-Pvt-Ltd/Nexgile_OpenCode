/**
 * Reads XML as strictly as a rule deserves: a file that is not well formed is refused, and nothing in it is guessed. It knows no document
 * types and no entities beside the five of XML itself, so a file can neither grow while it is read nor ask for another file.
 */
export interface XmlElement {
  /** Without its prefix. */
  name: string
  /** The namespace that its prefix stands for. */
  space: string
  attributes: ReadonlyMap<string, string>
  children: XmlElement[]
  /** The text directly in it, as it stands there. */
  text: string
}
export type XmlRead = { ok: true; root: XmlElement } | { ok: false; why: 'doctype' | 'not_xml' | 'too_large'; line: number }

const MOST_DEPTH = 100
const MOST_ELEMENTS = 300_000
const NAME = String.raw`[\p{L}_][\p{L}\p{N}_.\-\u00b7]*(?::[\p{L}_][\p{L}\p{N}_.\-\u00b7]*)?`
const TAG = new RegExp(String.raw`<(${NAME})((?:\s+${NAME}\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(/?)>`, 'uy')
const END = new RegExp(String.raw`</(${NAME})\s*>`, 'uy')
const ATTRIBUTE = new RegExp(String.raw`(${NAME})\s*=\s*(?:"([^"]*)"|'([^']*)')`, 'gu')
const BUILT_IN: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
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

export function readXml(whole: string): XmlRead {
  const source = whole.replace(/^\ufeff/, '').replaceAll(/\r\n?/g, '\n')
  try {
    return { ok: true, root: read(source) }
  } catch (error) {
    if (!(error instanceof NotXml)) throw error
    return { ok: false, why: error.why, line: source.slice(0, error.at).split('\n').length }
  }
}

function read(source: string): XmlElement {
  for (const { index, 0: sign } of source.matchAll(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g)) if (sign) throw new NotXml(index)
  let root: XmlElement | null = null
  let count = 0
  const open: Array<{ element: XmlElement; tag: string; spaces: ReadonlyMap<string, string> }> = []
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
      if (++count > MOST_ELEMENTS || open.length >= MOST_DEPTH) throw new NotXml(next, 'too_large')
      const [, tag = '', said = '', closed] = found
      const attributes = new Map<string, string>()
      for (const [, name = '', double, single] of said.matchAll(ATTRIBUTE)) {
        if (attributes.has(name)) throw new NotXml(next)
        attributes.set(name, plain(double ?? single ?? '', next).replaceAll(/[\t\n]/g, ' '))
      }
      const before = open.at(-1)?.spaces ?? new Map([['xml', 'http://www.w3.org/XML/1998/namespace']])
      const own = [...attributes].filter(([name]) => name === 'xmlns' || name.startsWith('xmlns:')).map(([name, value]) => [name.slice(6), value] as const)
      const spaces = own.length === 0 ? before : new Map([...before, ...own])
      const [prefix, local] = tag.includes(':') ? (tag.split(':') as [string, string]) : ['', tag]
      const space = spaces.get(prefix)
      if (prefix !== '' && space === undefined) throw new NotXml(next)
      const element: XmlElement = { name: local, space: space ?? '', attributes, children: [], text: '' }
      open.at(-1)?.element.children.push(element)
      root ??= element
      if (closed === '') open.push({ element, tag, spaces })
      at = TAG.lastIndex
    }
  }
  if (!root || open.length > 0) throw new NotXml(source.length)
  return root
}

/** For a text and for the value of an attribute. */
export const asXml = (text: string): string =>
  text.replaceAll(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;').replaceAll('\n', '&#10;').replaceAll('\t', '&#9;')
