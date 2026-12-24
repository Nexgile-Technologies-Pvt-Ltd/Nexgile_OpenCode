/**
 * Reads a Word file that came back with comments and tracked changes (SGN-3.3). It runs in the file maker's own process
 * (`maker.ts`), never in the service, and finds out only what the file says: where that is in the document as it is now
 * is decided by `specs/doc-files/returned-places.ts`.
 *
 * - The file's text is read as blocks: a block of ours begins at its hidden bookmark (`bookmarkOfPlace`), whatever a
 *   person did to its paragraph since, such as splitting it in two. Text without such a bookmark is a block of its own.
 * - A block's text is what it was before the tracked changes: deleted text is in it, inserted text is not. Every place is
 *   counted in it, a line break and a picture as one character, as the editor counts them.
 * - What one person changed without a gap is one change: Word splits it by formatting, and writes a replaced word as a
 *   deletion and an insertion. New paragraphs that follow each other are one, too.
 * - Comments come with the name and time the file gives them, and with their answers. A comment on nothing is kept.
 *
 * Changes of formatting are counted only, and what somebody wrote without tracking it is told by the fingerprint of the
 * block (`marks`): neither can become a suggestion.
 */
import { PICTURE_CHARACTER, placeFingerprint } from '@nexgile/spec-editor'
import { partText, relationships, type Parts, type Relationship } from '../knowledge/convert/office-package.ts'
import { allOf, isWord, runsOf } from '../knowledge/convert/word-xml.ts'
import { attribute, child, children, parseXml, type XmlElement, type XmlNode } from '../knowledge/convert/xml.ts'
import { placeOfBookmark } from './word-body.ts'
import { documentOfProperty, openWordFile, readable, WordRefused } from './word-package.ts'

export const RETURNED_LIMITS = {
  /** Comments with their answers, and changes, of one file. */
  items: 1000,
  /** Characters of one comment, and of the text of one change. */
  textChars: 20_000,
} as const

export interface ReturnedPerson {
  /** The name the file gives; empty when it gives none. */
  author: string
  at: string | null
}

export interface ReturnedMark {
  document: number
  place: number
  fingerprint: string
}

export interface ReturnedBlock {
  /** Which text block of which document of the file it was; null for text the file did not get from us. */
  mark: ReturnedMark | null
  /** For text without a mark, the block of ours before it. */
  after: ReturnedMark | null
  text: string
}

/** Characters `from`..`to` of a block, or from there to `to` of a later one. The numbers name `ReturnedFile.blocks`. */
export interface ReturnedSpan {
  block: number
  from: number
  endBlock: number
  to: number
}

export interface ReturnedAnswer extends ReturnedPerson {
  text: string
}

export interface ReturnedComment extends ReturnedAnswer {
  kind: 'comment'
  resolved: boolean
  answers: ReturnedAnswer[]
  span: ReturnedSpan | null
  /** The words it is on, as a reader of the file sees them. */
  words: string
}

export interface ReturnedChange extends ReturnedPerson {
  kind: 'insert' | 'delete' | 'replace'
  span: ReturnedSpan | null
  /** The text it takes out, and the text it adds. */
  words: string
  text: string
  /** `after` and `before`: new paragraphs beside the block; `whole`: the block is taken out; null: a change inside it. */
  paragraph: 'after' | 'before' | 'whole' | null
  /** It adds a row to a table: `text` holds its cells. */
  row: boolean
  /** Whether `text` is longer than `RETURNED_LIMITS.textChars` and holds its beginning only, with `…`. */
  cut: boolean
  /** It changes text that another person's tracked change adds. */
  inside: ReturnedInside | null
}

/** The person whose text is changed, and what stands before and after the change in it. */
export interface ReturnedInside extends ReturnedPerson {
  before: string
  after: string
}

export type ReturnedItem = ReturnedComment | ReturnedChange

