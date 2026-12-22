/**
 * The body of a Word file (SGN-3), written as WordprocessingML text from the neutral tree. The package around it (styles,
 * lists, header, footer, comments, properties) is `word.ts`. It is written as text, one document after the other, because
 * the `docx` library keeps the whole file as objects (75 MB for 1 MB of text, measured), and a set may hold 50 MB.
 *
 * - Headings have Word's own heading styles, so its navigation and contents find them. A heading's bookmark (`_Toc…`) is
 *   what the contents link to; every text block has a hidden one (`_nx<document>_<place>_<fingerprint>`), by which a
 *   comment in a returned file finds its paragraph (SGN-3.3). Word hides bookmarks that begin with an underscore.
 * - Suggestions are tracked changes with their author and time; comments are Word's own, with their answers.
 * - A table that is too wide for the page gets smaller type, and past that a page of its own, on its side and as wide as
 *   it needs (Word's limit is 22 inches), so its words are not broken.
 * - A picture is as large as it was, and never larger than the page. Its alternative text comes with it.
 */
import { HeadingAnchors, inlineText, isSafeHref, placeFingerprint, type TreeBlock, type TreeChange, type TreeInline, type TreeText } from '@nexgile/spec-editor'
import type { DocFileChanges, DocFileComment, DocFileWords } from './content.ts'
import { designRows } from './design-rows.ts'
import type { Diagram } from './diagrams.ts'
import type { Picture } from './pictures.ts'
import { eastAsianLanguage, isRightToLeft, scriptRuns } from './scripts.ts'
import { LIST_HANGING, LIST_INDENT, LIST_LEVELS, type WordLists } from './word-lists.ts'
import { headingStyle, type StyleKey } from './word-styles.ts'
import { xmlText } from './xml-text.ts'

/** A page in twentieths of a point, with its margins; what a table or a picture has to fit in. */
export interface PageSetup {
  width: number
  height: number
  margins: { top: number; right: number; bottom: number; left: number; header: number; footer: number; gutter: number }
}

export const A4: PageSetup = { width: 11906, height: 16838, margins: { top: 1440, right: 1247, bottom: 1304, left: 1247, header: 680, footer: 567, gutter: 0 } }
/** Word's widest page: 22 inches. */
const MAX_PAGE = 31_680
/** English Metric Units: 635 in a twentieth of a point, 9,525 in a pixel at 96 to the inch. */
const EMU_PER_TWIP = 635
const EMU_PER_PIXEL = 9525

export interface WordDocumentInput {
  /** Its number in the file, from 1. */
  index: number
  id: string
  /** How many levels its headings move down. */
  shift: number
  blocks: readonly TreeBlock[]
  comments: readonly DocFileComment[]
  changes: DocFileChanges | null
  pictures: ReadonlyMap<string, Picture>
  diagrams: ReadonlyMap<string, Diagram>
  links: Readonly<Record<string, string>>
  /** Which of its embeds are videos, by address; the others are prototypes. */
  videos: ReadonlySet<string>
}

export interface WordBodyParts {
  ids: Record<StyleKey, string>
  page: PageSetup
  words: DocFileWords
  lists: WordLists
  /** The id of a relationship to an address outside the file. */
  link: (href: string) => string
  /** The id of a relationship to a picture put into the file. */
  picture: (picture: Pick<Picture, 'bytes' | 'extension'>) => string
}

/** A comment as `word.ts` writes it into the package. */
export interface WordComment {
  id: number
  parent: number | null
  author: string
  at: string
  text: string
}

/** Where a paragraph stands: in a quote, in a list, how far in. */
interface Frame {
  indent: number
  quote: boolean
  /** The level of the list it is in, -1 outside. */
  level: number
  change: TreeChange | undefined
}
const TOP: Frame = { indent: 0, quote: false, level: -1, change: undefined }

