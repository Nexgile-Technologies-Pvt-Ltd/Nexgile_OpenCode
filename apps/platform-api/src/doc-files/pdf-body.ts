/**
 * The documents of a PDF (SGN-3) as Typst source, from the neutral tree; what they look like is `pdf-look.ts`. Typst
 * writes the structure a screen reader follows (headings, paragraphs, lists, tables with their header rows, pictures
 * with their text) from the same elements, so this file only has to use the right one for each block.
 *
 * - A heading is a bookmark. Its level there never goes down by more than one, as PDF/UA asks; its type is that of the
 *   level the document gives it.
 * - Text is in the language of its script, so it is read out and broken into lines as that language is, and a paragraph
 *   that begins in Arabic or Hebrew runs from right to left.
 * - The words of a comment are on a coloured ground with its number, which leads to the comment at the end of the file.
 *   Suggested text is underlined, text that would go is struck through.
 * - A table that is too wide gets smaller type, and past that a page of its own (`page-layout.ts`), as in Word.
 */
import { CODE_REFERENCE_PATTERN } from '@nexgile/spec-model/code-reference'
import { inlineText, type TreeBlock, type TreeChange, type TreeInline } from '@nexgile/spec-editor'
import { held } from '../languages/in-place.ts'
import type { DocFileComment, DocFileHead, DocFileWords } from './content.ts'
import { designRows } from './design-rows.ts'
import { cutInline, hasTitle, headingAnchors, linkTarget, placesOf, shiftOf, textOfTree, type DocumentParts, type FileItem } from './items.ts'
import { CELL_PADDING, tableLayout, textWidthOf, WIDEST_PAGE, type PageSetup } from './page-layout.ts'
import { roomOf } from './pdf-look.ts'
import type { Picture } from './pictures.ts'
import { eastAsianLanguage, isRightToLeft, scriptRuns, type Script } from './scripts.ts'
import { block, pt, str } from './typst.ts'

/** How far one level of a list or a task is moved in, in twentieths of a point. */
const INDENT = 360
/** 96 pixels are 72 points. */
const PIXEL = 0.75
/** The size of the text, in points, and the width of a character of code (`pdf-look.ts`), with the box around it. */
const TEXT_SIZE = 10.5
const CODE_CHARACTER = 5.6
/** The width of a character of code within a line, as a part of the size of the text around it: exact, so that a key that fits is one piece when it is copied. */
const INLINE_CODE_CHARACTER = 0.6 * 0.92
/** PDF knows headings of six levels. */
const DEEPEST = 6

export interface PdfBodyParts {
  words: DocFileWords
  page: PageSetup
  /** The documents of the file by id: their number, from 1. */
  documents: ReadonlyMap<string, number>
  /** The language of the file (BCP 47). */
  language: string
  /** The first document begins under the title of the file. */
  goesOn?: boolean
  /** The name of the file says it already: a document without a heading of its own gets none. */
  withoutTitle?: boolean
  /** The name a picture has in the source. */
  picture: (bytes: Uint8Array, extension: Picture['extension']) => string
}

interface Frame {
  /** How far in it stands, in twentieths of a point. */
  indent: number
  change: TreeChange | undefined
}

interface OpenComment {
  n: number
  place: number
  endPlace: number
  /** null: the whole block. */
  from: number | null
  to: number | null
}

/** A comment as the end of the file shows it. */
interface Listed {
  n: number
  about: string
  entries: DocFileComment['entries']
}

export class PdfBody {
  headings = 0
  private level = 0
  private readonly listed: Listed[] = []
  private readonly authors = new Set<string>()
  private parts!: DocumentParts
  private comments: OpenComment[] = []
  private anchors = new Map<string, string>()
  private eastAsian: 'ja' | 'ko' | 'zh' = 'ja'
  /** The width of the line where the text stands, in points, and the size of its type. */
  private room = { width: Number.POSITIVE_INFINITY, size: TEXT_SIZE }

  constructor(private readonly file: PdfBodyParts) {
    this.tag = file.language.split('-')[0]!
  }

  get commentCount(): number {
    return this.listed.reduce((n, c) => n + c.entries.length, 0)
  }

