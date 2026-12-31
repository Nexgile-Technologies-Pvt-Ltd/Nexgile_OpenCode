/**
 * What the texts of systems share that write a kind of HTML: Confluence Data Center and Asana. A reader knows the tags that mean the same everywhere;
 * what a system adds, it says itself.
 */
import { inlineOf, joined, type Look } from '@nexgile/agent-spec/text-tree'
import { decoded } from '../../calls/html.ts'
import type { Block, Inline, ListItem, There } from './there.ts'

export interface Tag {
  name: string
  attrs: Readonly<Record<string, string>>
  inside: Array<Tag | string>
  /** As the system wrote it. */
  raw: string
  /** Where that begins in the text that was read. */
  from: number
}

const TAG = /<!--[^]*?(?:-->|$)|<!\[CDATA\[([^]*?)(?:\]\]>|$)|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*(?:=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g
const ATTRIBUTE = /(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const ALONE = new Set(['br', 'hr', 'img'])
/** Deeper than anybody writes, and not deep enough to end a program. */
const MOST_DEPTH = 60

/** What the text holds, in its order. A tag without an end goes on to the end of the one around it. */
export function tagsIn(text: string): Array<Tag | string> {
  const root = { name: '', attrs: {}, inside: [] as Array<Tag | string>, raw: '', from: 0 }
  const open = [root]
  const say = (words: string) => { if (words !== '') open.at(-1)!.inside.push(words) }
  const close = (to: number) => {
    const tag = open.pop()!
    tag.raw = text.slice(tag.from, to)
  }
  let at = 0
  for (const found of text.matchAll(TAG)) {
    const [all, data, end, name, attributes, isAlone] = found
    say(decoded(text.slice(at, found.index)))
    at = found.index + all.length
    if (data !== undefined) say(data)
    if (name === undefined) continue
    if (end === '/') {
      const from = open.findLastIndex((tag) => tag.name === name)
      if (from > 0) while (open.length > from) close(open.length - 1 === from ? at : found.index)
      continue
    }
    const attrs = Object.fromEntries([...attributes!.matchAll(ATTRIBUTE)].map(([, key, double, single]) => [key!, decoded(double ?? single ?? '')]))
    const tag = { name, attrs, inside: [], raw: all, from: found.index }
    open.at(-1)!.inside.push(tag)
    if (isAlone !== '/' && !ALONE.has(name) && open.length < MOST_DEPTH) open.push(tag)
  }
  say(decoded(text.slice(at)))
  while (open.length > 1) close(text.length)
  return root.inside
}

export const isTag = (piece: Tag | string): piece is Tag => typeof piece !== 'string'
export const tagOf = (tag: Tag, name: string): Tag | undefined => tag.inside.filter(isTag).find((one) => one.name === name)
export const wordsIn = (pieces: ReadonlyArray<Tag | string>): string => pieces.map((piece) => (isTag(piece) ? (piece.name === 'br' ? '\n' : wordsIn(piece.inside)) : piece)).join('')

const LOOKS: Readonly<Record<string, Look>> = { strong: { strong: true }, b: { strong: true }, em: { em: true }, i: { em: true }, u: { underlined: true }, ins: { underlined: true }, s: { struck: true }, del: { struck: true }, strike: { struck: true }, code: { code: true }, tt: { code: true }, sup: { sup: true }, sub: { sub: true } }

export interface Dialect<Raw> {
  /** A line of the source is a line of the text, and an empty one ends a paragraph. */
  hasLines: boolean
  /** What a tag of this system means. Null: it means what it means everywhere. */
  own(tag: Tag, look: Look, reader: HtmlReader<Raw>): Array<Block | Inline> | null
}

export class HtmlReader<Raw> {
  readonly there: There<Raw>
  private readonly dialect: Dialect<Raw>
  constructor(there: There<Raw>, dialect: Dialect<Raw>) {
    this.there = there
    this.dialect = dialect
  }

  blocks(pieces: ReadonlyArray<Tag | string>): Block[] {
    return this.paragraphs(this.all(pieces, {}))
  }
  /** Words of one line: a heading, a cell. */
  line(pieces: ReadonlyArray<Tag | string>): Inline[] {
    return inlineOf(this.blocks(pieces))
  }

  /** Lines that stand between blocks are paragraphs of their own. */
  private paragraphs(pieces: ReadonlyArray<Block | Inline>): Block[] {
    const blocks: Block[] = []
    let line: Inline[] = []
    const end = () => {
      const inside = this.dialect.hasLines ? joined(line) : trimmed(joined(line))
      if (inside.some((piece) => piece.kind !== 'break' && !(piece.kind === 'text' && piece.text.trim() === ''))) blocks.push({ kind: 'paragraph', inside })
      line = []
    }
    for (const piece of pieces) {
      if (piece.kind === 'text' || piece.kind === 'break' || piece.kind === 'mention' || (piece.kind === 'part' && this.there.parts.get(piece.id)?.isLine)) {
        // an empty line between two paragraphs
        if (this.dialect.hasLines && piece.kind === 'break' && line.at(-1)?.kind === 'break') end()
        else line.push(piece)
      } else {
        end()
        blocks.push(piece)
      }
    }
    end()
    return blocks
  }

  all(pieces: ReadonlyArray<Tag | string>, look: Look): Array<Block | Inline> {
    return pieces.flatMap((piece): Array<Block | Inline> => (isTag(piece) ? (this.dialect.own(piece, look, this) ?? this.known(piece, look)) : this.words(piece, look)))
  }
  private words(text: string, look: Look): Inline[] {
    if (this.dialect.hasLines) return text.split('\n').flatMap((line, index): Inline[] => [...(index > 0 ? [{ kind: 'break' as const }] : []), ...(line === '' ? [] : [{ kind: 'text' as const, ...look, text: line }])])
    return [{ kind: 'text', ...look, text: text.replace(/[ \t\n\r]+/g, ' ') }]
  }

  private known(tag: Tag, look: Look): Array<Block | Inline> {
    const { name, inside, attrs } = tag
    const own = LOOKS[name]
    if (own) return this.all(inside, { ...look, ...own })
    const level = /^h([1-6])$/.exec(name)?.[1]
    if (level) return [{ kind: 'heading', level: Number(level) as 1, inside: this.line(inside).map((piece): Inline => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece)) }]
    if (/text-align|margin-left/.test(attrs.style ?? '')) this.there.lost.add('how paragraphs are set')
    switch (name) {
      case 'br': return [{ kind: 'break' }]
      case 'hr': return [{ kind: 'line' }]
      case 'p':
      case 'div': return this.paragraphs(this.all(inside, look))
      case 'span': {
        const style = attrs.style ?? ''
        if (/text-decoration:\s*line-through/.test(style)) return this.all(inside, { ...look, struck: true })
        if (/color/.test(style)) this.there.lost.add('colours')
        return this.all(inside, look)
      }
      case 'pre': return [{ kind: 'code', text: wordsIn(inside).replace(/^\n|\n$/g, ''), language: attrs['data-language'] || null }]
      case 'blockquote': return [{ kind: 'quote', blocks: this.blocks(inside) }]
      case 'ul':
      case 'ol': return [{ kind: 'list', isNumbered: name === 'ol', from: name === 'ol' ? Number(attrs.start ?? 1) || 1 : 1, items: this.items(inside) }]
      case 'table': return this.table(tag)
      case 'a': return this.all(inside, attrs.href && /^(?:https?:\/\/|mailto:)/i.test(attrs.href) ? { ...look, link: attrs.href } : look)
      default: return this.all(inside, look)
    }
  }
  /** A list that stands between two entries, and not in one, belongs to the first. */
  private items(pieces: ReadonlyArray<Tag | string>): ListItem[] {
    const items: ListItem[] = []
    for (const piece of pieces.filter(isTag)) {
      const blocks = this.blocks(piece.name === 'li' ? piece.inside : [piece])
      if (piece.name === 'li' || items.length === 0) items.push({ blocks, done: null })
      else items.at(-1)!.blocks.push(...blocks)
    }
    return items
  }
  private table(tag: Tag): Block[] {
    const rows = tag.inside.filter(isTag).flatMap((one) => (one.name === 'tr' ? [one] : one.inside.filter((inner): inner is Tag => isTag(inner) && inner.name === 'tr')))
    const cells = rows.map((row) => row.inside.filter(isTag).filter(({ name }) => name === 'td' || name === 'th'))
    const isHead = (cells[0]?.length ?? 0) > 0 && cells[0]!.every(({ name }) => name === 'th')
    if (cells.some((row, index) => !(isHead && index === 0) && row.some(({ name }) => name === 'th'))) this.there.lost.add('a head at the side of a table')
    const all = cells.map((row) => row.map(({ attrs, inside }) => {
      if (Number(attrs.colspan ?? 1) > 1 || Number(attrs.rowspan ?? 1) > 1) this.there.lost.add('joined cells')
      if (/highlight-\w|background/.test(`${attrs.class ?? ''} ${attrs.style ?? ''}`)) this.there.lost.add('colours')
      const blocks = this.blocks(inside)
      if (blocks.some(({ kind }) => kind !== 'paragraph' && kind !== 'part')) this.there.lost.add('lists and boxes in cells')
      return inlineOf(blocks)
    }))
    return all.length === 0 ? [] : [{ kind: 'table', sides: [], head: isHead ? all[0]! : null, rows: isHead ? all.slice(1) : all }]
  }
}

/** On a page, room at both ends of a line and beside other room is not seen. */
function trimmed(inside: readonly Inline[]): Inline[] {
  const all: Inline[] = []
  for (const piece of inside) {
    const last = all.at(-1)
    const isAfterRoom = last === undefined || last.kind === 'break' || (last.kind === 'text' && last.text.endsWith(' '))
    const next = piece.kind === 'text' && isAfterRoom && piece.text.startsWith(' ') ? { ...piece, text: piece.text.slice(1) } : piece
    if (piece.kind === 'break' && last?.kind === 'text') last.text = last.text.replace(/ $/, '')
    if (!(next.kind === 'text' && next.text === '')) all.push({ ...next })
  }
  while (all.at(-1)?.kind === 'break') all.pop()
  const last = all.at(-1)
  if (last?.kind === 'text') last.text = last.text.replace(/ $/, '')
  return joined(all.filter((piece) => !(piece.kind === 'text' && piece.text === '')))
}

/** For a text and for the value of an attribute. */
export const asHtmlText = (text: string): string => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
