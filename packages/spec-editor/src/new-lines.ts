/**
 * Where a text goes that a program suggests at a quote (`suggest_spec_change`) and that has lines of its own: a further
 * criterion, a heading with its text, a list in place of a line of guidance. Written into the quoted text it would stand
 * inside that line, and an accepted criterion would be no criterion (`proposeSuggestion`: a line break there is a soft
 * one), so it is suggested as whole blocks beside the quoted one (`proposeBlockSuggestion`).
 *
 * A list is one block, and its items cannot be suggested one by one: a new item goes after the last one, with a number
 * above every one the list has, since the ID of a criterion or a task never changes. A list whose numbers have a gap is
 * several blocks in the document, one beside the other, and one list to its reader. For the same reason a new text for an
 * item that begins with another number is refused, and not written under the old one. Criteria that a program writes after
 * a line break without their numbers get the next free ones: as a soft line break they would become a part of the quoted one.
 * At the heading of a requirement, which stands for all of it, a further criterion goes after its last one, not above its story.
 *
 * A quote of several lines (two items of a list) gets its new words line by line, each in the line it belongs to. In a
 * table the text is read as the Markdown it was written for: it takes the place of the quote in the table's Markdown, so
 * that a further row is a row and not a word of the cell before it.
 */
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import { Transform } from '@tiptap/pm/transform'
import type { JSONContent } from '@tiptap/core'
import { isStrictEars } from '@nexgile/spec-model/ears'
import { criterionLanguage } from '@nexgile/spec-model/ears-languages'
import { serializeSpecDoc } from './codec.ts'
import { itemNumbers } from './serialize.ts'
import { atxHeading, FENCE_OPEN, indentOf, isBlank, isQuoteLine, listMarker, taskLine } from './lines.ts'
import { N } from './nodes.ts'
import { requirementOfHeading } from './quality-section.ts'
import { isSuggestionMark } from './suggestions.ts'
import { splitTableRow } from './tables.ts'

export type NewLinesPlace =
  /** As whole blocks: those between `from` and `to` go, `markdown` is added at `to`. */
  | { from: number; to: number; markdown: string }
  /** The lines of a quote, each with its own new words and without the marks of its block: one suggestion with these replacements. */
  | { lines: Array<{ from: number; to: number; text: string }> }
  /** It belongs into the quoted text as it is: it has no lines of its own, or the quote is in code or it is about the words of a table's cell. */
  | 'inline'
  /** Its first line is indented under a list item, which has no place of its own. */
  | { refused: 'under_item' }
  /** The list has an item of this number; `next` is free. */
  | { refused: 'number_taken'; number: number; next: number }
  /** The list goes on past this number, and a new item stands after the last one; `next` is free. */
  | { refused: 'number_passed'; number: number; next: number }
  /** The new words of an item begin with another number than the item has. */
  | { refused: 'number_kept'; number: number; given: number }
  /** Criteria without a number, for a list whose items have none that could be counted on. */
  | { refused: 'no_number' }
  /** A replacement adds lines, and the quote is only a part of its block. */
  | { refused: 'part_replaced' }
  /** An insert goes on in the quoted line, and has further blocks below it. */
  | { refused: 'part_inserted' }
  /** The quote has several lines and the text another number of them: nobody could say which is for which. */
  | { refused: 'lines_replaced'; quoted: number; given: number }
  /** A row the text makes in a table does not have the table's number of cells. */
  | { refused: 'row_cells'; columns: number }
  /** The rows it takes the place of, or adds to, have changes that wait. */
  | { refused: 'table_waits' }

const LISTS: readonly string[] = [N.specTaskList, N.bulletList, N.orderedList]
const TEXTS: readonly string[] = [N.paragraph, N.heading]

const startsBlock = (line: string): boolean => listMarker(line) !== undefined || atxHeading(line) !== undefined || isQuoteLine(line) || FENCE_OPEN.test(line) || line.startsWith('|')

/**
 * The lines of `text` from the first one with words, and whether they begin a block of their own after a line break;
 * `heading`: they follow a heading, which ends with its line.
 */
function newLinesOf(text: string, heading = false): { markdown: string; first: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const at = lines.findIndex((line) => !isBlank(line))
  if (at === -1) return null
  if (heading ? !lines.some((line, i) => i > 0 && !isBlank(line)) : !isBlank(lines[0]!)) return null
  // one line break before plain words is a soft one, as in the Markdown
  if (!heading && at < 2 && !startsBlock(lines[at]!)) return null
  return { markdown: `${lines.slice(at).join('\n').trimEnd()}\n`, first: lines[at]! }
}