export interface ReturnedFile {
  /** The documents the file was made from, by their number in it. */
  documents: { index: number; id: string; revision: number }[]
  /**
   * Every block of ours in its order, and whether its text was changed without tracking. A file without any mark of ours
   * (another program made it, or lost them) has its paragraphs here instead, as document 0.
   */
  marks: (ReturnedMark & { changed: boolean })[]
  /** The blocks the items are on. */
  blocks: ReturnedBlock[]
  /** In the order of the text; those without a place last. */
  items: ReturnedItem[]
  /** Whether there are tracked changes of formatting. */
  formatting: boolean
}

interface Change extends ReturnedPerson {
  kind: 'insert' | 'delete'
  /** The other person who took out what this one adds. */
  takenOut?: ReturnedPerson
}
interface Piece {
  text: string
  alt?: string
  change: Change | null
  /** Before the block's own text, beside a tick box or a number of ours. */
  aside?: true
}
type Token =
  | { type: 'text'; text: string; alt?: string; change: Change | null }
  | { type: 'mark'; id: string; mark: ReturnedMark; shown: boolean }
  | { type: 'markEnd'; id: string }
  | { type: 'comment'; id: string; edge: 'start' | 'end' | 'at' }

interface Block {
  mark: ReturnedMark | null
  markId: string | null
  /** Whether the paragraph holds the block's own words, so that its fingerprint says something. */
  shown: boolean
  pieces: Piece[]
  /** Its own text's length so far. */
  length: number
  /** The table row it is in. */
  row: XmlElement | null
  /** It is a line of the contents, which Word writes again by itself. */
  contents: boolean
  /** Its paragraph's end was split or taken out. */
  end: Change | null
  /** Split in two without tracking. */
  split: boolean
}
/** A place in the text: how far into the block's own text, and how many pieces stand before it. */
interface Position {
  block: number
  at: number
  piece: number
}

const CHANGES: Readonly<Record<string, Change['kind']>> = { ins: 'insert', moveTo: 'insert', del: 'delete', moveFrom: 'delete' }
/** Tracked changes of formatting. */
const FORMATTING = /^(?:rPr|pPr|tblPr|tblPrEx|trPr|tcPr|sectPr|tblGrid|numbering)Change$/

const shortened = (text: string) => (text.length > RETURNED_LIMITS.textChars ? `${text.slice(0, RETURNED_LIMITS.textChars - 1)}…` : text)
const plain = (text: string) => text.replace(/[\p{Cc}--[\t\n]]/gv, '')
const personOf = (el: XmlElement): ReturnedPerson => ({ author: plain(attribute(el, 'author')).replace(/\s+/g, ' ').trim().slice(0, 200).trim(), at: timeOf(attribute(el, 'date')) })
const samePerson = (a: ReturnedPerson, b: ReturnedPerson) => a.author === b.author

/** Word writes a time without a zone, or with a wrong `Z`: it is what the person's clock showed. */
function timeOf(text: string): string | null {
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(text.trim())
  const at = m ? new Date(`${m[1]}${m[2] ?? 'Z'}`) : null
  return at && !Number.isNaN(at.getTime()) && at.getUTCFullYear() >= 1970 && at.getUTCFullYear() < 2200 ? at.toISOString() : null
}

/** Reads the file; throws `WordRefused`. */
export function readReturned(bytes: Uint8Array): ReturnedFile {
  const { parts, main } = openWordFile(bytes)
  return readable(() => new Reader(parts, main).read())
}

class Reader {
  private readonly rels: Relationship[]
  private readonly blocks: Block[] = []
  /** The block whose bookmark is still open: the next paragraph goes on with it. */
  private open: Block | null = null
  private readonly starts = new Map<string, Position>()
  private readonly ends = new Map<string, Position>()
  /** What stands between two paragraphs and belongs to the next one. */
  private waiting: Token[] = []
  private formatting = false
  /** The ids of all bookmarks that end somewhere: one that does not would swallow the rest of the text. */
  private readonly closed = new Set<string>()

  constructor(
    private readonly parts: Parts,
    private readonly main: string,
  ) {
    this.rels = relationships(parts, main)
  }

