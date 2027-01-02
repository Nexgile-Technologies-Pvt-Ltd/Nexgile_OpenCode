/**
 * The text of a procedure with its places: pages, headings, table rows and footnotes, each block with a number.
 *
 * The text is what Studio's converter makes of a Word file (Markdown) or of a PDF (page after page). Three things that the converter marks
 * are taken apart here, because none of them is a rule: struck text (`~~old~~ (removed)`), open changes (`[deleted: 5][inserted: 7]`) and
 * comments (`[Comment 1: ask legal]`). What stands on every page, its header and footer, is left out, so that a sentence can go over two
 * pages.
 */

import { startOf } from '@nexgile/agent-spec/cut'

export interface WrittenDocument {
  /** The name of the file. The drafts name it as their source. */
  name: string
  text: string
  /** Where each page starts in `text`. Without it, a form feed starts a page. */
  pages?: readonly number[]
}

export type BlockKind = 'heading' | 'text' | 'row' | 'note'

export interface Block {
  /** Its number in the document, from 1. A model names a block by it. */
  id: number
  kind: BlockKind
  /** From where to where in `ReadDocument.text`. */
  from: number
  to: number
  /** The words as they are shown to a model, without what was struck, in the words of the open changes. */
  text: string
  /** The headings above it, from the top. Its own words are not in it. */
  headings: readonly string[]
  /** For a row: the block with the head of its table. */
  head?: number
  /** For a footnote: its number or sign. */
  mark?: string
}

/** An open change of a Word file: nobody has accepted or refused it. `from` and `to` are where the new words stand, one place when there are none. */
export interface OpenChange {
  from: number
  to: number
  old: string
  new: string
}

/** Something that stood at one place of the text and was taken out of it: struck words or a comment. */
export interface TakenOut {
  at: number
  text: string
}

export interface ReadDocument {
  name: string
  /** The words that count. A form feed stands between two pages. */
  text: string
  blocks: readonly Block[]
  /** Where each page starts in `text`. Null when the document has no pages, as a Word file. */
  pages: readonly number[] | null
  changes: readonly OpenChange[]
  struck: readonly TakenOut[]
  comments: readonly TakenOut[]
  language: 'de' | 'en' | null
}

/** A block that is longer is cut at the end of a sentence, so that every block fits into a question. */
const LONGEST_BLOCK = 4_000
const PAGE = '\f'

export function readDocument(document: WrittenDocument): ReadDocument {
  const pages = pagesOf(document).map((page) => page.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029\u0085\v]/g, '\n'))
  const { text, changes, struck, comments } = takeApart(withoutRunningLines(pages).join(PAGE))
  const starts = [0, ...[...text.matchAll(/\f/g)].map(({ index }) => index + 1)]
  return { name: document.name, text, blocks: blocksOf(text), pages: starts.length > 1 || document.pages !== undefined ? starts : null, changes, struck, comments, language: languageOf(text) }
}

function pagesOf({ text, pages }: WrittenDocument): string[] {
  if (pages === undefined) return text.replace(/\f\s*$/, '').split(PAGE)
  const starts = pages.filter((start, index) => Number.isInteger(start) && start >= 0 && start <= text.length && (index === 0 || start >= pages[index - 1]!))
  if (starts.length === 0) return [text]
  return [0, ...starts.slice(1)].map((start, index, all) => text.slice(start, all[index + 1] ?? text.length).replaceAll(PAGE, '\n'))
}

/** So many lines at the top and at the bottom of a page can be its header and footer. */
const EDGE_LINES = 4

/** A line as it can come back on other pages: word for word, or with one number that grows with the pages, as in "page 3 of 9". */
function shapesOf(line: string, page: number): string[] {
  const words = line.replace(/\s+/g, ' ').trim()
  return [words, ...[...words.matchAll(/\d{1,5}/g)].slice(0, 6).map(({ 0: number, index }) => `${words.slice(0, index)}\n${Number(number) - page}\n${words.slice(index + number.length)}`)]
}