const isCriterion = (line: string): boolean => {
  const language = criterionLanguage(line)
  return language !== null && isStrictEars(line, language)
}

/** The criteria of a text that is nothing else, each on a line of its own after a line break and without its number; null for any other text. */
function criteriaOf(text: string): string[] | null {
  const [before, ...rest] = text.replace(/\r\n?/g, '\n').split('\n')
  const lines = rest.map((line) => line.trim()).filter((line) => line !== '')
  return isBlank(before!) && lines.length > 0 && lines.every((line) => !startsBlock(line) && isCriterion(line)) ? lines : null
}

/** The words of a text before the first further line that begins a block, and the text from there; null when it has none. */
export function furtherBlocks(text: string): { first: string; further: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const at = lines.findIndex((line, i) => i > 0 && !isBlank(line) && (startsBlock(line) || isBlank(lines[i - 1]!)))
  return at === -1 ? null : { first: lines.slice(0, at).join('\n').trimEnd(), further: lines.slice(at).join('\n').trimEnd() }
}

/** Whether the text of a change has lines of its own, wherever it goes, begins with the mark of a block or replaces several lines: only then is `newLinesPlace` worth asking. */
export const hasNewLines = (kind: 'insert' | 'replace', text: string, quoted: string): boolean =>
  kind === 'insert' ? newLinesOf(text, true) !== null : startsBlock(text.trimStart()) || furtherBlocks(text) !== null || quoted.trim().includes('\n')

const isPendingInsert = (node: ProseMirrorNode) => typeof node.attrs.suggestion === 'string' && node.attrs.suggestion.startsWith('insert:')

/** The numbers of a list's items (`4.`) and tasks (`- [ ] 4. …`), without what is nested. */
function numbersOf(list: ProseMirrorNode): number[] {
  // an item keeps the number that was written, also after a gap
  if (list.type.name === N.orderedList) return itemNumbers(list.toJSON() as JSONContent)
  const out: number[] = []
  list.forEach((item) => {
    if (item.attrs.indent) return
    else if (item.type.name === N.specTaskItem) out.push(Number.parseInt(String(item.attrs.id ?? ''), 10))
    else if (/^\d/.test(String(item.attrs.marker ?? ''))) out.push(Number.parseInt(String(item.attrs.marker), 10))
  })
  return out.filter(Number.isInteger)
}

const numberOf = (line: string): number | null => {
  const marker = listMarker(line)
  if (marker?.ordered) return marker.start
  const id = taskLine(line)?.id
  return id && /^\d+$/.test(id) ? Number(id) : null
}

/**
 * The first task of a text that has the number of a task the document has already, wherever both stand: a task that begins below a
 * paragraph of the text, or above the list, would be a second one of its number once somebody accepts it. Null when none has, and for a
 * document that begins its numbers again in each of its parts.
 */
function takenTask(doc: ProseMirrorNode, markdown: string): Extract<NewLinesPlace, { refused: 'number_taken' }> | null {
  const has: number[] = []
  doc.descendants((node) => {
    if (node.type.name === N.specTaskItem && !node.attrs.indent && /^\d+$/.test(String(node.attrs.id ?? ''))) has.push(Number(node.attrs.id))
  })
  if (new Set(has).size < has.length) return null
  const number = markdown.split('\n').filter((line) => indentOf(line) < 2 && taskLine(line)).map(numberOf).find((one) => one !== null && has.includes(one))
  return number === undefined || number === null ? null : { refused: 'number_taken', number, next: Math.max(...has) + 1 }
}

/** The number of the item whose text begins at `pos`; null where no numbered item begins. */
function itemNumberAt(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos)
  if ($pos.parentOffset !== 0) return null
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    const list = $pos.node(depth)
    if (!LISTS.includes(list.type.name)) continue
    // a further paragraph of the item, or a list in it
    if ($pos.pos !== $pos.start(depth + 1) + ($pos.depth - depth - 1)) return null
    if (list.type.name === N.orderedList) return itemNumbers(list.toJSON() as JSONContent)[$pos.index(depth)]!
    const item = $pos.node(depth + 1)
    const written = String((item.type.name === N.specTaskItem ? item.attrs.id : item.attrs.marker) ?? '')
    return /^\d+[.)]?$/.test(written) ? Number.parseInt(written, 10) : null
  }
  return null
}

