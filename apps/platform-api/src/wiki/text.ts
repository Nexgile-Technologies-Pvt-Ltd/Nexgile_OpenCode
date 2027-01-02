/**
 * The text of a wiki's page (docs/cloud/repository-wiki.md): a small part of Markdown, in sections that begin with `## `, with the
 * lines that show what a sentence says behind it, as `[[src/pay.ts:18-44]]` (lines.ts). A page takes paragraphs, lists, tables,
 * code and pictures; links, images and HTML are words like any other, because an agent wrote them after it had read somebody's code.
 *
 * A picture is made of boxes and arrows, one on each line:
 *
 *     ```picture
 *     Basket -> Order: opens it [[src/order.ts:12-30]]
 *     Order [[src/order.ts:1-9]]
 *     ```
 *
 * `founded` is the rule of the wiki: a sentence, a row, an arrow or a piece of code without lines is left out. A sentence takes the
 * lines of the one after it when it has none, because people and models write them once behind two or three.
 *
 * Pure: no host and no database.
 */
import type { WikiBlock, WikiClaim, WikiSpan } from '@nexgile/platform-client'
import { isSameRange, LINES_RE, namedInText, NO_LINES_RE, rangesIn, type LineRange } from './lines.ts'

export const TEXT_LIMITS = {
  /** Of a page. */
  pageChars: 60_000,
  sections: 30,
  headingChars: 200,
  /** Of a section. */
  blocks: 200,
  ranges: 200,
  boxes: 30,
  arrows: 60,
  /** Sentences before one with lines that take them too. */
  sharing: 3,
} as const

export interface SectionText {
  /** Empty: what stands before the first heading. */
  heading: string
  text: string
}

export interface ReadSection {
  blocks: WikiBlock[]
  /** What the numbers in `lines` of a claim mean. */
  ranges: LineRange[]
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/
const HEADING = /^\s{0,3}(#{1,6})\s+(?:(?:#+\s*)?$|(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$)/
const ITEM = /^\s*(?:[-*+•]|(\d{1,3})[.)])\s+(.*)$/
const TABLE_ROW = /^\s*\|(.*)\|?\s*$/
const TABLE_RULE = /^\s*(?:\|\s*)?:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*(?:\|\s*)?$/
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/

const withoutControls = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uE000-\uF8FF]/g, '')
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The sections of a page as it is written. A first heading `# …` is the page's title and no section. */
export function sectionsIn(page: string): { title: string | null; sections: SectionText[] } {
  let title: string | null = null
  const sections: SectionText[] = []
  let heading = ''
  let lines: string[] = []
  let fence: string | null = null
  const end = () => {
    const text = lines.join('\n').trim()
    if (heading !== '' || text !== '') sections.push({ heading, text })
    lines = []
  }
  for (const line of withoutControls(page).split('\n')) {
    const mark = FENCE.exec(line)?.[1]
    if (mark && fence === null) fence = mark
    else if (mark && fence !== null && line.trim() === mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null
    const head = fence === null ? HEADING.exec(line) : null
    if (!head) {
      lines.push(line)
      continue
    }
    const words = plainOf((head[2] ?? '').replace(LINES_RE, '')).slice(0, TEXT_LIMITS.headingChars)
    if (head[1] === '#' && title === null && sections.length === 0 && lines.every((l) => l.trim() === '')) {
      title = words
      continue
    }
    end()
    heading = words || '…'
  }
  end()
  return { title, sections }
}

export const pageOf = (sections: readonly SectionText[]): string => sections.map(({ heading, text }) => (heading === '' ? text : `## ${heading}\n\n${text}`)).join('\n\n').trim()

// ── words ───────────────────────────────────────────────────────────────────

/** Links and images are only their words here. */
const withoutLinks = (text: string): string =>
  text
    .replace(/!\[([^\]\n]{0,300})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/\[([^\]\n]{1,300})\]\((?:[^()\n]|\([^()\n]{0,200}\)){0,2000}\)/g, '$1')

