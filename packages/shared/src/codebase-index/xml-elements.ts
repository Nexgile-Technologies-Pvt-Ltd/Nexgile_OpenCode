/**
 * An XML file as a tree of its elements, read without a parser: for the readers of files whose elements belong together
 * (metadata-symbols.ts). Where single tags are enough, `eachTag` (markup.ts) reads them.
 *
 * It never fails: an end tag without its start is skipped, and an element that does not end ends with the file.
 *
 * Browser-safe and free of Node imports.
 */
import { tagEnd } from './markup.ts'

export interface XmlElement {
  /** As written, without its prefix. */
  name: string
  /** 1-based line of its tag. */
  line: number
  children: XmlElement[]
  /** What stands in an element that holds no other one, without entities and the white space around it; else ''. */
  text: string
  /** The tag as written. */
  tag: string
}

/** Elements inside each other; what is deeper belongs to the last one that counts. */
const DEPTH_MAX = 200

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

/** `text` with the characters that its entities stand for. */
export const withoutEntities = (text: string): string =>
  !text.includes('&')
    ? text
    : text.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d{1,7})|#x([0-9a-f]{1,6}));/gi, (all, name: string | undefined, decimal: string | undefined, hex: string | undefined) => {
        if (name) return ENTITIES[name.toLowerCase()]!
        const code = decimal ? Number(decimal) : parseInt(hex!, 16)
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all
      })

/** The text between two tags: comments go, and `<![CDATA[…]]>` is what is in it. */
function innerText(raw: string): string {
  if (!raw.includes('<!')) return withoutEntities(raw).trim()
  return raw
    .split(/(<!\[CDATA\[[^]*?(?:\]\]>|$)|<!--[^]*?(?:-->|$))/)
    .map(part => (part.startsWith('<![CDATA[') ? part.slice(9).replace(/\]\]>$/, '') : part.startsWith('<!--') ? '' : withoutEntities(part)))
    .join('')
    .trim()
}

/** The first element of `text` with all that is in it; null when there is none. */
export function readXml(text: string): XmlElement | null {
  let root: XmlElement | null = null
  const open: Array<{ element: XmlElement; from: number }> = []
  let line = 1
  let counted = 0
  const lineAt = (offset: number): number => {
    for (let i = text.indexOf('\n', counted); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++
    counted = Math.max(counted, offset)
    return line
  }
  const skipTo = (from: number, end: string): number => {
    const at = text.indexOf(end, from)
    return at < 0 ? text.length : at + end.length
  }
  for (let at = text.indexOf('<'); at >= 0; ) {
    let next = at + 1
    const c = text[at + 1] ?? ''
    if (text.startsWith('<!--', at)) next = skipTo(at, '-->')
    else if (text.startsWith('<![CDATA[', at)) next = skipTo(at, ']]>')
    else if (c === '?') next = skipTo(at, '?>')
    else if (c === '!') next = skipTo(at, '>')
    else if (c === '/') {
      next = skipTo(at, '>')
      const name = /^<\/(?:[\w.-]+:)?([\p{L}_][\p{L}\p{N}_.-]*)/u.exec(text.slice(at, Math.min(next, at + 300)))?.[1]
      let i = open.length - 1
      while (i >= 0 && open[i]!.element.name !== name) i--
      if (i >= 0) {
        const { element, from } = open[i]!
        if (element.children.length === 0) element.text = innerText(text.slice(from, at))
        open.length = i
        if (i === 0) return root
      }
    } else if (/[\p{L}_]/u.test(c)) {
      const end = tagEnd(text, at + 1)
      if (end > 0) {
        next = end
        const tag = text.slice(at, end)
        const name = /^<(?:[\w.-]+:)?([\p{L}_][\p{L}\p{N}_.-]*)/u.exec(tag)?.[1]
        if (name) {
          const element: XmlElement = { name, line: lineAt(at), children: [], text: '', tag }
          const above = open[open.length - 1]?.element
          if (above) above.children.push(element)
          root ??= element
          if (tag.endsWith('/>')) {
            if (open.length === 0) return root
          } else if (open.length < DEPTH_MAX) open.push({ element, from: end })
        }
      }
    }
    at = text.indexOf('<', next)
  }
  return root
}

/** The element inside `of` at `path`, by the names of the elements down to it. */
export function childOf(of: XmlElement | undefined, ...path: string[]): XmlElement | undefined {
  let at = of
  for (const name of path) at = at?.children.find(c => c.name === name)
  return at
}

/** The text of the element inside `of` at `path`; '' when there is none. */
export const textOf = (of: XmlElement | undefined, ...path: string[]): string => childOf(of, ...path)?.text ?? ''

/** The elements called `name` directly inside `of`. */
export const childrenOf = (of: XmlElement | undefined, name: string): XmlElement[] => of?.children.filter(c => c.name === name) ?? []
