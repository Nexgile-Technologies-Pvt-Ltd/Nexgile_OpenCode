/**
 * The text of the made-up Notion (CNX-7, #2015): what stands on a page, read from "Notion-flavored Markdown" (v2) and written as it. It is written from
 * https://developers.notion.com/guides/data-apis/notion-flavored-markdown alone, and shares nothing with the code of the connection.
 */

/** Looks of a piece of text. `color` and `talk` (the addresses of comments on these words) stand in a `<span>`. */
export interface Look { b?: true; i?: true; s?: true; u?: true; code?: true; link?: string; color?: string; talk?: string }
type Attributes = Record<string, string>
export type Rich = Look & ({ text: string } | { mention: { url: string; label: string; type?: string } } | { date: Attributes } | { math: string } | { preview: Attributes })
export type BlockType = 'paragraph' | 'heading' | 'bullet' | 'number' | 'todo' | 'toggle' | 'quote' | 'callout' | 'divider' | 'code' | 'equation' | 'table' | 'media' | 'child' | 'columns' | 'column' | 'contents' | 'synced' | 'unknown'
/** `data`: what the tag says beside the text, such as `color`, `level`, `source`. `rows`: of a table. */
export interface Block {
  type: BlockType; rich: Rich[]; children: Block[]; data: Attributes; rows?: Rich[][][]
  /** What the API says of it beside its text. `rows`: the numbers of the rows of a table. */
  own?: { id: string; by: string; at: number; changedBy: string; changedAt: number; rows: string[] }
}
export interface Warning { code: string; message: string }

export class MarkdownError extends Error {
  constructor(what: string) {
    super(`Markdown errors blocked parsing: ${what}`)
  }
}
const block = (type: BlockType, more: Partial<Block> = {}): Block => ({ type, rich: [], children: [], data: {}, ...more })
export const plainOf = (rich: readonly Rich[]): string => rich.map((one) => ('text' in one ? one.text : 'mention' in one ? one.mention.label : 'date' in one ? (one.date.start ?? '') : 'math' in one ? one.math : '')).join('')

// ── Reading ───────────────────────────────────────────────────────────────────