  read(): ReturnedFile {
    const text = partText(this.parts, this.main)
    const root = text === null ? null : parseXml(text).documentElement
    const body = child(root, 'body')
    if (!root || !body || !isWord(root, 'document')) throw new WordRefused('unreadable')
    for (const end of allOf(body, 'bookmarkEnd')) this.closed.add(attribute(end, 'id'))
    this.walk(body, { row: null, contents: false })
    // a comment that ends after the last paragraph
    for (const token of this.waiting) if (token.type === 'comment' && this.blocks.length > 0) this.note(token, this.blocks.length - 1)
    if (!this.blocks.some((b) => b.mark)) {
      for (const [place, b] of this.blocks.filter((x) => x.length > 0 && !x.contents).entries()) {
        b.mark = { document: 0, place, fingerprint: placeFingerprint(textOf(b.pieces.filter((p) => p.change?.kind !== 'insert'))) }
      }
    }

    const items = [...this.comments(), ...this.changes()]
    if (items.reduce((n, item) => n + 1 + (item.kind === 'comment' ? item.answers.length : 0), 0) > RETURNED_LIMITS.items) throw new WordRefused('too_many')
    const order = (item: ReturnedItem) => (item.span ? [item.span.block, item.span.from] : [Number.POSITIVE_INFINITY, 0])
    const sorted = items.map((item) => ({ item, at: order(item) })).sort((a, b) => a.at[0]! - b.at[0]! || a.at[1]! - b.at[1]!)
    return { documents: this.documents(), marks: this.marks(), formatting: this.formatting, ...this.used(sorted.map(({ item }) => item)) }
  }