/** The number that new words of the text at `from`..`to` give it, when it has another one: a suggestion changes words, never a number. */
function otherNumber(doc: ProseMirrorNode, range: { from: number; to: number }, line: string): Extract<NewLinesPlace, { refused: 'number_kept' }> | null {
  const [number, given] = [itemNumberAt(doc, range.from), numberOf(line.trim())]
  if (number === null || given === null || number === given) return null
  // "9. January" is a date and not the item's number
  return numberOf(doc.textBetween(range.from, range.to, '\n', '\n')) === null ? { refused: 'number_kept', number, given } : null
}

/**
 * The first and the last of the lists beside each other that are one list to a reader, `index` being one of them: a list
 * whose numbers have a gap is several blocks. One that begins with 1, or has no numbers, is another list.
 */
function listRun(doc: ProseMirrorNode, index: number): { first: number; last: number } {
  const goesOn = (i: number) => i > 0 && i < doc.childCount && LISTS.includes(doc.child(i).type.name) && LISTS.includes(doc.child(i - 1).type.name) && (numbersOf(doc.child(i))[0] ?? 1) !== 1
  let [first, last] = [index, index]
  while (goesOn(first)) first--
  while (goesOn(last + 1)) last++
  return { first, last }
}

/** Where the block `index` ends. */
function endOf(doc: ProseMirrorNode, index: number): number {
  let end = 0
  for (let i = 0; i <= index; i++) end += doc.child(i).nodeSize
  return end
}

/**
 * The place after the block `index`, which ends at `end`, for a text that begins with the line `first`: after what others
 * suggested there already, so that two new criteria keep their order.
 *
 * Two kinds of blocks that wait below the quote are not "there":
 * - Those of a suggestion that is above or in the quote, too. A document that the agent proposed as a whole waits as one
 *   suggestion until somebody accepts it, and a criterion for its first requirement would go to the end of the document.
 * - A section that waits (a heading and what follows it), unless the text is a section of the same level or a higher one:
 *   a further criterion of the last requirement would go into the new requirement below it.
 */
function afterBlock(doc: ProseMirrorNode, index: number, end: number, first: string): { from: number; to: number; next: number } {
  const around = new Set<unknown>()
  for (let i = 0; i <= index; i++) if (isPendingInsert(doc.child(i))) around.add(doc.child(i).attrs.suggestion)
  const level = atxHeading(first)?.level ?? Infinity
  let next = index + 1
  let to = end
  while (next < doc.childCount) {
    const block = doc.child(next)
    if (!isPendingInsert(block) || around.has(block.attrs.suggestion)) break
    if (block.type.name === N.heading && Number(block.attrs.level ?? 1) < level) break
    to += block.nodeSize
    next++
  }
  return { from: to, to, next }
}

const isRowLine = (line: string) => line.trimStart().startsWith('|')
/** Stand for the two ends of the quote in the Markdown of its table. */
const [QUOTE_FROM, QUOTE_TO] = ['\ue000', '\ue001']

/** `text` for the cells from `$from` to `$to`: its pipes at the edges of a row are the table's own, and cells written one to a line stand side by side. */
function cellsText(text: string, $from: ResolvedPos, $to: ResolvedPos): string {
  const [row, index] = [$from.depth - 1, $to.depth - 1]
  let out = text.trim()
  if (!/(?<!\\)\|/.test(out)) {
    const lines = out.split('\n').filter((line) => !isBlank(line))
    if ($from.node(row) === $to.node(row) && lines.length === $to.index(index) - $from.index(row) + 1) return lines.join(' | ')
  }
  if ($from.index(row) === 0 && $from.parentOffset === 0) out = out.replace(/^\|/, '')
  if ($to.index(index) === $to.node(index).childCount - 1 && $to.parentOffset === $to.parent.content.size) out = out.replace(/(?<!\\)\|$/, '')
  return out.trim()
}