const SPAN = /(`+)([^`]+?)\1(?!`)|\*\*([^*\n]+(?:\*[^*\n]+)*)\*\*|(?<![\p{L}\p{N}_])__([^_\n]+)__(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}*])\*([^*\s][^*\n]*)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_([^_\s][^_\n]*)_(?![\p{L}\p{N}_])/gu

export function spansOf(text: string): WikiSpan[] {
  const out: WikiSpan[] = []
  const add = (span: WikiSpan) => {
    if (span.text !== '') out.push(span)
  }
  const words = withoutLinks(text)
  let at = 0
  for (const match of words.matchAll(SPAN)) {
    add({ text: words.slice(at, match.index) })
    if (match[2] !== undefined) add({ text: match[2].length > 1 ? match[2].trim() : match[2], style: 'code' })
    else if (match[3] !== undefined || match[4] !== undefined) add({ text: (match[3] ?? match[4]!).replaceAll('`', ''), style: 'strong' })
    else add({ text: (match[5] ?? match[6]!).replaceAll('`', ''), style: 'em' })
    at = match.index + match[0].length
  }
  add({ text: words.slice(at) })
  return out
}

const MARKS = { code: '`', strong: '**', em: '*' } as const
const textOfSpans = (spans: readonly WikiSpan[]): string => spans.map(({ text, style }) => (style ? `${MARKS[style]}${text}${MARKS[style]}` : text)).join('')
export const wordsOf = (spans: readonly WikiSpan[]): string => spans.map((span) => span.text).join('')
export const plainOf = (text: string): string => oneLine(wordsOf(spansOf(text)))

// ── sentences and their lines ───────────────────────────────────────────────

/** A range, or several, in the middle of a text: one letter that no text has (`withoutControls` takes it out). */
const FIRST_MARK = 0xe000
const MARK_RE = /[\uE000-\uF8FF]/g

class Ranges {
  readonly all: LineRange[] = []
  numberOf(range: LineRange): number | null {
    const known = this.all.findIndex((other) => isSameRange(other, range))
    if (known >= 0) return known
    if (this.all.length >= TEXT_LIMITS.ranges) return null
    return this.all.push(range) - 1
  }
  numbersIn(inner: string): number[] {
    return [...new Set(rangesIn(inner).map((range) => this.numberOf(range)).filter((n): n is number => n !== null))]
  }
}