  /** The documents that `word.ts` named in the file's properties. */
  private documents(): ReturnedFile['documents'] {
    const path = relationships(this.parts, '').find((r) => r.kind === 'custom-properties' && !r.external)?.target
    const text = path === undefined ? null : partText(this.parts, path)
    if (text === null) return []
    return children(parseXml(text).documentElement).flatMap((property) => {
      const index = documentOfProperty(attribute(property, 'name'))
      const value = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) revision=(\d{1,15})$/.exec((property.textContent ?? '').trim())
      return index !== null && value ? [{ index, id: value[1]!, revision: Number(value[2]) }] : []
    })
  }

  // ── The text ───────────────────────────────────────────────────────────────

  private walk(node: XmlElement, around: { row: XmlElement | null; contents: boolean }): void {
    for (const el of children(node)) {
      if (isWord(el, 'p')) this.paragraph(el, around)
      else if (isWord(el, 'tr')) this.walk(el, { ...around, row: el })
      else if (isWord(el, 'sdt')) this.walk(el, { ...around, contents: around.contents || attribute(child(child(child(el, 'sdtPr'), 'docPartObj'), 'docPartGallery'), 'val') === 'Table of Contents' })
      else if (isWord(el, 'commentRangeStart')) this.waiting.push({ type: 'comment', id: attribute(el, 'id'), edge: 'start' })
      else if (isWord(el, 'commentRangeEnd')) {
        const token: Token = { type: 'comment', id: attribute(el, 'id'), edge: 'end' }
        if (this.blocks.length > 0) this.note(token, this.blocks.length - 1)
        else this.waiting.push(token)
      } else if (FORMATTING.test(el.localName)) this.formatting = true
      else if (el.localName !== 'sectPr' && el.localName !== 'sdtPr') this.walk(el, around)
    }
  }

  private paragraph(p: XmlElement, around: { row: XmlElement | null; contents: boolean }): void {
    const tokens: Token[] = this.waiting
    this.waiting = []
    const boxes: XmlElement[] = []
    this.tokens(p, null, tokens, boxes)
    const end = children(child(child(p, 'pPr'), 'rPr')).find((el) => Object.hasOwn(CHANGES, el.localName))
    this.place(tokens, around, end ? { kind: CHANGES[end.localName]!, ...personOf(end) } : null)
    // the text of a text box in it follows
    for (const box of boxes) this.walk(box, around)
  }

  /** What stands in a paragraph, in its order. */
  private tokens(node: XmlElement, change: Change | null | 'nothing', into: Token[], boxes: XmlElement[]): void {
    for (const el of children(node)) {
      const name = el.localName
      if (isWord(el, 'r')) this.run(el, change, into, boxes)
      else if (Object.hasOwn(CHANGES, name) && isWord(el, name)) {
        const own: Change = { kind: CHANGES[name]!, ...personOf(el) }
        this.tokens(el, change === null || change === 'nothing' ? (change ?? own) : within(change, own), into, boxes)
      } else if (name === 'bookmarkStart') {
        const mark = placeOfBookmark(attribute(el, 'name'))
        if (mark) into.push({ type: 'mark', id: attribute(el, 'id'), mark: { document: mark.document, place: mark.place, fingerprint: mark.fingerprint }, shown: mark.shown })
      } else if (name === 'bookmarkEnd') into.push({ type: 'markEnd', id: attribute(el, 'id') })
      else if (name === 'commentRangeStart') into.push({ type: 'comment', id: attribute(el, 'id'), edge: 'start' })
      else if (name === 'commentRangeEnd') into.push({ type: 'comment', id: attribute(el, 'id'), edge: 'end' })
      else if (name === 'pPr' || name === 'sdtPr') this.formatting ||= children(el).some((inside) => FORMATTING.test(inside.localName))
      else this.tokens(el, change, into, boxes)
    }
  }

  private run(run: XmlElement, change: Change | null | 'nothing', into: Token[], boxes: XmlElement[]): void {
    const text = (value: string, alt?: string) => {
      if (value && change !== 'nothing') into.push({ type: 'text', text: value, ...(alt === undefined ? {} : { alt }), change })
    }
    for (const el of children(run)) {
      const name = el.localName
      if (name === 'rPr') this.formatting ||= child(el, 'rPrChange') !== null
      else if (name === 'commentReference') into.push({ type: 'comment', id: attribute(el, 'id'), edge: 'at' })
      else if (name === 'drawing' || name === 'pict' || name === 'object' || name === 'AlternateContent') {
        const shape = name === 'AlternateContent' ? (child(el, 'Choice') ?? el) : el
        const inside = allOf(shape, 'txbxContent')
        if (inside.length > 0) boxes.push(...inside.filter((box) => !inside.some((other) => other !== box && holds(other, box))))
        else text(PICTURE_CHARACTER, altOf(shape))
      } else text(charsOf(el))
    }
  }

  /** Puts a paragraph's text into its block, or into the one that goes on. */
  private place(tokens: readonly Token[], around: { row: XmlElement | null; contents: boolean }, end: Change | null): void {
    let block = this.open
    // the text before a block's bookmark is a tick box or a number of ours; what somebody added there is theirs
    let before = block === null ? tokens.findIndex((t) => t.type === 'mark') : -1
    if (block) {
      if (block.end?.kind === 'insert') block.pieces.push({ text: '\n', change: block.end })
      else if (block.end === null) block.split = true
    }
    const add = (): Block => {
      const made: Block = { mark: null, markId: null, shown: false, pieces: [], length: 0, row: around.row, contents: around.contents, end: null, split: false }
      this.blocks.push(made)
      return made
    }
    block ??= add()
    const closing = new Set<string>()
    for (const [i, token] of tokens.entries()) {
      if (token.type === 'mark') {
        if (block.mark || before === -1) block = add()
        before = -1
        block.mark = token.mark
        block.markId = token.id
        block.shown = token.shown
      } else if (token.type === 'markEnd') closing.add(token.id)
      else if (token.type === 'comment') this.note(token, this.blocks.indexOf(block))
      else if (token.change || i > before) {
        block.pieces.push({ text: token.text, ...(token.alt === undefined ? {} : { alt: token.alt }), change: token.change, ...(i < before ? { aside: true } : {}) })
        if (token.change?.kind !== 'insert') block.length += token.text.length
      }
    }
    block.end = end
    this.open = block.markId !== null && !closing.has(block.markId) && this.closed.has(block.markId) ? block : null
  }

  private note(token: Extract<Token, { type: 'comment' }>, index: number): void {
    const block = this.blocks[index]!
    const at: Position = { block: index, at: block.length, piece: block.pieces.length }
    if (token.edge !== 'end' && !this.starts.has(token.id)) this.starts.set(token.id, at)
    // the reference follows the end of the range, and stands alone for a comment without one
    if (token.edge !== 'start' && !this.ends.has(token.id)) this.ends.set(token.id, at)
  }

  // ── What came of it ────────────────────────────────────────────────────────

  private marks(): ReturnedFile['marks'] {
    return this.blocks.flatMap((b) => {
      if (!b.mark) return []
      const own = b.pieces.filter((p) => p.change?.kind !== 'insert')
      const known = b.shown && own.every((p) => p.alt === undefined)
      return [{ ...b.mark, changed: b.split || (known && placeFingerprint(textOf(own)) !== b.mark.fingerprint) }]
    })
  }

  private comments(): ReturnedComment[] {
    const part = (kind: string) => {
      const path = this.rels.find((r) => r.kind === kind && !r.external)?.target
      return path === undefined ? null : partText(this.parts, path)
    }
    const comments = part('comments')
    if (comments === null) return []
    interface Read extends ReturnedAnswer {
      id: string
      resolved: boolean
      parent: Read | null
    }
    const read: Read[] = []
    const byParagraph = new Map<string, Read>()
    for (const el of children(parseXml(comments).documentElement)) {
      if (!isWord(el, 'comment')) continue
      const paragraphs = allOf(el, 'p')
      const text = paragraphs.map((p) => runsOf(p).filter((r) => (r.parentNode as XmlElement).localName !== 'del').flatMap(children).map(charsOf).join('')).join('\n')
      const comment: Read = { id: attribute(el, 'id'), ...personOf(el), text: plain(text).trim(), resolved: false, parent: null }
      read.push(comment)
      for (const p of paragraphs) byParagraph.set(paragraphId(p), comment)
    }
    byParagraph.delete('')
    const extended = part('commentsExtended')
    for (const el of extended === null ? [] : children(parseXml(extended).documentElement)) {
      const comment = byParagraph.get(attribute(el, 'paraId'))
      if (!comment) continue
      comment.resolved = ['1', 'true', 'on'].includes(attribute(el, 'done'))
      const parent = byParagraph.get(attribute(el, 'paraIdParent'))
      if (parent && parent !== comment && rootOf(parent) !== comment) comment.parent = parent
    }
    return read
      .filter((c) => c.parent === null)
      .map((c) => {
        // LibreOffice keeps them in another order
        const answers = read.filter((a) => a.parent !== null && rootOf(a) === c).sort((a, b) => (a.at && b.at ? a.at.localeCompare(b.at) : 0))
        const at = [c, ...answers].map((a) => this.spanOf(a.id)).find((span) => span !== null) ?? null
        const answer = (a: Read): ReturnedAnswer => ({ author: a.author, at: a.at, text: shortened(a.text) })
        return { kind: 'comment' as const, ...answer(c), resolved: c.resolved, answers: answers.map(answer), span: at?.span ?? null, words: at?.words ?? '' }
      })
      // an empty comment with no answer says nothing
      .filter((c) => c.text !== '' || c.answers.some((a) => a.text !== ''))
  }

  private spanOf(id: string): { span: ReturnedSpan; words: string } | null {
    const [start, end] = [this.starts.get(id) ?? this.ends.get(id), this.ends.get(id) ?? this.starts.get(id)]
    if (!start || !end) return null
    const [from, to] = end.block > start.block || (end.block === start.block && end.at >= start.at) ? [start, end] : [end, start]
    const words = this.blocks.slice(from.block, to.block + 1).map((b, i, all) => {
      const pieces = b.pieces.slice(i === 0 ? from.piece : 0, i === all.length - 1 ? Math.max(to.piece, i === 0 ? from.piece : 0) : undefined)
      // the words as they were; words that are only inserted are all there is
      return textOf(pieces.filter((p) => p.change?.kind !== 'insert')) || textOf(pieces)
    })
    return { span: { block: from.block, from: from.at, endBlock: to.block, to: to.at }, words: plain(words.filter(Boolean).join('\n')).trim() }
  }

  private changes(): ReturnedChange[] {
    const out: ReturnedChange[] = []
    /** The last change, while it may go on in the next paragraph. */
    let last: { change: ReturnedChange; block: Block } | null = null
    let previous = -1
    for (const [index, block] of this.blocks.entries()) {
      if (block.contents) continue
      const added = block.pieces.filter((p) => p.change?.kind === 'insert' && !p.change.takenOut)
      if (!block.mark && block.length === 0) {
        // a new paragraph, or a new cell
        const text = textOf(added)
        const by = added[0]?.change
        if (!by || !text.trim()) continue
        if (last && samePerson(last.change, by) && last.block.row === block.row) {
          last.change.text += (block.row ? ' | ' : '\n\n') + text.trim()
        } else {
          // beside a block of ours where there is one: the title and the contents are not the document's
          const next = previous >= 0 && this.blocks[previous]!.mark ? -1 : this.blocks.findIndex((b, i) => i > index && b.mark !== null)
          const beside = next >= 0 ? next : previous
          const at = next >= 0 || beside < 0 ? 0 : this.blocks[beside]!.length
          const change: ReturnedChange = { kind: 'insert', author: by.author, at: by.at, span: beside < 0 ? null : { block: beside, from: at, endBlock: beside, to: at }, words: '', text: text.trim(), paragraph: next >= 0 ? 'before' : 'after', row: block.row !== null && !this.blocks.some((b) => b.row === block.row && (b.mark !== null || b.length > 0)), cut: false, inside: null }
          out.push(change)
          last = { change, block }
        }
        continue
      }
      last = null
      out.push(...changesOf(block, index))
      if (block.mark || block.length > 0) previous = index
    }
    for (const change of out) {
      change.cut = change.text.length > RETURNED_LIMITS.textChars
      change.text = shortened(plain(change.text))
      change.words = plain(change.words)
    }
    return out
  }

  /** The file's blocks without those no item is on. */
  private used(items: readonly ReturnedItem[]): Pick<ReturnedFile, 'blocks' | 'items'> {
    const numbers = new Map<number, number>()
    const blocks: ReturnedBlock[] = []
    const number = (index: number) => {
      let n = numbers.get(index)
      if (n === undefined) {
        const b = this.blocks[index]!
        n = blocks.push({ mark: b.mark, after: b.mark ? null : (this.blocks.slice(0, index).findLast((x) => x.mark)?.mark ?? null), text: textOf(b.pieces.filter((p) => p.change?.kind !== 'insert'), true) }) - 1
        numbers.set(index, n)
      }
      return n
    }
    return { items: items.map((item) => (item.span ? { ...item, span: { ...item.span, block: number(item.span.block), endBlock: number(item.span.endBlock) } } : item)), blocks }
  }
}