const EAST_ASIAN_FONTS = { ja: 'Yu Gothic', ko: 'Malgun Gothic', zh: 'Microsoft YaHei' } as const
const EAST_ASIAN_TAGS = { ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN' } as const

/** What a table's column needs at least, in characters: a word longer than this is broken rather than given more room. */
const LONGEST_WORD = 24
/** The width of a character at the type size of a table (10 pt), in twentieths of a point. */
const CHARACTER = 112
const CELL_PADDING = 220
const TABLE_SIZES = [
  { halfPoints: null, scale: 1 },
  { halfPoints: 17, scale: 0.85 },
  { halfPoints: 15, scale: 0.75 },
] as const

export function bookmarkOfPlace(document: number, place: number, text: string): string {
  return `_nx${document}_${place}_${placeFingerprint(text)}`
}

/** The bookmark of a document's first text, which links between the documents of a file lead to. */
const documentBookmark = (index: number) => `_nxd${index}`

export class WordBody {
  private bookmarks = 0
  private changes = 0
  private drawings = 0
  private headings = 0
  private readonly comments: WordComment[] = []
  private document!: WordDocumentInput
  private eastAsian: 'ja' | 'ko' | 'zh' = 'ja'
  /** The comments of the current document by the place they begin and end at. */
  private opening = new Map<number, OpenComment[]>()
  private closing = new Map<number, OpenComment[]>()
  /** The current document's headings by the anchor a link names them with. */
  private anchors = new Map<string, string>()
  private indexOfDocument = new Map<string, number>()

  constructor(private readonly parts: WordBodyParts) {}

  get allComments(): readonly WordComment[] {
    return this.comments
  }

  /** The documents of the file by id, so a link from one to another stays inside it. */
  knowDocuments(ids: readonly string[]): void {
    this.indexOfDocument = new Map(ids.map((id, i) => [id, i + 1]))
  }

  /** The name of the bookmark the contents link to, for the `n`th heading of the file. */
  static headingBookmark = (n: number) => `_Toc${String(900_000_000 + n)}`

  /** A paragraph of the file itself (the title, a heading of a group): `inline` is plain text. */
  plain(text: string, style: StyleKey, opts: { pageBreakBefore?: boolean; bookmark?: string } = {}): string {
    const heading = /^heading\d$/.test(style)
    const marks = [...(heading ? [WordBody.headingBookmark(++this.headings)] : []), ...(opts.bookmark ? [opts.bookmark] : [])]
    return this.paragraph(this.properties({ style, rightToLeft: isRightToLeft(text), pageBreakBefore: opts.pageBreakBefore ?? false }), this.bookmarked(marks, this.textRuns({ type: 'text', text })))
  }

  /** One document's blocks. `title` is a heading of its own when its text has none; `line` stands under the title. */
  write(document: WordDocumentInput, opts: { title: string | null; line: string | null; pageBreakBefore: boolean }): string {
    this.document = document
    this.eastAsian = eastAsianLanguage(textOf(document.blocks)) ?? 'ja'
    this.placeComments(document.comments, placesOf(document.blocks))
    this.findAnchors(document.blocks, opts.title)
    let out = ''
    let pageBreak = opts.pageBreakBefore
    if (opts.title !== null) {
      out += this.plain(opts.title, headingStyle(1 + document.shift), { pageBreakBefore: pageBreak, bookmark: documentBookmark(document.index) })
      pageBreak = false
    } else if (document.blocks.length > 0) this.firstMark = documentBookmark(document.index)
    this.breakBefore = pageBreak
    const line = opts.line === null ? '' : this.plain(opts.line, 'note')
    const own = opts.title === null && line ? 1 : 0
    out += this.blocks(document.blocks.slice(0, own), TOP) + line + this.blocks(document.blocks.slice(own), TOP)
    this.firstMark = null
    this.breakBefore = false
    return out
  }

  private firstMark: string | null = null
  private breakBefore = false

  // ── Comments ───────────────────────────────────────────────────────────────

  /** A comment on text the file does not have (settings, a text that is only suggested) stands on the document's first block. */
  private placeComments(comments: readonly DocFileComment[], places: readonly number[]): void {
    const there = new Set(places)
    this.opening = new Map()
    this.closing = new Map()
    for (const comment of comments) {
      const ids = comment.entries.map((entry, i) => {
        const id = this.comments.length
        this.comments.push({ id, parent: i === 0 ? null : id - i, author: entry.author, at: entry.at, text: entry.text })
        return id
      })
      const found = comment.place !== null && there.has(comment.place)
      const place = found ? comment.place! : (places[0] ?? 0)
      const last = found && comment.endPlace !== undefined && comment.endPlace > place && there.has(comment.endPlace) ? comment.endPlace : place
      const words = found && comment.from !== null && comment.to !== null && (last !== place || comment.to > comment.from)
      const open: OpenComment = { ids, from: words ? comment.from : null, to: words ? comment.to : null }
      this.opening.set(place, [...(this.opening.get(place) ?? []), open])
      this.closing.set(last, [...(this.closing.get(last) ?? []), open])
    }
  }

  private commentStart = (c: OpenComment) => c.ids.map((id) => `<w:commentRangeStart w:id="${id}"/>`).join('')
  private commentEnd = (c: OpenComment) =>
    c.ids.map((id) => `<w:commentRangeEnd w:id="${id}"/><w:r><w:rPr><w:rStyle w:val="${this.style('commentMark')}"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`).join('')

  // ── Paragraphs ─────────────────────────────────────────────────────────────

  private style = (key: StyleKey) => xmlText(this.parts.ids[key])

  /** `w:pPr`, its parts in the order the schema fixes. */
  private properties(p: {
    style: StyleKey
    list?: { level: number; id: number } | null
    pageBreakBefore?: boolean
    keepNext?: boolean
    rule?: boolean
    rightToLeft?: boolean
    indent?: { left: number; hanging?: number } | null
    align?: 'left' | 'center' | 'right' | null
    change?: TreeChange | undefined
    section?: string
  }): string {
    const mark = p.change ? this.changeMark(p.change) : ''
    return (
      `<w:pPr><w:pStyle w:val="${this.style(p.style)}"/>` +
      (p.keepNext ? '<w:keepNext/>' : '') +
      (p.pageBreakBefore ? '<w:pageBreakBefore/>' : '') +
      (p.list ? `<w:numPr><w:ilvl w:val="${p.list.level}"/><w:numId w:val="${p.list.id}"/></w:numPr>` : '') +
      (p.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="9CA3AF"/></w:pBdr>' : '') +
      (p.rightToLeft ? '<w:bidi/>' : '') +
      (p.indent ? `<w:ind w:left="${p.indent.left}"${p.indent.hanging === undefined ? '' : ` w:hanging="${p.indent.hanging}"`}/>` : '') +
      // Word reads left and right as the start and the end of the line
      (p.align && p.align !== 'left' ? `<w:jc w:val="${p.align === 'center' ? 'center' : p.rightToLeft ? 'left' : 'right'}"/>` : '') +
      (mark ? `<w:rPr>${mark}</w:rPr>` : '') +
      (p.section ?? '') +
      '</w:pPr>'
    )
  }

  private paragraph(properties: string, content: string): string {
    return `<w:p>${properties}${content}</w:p>`
  }

  private bookmarked(names: readonly string[], content: string): string {
    let before = ''
    let after = ''
    for (const name of names) {
      const id = this.bookmarks++
      before += `<w:bookmarkStart w:id="${id}" w:name="${name}"/>`
      after = `<w:bookmarkEnd w:id="${id}"/>${after}`
    }
    return before + content + after
  }

  /** The hidden bookmark of a text block, and the document's own one on its first. */
  private marksOf(place: number, text: string): string[] {
    const names = [bookmarkOfPlace(this.document.index, place, text)]
    if (this.firstMark) names.unshift(this.firstMark)
    this.firstMark = null
    return names
  }

  /** The content of a text block at `place`: its runs with the comments on them, inside its bookmarks. */
  private placed(place: number, inline: readonly TreeInline[], opts: { change?: TreeChange | undefined; before?: string; marks?: string[]; bold?: boolean } = {}): string {
    const opening = this.opening.get(place) ?? []
    const closing = this.closing.get(place) ?? []
    let content = opts.before ?? ''
    // where something begins or ends inside the text, as the editor counts: a character is 1, and so is a picture
    const starts = opening.map((c) => ({ at: c.from ?? 0, xml: this.commentStart(c) }))
    const ends = closing.map((c) => ({ at: c.to ?? Number.POSITIVE_INFINITY, xml: this.commentEnd(c) }))
    const points = [...starts, ...ends].map((p) => p.at)
    let at = 0
    const take = (list: { at: number; xml: string }[], until: number) => {
      for (const item of list) {
        if (item.at > until || !item.xml) continue
        content += item.xml
        item.xml = ''
      }
    }
    for (const item of inline) {
      const length = item.type === 'text' ? item.text.length : 1
      const cuts = item.type === 'text' ? [...new Set(points.filter((p) => p > at && p < at + length).map((p) => p - at))].sort((a, b) => a - b) : []
      let from = 0
      for (const to of [...cuts, length]) {
        take(ends, at + from)
        take(starts, at + from)
        const change = opts.change ?? item.change
        const piece: TreeInline = item.type === 'text' ? { ...item, text: item.text.slice(from, to), ...(opts.bold ? { bold: true as const } : {}) } : item
        content += this.inline(piece, change)
        from = to
      }
      at += length
    }
    take(starts, Number.POSITIVE_INFINITY)
    take(ends, Number.POSITIVE_INFINITY)
    return this.bookmarked([...(opts.marks ?? []), ...this.marksOf(place, inlineText(inline.filter((i) => i.change?.kind !== 'insert')))], content)
  }

  // ── Runs ───────────────────────────────────────────────────────────────────

  private changeMark(change: TreeChange): string {
    const by = this.document.changes?.[change.id]
    return `<w:${change.kind === 'insert' ? 'ins' : 'del'} w:id="${this.changes++}" w:author="${xmlText(by?.author ?? '')}"${by ? ` w:date="${wordTime(by.at)}"` : ''}/>`
  }

  private changed(change: TreeChange | undefined, runs: string): string {
    if (!change || !runs) return runs
    return `${this.changeMark(change).replace('/>', '>')}${runs}</w:${change.kind === 'insert' ? 'ins' : 'del'}>`
  }

  private runProperties(text: Omit<TreeText, 'type' | 'text'>, script: 'latin' | 'east_asian' | 'right_to_left', opts: { link?: boolean; size?: number | null; symbol?: boolean } = {}): string {
    const out =
      (text.code ? `<w:rStyle w:val="${this.style('codeText')}"/>` : opts.link ? `<w:rStyle w:val="${this.style('link')}"/>` : '') +
      (opts.symbol ? '<w:rFonts w:ascii="MS Gothic" w:hAnsi="MS Gothic" w:eastAsia="MS Gothic"/>' : '') +
      (script === 'east_asian' ? `<w:rFonts w:eastAsia="${EAST_ASIAN_FONTS[this.eastAsian]}" w:hint="eastAsia"/>` : '') +
      (text.bold ? '<w:b/><w:bCs/>' : '') +
      (text.italic ? '<w:i/><w:iCs/>' : '') +
      (text.strike ? '<w:strike/>' : '') +
      (opts.size ? `<w:sz w:val="${opts.size}"/><w:szCs w:val="${opts.size}"/>` : '') +
      (text.highlight ? '<w:highlight w:val="yellow"/>' : '') +
      (script === 'right_to_left' ? '<w:rtl/>' : '') +
      (script === 'east_asian' ? `<w:lang w:eastAsia="${EAST_ASIAN_TAGS[this.eastAsian]}"/>` : '')
    return out ? `<w:rPr>${out}</w:rPr>` : ''
  }

  /** The type size of the table that is being written (half points), when it is smaller than the style's. */
  private size: number | null = null

  private textRuns(text: TreeText, opts: { link?: boolean; deleted?: boolean; symbol?: boolean } = {}): string {
    const tag = opts.deleted ? 'delText' : 't'
    return scriptRuns(text.text)
      .map((run) => {
        const parts = run.text.split(/(\t|\r?\n)/).map((part) => (part === '\t' ? '<w:tab/>' : /^\r?\n$/.test(part) ? '<w:br/>' : part ? `<w:${tag} xml:space="preserve">${xmlText(part)}</w:${tag}>` : ''))
        return `<w:r>${this.runProperties(text, run.script, { ...opts, size: this.size })}${parts.join('')}</w:r>`
      })
      .join('')
  }

  private inline(item: TreeInline, change: TreeChange | undefined): string {
    if (item.type === 'break') return this.changed(change, '<w:r><w:br/></w:r>')
    const target = item.href === undefined ? null : this.target(item.href)
    const deleted = change?.kind === 'delete'
    const runs = this.changed(change, item.type === 'text' ? this.textRuns(item, { link: target !== null, deleted }) : this.pictureRun(item, deleted))
    return target === null ? runs : `<w:hyperlink ${target} w:history="1">${runs}</w:hyperlink>`
  }

  /** Where a link leads: a place in the file, an address, or nowhere (its text stays). */
  private target(href: string): string | null {
    if (href.startsWith('#')) {
      const mark = this.anchors.get(decoded(href.slice(1)).toLowerCase())
      return mark ? `w:anchor="${mark}"` : null
    }
    const known = Object.hasOwn(this.document.links, href) ? this.document.links[href]! : href
    if (known.startsWith('document:')) {
      const index = this.indexOfDocument.get(known.slice('document:'.length))
      return index === undefined ? null : `w:anchor="${documentBookmark(index)}"`
    }
    return /^(?:https?|mailto):/i.test(known) && isSafeHref(known) ? `r:id="${this.parts.link(known)}"` : null
  }

  private findAnchors(blocks: readonly TreeBlock[], title: string | null): void {
    this.anchors = new Map()
    const slugs = new HeadingAnchors()
    // the headings are numbered as `write` numbers them: the added title first
    let n = this.headings + (title === null ? 0 : 1)
    const visit = (list: readonly TreeBlock[]): void => {
      for (const b of list) {
        if (b.type === 'heading') this.anchors.set(slugs.next(inlineText(b.inline)), WordBody.headingBookmark(++n))
        else if (b.type === 'quote') visit(b.blocks)
        else if (b.type === 'list') b.items.forEach(visit)
      }
    }
    visit(blocks)
  }

  // ── Pictures ───────────────────────────────────────────────────────────────

  /** What a picture has to fit in, in pixels: the text's width, and most of its height so its paragraph fits too. */
  private room(indent: number): { width: number; height: number } {
    const { page } = this.parts
    const width = page.width - page.margins.left - page.margins.right - page.margins.gutter - indent
    const height = (page.height - page.margins.top - page.margins.bottom) * 0.85
    return { width: (width * EMU_PER_TWIP) / EMU_PER_PIXEL, height: (height * EMU_PER_TWIP) / EMU_PER_PIXEL }
  }

  private drawing(picture: Pick<Picture, 'bytes' | 'extension' | 'width' | 'height'>, alt: string, title: string | null, indent: number, width = Number.POSITIVE_INFINITY): string {
    const room = this.room(indent)
    const scale = Math.min(1, room.width / picture.width, room.height / picture.height, width / picture.width)
    const [cx, cy] = [picture.width, picture.height].map((px) => Math.max(1, Math.round(px * scale * EMU_PER_PIXEL)))
    const id = ++this.drawings
    const named = `id="${id}" name="${xmlText(`${this.parts.words.picture} ${id}`)}" descr="${xmlText(alt)}"${title ? ` title="${xmlText(title)}"` : ''}`
    return (
      `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr ${named}/>` +
      '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${xmlText(`${this.parts.words.picture} ${id}`)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${this.parts.picture(picture)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
    )
  }

  private pictureIndent = 0
  /** The widest a picture may be in a table's cell, in pixels. */
  private pictureWidth = Number.POSITIVE_INFINITY

  private pictureRun(item: Extract<TreeInline, { type: 'picture' }>, deleted: boolean): string {
    const picture = this.document.pictures.get(item.src)
    if (picture) return `<w:r>${this.drawing(picture, item.alt || item.title || this.parts.words.picture, item.title, this.pictureIndent, this.pictureWidth)}</w:r>`
    return this.textRuns({ type: 'text', text: this.parts.words.pictureMissing.replaceAll('{{name}}', item.alt || item.title || this.parts.words.picture), italic: true }, { deleted })
  }

  // ── Blocks ─────────────────────────────────────────────────────────────────

  private blocks(blocks: readonly TreeBlock[], frame: Frame): string {
    let out = ''
    for (const b of blocks) {
      const before = this.lastBlock
      this.beforeTable = before
      this.lastBlock = null
      const xml = this.block(b, frame)
      // Word draws one box around paragraphs in boxes that follow each other
      out += (before === 'box' && (this.lastBlock as LastBlock) === 'box' ? SPACER : '') + xml
    }
    return out
  }

  /** What was written last, where the next block has to know: a boxed paragraph, or a table on a page of its own. */
  private lastBlock: LastBlock = null
  private beforeTable: LastBlock = null

  private framed(frame: Frame): { style: StyleKey; indent: { left: number } | null } {
    return { style: frame.quote ? 'quote' : 'normal', indent: frame.indent > 0 ? { left: frame.indent } : null }
  }

  private pageBreak(): { pageBreakBefore?: boolean } {
    if (!this.breakBefore) return {}
    this.breakBefore = false
    return { pageBreakBefore: true }
  }

  private block(b: TreeBlock, frame: Frame, list: { level: number; id: number } | null = null): string {
    const change = frame.change ?? b.change
    const at: Frame = change === frame.change ? frame : { ...frame, change }
    const { style, indent } = this.framed(at)
    this.pictureIndent = at.indent
    const text = (inline: readonly TreeInline[]) => isRightToLeft(inlineText(inline))
    switch (b.type) {
      case 'heading': {
        const mark = WordBody.headingBookmark(++this.headings)
        const p = this.properties({ style: headingStyle(b.level + this.document.shift), list, indent: list ? null : indent, rightToLeft: text(b.inline), change, ...this.pageBreak() })
        return this.paragraph(p, this.placed(b.place, b.inline, { change, marks: [mark] }))
      }
      case 'paragraph': {
        const p = this.properties({ style: list && !at.quote ? 'list' : style, list, indent: this.listIndent(list, at, indent), rightToLeft: text(b.inline), change, ...this.pageBreak() })
        return this.paragraph(p, this.placed(b.place, b.inline, { change }))
      }
      case 'quote':
        return this.blocks(b.blocks, { ...at, quote: true, indent: at.indent + 360 })
      case 'list': {
        const level = Math.min(at.level + 1, LIST_LEVELS - 1)
        const id = b.ordered ? this.parts.lists.numberedList(level, b.start, b.delimiter) : this.parts.lists.bulletList()
        const inside: Frame = { ...at, level, indent: at.indent + LIST_INDENT }
        return b.items.map((item) => (item.length === 0 ? this.paragraph(this.properties({ style: 'list', list: { level, id }, indent: { left: inside.indent, hanging: LIST_HANGING }, change }), '') : item.map((block, i) => this.block(block, inside, i === 0 ? { level, id } : null)).join(''))).join('')
      }
      case 'tasks':
        return b.lines.map((line) => this.taskLine(line, at)).join('')
      case 'rule':
        return this.paragraph(this.properties({ style: 'normal', rule: true, indent, change, ...this.pageBreak() }), this.bookmarked(this.marksOf(b.place, ''), ''))
      case 'code':
      case 'raw':
        return this.codeBlock(b.place, b.text, at)
      case 'diagram':
        return this.diagram(b.place, b.text, at)
      case 'design':
        return this.design(b, at)
      case 'embed': {
        const word = this.document.videos.has(b.href) ? this.parts.words.video : this.parts.words.prototype
        const label: TreeInline = { type: 'text', text: b.label, italic: true }
        // the editor's own label begins with the word already
        const named = b.label.toLowerCase().startsWith(word.toLowerCase())
        return this.paragraph(this.properties({ style: 'note', indent, rightToLeft: isRightToLeft(b.label), change, ...this.pageBreak() }), this.placed(b.place, [label], { change, before: named ? '' : this.changed(change, this.textRuns({ type: 'text', text: `${word}: `, italic: true }, { deleted: change?.kind === 'delete' })) }))
      }
      case 'table':
        return this.tableOf(b.rows, at)
    }
  }

  /** An item's own paragraph is indented as its list says, and by more where the list stands in a quote or a task. */
  private listIndent(list: { level: number; id: number } | null, frame: Frame, indent: { left: number } | null): { left: number; hanging?: number } | null {
    if (!list) return indent
    return frame.indent === LIST_INDENT * (list.level + 1) ? null : { left: frame.indent, hanging: LIST_HANGING }
  }

  private codeBlock(place: number, text: string, frame: Frame): string {
    const p = this.properties({ style: 'code', indent: frame.indent > 0 ? { left: frame.indent } : null, change: frame.change, ...this.pageBreak() })
    this.lastBlock = 'box'
    return this.paragraph(p, this.placed(place, [{ type: 'text', text }], { change: frame.change }))
  }

  private diagram(place: number, text: string, frame: Frame): string {
    const drawn = this.document.diagrams.get(text)
    // a diagram that cannot be drawn is shown as its source
    if (!drawn) return this.codeBlock(place, text, frame)
    const alt = `${this.parts.words.diagram}: ${text.length > 1500 ? `${text.slice(0, 1500)}…` : text}`
    const p = this.properties({ style: 'normal', indent: frame.indent > 0 ? { left: frame.indent } : null, change: frame.change, ...this.pageBreak() })
    const comments = { start: (this.opening.get(place) ?? []).map(this.commentStart).join(''), end: (this.closing.get(place) ?? []).map(this.commentEnd).join('') }
    const run = this.changed(frame.change, `<w:r>${this.drawing({ ...drawn, extension: 'png' }, alt, null, frame.indent)}</w:r>`)
    return this.paragraph(p, this.bookmarked(this.marksOf(place, text), comments.start + run + comments.end))
  }

  /** A component, a model or an integration as a table; one that cannot be read is shown as it is written. */
  private design(b: Extract<TreeBlock, { type: 'design' }>, frame: Frame): string {
    if (!b.parsed.ok) return this.codeBlock(b.place, b.text, frame)
    const { head, rows } = designRows(b.parsed.block, this.parts.words)
    // the bookmark of the whole block is on its name
    const cell = (text: string, place: number | null = null) => ({ place, align: null, inline: [{ type: 'text' as const, text, ...(place === null ? {} : { bold: true as const }) }] })
    const first = { header: true, cells: [{ place: null, align: null, inline: [{ type: 'text' as const, text: head[0], bold: true as const }] }, cell(head[1], b.place)] }
    return this.tableOf([first, ...rows.map(([name, value]) => ({ header: false, cells: [cell(name), cell(value)] }))], frame, b.text)
  }

  private taskLine(line: Extract<TreeBlock, { type: 'tasks' }>['lines'][number], frame: Frame): string {
    const left = frame.indent + line.depth * LIST_INDENT
    const change = frame.change
    if (line.type === 'code') return this.block(line.block, { ...frame, indent: left })
    const deleted = change?.kind === 'delete'
    const plain = (text: string, look: Partial<TreeText> = {}, symbol = false) => this.changed(change, this.textRuns({ type: 'text', text, ...look }, { deleted, symbol }))
    const tab = this.changed(change, '<w:r><w:tab/></w:r>')
    this.pictureIndent = left
    if (line.type === 'meta') {
      const p = this.properties({ style: 'task', indent: { left, hanging: 0 }, change, ...this.pageBreak() })
      return this.paragraph(p, this.placed(line.place, [{ type: 'text', text: `${line.key}: ${line.value}`, italic: true }], { change }))
    }
    const rightToLeft = isRightToLeft(inlineText(line.inline))
    if (line.type === 'line') {
      const p = this.properties({ style: 'task', indent: line.bullet ? { left: left + LIST_HANGING, hanging: LIST_HANGING } : { left, hanging: 0 }, rightToLeft, change, ...this.pageBreak() })
      return this.paragraph(p, this.placed(line.place, line.inline, { change, before: line.bullet ? plain('•') + tab : '' }))
    }
    const { words } = this.parts
    const state = { open: '', queued: words.taskQueued, doing: words.taskDoing, done: '' }[line.state]
    const p = this.properties({ style: 'task', indent: { left: left + LIST_HANGING, hanging: LIST_HANGING }, rightToLeft, change, ...this.pageBreak() })
    const before = plain(line.state === 'done' ? '☒' : '☐', {}, true) + tab + (line.id ? plain(`${line.id} `, { bold: true }) : '')
    const after = [state, line.optional ? words.taskOptional : ''].filter(Boolean)
    return this.paragraph(p, this.placed(line.place, line.inline, { change, before }) + (after.length > 0 ? plain(` (${after.join(', ')})`, { italic: true }) : ''))
  }

  // ── Tables ─────────────────────────────────────────────────────────────────


  /** `about`: the text the block's bookmark is made from, when it is not its cell's own. */
  private tableOf(rows: readonly { header: boolean; cells: readonly { place: number | null; align: 'left' | 'center' | 'right' | null; inline: readonly TreeInline[] }[] }[], frame: Frame, about?: string): string {
    const columns = Math.max(1, ...rows.map((r) => r.cells.length))
    const { page } = this.parts
    const room = page.width - page.margins.left - page.margins.right - page.margins.gutter - frame.indent
    // the least a column needs is its longest word; past that it gets room by how much it holds
    const least: number[] = Array.from({ length: columns }, () => 3)
    const holds: number[] = Array.from({ length: columns }, () => 3)
    for (const row of rows) {
      row.cells.forEach((cell, c) => {
        const text = inlineText(cell.inline)
        for (const word of text.split(/\s+/)) least[c] = Math.max(least[c]!, Math.min(LONGEST_WORD, wide(word)))
        holds[c] = Math.max(holds[c]!, Math.min(80, wide(text)))
      })
    }
    const needs = (scale: number) => least.reduce((sum, chars) => sum + chars * CHARACTER * scale + CELL_PADDING, 0)
    let size: (typeof TABLE_SIZES)[number] = TABLE_SIZES.find((s) => needs(s.scale) <= room) ?? TABLE_SIZES[2]
    let width = room
    let section: { before: string; after: string } | null = null
    if (needs(size.scale) > room && frame.indent === 0) {
      // too wide for the page also in small type: a page on its side, as wide as the table needs
      const own = page.margins.left + page.margins.right + page.margins.gutter
      const sideways = Math.max(page.height, page.width)
      // of two such tables that follow each other, the second needs no page between them
      const afterOne = this.beforeTable === 'own_page'
      size = TABLE_SIZES.find((s) => needs(s.scale) + own <= sideways) ?? TABLE_SIZES[1]
      const pageWidth = Math.min(MAX_PAGE, Math.max(sideways, Math.ceil(needs(size.scale) + own)))
      width = pageWidth - own
      const wideHeight = Math.min(Math.max(page.width, Math.round(pageWidth * 0.6)), sideways)
      section = { before: afterOne ? '' : this.sectionBreak(page), after: this.sectionBreak({ ...page, width: pageWidth, height: wideHeight }) }
    }
    const minimum = least.map((chars) => chars * CHARACTER * size.scale + CELL_PADDING)
    const spare = Math.max(0, width - minimum.reduce((a, b) => a + b, 0))
    const wants = holds.map((chars, c) => Math.max(0, chars - least[c]!) + 1)
    const wanted = wants.reduce((a, b) => a + b, 0)
    const squeeze = Math.min(1, width / minimum.reduce((a, b) => a + b, 0))
    const widths = minimum.map((w, c) => Math.max(200, Math.floor(w * squeeze + (spare * wants[c]!) / wanted)))
    const rightToLeft = rows.length > 0 && isRightToLeft(rows[0]!.cells.map((cell) => inlineText(cell.inline)).join(' '))

    this.size = size.halfPoints
    const cells = (row: (typeof rows)[number]) =>
      Array.from({ length: columns }, (_, c) => {
        const cell = row.cells[c]
        this.pictureIndent = 0
        this.pictureWidth = ((widths[c]! - CELL_PADDING) * EMU_PER_TWIP) / EMU_PER_PIXEL
        const p = this.properties({ style: 'tableText', rightToLeft: cell ? isRightToLeft(inlineText(cell.inline)) : false, align: cell?.align ?? null, change: frame.change })
        let content = ''
        if (cell && cell.place !== null) content = this.cellContent(cell.place, cell.inline, row.header, frame.change, about)
        else if (cell) content = cell.inline.map((i) => this.inline(i, frame.change ?? i.change)).join('')
        return `<w:tc><w:tcPr><w:tcW w:w="${widths[c]}" w:type="dxa"/></w:tcPr>${this.paragraph(p, content)}</w:tc>`
      }).join('')
    const body = rows
      .map((row) => {
        const properties = (row.header ? '<w:cantSplit/><w:tblHeader/>' : '') + (frame.change ? this.changeMark(frame.change) : '')
        return `<w:tr>${properties ? `<w:trPr>${properties}</w:trPr>` : ''}${cells(row)}</w:tr>`
      })
      .join('')
    this.size = null
    this.pictureWidth = Number.POSITIVE_INFINITY
    const table =
      `<w:tbl><w:tblPr><w:tblStyle w:val="${this.style('table')}"/>${rightToLeft ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
      (frame.indent > 0 ? `<w:tblInd w:w="${frame.indent}" w:type="dxa"/>` : '') +
      `<w:tblLayout w:type="fixed"/><w:tblLook w:val="0020" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
      `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${body}</w:tbl>`
    const broken = this.pageBreak().pageBreakBefore && !section ? this.paragraph('<w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>', '') : ''
    // two tables that follow each other would become one in Word, and a table needs a paragraph after it
    if (!section) return broken + table + SPACER
    this.lastBlock = 'own_page'
    return section.before + table + section.after
  }

  private cellContent(place: number, inline: readonly TreeInline[], bold: boolean, change: TreeChange | undefined, about: string | undefined): string {
    if (about === undefined) return this.placed(place, inline, { change, bold })
    const comments = { start: (this.opening.get(place) ?? []).map(this.commentStart).join(''), end: (this.closing.get(place) ?? []).map(this.commentEnd).join('') }
    return this.bookmarked(this.marksOf(place, about), comments.start + inline.map((i) => this.inline(i, change)).join('') + comments.end)
  }

  /** The end of a section with this page: Word keeps a section's page in its last paragraph. */
  private sectionBreak(page: PageSetup): string {
    this.sections++
    return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${sectionProperties(page, this.sections === 1 ? this.firstSection : null)}</w:pPr></w:p>`
  }

  private sections = 0
  /** The header and footer references, which the file's first section names and later ones take over, and whether its first page has its own. */
  firstSection: SectionStart = { references: '', firstPage: false }

  /** The last section, which every file has. */
  lastSection(): string {
    return sectionProperties(this.parts.page, this.sections === 0 ? this.firstSection : null)
  }

  /** Tables the file adds at its end (the approvals, the sources): plain text, with a heading of the first level. */
  appendix(title: string, groups: readonly { title: string | null; columns: string[]; rows: string[][]; empty: string }[]): string {
    this.document = { index: 0, id: '', shift: 0, blocks: [], comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set() }
    this.placeComments([], [])
    let out = this.plain(title, headingStyle(1), { pageBreakBefore: true })
    for (const group of groups) {
      if (group.title !== null) out += this.plain(group.title, headingStyle(2))
      if (group.rows.length === 0) out += this.plain(group.empty, 'normal')
      else {
        const row = (cells: readonly string[], header: boolean) => ({ header, cells: cells.map((text) => ({ place: null, align: null, inline: [{ type: 'text' as const, text, ...(header ? { bold: true as const } : {}) }] })) })
        out += this.tableOf([row(group.columns, true), ...group.rows.map((r) => row(r, false))], TOP)
      }
    }
    return out
  }
}

type LastBlock = 'box' | 'own_page' | null

/** A small gap. */
const SPACER = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="160" w:lineRule="exact"/></w:pPr></w:p>'

interface OpenComment {
  ids: number[]
  from: number | null
  to: number | null
}

export interface SectionStart {
  /** `w:headerReference` and `w:footerReference`, in this order. */
  references: string
  firstPage: boolean
}

/** `w:sectPr` of a page. */
function sectionProperties(page: PageSetup, start: SectionStart | null): string {
  const m = page.margins
  return (
    `<w:sectPr>${start?.references ?? ''}<w:pgSz w:w="${page.width}" w:h="${page.height}"${page.width > page.height ? ' w:orient="landscape"' : ''}/>` +
    `<w:pgMar w:top="${m.top}" w:right="${m.right}" w:bottom="${m.bottom}" w:left="${m.left}" w:header="${m.header}" w:footer="${m.footer}" w:gutter="${m.gutter}"/>${start?.firstPage ? '<w:titlePg/>' : ''}</w:sectPr>`
  )
}

/** Word's time: UTC, without a fraction. */
export const wordTime = (iso: string): string => new Date(iso).toISOString().replace(/\.\d+Z$/, 'Z')

/** How wide a text is, in characters of the usual width: East Asian ones take two. */
function wide(text: string): number {
  let n = 0
  for (const char of text) n += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(char) ? 2 : 1
  return n
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The place of every text block of a tree, in reading order. */
export function placesOf(blocks: readonly TreeBlock[]): number[] {
  return blocks.flatMap((b): number[] => {
    if (b.type === 'quote') return placesOf(b.blocks)
    if (b.type === 'list') return b.items.flatMap(placesOf)
    if (b.type === 'tasks') return b.lines.flatMap((line) => (line.type === 'code' ? placesOf([line.block]) : [line.place]))
    if (b.type === 'table') return b.rows.flatMap((row) => row.cells.map((cell) => cell.place))
    return [b.place]
  })
}

/** Every word of a tree, to find out which language its East Asian text is in. */
function textOf(blocks: readonly TreeBlock[]): string {
  let out = ''
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      for (const [key, inside] of Object.entries(value)) {
        if (typeof inside === 'string') {
          if (key === 'text' || key === 'label' || key === 'value') out += `${inside}\n`
        } else visit(inside)
      }
    }
  }
  visit(blocks)
  return out
}