const segmenters = new Map<string, Intl.Segmenter>()
function sentencesOf(text: string, language: string): string[] {
  let segmenter = segmenters.get(language)
  if (!segmenter) {
    try {
      segmenter = new Intl.Segmenter(language, { granularity: 'sentence' })
    } catch {
      segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
    }
    segmenters.set(language, segmenter)
  }
  // for the segmenter code is one word with a large letter: a full stop in it ends nothing, and a sentence may begin with it
  const seen = text.replace(/`[^`]+`/g, (code) => 'X'.repeat(code.length))
  const sentences: string[] = []
  let begin = 0
  for (const { segment, index } of segmenter.segment(seen)) {
    const end = index + segment.length
    if (end < text.length && !isEnd(seen.slice(begin, end))) continue
    sentences.push(text.slice(begin, end))
    begin = end
  }
  return sentences
}
/** Addresses have full stops of their own (`shop.test/v1?a=b`, `../src`), and so have some short words. */
function isEnd(sentence: string): boolean {
  return /(?:[\s\uE000-\uF8FF]|[。．！？｡…][”’»」』）)\]*_]*)$/.test(sentence) && !/(?:^|[\s(\[„“"'.])(?:\p{L}|vs|cf|approx|no|nr|bzw|ca)\.\s*$/iu.test(sentence)
}

/** Some models put their lines between code marks, alone or with the sentence. */
const withoutCodeAroundLines = (text: string): string => text.replace(/`([^`]+)`/g, (whole, inner: string) => (/\[\[[^\n]*\]\]/.test(inner) ? inner : whole))

/** `isWhole`: a line of a list or a cell of a table is one thing that is said, however many sentences it has. */
function claimsOf(text: string, ranges: Ranges, language: string): WikiClaim[] {
  const marks: number[][] = []
  const marked = withoutCodeAroundLines(text)
    .replace(LINES_RE, (_, inner: string) => {
      marks.push(ranges.numbersIn(inner))
      return marks.length > MARK_COUNT ? '' : String.fromCharCode(FIRST_MARK + marks.length - 1)
    })
    .replace(NO_LINES_RE, '')
  const claims: WikiClaim[] = []
  for (const sentence of sentencesOf(marked, language)) {
    let rest = sentence
    // lines behind the full stop belong to the sentence that ended with it
    for (;;) {
      const lead = /^[\s,;.]*([\uE000-\uF8FF])/.exec(rest)
      if (!lead || claims.length === 0) break
      addTo(claims.at(-1)!, marks[lead[1]!.charCodeAt(0) - FIRST_MARK] ?? [])
      rest = rest.slice(lead[0].length)
    }
    const lines = [...new Set([...rest.matchAll(MARK_RE)].flatMap(([mark]) => marks[mark.charCodeAt(0) - FIRST_MARK] ?? []))]
    const words = rest.replace(/\s*[\uE000-\uF8FF]+\s*(?=[.,;:!?)。、！？])/g, '').replace(/[\uE000-\uF8FF]+/g, '').replace(/\s+/g, ' ')
    if (words.trim() === '' || /^[\s.,;:!?。、`*_|()-]+$/.test(words)) {
      if (claims.length > 0) addTo(claims.at(-1)!, lines)
      continue
    }
    claims.push({ spans: spansOf(words.trim()), lines })
  }
  return claims
}
const MARK_COUNT = 0xf8ff - FIRST_MARK
function addTo(claim: Pick<WikiClaim, 'lines'>, lines: readonly number[]): void {
  for (const n of lines) if (!claim.lines.includes(n)) claim.lines.push(n)
}

/** One claim for all of a text. */
function wholeOf(text: string, ranges: Ranges): WikiClaim {
  const lines: number[] = []
  const words = withoutCodeAroundLines(text).replace(LINES_RE, (_, inner: string) => {
    for (const n of ranges.numbersIn(inner)) if (!lines.includes(n)) lines.push(n)
    return ' '
  }).replace(NO_LINES_RE, ' ')
  return { spans: spansOf(oneLine(words).replace(/\s+(?=[.,;:!?)])/g, '').replace(/([.!?])\.$/, '$1')), lines }
}

// ── blocks ──────────────────────────────────────────────────────────────────

const cellsOf = (row: string): string[] => {
  const cells: string[] = []
  let cell = ''
  let isCode = false
  for (let i = 0; i < row.length; i++) {
    const c = row[i]!
    if (c === '\\' && row[i + 1] === '|') {
      cell += '|'
      i++
    } else if (c === '`') {
      isCode = !isCode
      cell += c
    } else if (c === '|' && !isCode) {
      cells.push(cell)
      cell = ''
    } else cell += c
  }
  if (cell.trim() !== '' || cells.length === 0) cells.push(cell)
  return cells.map((text) => text.trim())
}

type Picture = Extract<WikiBlock, { type: 'picture' }>

function pictureOf(lines: readonly string[], ranges: Ranges): Picture {
  const picture: Picture = { type: 'picture', boxes: [], arrows: [] }
  const boxOf = (name: string): number | null => {
    const words = plainOf(name.replace(/^[\s"'[(]+|[\s"'\])]+$/g, '')).slice(0, 120)
    if (words === '') return null
    const known = picture.boxes.findIndex((box) => box.name.toLowerCase() === words.toLowerCase())
    if (known >= 0) return known
    return picture.boxes.length >= TEXT_LIMITS.boxes ? null : picture.boxes.push({ name: words, lines: [] }) - 1
  }
  for (const line of lines) {
    const { spans, lines: shown } = wholeOf(line, ranges)
    const words = textOfSpans(spans).trim().replace(/^[-*]\s+/, '')
    if (words === '') continue
    const parts = words.split(/\s*(?:-{1,3}>|→|=>)\s*/)
    if (parts.length === 1) {
      const box = boxOf(parts[0]!)
      if (box !== null) addTo(picture.boxes[box]!, shown)
      continue
    }
    const [end = '', ...label] = parts.at(-1)!.split(/:\s+|\s:|：/)
    const names = [...parts.slice(0, -1), end].map(boxOf)
    names.slice(1).forEach((to, i) => {
      const from = names[i]
      if (from == null || to === null || from === to || picture.arrows.length >= TEXT_LIMITS.arrows) return
      picture.arrows.push({ from, to, label: i === names.length - 2 ? plainOf(label.join(': ')).slice(0, 200) : '', lines: [...shown] })
    })
  }
  return picture
}

/** Only lines, and nothing else: they belong to what stands above. */
const onlyLines = (line: string, ranges: Ranges): number[] | null => {
  if (!line.includes('[[')) return null
  const { spans, lines } = wholeOf(line, ranges)
  return lines.length > 0 && !/[\p{L}\p{N}]/u.test(wordsOf(spans)) ? lines : null
}

/** What a section says, piece by piece. `language`: a BCP 47 tag, for where a sentence ends. */
export function readSection(text: string, language = 'en'): ReadSection {
  const ranges = new Ranges()
  const blocks: WikiBlock[] = []
  const lines = withoutControls(text).split('\n')
  let paragraph: string[] = []
  const endParagraph = () => {
    const words = paragraph.join(' ').trim()
    paragraph = []
    if (words === '') return
    const claims = claimsOf(words, ranges, language)
    if (claims.length > 0) blocks.push({ type: 'text', claims })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = FENCE.exec(line)
    if (fence) {
      endParagraph()
      const inside: string[] = []
      const [, mark, name] = fence
      for (i++; i < lines.length && !(lines[i]!.trim().startsWith(mark!) && lines[i]!.trim().replaceAll(mark![0]!, '') === ''); i++) inside.push(lines[i]!)
      if (/^(?:picture|mermaid|bild|graph)$/i.test(name!)) {
        const picture = pictureOf(inside.filter((l) => !/^\s*(?:flowchart|graph|subgraph|end\b|classDef|style)/.test(l)), ranges)
        if (picture.boxes.length > 0) blocks.push(picture)
        continue
      }
      const code = inside.join('\n').replace(/\s+$/, '')
      if (code !== '') blocks.push({ type: 'code', language: name!.slice(0, 40), text: code, lines: [] })
      continue
    }
    if (line.trim() === '' || RULE.test(line)) {
      endParagraph()
      continue
    }
    const last = blocks.at(-1)
    const alone = paragraph.length === 0 ? onlyLines(line, ranges) : null
    if (alone && last) {
      const claim = last.type === 'code' ? last : last.type === 'text' ? last.claims.at(-1)! : last.type === 'list' ? last.items.at(-1)! : last.type === 'table' ? last.rows.at(-1) : null
      if (claim) addTo(claim as WikiClaim, alone)
      continue
    }
    const head = HEADING.exec(line)
    if (head) {
      endParagraph()
      const words = plainOf((head[2] ?? '').replace(LINES_RE, ''))
      if (words !== '') blocks.push({ type: 'heading', text: words.slice(0, TEXT_LIMITS.headingChars) })
      continue
    }
    const item = ITEM.exec(line)
    if (item) {
      endParagraph()
      let words = item[2]!
      while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]!) && !ITEM.test(lines[i + 1]!) && !FENCE.test(lines[i + 1]!)) words += ` ${lines[++i]!.trim()}`
      const claim = wholeOf(words, ranges)
      if (wordsOf(claim.spans).trim() === '') continue
      const isOrdered = item[1] !== undefined
      const before = blocks.at(-1)
      if (before?.type === 'list' && before.isOrdered === isOrdered && isListAbove(lines, i)) before.items.push(claim)
      else blocks.push({ type: 'list', isOrdered, items: [claim] })
      continue
    }
    const row = TABLE_ROW.exec(line)
    if (row && line.trim().length > 1) {
      endParagraph()
      if (TABLE_RULE.test(line)) continue
      const cells = cellsOf(row[1]!)
      const hasHead = i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]!)
      if (hasHead) {
        blocks.push({ type: 'table', head: cells.map((cell) => spansOf(oneLine(cell.replace(LINES_RE, '')))), rows: [] })
        i++
        continue
      }
      const all: number[] = []
      const read = cells.map((cell) => {
        const claim = wholeOf(cell, ranges)
        for (const n of claim.lines) if (!all.includes(n)) all.push(n)
        return claim.spans
      })
      const before = blocks.at(-1)
      if (before?.type === 'table') before.rows.push({ cells: read, lines: all })
      else blocks.push({ type: 'table', head: null, rows: [{ cells: read, lines: all }] })
      continue
    }
    paragraph.push(line.replace(/^\s*>\s?/, '').trim())
  }
  endParagraph()
  return { blocks: blocks.slice(0, TEXT_LIMITS.blocks), ranges: ranges.all }
}