/** A change inside another one: text that one person adds and the same one takes out was never there. */
const within = (outer: Change, own: Change): Change | 'nothing' =>
  outer.kind === own.kind ? outer : outer.kind === 'insert' && !samePerson(outer, own) ? { ...outer, takenOut: { author: own.author, at: own.at } } : 'nothing'

/** Characters of the text on each side of a change in another one's text. */
const AROUND_INSIDE = 60

/**
 * Whose added text the pieces `from` to `end` of one person change: that of somebody else on both sides of them, or on
 * one side where the block has nothing else, or what they take out of it.
 */
function insideOf(block: Block, from: number, end: number, by: ReturnedPerson): ReturnedInside | null {
  const pieces = block.pieces.slice(from, end)
  if (pieces.some((p) => p.change?.kind === 'delete')) return null
  const addedBy = (piece: Piece | undefined) => (piece?.change?.kind === 'insert' && !samePerson(piece.change, by) ? piece.change : null)
  const [before, after] = [addedBy(block.pieces[from - 1]), addedBy(block.pieces[end])]
  const host = pieces.find((p) => p.change?.takenOut)?.change ?? (before && after && samePerson(before, after) ? before : block.length === 0 ? (before ?? after) : null)
  if (!host) return null
  // the text as it is with the other one's changes, and without everybody else's
  const there = ({ change }: Piece) => change === null || (change.kind === 'insert') === samePerson(change, host)
  const around = (some: readonly Piece[]) => textOf(some.filter((p) => !p.aside && there(p)), true)
  return { author: host.author, at: host.at, before: around(block.pieces.slice(0, from)).slice(-AROUND_INSIDE), after: around(block.pieces.slice(end)).slice(0, AROUND_INSIDE) }
}

