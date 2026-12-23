/**
 * The tags of a page, read without a parser: for the readers of pages and of XML files (dotnet-symbols.ts,
 * template-symbols.ts). A tag is read whole, so an attribute is found on whatever line it stands.
 *
 * Browser-safe and free of Node imports.
 */

/** Longest tag read. A grid's own tag has its styles in it; its columns are tags of their own. */
const TAG_CHARS = 8_000
const ATTRIBUTE_RE = /(?<![\w:.-])([a-z_][\w:.-]{0,80})\s{0,50}=\s{0,50}(?:"([^"]*)"|'([^']*)')/gi

export interface Attribute {
  /** As written. */
  name: string
  value: string
  /** 1-based. */
  line: number
}

export interface Tag {
  name: string
  line: number
  /** The first attribute of this name, in no case. */
  get(name: string): string | undefined
  attributes: readonly Attribute[]
  /** The tag as written. */
  source: string
  /** The offset after the tag. */
  end: number
}

/**
 * Calls `each` for every tag of `text` that opens an element, and for a page's directives (`<%@ … %>`, name `%@`). What
 * stands in comments and in blocks of code is skipped; a `>` inside quotes does not end a tag. `each` can answer the
 * offset to go on from: the end of a script, whose text is code.
 */
export function eachTag(text: string, each: (tag: Tag) => number | void): void {
  let line = 1
  let lineEnd = text.indexOf('\n')
  const lineAt = (offset: number): number => {
    for (; lineEnd >= 0 && lineEnd < offset; lineEnd = text.indexOf('\n', lineEnd + 1)) line++
    return line
  }
  const skipTo = (from: number, end: string): number => {
    const at = text.indexOf(end, from)
    return at < 0 ? text.length : at + end.length
  }
  for (let at = text.indexOf('<'); at >= 0; ) {
    let next = at + 1
    const directive = text.startsWith('<%@', at)
    if (text.startsWith('<%--', at)) next = skipTo(at, '--%>')
    else if (text.startsWith('<!--', at)) next = skipTo(at, '-->')
    else if (!directive && text[at + 1] === '%') next = skipTo(at, '%>')
    else if (directive || /[a-z_]/i.test(text[at + 1] ?? '')) {
      const end = tagEnd(text, at + (directive ? 3 : 1))
      if (end > 0) {
        const source = text.slice(at, end)
        const start = lineAt(at)
        const attributes: Attribute[] = []
        let seen = 0
        let below = 0
        for (const m of source.matchAll(ATTRIBUTE_RE)) {
          for (let i = source.indexOf('\n', seen); i >= 0 && i < m.index; i = source.indexOf('\n', i + 1)) below++
          seen = m.index
          attributes.push({ name: m[1]!, value: m[2] ?? m[3] ?? '', line: start + below })
        }
        const name = directive ? '%@' : /^<([\w:.-]{1,200})/.exec(source)![1]!
        next = each({ name, line: start, attributes, source, end, get: wanted => attributes.find(a => a.name.toLowerCase() === wanted)?.value }) ?? end
      }
    }
    at = text.indexOf('<', next)
  }
}

/** The offset after the `>` that ends the tag whose name starts at `from`; -1 when it does not end. */
export function tagEnd(text: string, from: number): number {
  const last = Math.min(text.length, from + TAG_CHARS)
  let quote = ''
  for (let i = from; i < last; i++) {
    const c = text[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i + 1
    else if (c === '<') return -1
  }
  return -1
}