/** The pages without the lines that stand at the edge of most of them. */
function withoutRunningLines(pages: readonly string[]): string[] {
  if (pages.length < 2) return [...pages]
  const read = pages.map((page, index) => {
    const lines = page.split('\n')
    const full = lines.flatMap((line, at) => (line.trim() === '' ? [] : [at]))
    return { lines, edges: new Map([...new Set([...full.slice(0, EDGE_LINES), ...full.slice(-EDGE_LINES)])].map((at) => [at, shapesOf(lines[at]!, index)])) }
  })
  const seen = new Map<string, number>()
  for (const { edges } of read) for (const shape of new Set([...edges.values()].flat())) seen.set(shape, (seen.get(shape) ?? 0) + 1)
  const enough = Math.max(2, Math.ceil(pages.length * 0.6))
  return read.map(({ lines, edges }) => {
    const again = (at: number) => edges.get(at)?.some((shape) => seen.get(shape)! >= enough) === true
    const long = Math.max(...lines.map((line) => line.trim().length)) * 0.6
    /** The next line above or below that is no repeated one: a line of the text, nothing at a blank line, or the edge of the page. */
    const beside = (at: number, step: 1 | -1): 'text' | 'blank' | 'edge' => {
      let next = at + step
      while (lines[next]?.trim() && again(next)) next += step
      if (lines[next]?.trim()) return lines[next]!.trim().length >= long ? 'text' : 'blank'
      return (step === 1 ? lines.slice(next) : lines.slice(0, Math.max(0, next))).some((line) => line.trim() !== '') ? 'blank' : 'edge'
    }
    // The last line of a sentence can be the same words on every page. It hangs on a full line of the text, and at the very edge only its small letter tells it from a footer
    const isText = (line: string, above: string, below: string) => (above === 'text' || below === 'text') && ((above !== 'edge' && below !== 'edge') || (above === 'text' && /^\s*\p{Ll}\D*$/u.test(line)))
    return lines.filter((line, at) => !again(at) || isText(line, beside(at, -1), beside(at, 1))).join('\n')
  })
}