/** The changes inside one block: what one person did without a gap is one. */
function changesOf(block: Block, index: number): ReturnedChange[] {
  const out: ReturnedChange[] = []
  let now: ReturnedChange | null = null
  let at = 0
  let first = 0
  const finish = (end: number) => {
    if (now) {
      now.inside = insideOf(block, first, end, now)
      // what else they take out with the block's own text is of no matter: it is not in it
      now.words = block.pieces.slice(first, end).filter((p) => p.change?.kind === 'delete' || (now!.inside && p.change?.takenOut)).map((p) => p.alt ?? p.text).join('')
      const { text, words, span } = now
      now.kind = !text ? 'delete' : words ? 'replace' : 'insert'
      // a paragraph added before or after the block's own text
      if (now.inside) now.paragraph = null
      else if (now.kind === 'insert' && text.trim() && span!.from === 0 && text.endsWith('\n') && block.length > 0) now.paragraph = 'before'
      else if (now.kind === 'insert' && text.trim() && span!.from === block.length && text.startsWith('\n')) now.paragraph = 'after'
      else if (now.kind === 'delete' && span!.from === 0 && span!.to === block.length && block.end?.kind === 'delete') now.paragraph = 'whole'
      if (now.paragraph === 'before' || now.paragraph === 'after') now.text = text.trim().replace(/\n+/g, '\n\n')
      if (now.text.trim() || now.words.trim()) out.push(now)
    }
    now = null
  }
  for (const [i, piece] of block.pieces.entries()) {
    const by = piece.change?.takenOut ?? piece.change
    if (!piece.change || !by) finish(i)
    else {
      if (now && !samePerson(now, by)) finish(i)
      if (!now) {
        first = i
        now = { kind: 'insert', author: by.author, at: by.at, span: { block: index, from: at, endBlock: index, to: at }, words: '', text: '', paragraph: null, row: false, cut: false, inside: null }
      }
      if (piece.change.kind === 'insert' && !piece.change.takenOut) now.text += piece.alt ?? piece.text
    }
    if (piece.change?.kind !== 'insert') at += piece.text.length
    if (now) (now as ReturnedChange).span!.to = at
  }
  finish(block.pieces.length)
  return out
}