  /** One document: what it adds above itself, and its blocks. */
  write(item: Pick<FileItem, 'group' | 'chapters' | 'shift' | 'title' | 'line'>, index: number, ofFile: number, blocks: readonly TreeBlock[], parts: DocumentParts): string {
    const shift = shiftOf(item, ofFile)
    this.parts = parts
    // a document without any keeps the language of the one before: the tables at the end follow the last
    this.eastAsian = eastAsianLanguage(textOfTree(blocks)) ?? this.eastAsian
    this.take(parts.comments, blocks, item.title)
    const out: string[] = index === 1 && this.file.goesOn ? [] : ['pagebreak(weak: true)']
    for (const chapter of item.chapters ?? []) {
      out.push(this.plainHeading(chapter.text, chapter.level))
      if (chapter.about !== null) out.push(this.paragraph(chapter.about, () => [this.words(chapter.about!)]))
    }
    if (item.group !== null) out.push(this.plainHeading(item.group, shift))
    out.push(`anchor(${str(`d${index}`)})`)
    const titled = hasTitle(blocks)
    if (!titled && !this.file.withoutTitle) out.push(this.plainHeading(item.title, 1 + shift))
    this.anchors = new Map(headingAnchors(blocks).map((anchor, i) => [anchor, `h${this.headings + 1 + i}`]))
    this.shift = shift
    const rest = blocks.slice(titled ? 1 : 0)
    if (titled) out.push(this.block(blocks[0]!, TOP))
    if (item.line !== null) out.push(this.paragraph(item.line, () => [`small(${this.words(item.line!)})`]))
    // a document without any block still takes the comments on it
    if (blocks.length === 0 && this.comments.length > 0) out.push(this.aside(this.comments.map((c) => c.n)))
    out.push(...rest.map((b) => this.block(b, TOP)))
    return out.join('\n')
  }

  private shift = 0

  /** A heading the file adds. */
  private plainHeading(text: string, level: number): string {
    return this.heading(level, text, () => [this.words(text)])
  }

  private heading(level: number, text: string, parts: () => readonly string[]): string {
    const name = str(`h${++this.headings}`)
    if (!text.trim()) return block([`anchor(${name})`, ...parts()])
    this.level = Math.min(level, this.level + 1, DEEPEST)
    return this.directed(text, () => `hd(${this.level}, ${level}, ${name}, ${block(parts())})`)
  }

  // ── Comments ───────────────────────────────────────────────────────────────

  /** Numbers the document's comments; one on text the file does not have stands on the first block. */
  private take(comments: readonly DocFileComment[], blocks: readonly TreeBlock[], title: string): void {
    const places = placesOf(blocks)
    const there = new Set(places)
    const texts = comments.length > 0 ? textsByPlace(blocks) : new Map<number, PlaceText>()
    this.comments = comments.map((comment) => {
      const n = this.listed.length + 1
      const found = comment.place !== null && there.has(comment.place)
      const place = found ? comment.place! : (places[0] ?? 0)
      const endPlace = found && comment.endPlace !== undefined && comment.endPlace > place && there.has(comment.endPlace) ? comment.endPlace : place
      const onWords = found && comment.from !== null && comment.to !== null && (endPlace !== place || comment.to > comment.from)
      const text = texts.get(place) ?? []
      const about = !found ? title : onWords ? wordsOf(text, comment.from!, endPlace === place ? comment.to! : undefined) : wordsOf(text)
      this.listed.push({ n, about: shortened(about), entries: comment.entries })
      return { n, place, endPlace, from: onWords ? comment.from : null, to: onWords ? comment.to : null }
    })
  }

  /** The numbers of comments on a block that is no line of text. */
  private aside = (numbers: readonly number[]) => (numbers.length === 0 ? '' : `par(${block(numbers.map((n) => `note(${n})`))})`)
  private notesAt = (place: number) => this.comments.filter((c) => c.endPlace === place).map((c) => c.n)
  private withNotes = (place: number, content: string) => block([content, this.aside(this.notesAt(place))].filter(Boolean))

  // ── Text ───────────────────────────────────────────────────────────────────

  /** The language of the text around: the file's own, or that of a paragraph from right to left. */
  private tag: string

  private tagOf(script: Script, text: string): string {
    if (script === 'right_to_left') return /\p{Script=Hebrew}/u.test(text) ? 'he' : 'ar'
    if (script === 'east_asian') return this.eastAsian
    const own = this.file.language.split('-')[0]!
    return ['ar', 'he', 'ja', 'ko', 'zh'].includes(own) ? 'en' : own
  }

