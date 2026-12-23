/**
 * An XML file as a tree of its elements, read without a parser: for the readers of files whose elements belong together
 * (metadata-symbols.ts, readers/). Where single tags are enough, `eachTag` (markup.ts) reads them.
 *
 * It never fails: an end tag without its start is skipped, and an element that does not end ends with the file. Who may
 * only use a whole file asks `checkedXml`. A document type is never read, so no entity of a file is known and nothing
 * outside of it is ever asked for.
 *
 * Browser-safe and free of Node imports.
 */
import { tagEnd } from './markup.ts'

export interface XmlElement {
  /** As written, without its prefix. */
  name: string
  /** 1-based line of its tag. */
  line: number
  /** The line where it ends. */
  end: number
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

/**
 * Why a file is no whole XML file: `damaged` when its tags do not fit together, `too_deep` with more than `DEPTH_MAX`
 * elements inside each other, `document_type` when it declares one: that can name other files and addresses to read.
 */
export type XmlProblem = 'damaged' | 'too_deep' | 'document_type'

/**
 * The first element of `text` with all that is in it; null when there is none. `tell` is told what is wrong with the
 * file, and may be told more than once.
 */
export function readXml(text: string, tell: (problem: XmlProblem) => void = () => {}): XmlElement | null {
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
    if (at < 0) tell('damaged')
    return at < 0 ? text.length : at + end.length
  }
  /** `next` when the root ended before it: only comments and instructions may follow. */
  const whole = (next: number): XmlElement | null => {
    if (/[^\s\u0000]/.test(text.slice(next).replace(/<!--[^]*?-->|<\?[^]*?\?>/g, ''))) tell('damaged')
    return root
  }
  for (let at = text.indexOf('<'); at >= 0; ) {
    let next = at + 1
    const c = text[at + 1] ?? ''
    if (text.startsWith('<!--', at)) next = skipTo(at, '-->')
    else if (text.startsWith('<![CDATA[', at)) next = skipTo(at, ']]>')
    else if (c === '?') next = skipTo(at, '?>')
    else if (c === '!') {
      tell(/^<!doctype/i.test(text.slice(at, at + 9)) ? 'document_type' : 'damaged')
      next = skipTo(at, '>')
    } else if (c === '/') {
      next = skipTo(at, '>')
      const name = /^<\/(?:[\w.-]+:)?([\p{L}_][\p{L}\p{N}_.-]*)/u.exec(text.slice(at, Math.min(next, at + 300)))?.[1]
      let i = open.length - 1
      while (i >= 0 && open[i]!.element.name !== name) i--
      if (i !== open.length - 1 || i < 0) tell('damaged')
      if (i >= 0) {
        const { element, from } = open[i]!
        const end = lineAt(next)
        for (const { element: ended } of open.slice(i)) ended.end = end
        if (element.children.length === 0) element.text = innerText(text.slice(from, at))
        open.length = i
        if (i === 0) return whole(next)
      }
    } else if (/[\p{L}_]/u.test(c)) {
      const end = tagEnd(text, at + 1)
      if (end < 0) tell('damaged')
      else {
        next = end
        const tag = text.slice(at, end)
        const name = /^<(?:[\w.-]+:)?([\p{L}_][\p{L}\p{N}_.-]*)/u.exec(tag)?.[1]
        if (name) {
          const line = lineAt(at)
          const element: XmlElement = { name, line, end: line, children: [], text: '', tag }
          const above = open[open.length - 1]?.element
          if (above) above.children.push(element)
          root ??= element
          if (tag.includes('\n')) element.end = lineAt(end)
          if (tag.endsWith('/>')) {
            if (open.length === 0) return whole(end)
          } else if (open.length < DEPTH_MAX) open.push({ element, from: end })
          else tell('too_deep')
        }
      }
    } else tell('damaged')
    at = text.indexOf('<', next)
  }
  tell('damaged')
  const last = lineAt(text.length)
  for (const { element } of open) element.end = last
  return root
}

/** The first element of a whole XML file, or why it is none: that it declares a document type counts before all else. */
export function checkedXml(text: string): { root: XmlElement } | { problem: XmlProblem } {
  const problems = new Set<XmlProblem>()
  const root = readXml(text, problem => problems.add(problem))
  const problem = (['document_type', 'too_deep', 'damaged'] as const).find(p => problems.has(p))
  return problem ? { problem } : { root: root! }
}

const ATTRIBUTE_RE = /\s((?:[\w.-]+:)?[\p{L}_][\p{L}\p{N}_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu

/** The attributes of an element by their names without prefix; one without a prefix counts before one with it. */
export function attributesOf(element: XmlElement): Map<string, string> {
  const out = new Map<string, string>()
  const own = new Set<string>()
  for (const [, name = '', double, single] of element.tag.matchAll(ATTRIBUTE_RE)) {
    const local = name.slice(name.indexOf(':') + 1)
    if (name !== local && (own.has(local) || out.has(local))) continue
    if (name === local) own.add(local)
    out.set(local, withoutEntities(double ?? single ?? '').trim())
  }
  return out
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