/** A model likes to give the lines a column of their own. They stand behind the row, so nothing is left in it. */
export function withoutEmptyColumns(section: ReadSection): ReadSection {
  const blocks = section.blocks.map((block): WikiBlock => {
    if (block.type !== 'table' || block.rows.length === 0) return block
    const width = Math.max(...block.rows.map((row) => row.cells.length))
    const isFull = Array.from({ length: width }, (_, i) => block.rows.some((row) => wordsOf(row.cells[i] ?? []).trim() !== ''))
    if (!isFull.includes(false) || !isFull.includes(true)) return block
    const full = <T,>(cells: readonly T[]): T[] => cells.filter((_, i) => isFull[i] ?? true)
    return { ...block, head: block.head && full(block.head), rows: block.rows.map((row) => ({ ...row, cells: full(row.cells) })) }
  })
  return { ...section, blocks }
}

/** Whether the item at `i` goes on with the list above it: between two lists stands something else. */
function isListAbove(lines: readonly string[], i: number): boolean {
  for (let above = i - 1; above >= 0; above--) {
    const line = lines[above]!
    if (line.trim() === '') continue
    return ITEM.test(line) || /^\s{2,}\S/.test(line) || /^\s*\[\[/.test(line)
  }
  return false
}

// ── what is shown ───────────────────────────────────────────────────────────

/** `shows`: whether a range is there and shows what it is named for; by default every one that is named. */
export function founded(section: ReadSection, shows: (range: LineRange) => boolean = () => true): ReadSection {
  const good = section.ranges.map((range) => shows(range))
  const those = (lines: readonly number[]): number[] => lines.filter((n) => good[n])
  const blocks = section.blocks.flatMap((block): WikiBlock[] => {
    switch (block.type) {
      case 'heading':
        return [block]
      case 'code': {
        const lines = those(block.lines)
        return lines.length > 0 ? [{ ...block, lines }] : []
      }
      case 'text': {
        const claims = block.claims.map((claim) => ({ ...claim, lines: those(claim.lines) }))
        const kept = claims.flatMap((claim, i): WikiClaim[] => {
          if (claim.lines.length > 0) return [claim]
          // it had lines of its own, and they show nothing
          if (block.claims[i]!.lines.length > 0) return []
          const next = claims.slice(i + 1, i + 1 + TEXT_LIMITS.sharing).findIndex((other, k) => other.lines.length > 0 || block.claims[i + 1 + k]!.lines.length > 0)
          const lines = next < 0 ? [] : claims[i + 1 + next]!.lines
          return lines.length > 0 ? [{ ...claim, lines: [...lines] }] : []
        })
        return kept.length > 0 ? [{ ...block, claims: kept }] : []
      }
      case 'list': {
        const items = block.items.map((item) => ({ ...item, lines: those(item.lines) })).filter((item) => item.lines.length > 0)
        return items.length > 0 ? [{ ...block, items }] : []
      }
      case 'table': {
        const rows = block.rows.map((row) => ({ ...row, lines: those(row.lines) })).filter((row) => row.lines.length > 0)
        return rows.length > 0 ? [{ ...block, rows }] : []
      }
      case 'picture':
        return foundedPicture(block, those)
    }
  })
  return compact({ blocks: withoutLonelyHeadings(blocks), ranges: section.ranges })
}

function foundedPicture(picture: Picture, those: (lines: readonly number[]) => number[]): Picture[] {
  const arrows = picture.arrows.map((arrow) => ({ ...arrow, lines: those(arrow.lines) })).filter((arrow) => arrow.lines.length > 0)
  const boxes = picture.boxes.map((box, i) => ({ ...box, lines: those(box.lines), i }))
  const kept = boxes.filter((box) => box.lines.length > 0 || arrows.some((arrow) => arrow.from === box.i || arrow.to === box.i))
  // one box alone is no picture
  if (kept.length < 2) return []
  const place = new Map(kept.map((box, i) => [box.i, i]))
  return [{ type: 'picture', boxes: kept.map(({ name, lines }) => ({ name, lines })), arrows: arrows.map((arrow) => ({ ...arrow, from: place.get(arrow.from)!, to: place.get(arrow.to)! })) }]
}

const withoutLonelyHeadings = (blocks: readonly WikiBlock[]): WikiBlock[] => blocks.filter((block, i) => block.type !== 'heading' || (blocks[i + 1] !== undefined && blocks[i + 1]!.type !== 'heading'))

/** Every list of numbers in the blocks, in their order. */
export function linesIn(blocks: readonly WikiBlock[]): number[][] {
  return blocks.flatMap((block): number[][] => {
    switch (block.type) {
      case 'heading':
        return []
      case 'code':
        return [block.lines]
      case 'text':
        return block.claims.map((claim) => claim.lines)
      case 'list':
        return block.items.map((item) => item.lines)
      case 'table':
        return block.rows.map((row) => row.lines)
      case 'picture':
        return [...block.boxes.map((box) => box.lines), ...block.arrows.map((arrow) => arrow.lines)]
    }
  })
}

/** The same with other numbers. */
export function withLines(blocks: readonly WikiBlock[], change: (lines: readonly number[]) => number[]): WikiBlock[] {
  return blocks.map((block): WikiBlock => {
    switch (block.type) {
      case 'heading':
        return block
      case 'code':
        return { ...block, lines: change(block.lines) }
      case 'text':
        return { ...block, claims: block.claims.map((claim) => ({ ...claim, lines: change(claim.lines) })) }
      case 'list':
        return { ...block, items: block.items.map((item) => ({ ...item, lines: change(item.lines) })) }
      case 'table':
        return { ...block, rows: block.rows.map((row) => ({ ...row, lines: change(row.lines) })) }
      case 'picture':
        return { ...block, boxes: block.boxes.map((box) => ({ ...box, lines: change(box.lines) })), arrows: block.arrows.map((arrow) => ({ ...arrow, lines: change(arrow.lines) })) }
    }
  })
}

/** Without the ranges that nothing names any more. */
function compact({ blocks, ranges }: ReadSection): ReadSection {
  const used = [...new Set(linesIn(blocks).flat())]
  const place = new Map(used.map((n, i) => [n, i]))
  return { blocks: withLines(blocks, (lines) => lines.map((n) => place.get(n)!)), ranges: used.map((n) => ranges[n]!) }
}

// ── things that are said, one by one ────────────────────────────────────────

export interface Said {
  words: string
  lines: number[]
}

/** Sentences that follow each other and are shown by the same lines name them once, behind the last one. */
export const isShownWithNext = (claims: readonly WikiClaim[], n: number): boolean => {
  const [own, next] = [claims[n]!.lines, claims[n + 1]?.lines]
  return next !== undefined && own.length === next.length && own.every((line) => next.includes(line))
}

/** What the section says and its lines show, one after the other, for whoever checks it. */
export function saidIn(blocks: readonly WikiBlock[]): Said[] {
  return blocks.flatMap((block): Said[] => {
    switch (block.type) {
      case 'heading':
        return []
      case 'code':
        return [{ words: `Command or code: ${block.text}`, lines: block.lines }]
      case 'text':
        return block.claims.map((claim) => ({ words: wordsOf(claim.spans), lines: claim.lines }))
      case 'list':
        return block.items.map((item) => ({ words: wordsOf(item.spans), lines: item.lines }))
      case 'table':
        return block.rows.map((row) => ({ words: row.cells.map((cell, i) => (block.head?.[i]?.length ? `${wordsOf(block.head[i])}: ${wordsOf(cell)}` : wordsOf(cell))).join(' | '), lines: row.lines }))
      case 'picture':
        return [
          ...block.boxes.map((box) => ({ words: `A part that is called "${box.name}"`, lines: box.lines })),
          ...block.arrows.map((arrow) => ({ words: `"${block.boxes[arrow.from]!.name}" → "${block.boxes[arrow.to]!.name}"${arrow.label ? `: ${arrow.label}` : ''}`, lines: arrow.lines })),
        ]
    }
  })
}

/** The section without the things that `isShown` says no to; the numbers are the places in `saidIn`. */
export function withoutSaid(section: ReadSection, isShown: (place: number) => boolean): ReadSection {
  let place = 0
  const asked = withLines(section.blocks, (lines) => (isShown(place++) ? [...lines] : []))
  // what lost its lines here takes none from the sentence after it
  const blocks = asked.map((block, i): WikiBlock => (block.type === 'text' ? { ...block, claims: block.claims.filter((claim, k) => claim.lines.length > 0 || (section.blocks[i] as typeof block).claims[k]!.lines.length === 0) } : block))
  return founded({ blocks, ranges: section.ranges })
}

// ── as text again ───────────────────────────────────────────────────────────

/** The section as it is kept: read again, it says the same. */
export function writtenSection({ blocks, ranges }: ReadSection): string {
  const shown = (lines: readonly number[]): string => (lines.length === 0 ? '' : ` ${namedInText(lines.map((n) => ranges[n]!))}`)
  const row = (cells: readonly string[]) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`
  return blocks
    .map((block): string => {
      switch (block.type) {
        case 'heading':
          return `### ${block.text}`
        case 'code':
          return `\`\`\`${block.language}\n${block.text}\n\`\`\`${block.lines.length > 0 ? `\n${shown(block.lines).trim()}` : ''}`
        case 'text':
          return block.claims.map((claim) => `${textOfSpans(claim.spans)}${shown(claim.lines)}`).join(' ')
        case 'list':
          return block.items.map((item, i) => `${block.isOrdered ? `${i + 1}.` : '-'} ${textOfSpans(item.spans).trim()}${shown(item.lines)}`).join('\n')
        case 'table':
          return [
            ...(block.head ? [row(block.head.map(textOfSpans)), `|${' --- |'.repeat(block.head.length)}`] : []),
            ...block.rows.map((r) => row(r.cells.map((cell, i) => `${textOfSpans(cell)}${i === r.cells.length - 1 ? shown(r.lines) : ''}`))),
          ].join('\n')
        case 'picture':
          return [
            '```picture',
            ...block.boxes.flatMap((box, i) => (box.lines.length > 0 || !block.arrows.some((arrow) => arrow.from === i || arrow.to === i) ? [`${box.name}${shown(box.lines)}`] : [])),
            ...block.arrows.map((arrow) => `${block.boxes[arrow.from]!.name} -> ${block.boxes[arrow.to]!.name}${arrow.label ? `: ${arrow.label}` : ''}${shown(arrow.lines)}`),
            '```',
          ].join('\n')
      }
    })
    .join('\n\n')
}