  /** A word longer than its line may be broken past it: an address, a key, a word of thirty letters in a narrow column. */
  private breakable(text: string, widthOf: (char: string) => number = (char) => (/[MW@%]/.test(char) ? 0.98 : /\p{Lu}/u.test(char) ? 0.75 : 0.62) * this.room.size): string {
    // letters of scripts that are written without spaces, or joined, are left to the typesetter
    return text.replace(/[^\s\p{Lo}]{4,}/gu, (word) => {
      let out = ''
      let width = 0
      for (const char of word) {
        width += widthOf(char)
        if (width > this.room.width && out) {
          out += '\u200b'
          width = widthOf(char)
        }
        out += char
      }
      return out
    })
  }

  /** Plain text, each script in its language; signs and spaces at the end of a run stay with the text around it. */
  private words(text: string): string {
    return block(
      scriptRuns(text).flatMap((run) => {
        const tag = this.tagOf(run.script, run.text)
        const words = this.breakable(run.text)
        if (tag === this.tag) return [str(words)]
        const [, before, inside, after] = /^([^\p{L}\p{N}]*)([\s\S]*[\p{L}\p{M}\p{N}]|)([^\p{L}\p{M}\p{N}]*)$/u.exec(words)!
        return [...(before ? [str(before)] : []), ...(inside ? [`text(lang: ${str(tag)}, region: none, ${tag === 'zh' ? 'font: chinese, ' : tag === 'ja' ? 'font: japanese, ' : ''}${run.script === 'right_to_left' ? 'kerning: false, ' : ''}${str(inside!)})`] : []), ...(after ? [str(after)] : [])]
      }),
    )
  }

  /** What `write` writes, from right to left when `text` begins in such a script. */
  private directed(text: string, write: () => string): string {
    if (!isRightToLeft(text)) return write()
    const outer = this.tag
    this.tag = this.tagOf('right_to_left', text)
    try {
      return `to-left(${str(this.tag)}, ${write()})`
    } finally {
      this.tag = outer
    }
  }

  private paragraph(text: string, parts: () => readonly string[]): string {
    return this.directed(text, () => `par(${block(parts())})`)
  }

  private changed(change: TreeChange | undefined, content: string): string {
    if (!change || !this.parts.changes) return content
    const author = this.parts.changes[change.id]?.author
    if (author) this.authors.add(author)
    return `${change.kind === 'insert' ? 'added' : 'gone'}(${content})`
  }