/** The marks of Studio's converter for Word files, "[deleted: 5 days]", the ones that `pandoc --track-changes=all` writes, and a comment of Markdown, which no page shows. */
const OPENINGS = /~~|<!--|\[(deleted|inserted|moved away from here|moved here|Comment \d+|Reply to comment \d+): |<span class="(deletion|insertion|comment-start|comment-end|paragraph-deletion|paragraph-insertion)"[^<>]*>|\\(?=[^\w\s]|_)/g
const SPANS: Record<string, string> = { deletion: 'deleted', insertion: 'inserted', 'comment-start': 'comment' }
const FOLLOWING_WORDS = /^(?:\[inserted: | ?<span class="insertion")/
/** A bracket that nobody closed within so many characters is a bracket and no mark. */
const LONGEST_MARK = 20_000

/** Where the bracket closes that was opened before `from`, or -1. */
function closing(text: string, from: number): number {
  let depth = 1
  for (let at = from, end = Math.min(text.length, from + LONGEST_MARK); at < end; at++) {
    if (text[at] === '\\') at++
    else if (text[at] === '[') depth++
    else if (text[at] === ']' && --depth === 0) return at
  }
  return -1
}

/** Where the span closes that was opened before `from`, or -1. */
function closingSpan(text: string, from: number): number {
  let depth = 1
  for (const { 0: tag, index } of text.slice(from, from + LONGEST_MARK).matchAll(/<\/?span\b[^<>]*>/g)) {
    if (tag[1] !== '/') depth++
    else if (--depth === 0) return from + index
  }
  return -1
}

/** The words that count, and what was struck, changed or remarked beside them. */
function takeApart(raw: string): Pick<ReadDocument, 'text' | 'changes' | 'struck' | 'comments'> {
  const changes: OpenChange[] = []
  const struck: TakenOut[] = []
  const comments: TakenOut[] = []
  let text = ''
  let at = 0
  /** Leaves one space where words were taken out between two. */
  const skipTo = (next: number) => { at = next; if (/(?:^|\s)$/.test(text)) while (raw[at] === ' ') at++ }
  const plain = (part: string): string => takeApart(part).text.replace(/\s+/g, ' ').trim()
  const note = (old: string, now: string, from: number) => {
    const last = changes.at(-1)
    // "[deleted: 5 days][inserted: 7 days]" is one change
    if (last && now !== '' && last.new === '' && last.to === from) { last.new = now; last.to = text.length } else changes.push({ from, to: text.length, old, new: now })
  }
  for (;;) {
    OPENINGS.lastIndex = at
    const found = OPENINGS.exec(raw)
    text += raw.slice(at, found?.index ?? raw.length)
    if (!found) return { text, changes, struck, comments }
    at = found.index + found[0].length
    if (found[0] === '\\') continue
    // no page shows it, and somebody can have written a whole order into it
    if (found[0] === '<!--') {
      const end = raw.indexOf('-->', at)
      if (end === -1) { text += found[0]; continue }
      comments.push({ at: text.length, text: plain(raw.slice(at, end)) })
      skipTo(end + 3)
      continue
    }
    if (found[0] === '~~') {
      const end = raw.indexOf('~~', at)
      if (end === -1 || end - at > LONGEST_MARK || end === at) { text += '~~'; continue }
      struck.push({ at: text.length, text: plain(raw.slice(at, end)) })
      skipTo(end + 2 + (/^ \(removed\)/.exec(raw.slice(end + 2, end + 12))?.[0].length ?? 0))
      continue
    }
    const end = found[2] ? closingSpan(raw, at) : closing(raw, at)
    if (end === -1) { text += found[0]; continue }
    const inside = raw.slice(at, end)
    const after = end + (found[2] ? '</span>'.length : 1)
    const kind = found[2] ? SPANS[found[2]] : found[1]!
    // The end of a comment, or a new end of a paragraph: nothing stands in it
    if (kind === undefined) { text += plain(inside); at = after; continue }
    if (/comment/i.test(kind)) {
      comments.push({ at: text.length, text: plain(inside) })
      skipTo(after + (/^ \(resolved\)/.exec(raw.slice(after, after + 11))?.[0].length ?? 0))
    } else if (kind === 'deleted' || kind === 'moved away from here') {
      // The new words often follow, and then both are one change at one place. A space between the two belongs in front of them
      const follows = FOLLOWING_WORDS.exec(raw.slice(after, after + 30))
      const space = follows?.[0].startsWith(' ') === true
      if (space && !/(?:^|\s)$/.test(text)) text += ' '
      note(plain(inside), '', text.length)
      if (follows) at = after + (space ? 1 : 0)
      else skipTo(after)
    } else {
      const from = text.length
      const part = takeApart(inside)
      text += part.text
      struck.push(...part.struck.map((one) => ({ ...one, at: one.at + from })))
      comments.push(...part.comments.map((one) => ({ ...one, at: one.at + from })))
      note('', part.text.replace(/\s+/g, ' ').trim(), from)
      at = after
    }
  }
}

interface Line {
  from: number
  to: number
  text: string
}

function* linesOf(text: string): Generator<Line | 'page'> {
  let from = 0
  for (let at = 0; at <= text.length; at++) {
    if (at < text.length && text[at] !== '\n' && text[at] !== PAGE) continue
    yield { from, to: at, text: text.slice(from, at) }
    if (text[at] === PAGE) yield 'page'
    from = at + 1
  }
}

const NUMBERED = /^(\d{1,3}(?:\.\d{1,3})*)[.)]?[ \t]+(?=[\p{Lu}\d"“„«])/u
const SENTENCE_ENDS = /[.!?:;…]["'”“’»)\]]*$/

/** "5 Who decides" on a line of its own, in a text without the marks of Markdown. */
function numberedHeading(line: string): { level: number; title: string } | null {
  const trimmed = line.trim()
  const number = NUMBERED.exec(trimmed)
  if (!number || trimmed.length > 80 || SENTENCE_ENDS.test(trimmed) || trimmed.split(/\s+/).length > 11) return null
  return { level: number[1]!.split('.').length, title: trimmed }
}

const ITEM = /^\s*(?:[-*+•–]|\d{1,3}[.)]|[a-z][.)])\s+\S/
const NOTE = /^\[\^([^\]\s]{1,20})\]:\s*/
/** How the converter writes the footnotes of a Word file: a list at the end, each with an arrow back. */
const NOTE_OF_WORD = /^\s*(\d{1,4})\.\s+.*↑\s*$/

interface Draft {
  kind: BlockKind
  lines: Line[]
  level?: number
  title?: string
  head?: boolean
  mark?: string
}

function blocksOf(text: string): Block[] {
  const drafts: Draft[] = []
  let open: Draft | null = null
  let table = false
  let newPage = false
  const close = () => { open = null }
  const all = [...linesOf(text)]
  for (let index = 0; index < all.length; index++) {
    const line = all[index]!
    if (line === 'page') { newPage = true; close(); continue }
    const words = line.text.trim()
    if (words === '') { close(); if (!newPage) table = false; continue }
    const follows: Draft | null = newPage ? overPage(drafts.at(-1), line.text) : null
    newPage = false
    if (follows) { follows.lines.push(line); open = follows; continue }

    const markdown = /^\s{0,3}(#{1,6})\s+(?!\s)(|.*?(?!##|\s).)\s*(?:#+)?$/.exec(line.text)
    if (markdown) { drafts.push({ kind: 'heading', lines: [line], level: markdown[1]!.length, title: markdown[2]! }); close(); table = false; continue }
    if (/^\|.*\|$/.test(words)) {
      if (/^\|(?:\s*:?-+:?\s*\|)+$/.test(words)) continue
      drafts.push({ kind: 'row', lines: [line], head: !table })
      table = true
      close()
      continue
    }
    table = false
    const mark = NOTE.exec(words)?.[1] ?? NOTE_OF_WORD.exec(line.text)?.[1]
    if (mark !== undefined) { open = { kind: 'note', lines: [line], mark }; drafts.push(open); continue }
    if (!open) {
      const before = all[index - 1]
      const after = all[index + 1]
      const alone = (one: Line | 'page' | undefined) => one === undefined || one === 'page' || one.text.trim() === ''
      const heading = alone(before) && alone(after) ? numberedHeading(line.text) : null
      if (heading) { drafts.push({ kind: 'heading', lines: [line], ...heading }); continue }
    }
    // Each item of a list is a block of its own, and a line without a mark goes on with the one before it
    if (!open || ITEM.test(line.text)) { open = { kind: 'text', lines: [] }; drafts.push(open) }
    open.lines.push(line)
  }

  const blocks: Block[] = []
  const headings: { level: number; title: string }[] = []
  let head: number | undefined
  for (const draft of drafts) {
    if (draft.kind === 'heading') while (headings.length > 0 && headings.at(-1)!.level >= draft.level!) headings.pop()
    for (const part of draft.kind === 'row' || draft.kind === 'heading' ? [draft.lines] : cut(draft.lines)) {
      const id = blocks.length + 1
      if (draft.kind === 'row') { if (draft.head) head = id } else head = undefined
      blocks.push({
        id,
        kind: draft.kind,
        from: part[0]!.from,
        to: part.at(-1)!.to,
        text: part.map((line) => line.text.trimEnd()).join('\n'),
        headings: headings.map(({ title }) => title),
        ...(draft.kind === 'row' && !draft.head && head !== undefined ? { head } : {}),
        ...(draft.mark === undefined ? {} : { mark: draft.mark }),
      })
    }
    if (draft.kind === 'heading') headings.push({ level: draft.level!, title: draft.title! })
  }
  return blocks
}

/** The paragraph at the end of the last page, when its sentence goes on at the top of this one. */
function overPage(last: Draft | undefined, next: string): Draft | null {
  if (last?.kind !== 'text' || SENTENCE_ENDS.test(last.lines.at(-1)!.text.trimEnd()) || ITEM.test(next) || /^\s*[#|]/.test(next) || numberedHeading(next)) return null
  return /^\s*[\p{Ll}\d(]/u.test(next) || last.lines.at(-1)!.text.trim().length >= 50 ? last : null
}

/** A wall of text in pieces, each up to the end of a line, or of a sentence when one line is too long. */
function cut(lines: readonly Line[]): Line[][] {
  const pieces: Line[][] = []
  let size = LONGEST_BLOCK
  for (const line of lines.flatMap(cutLine)) {
    if (size + line.text.length > LONGEST_BLOCK) { pieces.push([]); size = 0 }
    pieces.at(-1)!.push(line)
    size += line.text.length + 1
  }
  return pieces
}

function cutLine(line: Line): Line[] {
  if (line.text.length <= LONGEST_BLOCK) return [line]
  const parts: Line[] = []
  for (let from = 0; from < line.text.length; ) {
    const piece = startOf(line.text.slice(from, from + LONGEST_BLOCK + 1), LONGEST_BLOCK)
    const isLast = from + piece.length === line.text.length
    const last = isLast ? piece.length : Math.max(piece.lastIndexOf('. ') + 1, piece.lastIndexOf('。') + 1)
    const length = last > LONGEST_BLOCK / 2 || isLast ? last : piece.lastIndexOf(' ') > 0 ? piece.lastIndexOf(' ') : piece.length
    parts.push({ from: line.from + from, to: line.from + from + length, text: line.text.slice(from, from + length) })
    from += length
  }
  return parts
}

const WORDS = { de: /\b(?:der|die|das|und|ist|nicht|wird|werden|von|mit|für|ein|eine|dem|den|bei|auf|nach)\b/giu, en: /\b(?:the|and|is|not|are|of|with|for|an?|to|in|by|after|that|must)\b/giu }

/** Decides whether "1.250 kg" is more than a thousand. Null when the words do not say it. */
export function languageOf(text: string): 'de' | 'en' | null {
  const part = text.slice(0, 50_000)
  const [de, en] = [part.match(WORDS.de)?.length ?? 0, part.match(WORDS.en)?.length ?? 0]
  if (de + en < 3) return null
  return de > en * 1.5 ? 'de' : en > de * 1.5 ? 'en' : null
}

/** How many of these places, which are in their order, are at or before `at`. */
function countUpTo(places: readonly number[], at: number): number {
  let [low, high] = [0, places.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (places[middle]! <= at) low = middle + 1
    else high = middle
  }
  return low
}

/** The page of a place of the text, from 1. */
export const pageAt = (document: ReadDocument, at: number): number | null => (document.pages === null ? null : Math.max(1, countUpTo(document.pages, at)))

/** Where something stands, as a person looks for it: "page 3", "pages 2 to 3", "4 Approval, 4.1 Limits". */
export function placeOf(document: ReadDocument, from: number, to: number): string {
  const [first, last] = [pageAt(document, from), pageAt(document, Math.max(from, to - 1))]
  if (first !== null) return first === last ? `page ${first}` : `pages ${first} to ${last!}`
  const block = blockAt(document, from)
  if (!block) return 'the text'
  if (block.kind === 'note') return `footnote ${block.mark!}`
  const path = block.kind === 'heading' ? [...block.headings, block.text.replace(/^[\s#]+|(?<![\s#])[\s#]+$/g, '')] : block.headings
  // The title of the document says nothing about the place
  const named = path.length > 1 ? path.slice(1) : path
  return named.length > 0 ? startOf(named.join(', ').replace(/\s+/g, ' '), 300) : `paragraph ${block.id}`
}

/** The block that holds this place, or the next one after it. */
export function blockAt({ blocks }: ReadDocument, at: number): Block | undefined {
  let [low, high] = [0, blocks.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (blocks[middle]!.to <= at) low = middle + 1
    else high = middle
  }
  return blocks[low]
}