/** Pieces as text: a picture as its words, or with `counted` as the one character it counts for. */
const textOf = (pieces: readonly { text: string; alt?: string }[], counted = false) => pieces.map((p) => (counted ? p.text : (p.alt ?? p.text))).join('')

/** What an element inside a run writes. */
function charsOf(el: XmlElement): string {
  if (isWord(el, 't') || isWord(el, 'delText')) return el.textContent ?? ''
  if (isWord(el, 'tab') || isWord(el, 'ptab')) return '\t'
  if (isWord(el, 'br') || isWord(el, 'cr')) return '\n'
  return isWord(el, 'noBreakHyphen') ? '‑' : ''
}

function altOf(shape: XmlElement): string {
  for (let at: XmlNode | null = shape.firstChild; at; at = at.firstChild) {
    const named = children(at.parentNode).find((el) => el.localName === 'docPr')
    if (named) return named.getAttribute('descr')
  }
  return ''
}

function holds(outer: XmlElement, el: XmlElement): boolean {
  for (let at: XmlNode | null = el; at; at = at.parentNode) if (at === outer) return true
  return false
}

/** `w14:paraId`, whatever its prefix is. */
const paragraphId = (p: XmlElement): string => p.getAttributeNS('http://schemas.microsoft.com/office/word/2010/wordml', 'paraId') || p.getAttribute('w14:paraId')

function rootOf<T extends { parent: T | null }>(comment: T): T {
  let root = comment
  while (root.parent) root = root.parent
  return root
}