  /** The text of the block at `place`, with its comments. */
  private placed(place: number | null, inline: readonly TreeInline[], change: TreeChange | undefined, bold = false): string[] {
    const comments = place === null ? [] : this.comments.filter((c) => c.place === place || c.endPlace === place)
    const ranges = comments.map((c) => ({ n: c.n, ends: c.endPlace === place, from: c.place === place ? (c.from ?? 0) : 0, to: c.endPlace === place ? (c.to ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY, words: c.from !== null }))
    const waiting = ranges.filter((r) => r.ends)
    const out: string[] = []
    const end = (until: number) => {
      for (const r of [...waiting]) {
        if (r.to > until) continue
        out.push(`note(${r.n})`)
        waiting.splice(waiting.indexOf(r), 1)
      }
    }
    for (const { at, item } of cutInline(inline, ranges.flatMap((r) => [r.from, r.to]))) {
      end(at)
      const content = this.inline(item, change ?? item.change, bold)
      out.push(ranges.some((r) => r.words && r.from <= at && at < r.to) ? `noted(${content})` : content)
    }
    end(Number.POSITIVE_INFINITY)
    return out.length > 0 ? out : ['""']
  }

  private code(text: string): string {
    return `code(${str(this.breakable(text, () => INLINE_CODE_CHARACTER * this.room.size))})`
  }

  /** Text whose references to code (`#[[file:src/a.ts]]`) are the names of the files: how the editor writes a link is nothing to read on paper. */
  private wordsAndFiles(text: string): string {
    if (!text.includes('#[[')) return this.words(text)
    const parts: string[] = []
    let at = 0
    for (const found of text.matchAll(CODE_REFERENCE_PATTERN)) {
      if (found.index > at) parts.push(this.words(text.slice(at, found.index)))
      // acme/api//src/a.ts names the repository; read out, one slash is enough
      parts.push(this.code(found[2]!.trim().replace(/(?<=[^/])\/\/(?=[^/])/, '/')))
      at = found.index + found[0].length
    }
    if (at < text.length) parts.push(this.words(text.slice(at)))
    return block(parts)
  }

  private inline(item: TreeInline, change: TreeChange | undefined, bold: boolean): string {
    if (item.type === 'break') return 'linebreak()'
    let content = item.type === 'picture' ? this.picture(item) : item.code ? this.code(item.text) : this.wordsAndFiles(item.text)
    if (item.type === 'text') {
      if (item.bold || bold) content = `strong(${content})`
      if (item.italic) content = `emph(${content})`
      if (item.strike) content = `strike(${content})`
      if (item.highlight) content = `marked(${content})`
    }
    content = this.changed(change, content)
    const to = item.href === undefined ? null : linkTarget(item.href, this.parts.links)
    if (to === null) return content
    if ('address' in to) return `out(${str(to.address)}, ${content})`
    const index = 'document' in to ? this.file.documents.get(to.document) : undefined
    const name = 'anchor' in to ? this.anchors.get(to.anchor) : index === undefined ? undefined : `d${index}`
    return name ? `to(${str(name)}, ${content})` : content
  }

  /** A picture as large as it was, and never larger than the page. */
  private drawing(picture: Pick<Picture, 'bytes' | 'extension' | 'width' | 'height'>, alt: string): string {
    const room = roomOf(this.file.page)
    const width = picture.width * PIXEL
    const scale = Math.min(1, room.width / width, room.height / (picture.height * PIXEL), this.room.width / width)
    return `pic(${str(this.file.picture(picture.bytes, picture.extension))}, ${pt(Math.max(1, width * scale * 20))}, ${str(alt)})`
  }

  private picture(item: Extract<TreeInline, { type: 'picture' }>): string {
    const { words } = this.file
    const picture = this.parts.pictures.get(item.src)
    const name = item.alt || item.title || words.picture
    return picture ? this.drawing(picture, name) : `emph(${this.words(words.pictureMissing.replaceAll('{{name}}', name))})`
  }

  // ── Blocks ─────────────────────────────────────────────────────────────────

  private block(b: TreeBlock, frame: Frame): string {
    const change = frame.change ?? b.change
    const at: Frame = { ...frame, change }
    this.room = { width: (textWidthOf(this.file.page) - at.indent) / 20, size: TEXT_SIZE }
    switch (b.type) {
      case 'heading': {
        // a comment's number would stand in the contents too: it goes under the heading
        const notes = this.notesAt(b.place)
        const text = inlineText(b.inline) || (b.inline.some((i) => i.type === 'picture') ? '-' : '')
        return block([this.heading(b.level + this.shift, text, () => this.placed(null, b.inline, change)), this.aside(notes)].filter(Boolean))
      }
      case 'paragraph':
        return this.paragraph(inlineText(b.inline), () => this.placed(b.place, b.inline, change))
      case 'quote':
        return this.directed(textOfTree(b.blocks), () => `quoted(${block(b.blocks.length > 0 ? b.blocks.map((inside) => this.block(inside, { ...at, indent: at.indent + INDENT })) : ['""'])})`)
      case 'list': {
        const inside: Frame = { ...at, indent: at.indent + INDENT }
        return this.directed(textOfTree(b.items[0] ?? []), () => {
          const items = b.items.map((item) => (item.length === 0 ? '[]' : block(item.map((one) => this.block(one, inside)))))
          return b.ordered ? `enum(start: ${b.start}, numbering: ${str(`1${b.delimiter}`)}, ${items.join(', ')})` : `list(${items.join(', ')})`
        })
      }
      case 'tasks':
        return block(b.lines.length > 0 ? b.lines.map((line) => this.taskLine(line, at)) : ['""'])
      case 'rule':
        return this.withNotes(b.place, 'rule()')
      case 'code':
      case 'raw':
        return this.codeBlock(b.place, b.text, change)
      case 'diagram': {
        const drawn = this.parts.diagrams.get(b.text)
        // a diagram that cannot be drawn is shown as its source
        if (!drawn) return this.codeBlock(b.place, b.text, change)
        const alt = `${this.file.words.diagram}: ${b.text.length > 1500 ? `${b.text.slice(0, 1500)}…` : b.text}`
        return this.withNotes(b.place, `par(${this.changed(change, this.drawing({ ...drawn, extension: 'png' }, alt))})`)
      }
      case 'design': {
        if (!b.parsed.ok) return this.codeBlock(b.place, b.text, change)
        const { head, rows } = designRows(b.parsed.block, this.file.words)
        const cell = (text: string) => ({ place: null, align: null, inline: [{ type: 'text' as const, text }] })
        return this.withNotes(b.place, this.table([{ header: true, cells: [cell(head[0]), cell(head[1])] }, ...rows.map(([name, value]) => ({ header: false, cells: [cell(name), cell(value)] }))], at))
      }
      case 'embed': {
        const word = this.parts.videos.has(b.href) ? this.file.words.video : this.file.words.prototype
        // the editor's own label begins with the word already
        const label = b.label.toLowerCase().startsWith(word.toLowerCase()) ? b.label : `${word}: ${b.label}`
        return this.withNotes(b.place, this.paragraph(b.label, () => [this.changed(change, `emph(${this.words(label)})`)]))
      }
      case 'table':
        return this.table(b.rows, at)
    }
  }

  private codeBlock(place: number, text: string, change: TreeChange | undefined): string {
    return this.withNotes(place, this.changed(change, `codeblock(${str(this.breakable(text.replaceAll('\t', '  '), () => CODE_CHARACTER))})`))
  }

  private taskLine(line: Extract<TreeBlock, { type: 'tasks' }>['lines'][number], frame: Frame): string {
    const indent = frame.indent + line.depth * INDENT
    if (line.type === 'code') return `pad(left: ${pt(line.depth * INDENT)}, ${block([this.block(line.block, { ...frame, indent })])})`
    const left = pt(line.depth * INDENT)
    this.room = { width: (textWidthOf(this.file.page) - indent - INDENT) / 20, size: TEXT_SIZE }
    if (line.type === 'meta') return `pad(left: ${left}, par(${block(this.placed(line.place, [{ type: 'text', text: `${line.key}: ${line.value}`, italic: true }], frame.change))}))`
    const text = inlineText(line.inline)
    const parts = () => this.placed(line.place, line.inline, frame.change)
    if (line.type === 'line') return this.directed(text, () => (line.mark !== null ? `task(${left}, ${str(line.mark)}, ${block(parts())}${line.mark.length > 3 ? `, width: ${line.mark.length * 6}pt` : ''})` : `pad(left: ${left}, par(${block(parts())}))`))
    const { words } = this.file
    const after = [{ open: '', queued: words.taskQueued, doing: words.taskDoing, done: '' }[line.state], line.optional ? words.taskOptional : ''].filter(Boolean)
    return this.directed(text, () => `task(${left}, ${line.state === 'done' ? '"☒"' : '"☐"'}, ${block([...(line.id ? [`strong(${str(`${line.id} `)})`] : []), ...parts(), ...(after.length > 0 ? [str(` (${after.join(', ')})`)] : [])])})`)
  }

  private table(rows: readonly { header: boolean; cells: readonly { place: number | null; align: 'left' | 'center' | 'right' | null; inline: readonly TreeInline[] }[] }[], frame: Frame): string {
    const texts = rows.map((r) => r.cells.map((cell) => inlineText(cell.inline)))
    const { widths, halfPoints, sheet } = tableLayout(texts, this.file.page, frame.indent, WIDEST_PAGE.pdf)
    const size = (halfPoints ?? 20) / 2
    const cells = (row: (typeof rows)[number]) =>
      widths.map((width, c) => {
        const cell = row.cells[c]
        if (!cell) return '[]'
        this.room = { width: (width - CELL_PADDING) / 20, size }
        const content = this.directed(inlineText(cell.inline), () => block(this.placed(cell.place, cell.inline, frame.change, row.header)))
        return cell.align && cell.align !== 'left' ? `table.cell(align: ${cell.align === 'center' ? 'center' : 'end'}, ${content})` : content
      })
    const headers = rows.findIndex((r) => !r.header)
    const above = rows.slice(0, headers < 0 ? rows.length : headers)
    // the head is there again on each page, for the eye alone: a link or a comment's number would be there for nobody
    const repeat = !above.some((r) => r.cells.some((cell) => cell.inline.some((i) => 'href' in i && i.href !== undefined) || this.comments.some((c) => cell.place !== null && c.endPlace === cell.place)))
    const write = () => `grid-table((${widths.map((w) => `${pt(w)},`).join(' ')}), ${size}pt, (${above.length}, (${above.flatMap(cells).map((c) => `${c}, `).join('')})), ${repeat}, ${rows.slice(above.length).flatMap(cells).join(', ')})`
    const directed = this.directed(texts[0]?.join(' ') ?? '', write)
    return sheet ? `sheet(${pt(sheet.width)}, ${pt(sheet.height)}, ${directed})` : directed
  }

  // ── What the file adds at its end ──────────────────────────────────────────

  appendix({ title, groups }: DocFileHead['appendices'][number]): string {
    this.begin()
    const row = (cells: readonly string[], header: boolean) => ({ header, cells: cells.map((text) => ({ place: null, align: null, inline: [{ type: 'text' as const, text }] })) })
    return [
      'pagebreak(weak: true)',
      this.plainHeading(title, 1),
      ...groups.flatMap((group) => [
        ...(group.title === null ? [] : [this.plainHeading(group.title, 2)]),
        group.rows.length === 0 ? this.paragraph(group.empty, () => [this.words(group.empty)]) : this.table([row(group.columns, true), ...group.rows.map((r) => row(r, false))], TOP),
      ]),
    ].join('\n')
  }

  /** The comments, by their numbers; and who suggested the changes that are shown. */
  notes(): string {
    this.begin()
    const { words } = this.file
    const out: string[] = []
    if (this.listed.length > 0) out.push('pagebreak(weak: true)', this.plainHeading(words.comments, 1))
    for (const { n, about, entries } of this.listed) {
      out.push(`[#block(sticky: true, above: 14pt, below: 7pt, ${block([`strong(link(label("n${n}"), "[${n}]"))`, '" "', `emph(${this.words(about)})`])})#label("c${n}")]`)
      for (const entry of entries) {
        out.push(`pad(left: 14pt, ${block([`par(${block([`strong(${this.words(held(entry.author))})`, str(` · ${entry.when}`)])})`, ...entry.text.split(/\r?\n/).filter((l) => l.trim()).map((l) => this.paragraph(l, () => [this.words(l)]))])})`)
      }
    }
    return out.join('\n')
  }

  /** The line under the title that says how suggestions are shown, when there are any. */
  get suggestionAuthors(): string[] {
    return [...this.authors]
  }

  private begin(): void {
    this.parts = { comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set() }
    this.comments = []
    this.shift = 0
  }
}

const TOP: Frame = { indent: 0, change: undefined }

/** The first words of what a comment is about. */
function shortened(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 160 ? `${line.slice(0, 160).trimEnd()}…` : line
}

/** The parts of a text; `added` by an open suggestion. */
type PlaceText = readonly { text: string; added: boolean }[]

const plain = (text: string): PlaceText => [{ text, added: false }]
const partsOf = (inline: readonly TreeInline[]): PlaceText => inline.map((i) => ({ text: inlineText([i]), added: i.type === 'text' && i.change?.kind === 'insert' }))

/** The words from `from` to `to`, without what a suggestion would add; only when it is about nothing else, those. */
function wordsOf(parts: PlaceText, from = 0, to = Number.POSITIVE_INFINITY): string {
  let at = 0
  const cut = parts.map(({ text, added }) => {
    const start = at
    at += text.length
    return { text: text.slice(Math.max(0, from - start), Math.max(0, to - start)), added }
  })
  const now = cut.filter((c) => !c.added).map((c) => c.text).join('')
  return now.trim() !== '' ? now : cut.map((c) => c.text).join('')
}

/** The text of each text block, by its place. */
function textsByPlace(blocks: readonly TreeBlock[], into = new Map<number, PlaceText>()): Map<number, PlaceText> {
  for (const b of blocks) {
    if (b.type === 'quote') textsByPlace(b.blocks, into)
    else if (b.type === 'list') for (const item of b.items) textsByPlace(item, into)
    else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) into.set(cell.place, partsOf(cell.inline))
    else if (b.type === 'tasks') {
      for (const line of b.lines) {
        if (line.type === 'code') textsByPlace([line.block], into)
        else into.set(line.place, line.type === 'meta' ? plain(`${line.key}: ${line.value}`) : partsOf(line.inline))
      }
    } else into.set(b.place, 'inline' in b ? partsOf(b.inline) : plain('text' in b ? b.text : 'label' in b ? b.label : ''))
  }
  return into
}