/** `text` for a quote of the words between the ticks of a code (`quoted` has them): a tick that it closes or opens itself has its other half there. */
function withTicks(text: string, quoted: string): string {
  const half = (line: string) => (line.match(/`/g)?.length ?? 0) % 2 === 1
  const lines = text.split('\n')
  const [opens, closes] = [/^`+/.exec(quoted)?.[0] ?? '', /`+$/.exec(quoted)?.[0] ?? '']
  return `${half(lines[0]!) ? opens : ''}${text}${half(lines.at(-1)!) ? closes : ''}`
}

/** Where a text goes whose quote is in the table at `start`: `inline` while it is about the words of one cell. */
function tablePlace(doc: ProseMirrorNode, start: number, input: { kind: 'insert' | 'replace'; from: number; to: number; text: string }): NewLinesPlace {
  const [$from, $to] = [doc.resolve(input.kind === 'insert' ? input.to : input.from), doc.resolve(input.to)]
  const text = input.text.replace(/\r\n?/g, '\n')
  const given = text.split('\n')
  if ($from.sameParent($to) && !given.slice(1).some(isRowLine)) return 'inline'
  const table = doc.nodeAt(start)!
  const columns = table.child(0).childCount
  const [first, last] = [$from.index(1), $to.index(1)]
  // a row that only waits is not in the Markdown yet
  for (let i = first; i <= last; i++) if (isPendingInsert(table.child(i))) return { refused: 'table_waits' }
  const tr = new Transform(doc).insert(input.to, doc.type.schema.text(QUOTE_TO)).insert($from.pos, doc.type.schema.text(QUOTE_FROM))
  const lines = serializeSpecDoc({ type: 'doc', content: [tr.doc.nodeAt(start)!.toJSON()] }, { eol: '\n', finalNewline: true }).trimEnd().split('\n')
  const row = lines.findIndex((line) => line.includes(QUOTE_TO))
  let markdown: string
  if (input.kind === 'insert' && /^[ \t|]*$/.test(given[0]!)) {
    // rows after the quoted one; after the header they stand below its line of dashes
    const rows = given.slice(1).filter((line) => !isBlank(line)).map((line) => `${line.trim().replace(/(?<!\\)\|$/, '').trimEnd()} |`)
    lines.splice(Math.max(row, 1) + 1, 0, ...rows)
    markdown = lines.join('\n').replace(QUOTE_FROM, '').replace(QUOTE_TO, '')
  } else {
    const all = lines.join('\n')
    const [from, to] = [all.indexOf(QUOTE_FROM), all.indexOf(QUOTE_TO)]
    const given = input.kind === 'insert' ? text.trimEnd() : withTicks(cellsText(text, $from, $to), all.slice(from + 1, to))
    markdown = `${all.slice(0, from)}${given}${all.slice(to + 1)}`
  }
  const made = markdown.split('\n')
  if (made.some((line) => !isRowLine(line) || splitTableRow(line).length !== columns)) return { refused: 'row_cells', columns }
  if (made.length !== lines.length && input.kind === 'replace') {
    let waits = false
    for (let i = first; i <= last; i++) {
      table.child(i).descendants((node) => {
        waits ||= node.marks.some(isSuggestionMark)
      })
    }
    if (waits) return { refused: 'table_waits' }
  }
  return { from: start, to: start + table.nodeSize, markdown: `${markdown}\n` }
}

/** The words of a line without the marks its block has anyway: a bullet, a number, a task's box, a heading's `#`s. */
const wordsOf = (line: string): string => line.trim().replace(/^(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+(?:\d+(?:\.\d+)*\.?[ \t]+)?)?)/, '')

/** The replacement of a quote that goes over several lines, each a block of text of its own. */
function linesPlace(doc: ProseMirrorNode, input: { from: number; to: number; text: string }): NewLinesPlace {
  const quoted: Array<{ from: number; to: number }> = []
  let code = false
  doc.nodesBetween(input.from, input.to, (node, pos) => {
    if (!node.isTextblock) return true
    code ||= node.type.spec.code === true
    const range = { from: Math.max(input.from, pos + 1), to: Math.min(input.to, pos + 1 + node.content.size) }
    if (range.from < range.to) quoted.push(range)
    return false
  })
  const text = input.text.replace(/\r\n?/g, '\n').trim()
  const lines = text.split('\n').filter((line) => !isBlank(line))
  // one line for all of them joins them
  if (code || quoted.length < 2 || lines.length === 1) return 'inline'
  const paragraphs = text.split(/\n(?:[ \t]*\n)+/)
  const given = [lines, paragraphs].find((parts) => parts.length === quoted.length)
  if (given) return quoted.map((range, i) => otherNumber(doc, range, given[i]!)).find((refused) => refused !== null) ?? { lines: quoted.map((range, i) => ({ ...range, text: wordsOf(given[i]!) })) }
  const [first, last] = [doc.resolve(input.from), doc.resolve(input.to)]
  // whole paragraphs and headings become what the text says, however many it has
  if (first.depth === 1 && last.depth === 1 && first.parentOffset === 0 && last.parentOffset === last.parent.content.size && TEXTS.includes(first.parent.type.name) && TEXTS.includes(last.parent.type.name)) {
    let texts = true
    for (let i = first.index(0); i <= last.index(0); i++) texts &&= TEXTS.includes(doc.child(i).type.name)
    if (texts) return { from: first.before(1), to: last.after(1), markdown: `${text}\n` }
  }
  return { refused: 'lines_replaced', quoted: quoted.length, given: lines.length }
}

/**
 * A replacement of one block that begins with a mark: `3. WHEN …` for the words of item 3, `### Name` for those of a
 * heading, or a heading in the place of a paragraph. Written into the quoted words the mark would be two signs of the text.
 */
function markedPlace(doc: ProseMirrorNode, input: { from: number; to: number; text: string }): NewLinesPlace {
  const [$from, $to, text] = [doc.resolve(input.from), doc.resolve(input.to), input.text.trim()]
  // the words themselves may begin so: "2026. was a good year"
  if ($from.parentOffset !== 0 || !startsBlock(text) || startsBlock($from.parent.textContent)) return 'inline'
  const block = doc.child($from.index(0))
  const heading = atxHeading(text)
  const same = heading ? block.type.name === N.heading && heading.level === Number(block.attrs.level ?? 1) : LISTS.includes(block.type.name) && listMarker(text) !== undefined
  if (same) return { lines: [{ from: input.from, to: input.to, text: wordsOf(text) }] }
  if (!TEXTS.includes(block.type.name) || $to.parentOffset !== $to.parent.content.size) return heading ? { refused: 'part_replaced' } : 'inline'
  return text.startsWith('|') ? 'inline' : { from: $from.before(1), to: $to.after(1), markdown: `${text}\n` }
}

/**
 * The requirement whose heading is the block `index`: its list of criteria, the last numbered one that it has, and its last block. Null for
 * every other block. What waits there as a suggestion belongs to it.
 */
function requirementAt(doc: ProseMirrorNode, index: number): { list: number | null; last: number } | null {
  const heading = doc.child(index)
  if (!requirementOfHeading(heading)) return null
  const level = Number(heading.attrs.level ?? 1)
  let list: number | null = null
  let last = index
  for (let i = index + 1; i < doc.childCount; i++) {
    const block = doc.child(i)
    if (block.type.name === N.heading && Number(block.attrs.level ?? 1) <= level) break
    if (block.type.name === N.orderedList) list = i
    last = i
  }
  return { list, last }
}

/** The items of a text whose first one has the number `given`, numbered from `next` on. */
export const numberedFrom = (text: string, given: number, next: number): string => text.replace(/^( ?(?:[-*+] \[[ xX]\] )?)(\d{1,6})(?=[.)][ \t])/gm, (_, before: string, n: string) => `${before}${Number(n) - given + next}`)

/** `newLinesPlace` of an insert; an item whose number is taken by now, or passed, gets the next free one. */
export function insertPlace(doc: ProseMirrorNode, input: { from: number; to: number; text: string }): NewLinesPlace {
  const place = newLinesPlace(doc, { kind: 'insert', ...input })
  return place !== 'inline' && 'refused' in place && 'next' in place ? newLinesPlace(doc, { kind: 'insert', ...input, text: numberedFrom(input.text, place.number, place.next) }) : place
}

/**
 * What somebody adds in words of their own to the passage at `to`, as a text to insert there: nothing goes on in the line of a heading, so
 * it stands below it, and for a requirement it is a further criterion of it (`insertPlace` gives it its number).
 */
export function ownWordsAt(doc: ProseMirrorNode, to: number, text: string): string {
  const $to = doc.resolve(to)
  const words = text.trim()
  if ($to.depth === 0 || $to.parent.type.name !== N.heading) return /^[\p{L}\p{N}("'„“«]/u.test(words) ? ` ${words}` : words
  return startsBlock(words) || !requirementOfHeading($to.parent) ? `\n${words}` : `\n1. ${words.replace(/\s*\n\s*/g, ' ')}`
}

/** Where the text of an insert or a replacement goes whose quote was found at `from`..`to`. */
export function newLinesPlace(doc: ProseMirrorNode, input: { kind: 'insert' | 'replace'; from: number; to: number; text: string }): NewLinesPlace {
  const $to = doc.resolve(input.to)
  if ($to.depth === 0 || $to.parent.type.spec.code) return 'inline'
  const index = $to.index(0)
  const block = doc.child(index)
  const isList = LISTS.includes(block.type.name)
  const start = $to.before(1)
  if (block.type.name === N.specTable && (input.kind === 'insert' || doc.resolve(input.from).index(0) === index)) {
    // no cell holds a heading, a list or a paragraph of its own: they stand below the table
    const below = input.kind === 'insert' ? newLinesOf(input.text) : null
    if (below === null || isRowLine(below.first)) return tablePlace(doc, start, input)
    const { from, to } = afterBlock(doc, index, start + block.nodeSize, below.first)
    return { from, to, markdown: below.markdown }
  }
  if (input.kind === 'replace' && !doc.resolve(input.from).sameParent($to)) return linesPlace(doc, input)
  if (!isList && !TEXTS.includes(block.type.name)) return 'inline'

  if (input.kind === 'replace') {
    if (furtherBlocks(input.text) === null) {
      const [, ...more] = input.text.trim().split('\n')
      // two criteria in the place of one would be one criterion with two rules
      if (isList && more.some((line) => isCriterion(line.trim())) && !doc.textBetween(input.from, input.to, '\n', '\n').includes('\n')) return { refused: 'part_replaced' }
      return (isList && otherNumber(doc, input, input.text.trim().split('\n')[0]!)) || markedPlace(doc, input)
    }
    // the lines of one paragraph are replaced by what the program wrote for all of them; an item of a list stays one
    const items = input.text.trim().split('\n').slice(1).some((line) => indentOf(line) < 2 && listMarker(line) !== undefined)
    if (doc.textBetween(input.from, input.to, '\n', '\n').includes('\n') && !(isList && items)) return 'inline'
    if (isList || input.from !== start + 1 || input.to !== start + block.nodeSize - 1) return { refused: 'part_replaced' }
    // the words of a heading, quoted without its marks, stay a heading
    const marks = block.type.name === N.heading && !input.text.split('\n').some((line) => atxHeading(line) !== undefined) ? `${'#'.repeat(Number(block.attrs.level ?? 1))} ` : ''
    return { from: start, to: start + block.nodeSize, markdown: `${marks}${input.text.trim()}\n` }
  }

  const requirement = isList ? null : requirementAt(doc, index)
  const criteria = isList || (requirement && requirement.list !== null) ? criteriaOf(input.text) : null
  const lines = criteria ? { markdown: '', first: criteria[0]! } : newLinesOf(input.text, block.type.name === N.heading)
  // its first line would go on in the quoted one, and a diagram or a list below it would become words of that line
  if (!lines) return furtherBlocks(input.text.replace(/^\r?\n/, '')) ? { refused: 'part_inserted' } : 'inline'
  if (isList && indentOf(lines.first) >= 2) return { refused: 'under_item' }
  const number = numberOf(lines.first)
  let place = afterBlock(doc, index, start + block.nodeSize, lines.first)
  if (number !== null || criteria) {
    // the list the item is for: the quoted one, that of the quoted requirement, or the one below the quoted heading
    const list = isList ? index : requirement ? requirement.list : place.next < doc.childCount && LISTS.includes(doc.child(place.next).type.name) ? place.next : null
    const run = list === null ? { first: index, last: index } : listRun(doc, list)
    // a numbered item goes after the last one, also when the numbers of the list have a gap
    if (list !== null) place = afterBlock(doc, run.last, endOf(doc, run.last), lines.first)
    else if (requirement) place = afterBlock(doc, requirement.last, endOf(doc, requirement.last), lines.first)
    const taken: number[] = []
    for (let i = run.first; i <= place.next && i < doc.childCount; i++) if (LISTS.includes(doc.child(i).type.name)) taken.push(...numbersOf(doc.child(i)))
    const free = Math.max(0, ...taken) + 1
    if (criteria) return taken.length === 0 ? { refused: 'no_number' } : { from: place.to, to: place.to, markdown: criteria.map((line, i) => `${free + i}. ${line}\n`).join('') }
    if (taken.includes(number!)) return { refused: 'number_taken', number: number!, next: free }
    if (number! < free) return { refused: 'number_passed', number: number!, next: free }
  }
  return takenTask(doc, lines.markdown) ?? { from: place.to, to: place.to, markdown: lines.markdown }
}