const ENTITIES: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"' }
const ENTITY = /&(?:lt|gt|amp|quot|#\d{1,6});/g
const plainEntities = (text: string) => text.replaceAll(ENTITY, (one) => ENTITIES[one] ?? String.fromCodePoint(Number(one.slice(2, -1))))
const attributesOf = (text: string): Attributes => Object.fromEntries([...text.matchAll(/([a-z][a-z-]*)="([^"]*)"/g)].map(([, name, value]) => [name!, plainEntities(value!)]))
const OPEN = /^<([a-z][a-z0-9-]*)((?:\s+[a-z][a-z-]*="[^"]*")*)\s*(\/)?>/
const INLINE = new Set(['b', 'i', 's', 'u', 'code', 'span', 'mention', 'date', 'br', 'link-preview'])
const MEDIA = new Set(['image', 'file', 'pdf', 'video', 'audio', 'bookmark', 'embed'])
const TAGS = new Set([...MEDIA, 'p', 'h1', 'h2', 'h3', 'h4', 'quote', 'toggle', 'callout', 'ul', 'ol', 'li', 'todo', 'columns', 'column', 'equation', 'table', 'table-of-contents', 'page', 'database', 'synced-block', 'unknown'])
const PUNCTUATION = /[!-/:-@[-`{-~]/

/** Where the tag ends that is open at `from`, with its own kind inside of it counted. `null`: nowhere. */
function closing(text: string, name: string, from: number): { at: number; after: number } | null {
  if (name === 'code' || name === 'mention') {
    const at = text.indexOf(`</${name}>`, from)
    return at < 0 ? null : { at, after: at + name.length + 3 }
  }
  const marks = new RegExp(`<code>[^]*?</code>|^\`\`\`[^]*?\\n\`\`\`+$|\\\\[^]|<${name}(?:\\s[^>]*)?(/)?>|</${name}>`, 'gm')
  marks.lastIndex = from
  let depth = 1
  for (let found = marks.exec(text); found; found = marks.exec(text)) {
    if (!found[0].startsWith(`<${name}`) && !found[0].startsWith(`</${name}`)) continue
    if (found[0].startsWith('</')) depth--
    else if (found[1] === undefined) depth++
    if (depth === 0) return { at: found.index, after: marks.lastIndex }
  }
  return null
}

class Reader {
  readonly warnings: Warning[] = []

  inline(text: string, look: Look = {}): Rich[] {
    const made: Rich[] = []
    let plain = ''
    const flush = () => { if (plain !== '') made.push({ text: plain, ...look }); plain = '' }
    let at = 0
    while (at < text.length) {
      const rest = text.slice(at)
      const one = text[at]!
      if (one === '\\' && at + 1 < text.length) {
        const next = text[at + 1]!
        if (next === '\n') { plain += '\n'; at += 2; continue }
        if (PUNCTUATION.test(next)) { plain += next; at += 2; continue }
      }
      const entity = /^&(?:lt|gt|amp|quot|#\d{1,6});/.exec(rest)?.[0]
      if (entity) { plain += plainEntities(entity); at += entity.length; continue }
      // one line end is a space, as everywhere in Markdown
      if (one === '\n') { plain = `${plain.trimEnd()} `; at += 1; continue }
      if (one === '!' && /^!\[[^\]]*\]\(/.test(rest)) throw new MarkdownError('an image cannot stand inside a line of text. Put it on a line of its own.')
      const tag = OPEN.exec(rest)
      if (tag && INLINE.has(tag[1]!)) {
        const [whole, name, given, isAlone] = tag as unknown as [string, string, string, string?]
        const data = attributesOf(given)
        if (name === 'br') { plain += '\n'; at += whole.length; continue }
        if (name === 'date' || name === 'link-preview') {
          flush()
          const end = isAlone ? whole.length : closing(text, name, at + whole.length)?.after
          if (end === undefined) throw new MarkdownError(`<${name}> is not closed`)
          made.push(name === 'date' ? { date: data, ...look } : { preview: data, ...look })
          at = isAlone ? at + whole.length : end
          continue
        }
        const end = isAlone ? { at: at + whole.length, after: at + whole.length } : closing(text, name!, at + whole.length)
        if (!end) throw new MarkdownError(`<${name}> is not closed`)
        const inside = text.slice(at + whole.length, end.at)
        flush()
        if (name === 'mention') made.push({ mention: { url: data.url ?? '', label: inside, ...(data.type !== undefined && { type: data.type }) }, ...look })
        else if (name === 'code') made.push({ text: inside, ...look, code: true })
        else if (name === 'span') made.push(...this.inline(inside, { ...look, ...(data.color !== undefined && { color: data.color }), ...(data['discussion-urls'] !== undefined && { talk: data['discussion-urls'] }) }))
        else made.push(...this.inline(inside, { ...look, [name!]: true }))
        at = end.after
        continue
      }
      if (tag && !TAGS.has(tag[1]!)) this.warnings.push({ code: 'unsupported_tag', message: `<${tag[1]}> is not a tag that Notion knows. It was saved as text.` })
      const code = /^(`+)([^`](?:.*?[^`])?)\1(?!`)/s.exec(rest)
      if (code) { flush(); made.push({ text: code[2]!, ...look, code: true }); at += code[0].length; continue }
      const math = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(rest)
      if (math) { flush(); made.push({ math: math[1]!, ...look }); at += math[0].length; continue }
      if (one === '[') {
        const link = this.link(rest)
        if (link) { flush(); made.push(...this.inline(link.label, { ...look, link: link.url })); at += link.length; continue }
      }
      const mark = /^(\*\*|~~|\*|_)(?=\S)/.exec(rest)?.[1]
      if (mark && !(mark === '_' && /\w/.test(text[at - 1] ?? ''))) {
        const close = this.markEnd(rest, mark)
        if (close > 0) { flush(); made.push(...this.inline(rest.slice(mark.length, close), { ...look, [{ '**': 'b', '~~': 's' }[mark] ?? 'i']: true })); at += close + mark.length; continue }
      }
      plain += one
      at += 1
    }
    flush()
    return joined(made)
  }
  private markEnd(text: string, mark: string): number {
    for (let at = mark.length + 1; at < text.length; at++) {
      if (text[at] === '\\') { at++; continue }
      if (text.startsWith(mark, at) && !/\s/.test(text[at - 1]!) && !(mark.length === 1 && text[at + 1] === mark) && !(mark === '_' && /\w/.test(text[at + 1] ?? ''))) return at
    }
    return -1
  }
  private link(text: string): { label: string; url: string; length: number } | null {
    let depth = 0
    for (let at = 0; at < text.length; at++) {
      if (text[at] === '\\') { at++; continue }
      if (text.startsWith('<code>', at) && text.includes('</code>', at)) { at = text.indexOf('</code>', at) + 6; continue }
      const letters = /^(`+)([^`](?:.*?[^`])?)\1(?!`)/s.exec(text.slice(at))
      if (letters) { at += letters[0].length - 1; continue }
      if (text[at] === '[') depth++
      if (text[at] === ']' && --depth === 0) {
        const to = /^\((?:<([^>\n]*)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))\)/.exec(text.slice(at + 1))
        return to ? { label: text.slice(1, at), url: plainEntities(to[1] ?? to[2] ?? ''), length: at + 1 + to[0].length } : null
      }
    }
    return null
  }

  blocks(lines: readonly string[]): Block[] {
    const made: Block[] = []
    let at = 0
    while (at < lines.length) {
      const line = lines[at]!
      if (line.trim() === '') { at++; continue }
      const fence = /^(`{3,}|~{3,})\s*(\S*)\s*$/.exec(line)
      if (fence) {
        const end = lines.findIndex((one, index) => index > at && new RegExp(`^${fence[1]![0]}{${fence[1]!.length},}\\s*$`).test(one))
        if (end < 0) throw new MarkdownError('a code block is not closed')
        made.push(block('code', { rich: [{ text: lines.slice(at + 1, end).join('\n') }], data: { language: LANGUAGES[fence[2]!] ?? (fence[2] || 'plain text') } }))
        at = end + 1
        continue
      }
      if (line.trim() === '$$') {
        const end = lines.findIndex((one, index) => index > at && one.trim() === '$$')
        if (end < 0) throw new MarkdownError('an equation is not closed')
        made.push(block('equation', { rich: [{ text: lines.slice(at + 1, end).join('\n') }] }))
        at = end + 1
        continue
      }
      const heading = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line)
      // "Heading 1 / 2 / 3 / 4"
      if (heading) { made.push(block('heading', { rich: this.inline(heading[2]!), data: { level: String(Math.min(4, heading[1]!.length)) } })); at++; continue }
      if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { made.push(block('divider')); at++; continue }
      const image = /^!\[((?:\\.|[^\]\\])*)\]\((\S*?)\)\s*$/.exec(line)
      if (image) { made.push(block('media', { rich: this.inline(image[1]!), data: { kind: 'image', source: plainEntities(image[2]!) } })); at++; continue }
      if (line.startsWith('|') && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[at + 1] ?? '')) {
        let end = at
        while (end < lines.length && lines[end]!.startsWith('|')) end++
        const rows = lines.slice(at, end).filter((_, index) => index !== 1).map((row) => cellsOf(row).map((cell) => this.inline(cell)))
        made.push(block('table', { rows: rows.map((row) => Array.from({ length: rows[0]!.length }, (_, index) => row[index] ?? [])), data: { 'header-row': 'true' } }))
        at = end
        continue
      }
      if (/^>/.test(line)) {
        let end = at
        while (end < lines.length && lines[end]!.trim() !== '' && (lines[end]!.startsWith('>') || !this.begins(lines[end]!))) end++
        const inside = this.blocks(lines.slice(at, end).map((one) => one.replace(/^> ?/, '')))
        const [first, ...others] = inside
        made.push(first?.type === 'paragraph' && first.children.length === 0 ? block('quote', { rich: first.rich, children: others }) : block('quote', { children: inside }))
        at = end
        continue
      }
      const item = ITEM.exec(line)
      if (item) { const { items, next } = this.items(lines, at); made.push(...items); at = next; continue }
      const tag = OPEN.exec(line)
      if (tag && TAGS.has(tag[1]!)) {
        const rest = lines.slice(at).join('\n')
        const isAlone = tag[3] !== undefined
        const end = isAlone ? { at: tag[0].length, after: tag[0].length } : closing(rest, tag[1]!, tag[0].length)
        if (!end) throw new MarkdownError(`<${tag[1]}> is not closed`)
        const after = rest.slice(end.after)
        if (after !== '' && !after.startsWith('\n') && after.split('\n')[0]!.trim() !== '') throw new MarkdownError(`something stands behind </${tag[1]}> on the same line`)
        made.push(...this.tag(tag[1]!, attributesOf(tag[2]!), rest.slice(tag[0].length, end.at)))
        at += rest.slice(0, end.after).split('\n').length
        continue
      }
      let end = at + 1
      while (end < lines.length && lines[end]!.trim() !== '' && !this.begins(lines[end]!)) end++
      made.push(block('paragraph', { rich: this.inline(lines.slice(at, end).map((one, index) => (index === 0 ? one.trim() : one.trimStart())).join('\n').trimEnd()) }))
      at = end
    }
    return made
  }
  /** What ends a paragraph without an empty line before it. */
  private begins = (line: string): boolean => /^(?:#{1,6}\s|`{3,}|~{3,}|>|[-*+]\s+\S|1[.)]\s+\S|(?:-{3,}|\*{3,})\s*$)/.test(line) || (OPEN.exec(line) !== null && TAGS.has(OPEN.exec(line)![1]!))

  /** Items of one list and what is indented under them. */
  private items(lines: readonly string[], from: number): { items: Block[]; next: number } {
    const items: Block[] = []
    const base = /^\s*/.exec(lines[from]!)![0].length
    let at = from
    while (at < lines.length) {
      const found = ITEM.exec(lines[at]!)
      if (!found || found[1]!.length > base + 1 || found[1]!.length < base) break
      const [, space, mark, box, text] = found as unknown as [string, string, string, string | undefined, string]
      const own = [text]
      const inside: string[] = []
      let next = at + 1
      let isOwn = true
      while (next < lines.length) {
        const line = lines[next]!
        const width = /^[ \t]*/.exec(line)![0].replaceAll('\t', '  ').length
        if (line.trim() === '') {
          const later = lines.slice(next).find((one) => one.trim() !== '')
          if (later === undefined || /^[ \t]*/.exec(later)![0].replaceAll('\t', '  ').length < space.length + 2) break
          isOwn = false
          inside.push('')
        } else if (width >= space.length + 2) {
          if (isOwn && !ITEM.test(line) && !this.begins(line.trimStart())) own.push(line.trim())
          else { isOwn = false; inside.push(line.replaceAll('\t', '  ').slice(space.length + Math.min(width - space.length, mark.length + 1))) }
        } else if (isOwn && !ITEM.test(line) && !this.begins(line)) own.push(line.trim())
        else break
        next++
      }
      const rich = this.inline(own.join('\n'))
      const children = this.blocks(inside)
      items.push(box !== undefined ? block('todo', { rich, children, data: { checked: String(box.toLowerCase() === 'x') } }) : block(/\d/.test(mark) ? 'number' : 'bullet', { rich, children, data: /\d/.test(mark) ? { from: String(Number.parseInt(mark, 10)) } : {} }))
      at = next
      // items may have empty lines between them
      while (at < lines.length && lines[at]!.trim() === '' && ITEM.test(lines.slice(at).find((one) => one.trim() !== '') ?? '')) at++
    }
    return { items, next: at }
  }

  /** "The title/label is body text right after the opening tag, never an attribute. Children follow a blank line" */
  private titled(inside: string): Pick<Block, 'rich' | 'children'> {
    const lines = inside.replace(/^\n/, '').replace(/\n$/, '').split('\n')
    const first = lines.findIndex((one) => one.trim() === '')
    const title = first < 0 ? lines : lines.slice(0, first)
    if (title.length === 0 || (title.length > 0 && this.begins(title[0]!))) return { rich: [], children: this.blocks(lines) }
    return { rich: this.inline(title.join('\n').trim()), children: first < 0 ? [] : this.blocks(lines.slice(first)) }
  }
  private tag(name: string, given: Attributes, inside: string): Block[] {
    const data = given
    if (MEDIA.has(name)) return [block('media', { rich: this.inline(inside.trim()), data: { ...data, kind: name } })]
    if (/^h[1-4]$/.test(name)) { const { rich, children } = this.titled(inside); return [block('heading', { rich, data: { ...data, level: name[1]! } }), ...children] }
    switch (name) {
      case 'p': return [block('paragraph', { ...this.titled(inside), data })]
      case 'quote': return [block('quote', { ...this.titled(inside), data })]
      case 'toggle': return [block('toggle', { ...this.titled(inside), data })]
      case 'callout': return [block('callout', { ...this.titled(inside), data })]
      case 'todo': return [block('todo', { ...this.titled(inside), data: { ...data, checked: data.checked ?? 'false' } })]
      case 'ul':
      case 'ol': return this.each(inside, 'li').map(({ inside: one, data: own }, index) => { const item = this.titled(one); return block(name === 'ul' ? 'bullet' : 'number', { ...item, data: { ...own, ...(name === 'ol' && { from: String(index + 1), ...(data.type !== undefined && { type: data.type }) }) } }) })
      case 'columns': return [block('columns', { children: this.each(inside, 'column').map(({ inside: one, data: own }) => block('column', { children: this.blocks(one.split('\n')), data: own })) })]
      case 'equation': return [block('equation', { rich: [{ text: inside.trim() }], data })]
      case 'table-of-contents': return [block('contents', { data })]
      case 'synced-block': return [block('synced', { children: this.blocks(inside.split('\n')), data })]
      case 'unknown': return [block('unknown', { data })]
      case 'page':
      case 'database': return [block('child', { rich: this.inline(inside.trim()), data: { ...data, kind: name } })]
      case 'table': {
        const rows = this.each(inside, 'tr').map(({ inside: row }) => this.each(row, 't[dh]').map(({ inside: cell }) => this.inline(cell.trim())))
        if (rows.length === 0) throw new MarkdownError('a table needs a row')
        const wide = Math.max(...rows.map((row) => row.length))
        return [block('table', { rows: rows.map((row) => Array.from({ length: wide }, (_, index) => row[index] ?? [])), data })]
      }
      default: throw new MarkdownError(`<${name}> cannot stand here`)
    }
  }
  private each(inside: string, name: string): Array<{ inside: string; data: Attributes }> {
    const found: Array<{ inside: string; data: Attributes }> = []
    const open = new RegExp(`<(${name})((?:\\s+[a-z][a-z-]*="[^"]*")*)\\s*(/)?>`, 'g')
    for (let one = open.exec(inside); one; one = open.exec(inside)) {
      const end = one[3] !== undefined ? { at: open.lastIndex, after: open.lastIndex } : closing(inside, one[1]!, open.lastIndex)
      if (!end) throw new MarkdownError(`<${one[1]}> is not closed`)
      found.push({ inside: inside.slice(open.lastIndex, end.at), data: attributesOf(one[2]!) })
      open.lastIndex = end.after
    }
    return found
  }
}
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/
/** "`v2` input accepts the full names too", and gives back the short ones. */
const LANGUAGES: Readonly<Record<string, string>> = { ts: 'typescript', py: 'python', txt: 'plain text', text: 'plain text', js: 'javascript', sh: 'shell' }
const SHORT: Readonly<Record<string, string>> = { typescript: 'ts', python: 'py', 'plain text': 'txt' }
const cellsOf = (row: string): string[] => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))
const isSameLook = (a: Rich, b: Rich) => (['b', 'i', 's', 'u', 'code', 'link', 'color', 'talk'] as const).every((name) => a[name] === b[name])
const joined = (all: readonly Rich[]): Rich[] => all.reduce<Rich[]>((made, one) => { const last = made.at(-1); if (last && 'text' in last && 'text' in one && isSameLook(last, one)) made[made.length - 1] = { ...last, text: last.text + one.text }; else made.push(one); return made }, [])

export function readMarkdown(text: string): { blocks: Block[]; warnings: Warning[] } {
  const reader = new Reader()
  return { blocks: reader.blocks(text.replaceAll('\r\n', '\n').split('\n')), warnings: reader.warnings }
}
export const readInline = (text: string): Rich[] => new Reader().inline(text)

// ── Writing ───────────────────────────────────────────────────────────────────

const attributes = (data: Attributes, ...names: string[]): string => names.filter((name) => data[name] !== undefined).map((name) => ` ${name}="${data[name]!.replaceAll('"', '&quot;')}"`).join('')
/** "`v2` escapes only `<`" of the two signs of a tag. The signs of Markdown get a "\\" where they would mean something. */
const escaped = (text: string): string => text.replaceAll(/[\\`*~[\]$<|]|(?<!\w)_|_(?!\w)/g, String.raw`\$&`).replaceAll(/&(?=(?:lt|gt|amp|quot|#\d{1,6});)/g, '&amp;').replaceAll('\n', '<br />')
/** "`<code>code</code>`: `v2` output uses the tag", and what is in it is literal. */
const lettersOf = (text: string): string => (text.includes('</code>') ? `\`\`${text}\`\`` : `<code>${text}</code>`)
const atLineStart = (text: string): string => text.replace(/^(#{1,6}(?=\s)|[-+](?=\s|$)|>|-{3,}$)/, String.raw`\$1`).replace(/^(\d+)([.)])(?=\s)/, String.raw`$1\$2`)

export function inlineMarkdown(rich: readonly Rich[]): string {
  const written = rich.map((one) => {
    let text = 'text' in one ? (one.code ? lettersOf(one.text) : escaped(one.text)) : 'math' in one ? `$${one.math}$` : 'date' in one ? `<date${attributes(one.date, 'start', 'end', 'start-time', 'end-time', 'time-zone')} />` : 'preview' in one ? `<link-preview${attributes(one.preview, 'url', 'source')} />`
      : one.mention.label === '' ? `<mention url="${one.mention.url}" />` : `<mention url="${one.mention.url}"${attributes({ ...(one.mention.type !== undefined && { type: one.mention.type }) }, 'type')}>${one.mention.label}</mention>`
    for (const name of ['u', 's', 'i', 'b'] as const) if (one[name]) text = `<${name}>${text}</${name}>`
    if (one.link !== undefined) text = `[${text}](${one.link.replaceAll(/&(?=(?:lt|gt|amp|quot|#\d{1,6});)/g, '&amp;').replaceAll('(', '%28').replaceAll(')', '%29').replaceAll(' ', '%20')})`
    if (one.color !== undefined || one.talk !== undefined) text = `<span${attributes({ ...(one.color !== undefined && { color: one.color }), ...(one.talk !== undefined && { 'discussion-urls': one.talk }) }, 'color', 'discussion-urls')}>${text}</span>`
    return text
  }).join('')
  return written
}

/** `sourceOf`: the address of a file as it is today, and the one of a page. */
export function writeMarkdown(blocks: readonly Block[], sourceOf: (one: Block) => string): string {
  const pieces: string[] = []
  let last: BlockType | null = null
  let number = 0
  for (const one of blocks) {
    number = one.type === 'number' ? (last === 'number' ? number + 1 : Number(one.data.from ?? 1)) : 0
    const text = written(one, number, sourceOf)
    const isItem = (type: BlockType | null) => type === 'bullet' || type === 'number' || type === 'todo'
    // the items of one list stand one below the other
    if (isItem(one.type) && one.type === last && /^(?:-|\d)/.test(text) && /^(?:-|\d)/.test(pieces.at(-1)!)) pieces[pieces.length - 1] += `\n${text}`
    else pieces.push(text)
    last = one.type
  }
  return pieces.join('\n\n')
}
function written(one: Block, number: number, sourceOf: (one: Block) => string): string {
  const text = inlineMarkdown(one.rich)
  const { data } = one
  const inside = (name: string, given: string, title: string, children: readonly Block[]) => [`<${name}${given}>`, ...(title === '' ? [] : [title]), ...(children.length > 0 ? [...(title === '' ? [] : ['']), writeMarkdown(children, sourceOf)] : []), `</${name}>`].join('\n')
  const isPlain = data.color === undefined && one.children.length === 0
  const isList = (each: Block) => (each.type === 'bullet' || each.type === 'number' || each.type === 'todo') && !needsTag(each)
  switch (one.type) {
    case 'paragraph': return text === '' && isPlain ? '<p />' : isPlain ? atLineStart(text) : inside('p', attributes(data, 'color'), text, one.children)
    case 'heading': return isPlain ? `${'#'.repeat(Number(data.level))} ${text}` : inside(`h${data.level}`, attributes(data, 'color'), text, one.children)
    case 'bullet':
    case 'number': {
      if (needsTag(one)) return [`<${one.type === 'bullet' ? 'ul' : 'ol'}>`, inside('li', attributes(data, 'color'), text, one.children), `</${one.type === 'bullet' ? 'ul' : 'ol'}>`].join('\n')
      const mark = one.type === 'bullet' ? '-' : `${number}.`
      return [`${mark} ${atLineStart(text)}`, ...(one.children.length > 0 ? [indented(writeMarkdown(one.children, sourceOf), mark.length + 1)] : [])].join('\n')
    }
    case 'todo': {
      if (needsTag(one)) return inside('todo', attributes(data, 'checked', 'color'), text, one.children)
      return [`- [${data.checked === 'true' ? 'x' : ' '}] ${atLineStart(text)}`, ...(one.children.every(isList) && one.children.length > 0 ? [indented(writeMarkdown(one.children, sourceOf), 2)] : [])].join('\n')
    }
    case 'quote': return isPlain ? `> ${atLineStart(text)}` : inside('quote', attributes(data, 'color'), text, one.children)
    case 'toggle': return inside('toggle', attributes(data, 'heading', 'color'), text, one.children)
    case 'callout': return inside('callout', attributes(data, 'icon', 'color'), text, one.children)
    case 'divider': return '---'
    case 'code': {
      const plain = plainOf(one.rich)
      const fence = '`'.repeat(Math.max(3, ...[...plain.matchAll(/`+/g)].map(([run]) => run.length + 1)))
      return `${fence}${SHORT[data.language!] ?? data.language}\n${plain}\n${fence}`
    }
    case 'equation': return `$$\n${plainOf(one.rich)}\n$$`
    case 'media': {
      if (data.kind === 'image' && isPlain) return `![${text}](${sourceOf(one)})`
      return text === '' ? `<${data.kind} source="${sourceOf(one)}"${attributes(data, 'color')} />` : [`<${data.kind} source="${sourceOf(one)}"${attributes(data, 'color')}>`, text, `</${data.kind}>`].join('\n')
    }
    case 'child': return [`<${data.kind} url="${sourceOf(one)}"${attributes(data, 'data-source-url', 'inline')}>`, text, `</${data.kind}>`].join('\n')
    case 'columns': return ['<columns>', ...one.children.map((each) => inside('column', attributes(each.data, 'ratio'), '', each.children)), '</columns>'].join('\n')
    case 'column': return writeMarkdown(one.children, sourceOf)
    case 'contents': return `<table-of-contents${attributes(data, 'color')} />`
    case 'synced': return inside('synced-block', attributes(data, 'url'), '', one.children)
    case 'unknown': return `<unknown${attributes(data, 'url', 'alt')} />`
    case 'table': {
      const rows = one.rows!.map((row) => row.map((cell) => inlineMarkdown(cell)))
      if (data['header-row'] === 'true' && Object.keys(data).length === 1) return rows.map((row) => row.map((cell) => cell.replaceAll(/(?<!\\)\|/g, String.raw`\|`))).flatMap((row, index) => [`| ${row.join(' | ')} |`, ...(index === 0 ? [`| ${row.map(() => '---').join(' | ')} |`] : [])]).join('\n')
      return [`<table${attributes(data, 'fit-page-width', 'header-row', 'header-column')}>`, ...rows.flatMap((row) => ['<tr>', ...row.flatMap((cell) => ['<td>', ...(cell === '' ? [] : [cell]), '</td>']), '</tr>']), '</table>'].join('\n')
    }
  }
}
/** "always use the tag form when a block needs attributes, children, or edge whitespace". Lists alone may stand below an item. */
const needsTag = (one: Block): boolean => one.data.color !== undefined || one.data.type !== undefined || one.children.some((each) => !['bullet', 'number', 'todo'].includes(each.type) || needsTag(each))
const indented = (text: string, by: number) => text.split('\n').map((line) => (line === '' ? '' : `${' '.repeat(by)}${line}`)).join('\n')
