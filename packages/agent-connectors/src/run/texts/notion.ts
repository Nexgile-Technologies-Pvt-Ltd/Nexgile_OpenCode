/**
 * The texts of Notion. A page is "Notion-flavored Markdown" (version 2): the usual one, with tags for what it does not have. A field and a comment are
 * pieces of text, each with how it looks. What a text here cannot say, such as a file or a page below, stands in it as a part and goes back as it was.
 * https://developers.notion.com/guides/data-apis/notion-flavored-markdown (read on 29 December 2026)
 */
import { inlineOf, joined, type Look, plainOf } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { type Block, inBold, type Inline, inRuns, type ListItem, rawOf, There } from './there.ts'

export type NotionThere = There<string>
type Attributes = Readonly<Record<string, string>>

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: '\u00a0' }
const ENTITY = /^&(lt|gt|amp|quot|apos|nbsp|#\d{1,6});/
const plainEntities = (text: string): string => text.replace(/&(lt|gt|amp|quot|apos|nbsp|#\d{1,6});/g, (_, name: string) => ENTITIES[name] ?? signOf(name))
const signOf = (name: string): string => { const code = Number(name.slice(1)); return code > 0 && code < 0x110000 && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : '' }
const attributesOf = (text: string): Attributes => Object.fromEntries([...text.matchAll(/(?<![a-z-])([a-z][a-z-]*)="([^"]*)"/g)].map(([, name, value]) => [name, plainEntities(value!)]))
const TAG = /^<([a-z][a-z0-9_-]*)((?:\s+[a-z][a-z-]*="[^"]*")*)\s*(\/)?>/
const IN_LINES: ReadonlySet<string> = new Set(['b', 'i', 's', 'u', 'code', 'span', 'mention', 'date', 'br', 'link-preview'])
const LOOK_OF: Readonly<Record<string, Look>> = { b: { strong: true }, i: { em: true }, s: { struck: true }, u: { underlined: true } }
const CODE = /^(`{1,20})(?!`)([^\n]*?[^`\n])\1(?!`)/
const isWebOrMail = (address: string): boolean => /^(?:https?:\/\/|mailto:)/i.test(address)
/** Notion gives a file with a link that is signed anew each time. Without that, it is the same one. */
export const withoutSignature = (address: string): string => address.replace(/[?#].*$/s, '')
/** What a link to a file calls it. */
export function fileNameIn(address: string): string {
  const last = withoutSignature(address).split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}
const letters = (inside: readonly Inline[]): string => plainOf(inside).replace(/\s+/g, ' ').trim()

const LETTERS = '<code>[^]*?</code>|^(?:`{3,}(?!`)|~{3,}(?!~))[^\\n]*\\n(?:[^]*?\\n)??(?:`{3,}|~{3,})[ ]*$'
/** Where a tag that is open ends, with those of its own kind inside of it. Null: nowhere, so it is no tag. */
function endOf(text: string, name: string, from: number): { at: number; after: number } | null {
  // "never inside code or mention labels, which are already literal"
  if (name === 'code' || name === 'mention') {
    const at = text.indexOf(`</${name}>`, from)
    return at < 0 ? null : { at, after: at + name.length + 3 }
  }
  // in letters and behind a "\\" no tag is one
  const marks = new RegExp(`${LETTERS}|\\\\[^]|<${name}(?:\\s[^<>]*?)?(/)?>|</${name}>`, 'gm')
  marks.lastIndex = from
  let depth = 1
  for (let found = marks.exec(text); found; found = marks.exec(text)) {
    if (!found[0].startsWith(`<${name}`) && !found[0].startsWith('</')) continue
    if (found[0].startsWith('</')) depth--
    else if (found[1] === undefined) depth++
    if (depth === 0) return { at: found.index, after: marks.lastIndex }
  }
  return null
}

/** Behind which sign each "[" ends, found in one look: a line of brackets that nobody closes would else be looked through again from each of them. */
function closingsOf(text: string): Map<number, number> {
  const [open, closings] = [[] as number[], new Map<number, number>()]
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '\\') at++
    // letters are written as they are, brackets too
    else if (text.startsWith('<code>', at)) at = (endOf(text, 'code', at + 6)?.after ?? at + 1) - 1
    else if (text[at] === '[') open.push(at)
    else if (text[at] === ']' && open.length > 0) closings.set(open.pop()!, at)
  }
  return closings
}

// ── From Notion ───────────────────────────────────────────────────────────────

/** Whom a text names, by their numbers. */
export const whoIn = (markdown: string): string[] => [...new Set([...markdown.matchAll(/<mention url="user:\/\/([0-9a-f-]{32,36})"/gi)].map(([, id]) => id!.toLowerCase()))]

class Reader {
  readonly there: NotionThere = new There<string>()
  /** In how many lists this place lies. */
  private depth = 0
  constructor(private readonly names: ReadonlyMap<string, string>) {}

  inline(text: string, look: Look = {}): Inline[] {
    const made: Inline[] = []
    let plain = ''
    let closings: Map<number, number> | undefined
    const add = (...pieces: Inline[]) => {
      if (plain !== '') made.push({ kind: 'text', text: plain, ...look })
      plain = ''
      made.push(...pieces)
    }
    for (let at = 0; at < text.length;) {
      const rest = text.slice(at)
      const [sign, next] = [text[at]!, text[at + 1]]
      if (sign === '\\' && next !== undefined && /[!-/:-@[-`{-~\n]/.test(next)) {
        if (next === '\n') add({ kind: 'break' })
        else plain += next
        at += 2
        continue
      }
      const entity = ENTITY.exec(rest)
      if (entity) {
        plain += plainEntities(entity[0])
        at += entity[0].length
        continue
      }
      if (sign === '\n') {
        plain += ' '
        at++
        continue
      }
      const tag = sign === '<' ? this.inlineTag(rest, look) : null
      if (tag) {
        add(...tag.pieces)
        at += tag.length
        continue
      }
      const link = sign === '[' ? this.link(rest, (closings ??= closingsOf(text)).get(at), at, look) : null
      if (link) {
        add(...link.pieces)
        at += link.length
        continue
      }
      const formula = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(rest)
      if (formula) {
        add(this.there.part(`formula ${formula[1]}`, formula[0], true))
        at += formula[0].length
        continue
      }
      const code = sign === '`' ? CODE.exec(rest) : null
      if (code) {
        add({ kind: 'text', text: / [^ ]|[^ ] /.test(code[2]!) ? code[2]!.replace(/^ (.*) $/s, '$1') : code[2]!, ...look, code: true })
        at += code[0].length
        continue
      }
      // how the rest looks is said with tags, so every other sign is only a sign
      plain += sign
      at++
    }
    add()
    return joined(made)
  }
  private inlineTag(text: string, look: Look): { pieces: Inline[]; length: number } | null {
    const tag = TAG.exec(text)
    if (!tag || !IN_LINES.has(tag[1]!)) return null
    const [whole, name, given] = tag as unknown as [string, string, string]
    if (name === 'br') return { pieces: [{ kind: 'break' }], length: whole.length }
    const end = tag[3] !== undefined ? { at: whole.length, after: whole.length } : endOf(text, name, whole.length)
    if (!end) return null
    const [data, inside, all] = [attributesOf(given), text.slice(whole.length, end.at), text.slice(0, end.after)]
    const pieces = (): Inline[] => {
      if (LOOK_OF[name]) return this.inline(inside, { ...look, ...LOOK_OF[name] })
      switch (name) {
        case 'code': return [{ kind: 'text', text: inside, ...look, code: true }]
        case 'span': {
          if (data.color !== undefined) this.there.lost.add('colours')
          if (data['discussion-urls'] !== undefined) this.there.lost.add('comments on words')
          return this.inline(inside, look)
        }
        case 'date': return [this.there.part(`date ${[data.start, data['start-time'], data.end !== undefined && 'to', data.end, data['end-time']].filter(Boolean).join(' ')}`, all, true)]
        case 'link-preview': return [this.there.part(`preview ${withoutSignature(data.url ?? '').replace(/^https?:\/\//, '')}`, all, true)]
        default: {
          const user = /^user:\/\/([0-9a-f-]+)$/i.exec(data.url ?? '')?.[1]?.toLowerCase()
          if (user !== undefined) return [{ kind: 'mention', id: user, name: this.names.get(user) ?? (inside.replace(/^@/, '') || user) }]
          const kind = data.type === 'database' || data.url?.startsWith('collection:') ? 'database' : /^https?:/.test(data.url ?? '') ? 'page' : 'mention'
          return [this.there.part(`${kind} "${inside || (data.url ?? '')}"`, all, true, `${kind} ${data.url}`)]
        }
      }
    }
    return { pieces: pieces(), length: end.after }
  }
  /** `closing` is counted from where the text `from` which this is the rest began. */
  private link(text: string, closing: number | undefined, from: number, look: Look): { pieces: Inline[]; length: number } | null {
    const source = /^\[\^[^\]\n]+\](?!\()/.exec(text)
    if (source) return { pieces: [this.there.part(`source ${source[0].slice(2, -1)}`, source[0], true)], length: source[0].length }
    if (closing === undefined) return null
    const at = closing - from
    const to = /^\((?:<([^<>\n]*)>|((?:\\.|[^\s()\\]|\([^\s()]*\))*))\)/.exec(text.slice(at + 1))
    if (!to) return null
    const address = plainEntities(to[1] ?? to[2] ?? '').replace(/\\([()])/g, '$1')
    return { pieces: this.inline(text.slice(1, at), isWebOrMail(address) ? { ...look, link: address } : look), length: at + 1 + to[0].length }
  }

  blocks(text: string): Block[] {
    const lines = text.split('\n')
    const made: Block[] = []
    const colours = (data: Attributes) => { if (data.color !== undefined) this.there.lost.add('colours') }
    const add = (...blocks: readonly Block[]) => { for (const block of blocks) put(made, block) }
    let at = 0
    /** Goes on behind the line that `is`, or takes all that is left. */
    const until = (is: (line: string) => boolean): string[] => {
      let end = at + 1
      while (end < lines.length && !is(lines[end]!)) end++
      const inside = lines.slice(at + 1, end)
      at = end + 1
      return inside
    }
    while (at < lines.length) {
      const line = lines[at]!
      if (line.trim() === '') { at++; continue }
      const fence = /^(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/.exec(line)
      if (fence) {
        const [, mark, language] = fence as unknown as [string, string, string]
        const inside = until((one) => one.trimEnd().length >= mark.length && one.trimEnd() === mark[0]!.repeat(one.trimEnd().length))
        add({ kind: 'code', text: inside.join('\n'), language: ['', 'txt', 'plain'].includes(language) ? null : language })
        continue
      }
      if (line.trim() === '$$') {
        const inside = until((one) => one.trim() === '$$').join('\n')
        add(this.there.part(`formula ${inside}`, `$$\n${inside}\n$$`, false))
        continue
      }
      const heading = /^(#{1,6})[ \t]+(?![ \t])(.*)$/.exec(line)
      if (heading) { add(headingOf(heading[1]!.length, this.inline(heading[2]!.trim()))); at++; continue }
      if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { add({ kind: 'line' }); at++; continue }
      const image = /^!\[((?:\\.|[^\]\\])*)\]\((.*)\)\s*$/.exec(line)
      if (image) { add(this.file('image', image[2]!, image[1]!, line.trim())); at++; continue }
      if (line.startsWith('|') && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/.test(lines[at + 1] ?? '')) {
        const from = at
        while (at < lines.length && lines[at]!.startsWith('|')) at++
        const [head = [], , ...rows] = lines.slice(from, at).map((row) => cellsOf(row).map((cell) => this.inline(cell)))
        add({ kind: 'table', sides: head.map(() => null), head, rows })
        continue
      }
      if (line.startsWith('>')) {
        const from = at
        while (at < lines.length && lines[at]!.trim() !== '' && (at === from || lines[at]!.startsWith('>') || !isStart(lines[at]!))) at++
        add({ kind: 'quote', blocks: this.blocks(lines.slice(from, at).map((one) => one.replace(/^> ?/, '')).join('\n')) })
        continue
      }
      if (this.depth < DEEPEST && ITEM.test(line)) { const { lists, next } = this.lists(lines, at); add(...lists); at = next; continue }
      const tag = TAG.exec(line)
      if (tag && !IN_LINES.has(tag[1]!)) {
        const rest = lines.slice(at).join('\n')
        const end = tag[3] !== undefined ? { at: tag[0].length, after: tag[0].length } : endOf(rest, tag[1]!, tag[0].length)
        if (end) {
          const data = attributesOf(tag[2]!)
          colours(data)
          this.tag(made, tag[1]!, data, rest.slice(tag[0].length, end.at), rest.slice(0, end.after))
          at += rest.slice(0, end.after).split('\n').length
          continue
        }
      }
      const from = at
      while (at < lines.length && lines[at]!.trim() !== '' && (at === from || !isStart(lines[at]!))) at++
      const inside = this.inline(lines.slice(from, at).join('\n').trim())
      if (inside.length > 0) add({ kind: 'paragraph', inside })
    }
    return made
  }

  /** The entries from here, with what is indented below each. One list goes on as long as it is of one kind. */
  private lists(lines: readonly string[], from: number): { lists: Block[]; next: number } {
    const lists: Array<Extract<Block, { kind: 'list' }>> = []
    const base = widthOf(lines[from]!)
    let at = from
    while (at < lines.length) {
      const found = ITEM.exec(lines[at]!)
      if (!found || Math.abs(widthOf(lines[at]!) - base) > 1) break
      const [, , mark, box, text] = found as unknown as [string, string, string, string | undefined, string]
      const inside: string[] = [text]
      at++
      while (at < lines.length) {
        const line = lines[at]!
        const after = lines.slice(at).find((one) => one.trim() !== '')
        if (line.trim() === '' ? after === undefined || widthOf(after) < base + 2 : widthOf(line) < base + 2 && (ITEM.test(line) || isStart(line) || lines[at - 1]!.trim() === '')) break
        // what stands below an entry begins where its words begin, and never less than two spaces further in
        inside.push(line.replace(/^\t/, '  ').slice(Math.min(widthOf(line), base + (widthOf(line) >= base + mark.length + 1 ? mark.length + 1 : 2))))
        at++
      }
      const [isNumbered, last] = [/\d/.test(mark), lists.at(-1)]
      this.depth++
      const item: ListItem = { blocks: this.blocks(inside.join('\n')), done: box === undefined ? null : box !== ' ' }
      this.depth--
      if (last && last.isNumbered === isNumbered) last.items.push(item)
      else lists.push({ kind: 'list', isNumbered, from: isNumbered ? Number.parseInt(mark, 10) : 1, items: [item] })
      const next = lines.slice(at).findIndex((one) => one.trim() !== '')
      // an empty line between two entries of one list
      if (next > 0 && ITEM.test(lines[at + next]!) && Math.abs(widthOf(lines[at + next]!) - base) <= 1 && /\d/.test(ITEM.exec(lines[at + next]!)![2]!) === isNumbered) at += next
    }
    return { lists, next: at }
  }

  /** "The title/label is body text right after the opening tag, never an attribute. Children follow a blank line" */
  private titled(inside: string): { title: Inline[]; children: Block[] } {
    const text = inside.replace(/^\n/, '').replace(/\n$/, '')
    const [first = '', ...others] = text.split(/\n[ \t]*\n/)
    const tag = TAG.exec(first)?.[1]
    // so a line that would begin a list elsewhere is only words here
    if (first !== '' && !/^(?:`{3,}|~{3,}|\$\$|!\[)/.test(first) && (tag === undefined || IN_LINES.has(tag))) return { title: this.inline(first.trim()), children: this.blocks(others.join('\n\n')) }
    const [title, ...children] = this.blocks(text)
    return title?.kind === 'paragraph' ? { title: title.inside, children } : { title: [], children: title ? [title, ...children] : [] }
  }
  private file(kind: string, address: string, caption: string, raw: string): Block {
    const [name, words] = [fileNameIn(address), letters(this.inline(caption))]
    return this.there.part(`${kind} "${words || name}"`, raw, false, `${kind} ${withoutSignature(address)} ${words}`)
  }
  private tag(made: Block[], name: string, data: Attributes, inside: string, raw: string): void {
    const { lost } = this.there
    const item = (one: string, done: boolean | null): ListItem => { const { title, children } = this.titled(one); return { blocks: [...(title.length > 0 ? [{ kind: 'paragraph' as const, inside: title }] : []), ...children], done } }
    switch (name) {
      case 'p': {
        const { title, children } = this.titled(inside)
        if (children.length > 0) lost.add('what is indented')
        if (title.length > 0) made.push({ kind: 'paragraph', inside: title })
        made.push(...children)
        return
      }
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4': { const { title, children } = this.titled(inside); made.push(headingOf(Number(name[1]), title), ...children); return }
      case 'toggle': {
        lost.add('what opens and closes')
        const { title, children } = this.titled(inside)
        if (title.length > 0) made.push(data.heading ? headingOf(Number(data.heading[1]), title) : { kind: 'paragraph', inside: title })
        made.push(...children)
        return
      }
      case 'callout':
      case 'quote': {
        // shown like a quote, and written as one
        if (name === 'callout') lost.add('boxes with a sign')
        const { title, children } = this.titled(inside)
        made.push({ kind: 'quote', blocks: [...(title.length > 0 ? [{ kind: 'paragraph' as const, inside: title }] : []), ...children] })
        return
      }
      case 'ul':
      case 'ol': {
        const items = this.each(inside, 'li').map((one) => item(one.inside, null))
        if (data.type !== undefined) lost.add('letters in place of numbers')
        put(made, { kind: 'list', isNumbered: name === 'ol', from: 1, items })
        return
      }
      case 'todo': {
        put(made, { kind: 'list', isNumbered: false, from: 1, items: [item(inside, data.checked === 'true')] })
        return
      }
      case 'columns':
      case 'tabs': lost.add(name); for (const one of this.each(inside, name === 'tabs' ? 'tab' : 'column')) made.push(...(name === 'tabs' ? this.titledBlocks(one.inside) : this.blocks(one.inside))); return
      case 'synced-block':
      case 'synced-block-reference': lost.add('what stands in several places'); made.push(...this.blocks(inside)); return
      case 'table': made.push(this.table(data, inside)); return
      case 'equation': made.push(this.there.part(`formula ${inside.trim()}`, raw, false)); return
      case 'page':
      case 'database':
      case 'folder': made.push(this.there.part(`${name} "${letters(this.inline(inside.trim()))}"`, raw, false, `${name} ${data.url}`)); return
      case 'image':
      case 'file':
      case 'pdf':
      case 'video':
      case 'audio':
      case 'bookmark':
      case 'embed': made.push(this.file(name, data.source ?? '', inside.trim(), raw)); return
      case 'table-of-contents': made.push(this.there.part('table of contents', raw, false)); return
      case 'unknown': made.push(this.there.part((data.alt ?? 'something else').replaceAll('_', ' '), raw, false, `unknown ${data.url}`)); return
      default: made.push(this.there.part(name.replaceAll(/[_-]/g, ' '), raw, false, raw.replaceAll(/[?][^"\s)]*/g, '')))
    }
  }
  private titledBlocks(inside: string): Block[] {
    const { title, children } = this.titled(inside)
    return [...(title.length > 0 ? [headingOf(3, title)] : []), ...children]
  }
  private table(data: Attributes, inside: string): Block {
    const rows = this.each(inside, 'tr').map((row) => this.each(row.inside, 't[dh]').map((cell) => { if (cell.data.color !== undefined) this.there.lost.add('colours'); return this.inline(cell.inside.trim()) }))
    if (data['header-column'] === 'true' || /<col\s/.test(inside)) this.there.lost.add('the look of a table')
    const wide = Math.max(1, ...rows.map((row) => row.length))
    const [head, ...others] = rows.map((row) => Array.from({ length: wide }, (_, index) => row[index] ?? []))
    const hasHead = data['header-row'] === 'true' && head !== undefined
    return { kind: 'table', sides: Array.from({ length: wide }, () => null), head: hasHead ? head : null, rows: hasHead ? others : [...(head ? [head] : []), ...others] }
  }
  private each(inside: string, name: string): Array<{ inside: string; data: Attributes }> {
    const found: Array<{ inside: string; data: Attributes }> = []
    const open = new RegExp(`(?<!\\\\)<(${name})((?:\\s+[a-z][a-z-]*="[^"]*")*)\\s*(/)?>`, 'g')
    for (let one = open.exec(inside); one; one = open.exec(inside)) {
      const end = one[3] !== undefined ? null : endOf(inside, one[1]!, open.lastIndex)
      const data = attributesOf(one[2]!)
      if (data.color !== undefined) this.there.lost.add('colours')
      found.push({ inside: end ? inside.slice(open.lastIndex, end.at) : '', data })
      if (end) open.lastIndex = end.after
    }
    return found
  }
}
/** Every entry is a block of its own in Notion, and those that follow one another are one list. An entry with more than words is written in another way. */
function put(made: Block[], block: Block): void {
  const last = made.at(-1)
  if (block.kind === 'list' && last?.kind === 'list' && last.isNumbered === block.isNumbered) last.items.push(...block.items)
  else made.push(block)
}
const headingOf = (level: number, inside: Inline[]): Block => ({ kind: 'heading', level: Math.min(6, Math.max(1, level || 1)) as 1, inside })
/** Lists that lie so deep in each other are words: nobody writes them, and "- - - -" thousands of times would be as many. */
const DEEPEST = 50
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(?:\[([ xX])\][ \t]+)?(.*)$/
const widthOf = (line: string): number => /^[ \t]*/.exec(line)![0].replaceAll('\t', '  ').length
/** What begins a block without an empty line before it. */
const isStart = (line: string): boolean => /^(?:#{1,6}[ \t]|`{3,}|~{3,}|>|[-*+][ \t]+\S|1[.)][ \t]+\S|(?:-{3,}|\*{3,}|_{3,})\s*$|\$\$\s*$)/.test(line) || (TAG.test(line) && !IN_LINES.has(TAG.exec(line)![1]!)) || /^<\/[a-z]/.test(line)
const cellsOf = (row: string): string[] => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll(String.raw`\|`, '|'))

/** `names`: of the people whom the text names, for Notion gives their numbers alone. */
export function readNotion(markdown: string, names: ReadonlyMap<string, string> = new Map()): { blocks: Block[]; there: NotionThere } {
  const reader = new Reader(names)
  return { blocks: reader.blocks(markdown.replaceAll('\r\n', '\n')), there: reader.there }
}

// ── To Notion ─────────────────────────────────────────────────────────────────

/** Every sign that could mean something: of Markdown, of a tag, of a formula, of a table, and `:sign:` of the company. */
const withoutEntities = (text: string): string => text.replace(/&(?=(?:\w+|#\d+);)/g, '&amp;')
const escaped = (text: string): string => withoutEntities(text.replace(/[\\`*_~<[\]$|]/g, String.raw`\$&`).replace(/!$/, String.raw`\!`)).replace(/:(?=[\w-]+:)/g, String.raw`\:`)
/** Nothing is escaped among letters. Those that hold the end of the tag stand between backticks. */
function lettersAs(text: string): string {
  if (!text.includes('</code>')) return `<code>${text}</code>`
  const mark = '`'.repeat(1 + Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length)))
  const around = /^[` ]|[` ]$/.test(text) ? ' ' : ''
  return `${mark}${around}${text}${around}${mark}`
}
/** A line that would begin something else. */
const asWords = (line: string): string => line.replace(/^(#{1,6}(?=\s|$)|[-+](?=\s|$)|>|-{3,}\s*$)/, String.raw`\$1`).replace(/^(\d{1,9})([.)])(?=\s|$)/, String.raw`$1\$2`)
const asAddress = (address: string): string => withoutEntities(address).replace(/[\s()<>\\"]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
const LOOKS = [['underlined', 'u'], ['struck', 's'], ['em', 'i'], ['strong', 'b']] as const

class Writer {
  constructor(private readonly people: ReadonlyMap<string, string>, private readonly there: NotionThere | null) {}

  inline(inside: readonly Inline[]): string {
    // it has no small letters above and below the line
    return joined(inside.map((piece) => (piece.kind === 'text' ? { ...piece, sub: undefined, sup: undefined } : piece))).map((piece): string => {
      switch (piece.kind) {
        case 'break': return '<br />'
        case 'mention': return `<mention url="user://${personIn(this.people, piece.id)}" />`
        case 'part': {
          const { raw, isLine, what } = rawOf(this.there?.parts, piece)
          if (!isLine) throw new BadInput(`"${what}" has to stand on a line of its own in the text.`)
          return raw
        }
        case 'text': {
          let text = piece.code ? lettersAs(piece.text) : escaped(piece.text)
          for (const [look, name] of LOOKS) if (piece[look]) text = `<${name}>${text}</${name}>`
          return piece.link !== undefined && isWebOrMail(piece.link) ? `[${text}](${asAddress(piece.link)})` : text
        }
      }
    }).join('')
  }
  blocks(all: readonly Block[]): string {
    return all.map((block) => this.block(block)).filter((text) => text !== '').join('\n\n')
  }
  private block(block: Block): string {
    switch (block.kind) {
      case 'paragraph': {
        // a part that is a block, alone in its line
        const [only, other] = joined(block.inside)
        if (only?.kind === 'part' && other === undefined) return rawOf(this.there?.parts, only).raw
        return asWords(this.inline(block.inside).trim())
      }
      case 'heading': return `${'#'.repeat(Math.min(4, block.level))} ${this.inline(block.inside).trim().replace(/(\s)(#+)$/, String.raw`$1\$2`)}`
      case 'line': return '---'
      case 'part': return rawOf(this.there?.parts, block).raw
      case 'code': {
        const fence = '`'.repeat(Math.max(3, ...[...block.text.matchAll(/`+/g)].map(([run]) => run.length + 1)))
        return `${fence}${block.language ?? 'txt'}\n${block.text}\n${fence}`
      }
      case 'quote': {
        const [first, ...others] = block.blocks
        if (first === undefined) return ''
        if (first.kind === 'paragraph' && others.length === 0 && !this.isAlone(first)) return `> ${asWords(this.inline(first.inside).trim())}`
        return this.tagged('quote', block.blocks)
      }
      case 'list': return this.list(block)
      case 'table': {
        const { head, rows } = block
        const cells = (row: readonly Inline[][]) => row.map((cell) => this.inline(cell).trim())
        // letters are written as they are, so a "|" among them would end its cell
        const isPlain = [head ?? [], ...rows].flat(2).every((piece) => piece.kind !== 'text' || !piece.code || !piece.text.includes('|'))
        if (head !== null && isPlain) return [cells(head), head.map(() => '---'), ...rows.map(cells)].map((row) => `| ${row.join(' | ')} |`).join('\n')
        // only a table with tags has no titles
        return [`<table header-row="${head !== null}">`, ...(head === null ? rows : [head, ...rows]).flatMap((row) => ['<tr>', ...cells(row).flatMap((cell) => ['<td>', ...(cell === '' ? [] : [cell]), '</td>']), '</tr>']), '</table>'].join('\n')
      }
    }
  }
  /** A paragraph with nothing but a file or a page in it. */
  private isAlone(block: Block): boolean {
    const [only, other] = block.kind === 'paragraph' ? joined(block.inside) : []
    return only?.kind === 'part' && other === undefined && !rawOf(this.there?.parts, only).isLine
  }
  /** What is in it begins with its words, and everything else stands below an empty line. */
  private tagged(name: string, blocks: readonly Block[]): string {
    const [first, ...others] = blocks
    const hasTitle = first?.kind === 'paragraph' && !this.isAlone(first)
    const title = hasTitle ? this.block(first) : '<p />'
    const below = this.blocks(hasTitle ? others : blocks)
    return [`<${name}>`, title, ...(below === '' ? [] : ['', below]), `</${name.split(' ')[0]}>`].join('\n')
  }
  /** Below a plain entry there is only room for other lists. */
  private isPlain = ({ blocks: [first, ...others] }: ListItem): boolean => (first === undefined || (first.kind === 'paragraph' && !this.isAlone(first)) || first.kind === 'list') && others.every((one) => one.kind === 'list' && one.items.every(this.isPlain)) && (first?.kind !== 'list' || first.items.every(this.isPlain))
  private list({ isNumbered, from, items }: Extract<Block, { kind: 'list' }>): string {
    return inRuns(items).map(({ from: before, isTasks, items: some }) => {
      const isPlain = some.every(this.isPlain)
      if (!isPlain && isTasks) return some.map(({ blocks, done }) => this.tagged(`todo checked="${done === true}"`, blocks)).join('\n\n')
      if (!isPlain) return [isNumbered ? '<ol>' : '<ul>', ...some.map(({ blocks }) => this.tagged('li', blocks)), isNumbered ? '</ol>' : '</ul>'].join('\n')
      return some.map(({ blocks, done }, index) => {
        const mark = isTasks ? `- [${done ? 'x' : ' '}]` : isNumbered ? `${from + before + index}.` : '-'
        const [first] = blocks
        const words = first?.kind === 'paragraph' ? this.inline(first.inside).trim() : ''
        const below = this.blocks(first?.kind === 'paragraph' ? blocks.slice(1) : blocks)
        return [`${mark} ${asWords(words)}`.trimEnd(), ...(below === '' ? [] : [indented(below, isNumbered && !isTasks ? mark.length + 1 : 2)])].join('\n')
      }).join('\n')
    }).join('\n\n')
  }
}
const indented = (text: string, by: number): string => text.split('\n').map((line) => (line === '' ? '' : `${' '.repeat(by)}${line}`)).join('\n')
function personIn(people: ReadonlyMap<string, string>, id: string): string {
  const found = people.get(id)
  if (found === undefined) throw new BadInput(`Nobody "${id}" is known.`)
  return found
}

/** `people`: the number of everybody whom the text names, by what the text calls them. `there`: the text whose parts it may name. */
export const writeNotion = (blocks: readonly Block[], people: ReadonlyMap<string, string>, there: NotionThere | null): string => new Writer(people, there).blocks(blocks)

// ── Fields and comments ───────────────────────────────────────────────────────

/** "Rich text object: text.content 2000 characters", "Any array: 100 elements" */
const MOST_SIGNS = 2_000
const MOST_PIECES = 100
const textIn = (value: Json | undefined): string => (typeof value === 'string' ? value : '')
const recordIn = (value: Json | undefined): JsonObject => (isObject(value) ? value : {})

/** Pieces of 2,000 signs, without a sign cut in two. */
function pieces(text: string): string[] {
  const all: string[] = []
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + MOST_SIGNS)
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1]!)) end--
    all.push(text.slice(at, end))
    at = end
  }
  return all
}
/** Lists, tables and code become lines of text: there is one line of words, with looks, and no more. */
export function richFrom(blocks: readonly Block[], people: ReadonlyMap<string, string>): JsonObject[] {
  const lines = blocks.flatMap((block, index): Inline[] => {
    const inside = block.kind === 'heading' ? inBold(block.inside) : block.kind === 'quote' ? [{ kind: 'text' as const, text: '> ' }, ...inlineOf([block])] : inlineOf([block])
    return inside.length === 0 ? [] : [...(index === 0 ? [] : [{ kind: 'break' as const }, { kind: 'break' as const }]), ...inside]
  })
  // a new line is a sign like others here
  const asText = lines.map((piece): Inline => (piece.kind === 'break' ? { kind: 'text', text: '\n' } : piece))
  const made = joined(asText).flatMap((piece): JsonObject[] => {
    switch (piece.kind) {
      case 'mention': return [{ type: 'mention', mention: { type: 'user', user: { id: personIn(people, piece.id) } } }]
      case 'part': throw new BadInput(`The text names "${piece.what}", which can only stay in the text of the page that it was read from.`)
      case 'break': return []
      case 'text': {
        const looks = { ...(piece.strong && { bold: true }), ...(piece.em && { italic: true }), ...(piece.struck && { strikethrough: true }), ...(piece.underlined && { underline: true }), ...(piece.code && { code: true }) }
        const link = piece.link !== undefined && isWebOrMail(piece.link) ? piece.link : null
        return pieces(piece.text).map((content) => ({ type: 'text', text: { content, ...(link !== null && { link: { url: link } }) }, ...(Object.keys(looks).length > 0 && { annotations: looks }) }))
      }
    }
  })
  if (made.length > MOST_PIECES) throw new BadInput(`Notion takes at most ${MOST_PIECES} pieces that look different in one field or comment, and this text has ${made.length}.`)
  return made
}
/** `names`: as in `readNotion`. Without a name there, the piece has one of its own. */
export function inlineFrom(rich: Json | undefined, names: ReadonlyMap<string, string> = new Map()): Inline[] {
  return joined((Array.isArray(rich) ? rich : []).flatMap((one): Inline[] => {
    if (!isObject(one)) return []
    const [looks, mention, plain] = [recordIn(one.annotations), recordIn(one.mention), textIn(one.plain_text)]
    const user = recordIn(mention.user).id
    if (typeof user === 'string') return [{ kind: 'mention', id: user, name: names.get(user) ?? (plain.replace(/^@/, '') || user) }]
    const link = textIn(one.href) || textIn(recordIn(recordIn(one.text).link).url)
    const look: Look = { ...(looks.bold === true && { strong: true }), ...(looks.italic === true && { em: true }), ...(looks.strikethrough === true && { struck: true }), ...(looks.underline === true && { underlined: true }), ...(looks.code === true && { code: true }), ...(isWebOrMail(link) && { link }) }
    const words = textIn(recordIn(one.text).content) || plain
    return words.split('\n').flatMap((text, index): Inline[] => [...(index === 0 ? [] : [{ kind: 'break' as const }]), { kind: 'text', text, ...look }])
  }))
}
/** The letters alone, for a field that has no looks here. */
export const plainFrom = (rich: Json | undefined): string => (Array.isArray(rich) ? rich : []).map((one) => (isObject(one) ? textIn(one.plain_text) : '')).join('')
