/** The words of a document: other ones in their place, new ones, some that go, and how they look. */
import { BadInput } from '../../../calls/fill.ts'
import type { Json, JsonObject } from '../../../json.ts'
import { isText } from '../../common.ts'
import type { AppFunction, FunctionParts } from '../../index.ts'
import type { Show, ShownPart } from '../../shown.ts'
import { isFree, keptOf, type Line, lineOf, own, putBlocks, takeBlocks, type Target } from './blocks.ts'
import { Draft, replaceIn, type Styled, type Turn, turnsAfter, unitsOf, whereOf } from './edit.ts'
import { changeDocument, type Plan, type Seen } from './engine.ts'
import { Compared, holdTo, showing } from './goes.ts'
import { blockShown, shownOf } from './markdown.ts'
import { Marks, type Spot } from './marks.ts'
import { type Block, type Doc, type ListKind, type Paragraph, paragraphsIn, type Part, partsIn, type Row, type Tab, THING, wordsOf } from './model.ts'
import type { NewRow } from './tables.ts'
import { blocksOf, FONT_OF_CODE, type NewBlock, placeAt, PRESETS, rangeAt, styleParagraph, styleText, tellOfTicks, typed } from './write.ts'

// ── What takes a change back ─────────────────────────────────────────────────

/** One thing that "put-text-back" does. The marks are those after the change that it takes back. */
export type Step =
  | { do: 'words'; at: string; turns: Turn[] }
  /** `line`: an empty one stood there before. */
  | { do: 'take'; at: string[]; line?: Line }
  | { do: 'put'; beside: string; side: 'above' | 'below'; blocks: NewBlock[]; /** The empty line there was left behind, and goes. */ line?: true }
  | { do: 'look'; at: string; style: JsonObject; bullet: { kind: ListKind; level: number } | null; runs: Styled[] }
  | { do: 'cell'; row: string; column: number; blocks: NewBlock[] }
  | { do: 'take-rows'; rows: string[] }
  | { do: 'put-rows'; beside: string; side: 'above' | 'below'; rows: NewRow[] }
  | { do: 'take-column'; table: string; column: number }
  | { do: 'put-column'; table: string; column: number; side: 'left' | 'right'; cells: NewBlock[][] }
  /** `words`: what stands there after the change. Null: nothing, it is gone. */
  | { do: 'take-part'; kind: 'header' | 'footer'; tab: string; words: string }
  | { do: 'fill-part'; kind: 'header' | 'footer'; tab: string; words: string | null; blocks: NewBlock[] }
  | { do: 'take-note'; at: string; from: number }
  | { do: 'take-name'; name: string }

/** More than this is not kept: an agent hears it, and it stands in the record. */
const MOST_KEPT = 200_000
/** `lost`: what nobody but a person can bring back. */
export function beforeOf(steps: readonly Step[], lost: Iterable<string> = []): JsonObject {
  const kept = JSON.stringify(steps)
  const gone = [...lost]
  return { before: { ...(kept.length > MOST_KEPT ? { isTooLong: true } : { steps: kept }), ...(gone.length > 0 && { lost: gone.join(', ') }) } }
}

// ── Finding words ────────────────────────────────────────────────────────────

/** Signs that look alike to whoever reads and types them again. Each one becomes one. */
const alike = (text: string): string => text.replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb]/g, '"').replace(/[\u00a0\u2000-\u200a\u202f\u3000\t\v\n]/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-')
/** Another case can have another length, such as "ß" and "SS": then the sign stays as it is, and no place moves. */
const lower = (text: string): string => Array.from({ length: text.length }, (_, i) => { const one = text[i]!.toLowerCase(); return one.length === 1 ? one : text[i]! }).join('')
/** Where the words stand in a paragraph, one after the other. */
function placesIn(words: string, find: string, isLoose: boolean, anyCase: boolean): number[] {
  const sign = (text: string) => (anyCase ? lower(isLoose ? alike(text) : text) : isLoose ? alike(text) : text)
  const [all, wanted] = [sign(words), sign(find)]
  const places: number[] = []
  for (let at = all.indexOf(wanted); at !== -1; at = all.indexOf(wanted, at + wanted.length)) {
    // half of an emoji is none
    if (!/[\udc00-\udfff]/.test(words[at]!) && !/[\ud800-\udbff]/.test(words[at + wanted.length - 1]!)) places.push(at)
  }
  return places
}

export interface Hit { tab: Tab; part: Part; block: Block; row: Row | null; paragraph: Paragraph; from: number; to: number }
/** Every paragraph with the block, and the row, in which it stands. */
function* everyParagraph(seen: { doc: Doc }, tabs: readonly Tab[], spot?: Spot): Generator<Omit<Hit, 'from' | 'to'>> {
  const inside = function* (tab: Tab, part: Part, blocks: readonly Block[]): Generator<Omit<Hit, 'from' | 'to'>> {
    for (const block of blocks) {
      if (block.kind === 'paragraph') yield { tab, part, block, row: null, paragraph: block }
      if (block.kind === 'table') for (const row of block.rows) for (const cell of row.cells) for (const inner of cell.blocks) {
        if (inner.kind === 'paragraph') yield { tab, part, block, row, paragraph: inner }
        else yield* inside(tab, part, [inner])
      }
    }
  }
  if (!spot) for (const tab of tabs) for (const part of partsIn(tab)) yield* inside(tab, part, part.blocks)
  else for (const one of inside(spot.tab, spot.part, [spot.block])) if (spot.row === null || one.row === spot.row || spot.row.cells.some(({ blocks }) => blocks.includes(one.block))) yield one
}
/** First exactly these signs. Only when they stand nowhere, also those that look like them. */
export function hitsOf(seen: { doc: Doc }, find: string, { tabs = seen.doc.tabs, spot, anyCase = false }: { tabs?: readonly Tab[]; spot?: Spot; anyCase?: boolean } = {}): { hits: Hit[]; isLoose: boolean } {
  const search = (isLoose: boolean): Hit[] => [...everyParagraph(seen, tabs, spot)].flatMap((one) => placesIn(wordsOf(one.paragraph), find, isLoose, anyCase).map((from) => ({ ...one, from, to: from + find.length })))
  const exact = search(false)
  if (exact.length > 0) return { hits: exact, isLoose: false }
  return { hits: search(true), isLoose: true }
}
export function findOf(value: Json | undefined): string {
  const find = typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : ''
  if (find.trim() === '') throw new BadInput('"find" is empty.')
  if (find.includes(THING)) throw new BadInput('"find" holds a sign that stands for something that is no text.')
  // a new line in a paragraph is another sign there
  return find.replaceAll('\n', '\v')
}
const notThere = (find: string, where: string): BadInput => new BadInput(`"${find.replaceAll('\v', ' ').slice(0, 120)}" does not stand ${where}. Nothing was changed. Write the words as people see them, without signs of Markdown, and only from one paragraph.`)

/** The one paragraph that this mark names. */
export function paragraphAt(seen: Seen, mark: Json | undefined): Spot & { block: Paragraph } {
  const spot = seen.find(mark)
  if (spot.block.kind !== 'paragraph') throw new BadInput(`${spot.name} is a ${spot.row ? 'row of a table. "change-table-cell" changes a cell' : spot.block.kind === 'table' ? 'table. Name one of its rows' : 'table of contents, which Google writes itself'}.`)
  return spot as Spot & { block: Paragraph }
}

/** At most so many places are told one by one. */
const MOST_PLACES = 200

// ── Other words ──────────────────────────────────────────────────────────────

const otherWords = (seen: Seen, parts: Pick<FunctionParts, 'input' | 'note'>): Plan & { goes: ShownPart[] } => {
  const { input } = parts
  const compared = new Compared()
  const changes = (Array.isArray(input.changes) ? input.changes : []) as JsonObject[]
  const alone = input.text !== undefined && input.text !== null
  if (alone === changes.length > 0) throw new BadInput(alone ? 'Say one change with "text", or several in "changes".' : 'Say what the new text is: "text".')
  const all = alone ? [input] : changes
  const draft = new Draft()
  const turns = new Map<Paragraph, Turn[]>()
  const touched: Array<{ holder: Block | Row; paragraph: Paragraph }> = []
  const tabs = isText(input.tab) ? [seen.tab(input.tab)] : seen.doc.tabs
  let looked = 0
  const counts = all.map(({ find, block, text, anyCase }): number => {
    const words = String(text ?? '')
    if (!isText(find)) {
      if (!isText(block)) throw new BadInput('Say what is replaced: the words in "find", or a whole block in "block".')
      const spot = paragraphAt(seen, block)
      change(spot, spot.block, null, 0, unitsOf(spot.block).length, words)
      return 1
    }
    const wanted = findOf(find)
    const spot = isText(block) ? seen.find(block) : undefined
    const { hits, isLoose } = hitsOf(seen, wanted, { tabs, anyCase: anyCase === true, ...(spot && { spot }) })
    if (hits.length === 0) throw notThere(wanted, spot ? `in block ${spot.name}` : 'in the document')
    if (isLoose) looked++
    for (const hit of hits) change(hit, hit.paragraph, hit.row, hit.from, hit.to, words)
    return hits.length
  })
  function change({ tab, part, block }: Pick<Hit, 'tab' | 'part' | 'block'>, paragraph: Paragraph, row: Row | null, from: number, to: number, words: string): void {
    compared.add(paragraph, tab, block.kind === 'table' && row ? { table: block, row } : null)
    const turn = replaceIn(draft, { tab, part }, paragraph, from, to, typed(words))
    if (!touched.some((one) => one.paragraph === paragraph)) touched.push({ holder: row ?? block, paragraph })
    if (turn) turns.set(paragraph, [...(turns.get(paragraph) ?? []), turn])
  }
  if (looked > 0) parts.note('Some words stand there with other quotation marks, dashes or blanks than in "find". They were found all the same.')
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  const steps = touched.flatMap(({ paragraph, holder }): Step[] => {
    const some = turns.get(paragraph)
    if (!some) return []
    return [{ do: 'words', at: placeOf(marks, holder, paragraph), turns: turnsAfter(some) }]
  })
  return {
    requests, goes: compared.parts(),
    output: {
      count: counts.reduce((sum, count) => sum + count, 0), places: touched.slice(0, MOST_PLACES).map(({ holder, paragraph }) => ({ block: marks.of(holder), text: shownOf(paragraph) })),
      ...beforeOf(steps),
    },
  }
}
/** Does what a plan says, when it is still what the person has seen. */
export const asAgreed = (parts: FunctionParts, { goes, ...plan }: Plan & { goes: ShownPart[] }): Plan => {
  holdTo(parts, goes)
  return plan
}
const replaceText: AppFunction = (parts) => changeDocument(parts, (seen) => asAgreed(parts, otherWords(seen, parts)))
/** Rows have no kind of their own. */
export const isRow = (one: Block | Row): one is Row => 'cells' in one
/** The mark, and for a paragraph in a cell which one of the row or the table it is. */
export const placeOf = (marks: Marks, holder: Block | Row, paragraph: Paragraph): string => (holder === paragraph ? marks.of(holder) : `${marks.of(holder)} ${paragraphsOf(holder).indexOf(paragraph)}`)
export const paragraphsOf = (one: Block | Row): Paragraph[] => (isRow(one) ? one.cells.flatMap(({ blocks }) => paragraphsIn(blocks)) : paragraphsIn([one]))

// ── New blocks, and those that go ────────────────────────────────────────────

/** Where the input wants something new: beside a block, or at the beginning or the end of a tab. */
export function targetIn(seen: Seen, { block, where, tab }: JsonObject): Target {
  if (isText(block)) {
    const spot = seen.find(block)
    if (spot.row !== null) throw new BadInput(`${spot.name} is a row of a table. Name the table, and it comes below it or above it.`)
    return { beside: spot, side: where === 'before' ? 'above' : 'below' }
  }
  const one = seen.tab(tab)
  return { place: { tab: one, part: one.body }, side: where === 'before' || where === 'start' ? 'start' : 'end' }
}
/** Puts blocks in and says what the action answers. */
export function putIn(seen: Seen, target: Target, blocks: readonly NewBlock[], more: (marks: Marks, made: Block[]) => JsonObject = () => ({})): Plan {
  const draft = new Draft()
  const beside = 'place' in target ? target.place.part.blocks : target.beside.beside
  const free = beside.filter(isFree)
  const made = putBlocks(draft, target, blocks)
  const requests = draft.finish()
  const line = free.find((one) => !beside.includes(one))
  const marks = new Marks(seen.doc)
  const all = made.map((block) => marks.of(block))
  return { requests, output: { blocks: all.slice(0, MOST_PLACES), ...more(marks, made), ...beforeOf([{ do: 'take', at: all, ...(line && { line: lineOf(line) }) }]) } }
}

const insertText: AppFunction = async (parts) => {
  const markdown = String(parts.input.text ?? '')
  const blocks = blocksOf(markdown)
  if (blocks.length === 0) throw new BadInput('"text" is empty.')
  const output = await changeDocument(parts, (seen): Plan => putIn(seen, targetIn(seen, parts.input), blocks))
  tellOfTicks(markdown, parts.note)
  return output
}

/** What the input means. `goes`: its words, for whoever decides. */
function blocksIn(seen: Seen, input: JsonObject): { spots: Spot[]; goes: ShownPart[] } {
  const marks = [...(isText(input.block) ? [input.block] : []), ...(Array.isArray(input.blocks) ? input.blocks : [])]
  if (marks.length === 0) throw new BadInput('Say which block goes away: "block".')
  const spots = [...new Map(marks.map((mark) => seen.find(mark)).map((spot) => [spot.block, spot])).values()]
  const wrong = spots.find(({ row, block }) => row !== null || block.kind === 'contents')
  if (wrong) throw new BadInput(wrong.row ? `${wrong.name} is a row of a table: "delete-table-row" takes it away.` : `${wrong.name} is a table of contents, which Google writes itself. A person can take it away.`)
  return { spots, goes: spots.map(({ block, tab }) => ({ text: blockShown(block, tab) })) }
}
const deleteBlock: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { spots, goes } = blocksIn(seen, parts.input)
  holdTo(parts, goes)
  return takeAway(seen, spots)
})
export function takeAway(seen: Seen, spots: readonly Spot[]): Plan {
  const draft = new Draft()
  const groups = takeBlocks(draft, spots)
  const lost = new Set<string>()
  const kept = groups.map(({ blocks }) => {
    const { blocks: all, lost: some } = keptOf(blocks, spots[0]!)
    for (const one of some) lost.add(one)
    return all
  })
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  // what stands beside each group stays, and says where it was
  const steps = groups.map(({ beside, last, next, line, isJoined }, nth): Step => {
    const [above, below] = line ? [beside[beside.indexOf(line) - 1], beside[beside.indexOf(line) + 1]] : [last, next]
    const [anchor, side] = below !== undefined && !(isJoined && above) ? [below, 'above' as const] : above !== undefined ? [above, 'below' as const] : [line ?? beside.at(-1)!, 'above' as const]
    return { do: 'put', beside: marks.of(anchor), side, blocks: kept[nth]!, ...(line && { line: true }) }
  })
  const lines = groups.filter(({ line }) => line).length
  return { requests, output: { count: spots.length, ...(lines > 0 && { emptyLines: lines }), ...beforeOf(steps, lost) } }
}

// ── How it looks ─────────────────────────────────────────────────────────────

const STYLES: Readonly<Record<string, string>> = { text: 'NORMAL_TEXT', title: 'TITLE', subtitle: 'SUBTITLE', 'heading-1': 'HEADING_1', 'heading-2': 'HEADING_2', 'heading-3': 'HEADING_3', 'heading-4': 'HEADING_4', 'heading-5': 'HEADING_5', 'heading-6': 'HEADING_6' }
const SIDES: Readonly<Record<string, string>> = { left: 'START', center: 'CENTER', right: 'END', both: 'JUSTIFIED' }

const changeLook: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const marks = [...(isText(input.block) ? [input.block] : []), ...(Array.isArray(input.blocks) ? input.blocks : [])]
  if (marks.length === 0) throw new BadInput('Say which block is meant: "block".')
  const text: JsonObject = {}
  for (const [name, field] of [['isBold', 'bold'], ['isItalic', 'italic'], ['isUnderlined', 'underline'], ['isStruck', 'strikethrough']] as const) if (typeof input[name] === 'boolean') text[field] = input[name]
  const fields = Object.keys(text)
  if (typeof input.isCode === 'boolean') {
    fields.push('weightedFontFamily')
    if (input.isCode) text.weightedFontFamily = { fontFamily: FONT_OF_CODE, weight: 400 }
  }
  if (typeof input.link === 'string') {
    const link = input.link.trim()
    if (link !== '' && !/^(?:https?:\/\/|mailto:)\S+$/i.test(link)) throw new BadInput('"link" is an address that begins with https:// or mailto:. An empty one takes the link away.')
    // a link brings its line and its colour along, and takes them away again
    if (link === '') fields.push('link', 'underline', 'foregroundColor')
    else {
      fields.push('link')
      text.link = { url: link }
    }
  }
  const style = isText(input.style) ? STYLES[input.style] : undefined
  const side = isText(input.align) ? SIDES[input.align] : undefined
  const [list, level] = [isText(input.list) ? input.list : undefined, typeof input.level === 'number' ? input.level : undefined]
  if (fields.length === 0 && style === undefined && side === undefined && list === undefined && level === undefined) throw new BadInput('Say what is to look different, such as "style", "isBold" or "list".')
  const words = isText(input.words) ? findOf(input.words) : null
  if (words !== null && fields.length === 0) throw new BadInput('"words" is for bold, italic, a link and the like. A style, a list and the side belong to a whole block.')

  const draft = new Draft()
  const kept: Array<{ holder: Block | Row; paragraph: Paragraph; step: Omit<Extract<Step, { do: 'look' }>, 'at'> }> = []
  const spots = [...new Map(marks.map((mark) => seen.find(mark)).map((spot) => [spot.row ?? spot.block, spot])).values()]
  const seenHere = new Set<Paragraph>()
  let count = 0
  for (const spot of spots) {
    const { tab, part, block, row, name } = spot
    if (block.kind === 'contents') throw new BadInput(`${name} is a table of contents, which Google writes itself.`)
    if ((list !== undefined || level !== undefined) && block.kind !== 'paragraph') throw new BadInput(`${name} is a table. Only a paragraph can stand in a list.`)
    const where = whereOf(spot)
    const holder = row ?? block
    const hits = words === null ? null : hitsOf(seen, words, { spot }).hits
    if (hits?.length === 0) throw notThere(words!, `in block ${name}`)
    paragraphsOf(holder).forEach((paragraph) => {
      if (seenHere.has(paragraph)) return
      seenHere.add(paragraph)
      const some = hits?.filter((hit) => hit.paragraph === paragraph) ?? null
      if (some?.length === 0) return
      const requests: Json[] = []
      if (style !== undefined) {
        requests.push(styleParagraph(where, paragraph.at, paragraph.end, { namedStyleType: style }))
        // letters with a size of their own would not follow the style
        requests.push(styleText(where, paragraph.at, paragraph.end, {}, 'fontSize,weightedFontFamily,foregroundColor'))
      }
      if (side !== undefined) requests.push(styleParagraph(where, paragraph.at, paragraph.end, { alignment: side }))
      if (fields.length > 0) {
        const units = unitsOf(paragraph)
        const ranges = some ? some.map(({ from, to }) => [units[from]!.at, units[to - 1]!.end] as const) : units.length > 0 ? [[paragraph.at, paragraph.end - 1] as const] : []
        for (const [from, to] of ranges) requests.push(styleText(where, from, to, text, [...new Set(fields)].join(',')))
        if (style === undefined && side === undefined && list === undefined && level === undefined && ranges.length === 0) return
      }
      if (list !== undefined || level !== undefined) {
        const now = paragraph.bullet ? (tab.lists[paragraph.bullet.list]?.kind ?? 'bullets') : null
        if (list === 'none') requests.push(...(now === null ? [] : [{ deleteParagraphBullets: { range: rangeAt(where, paragraph.at, paragraph.end) } }, styleParagraph(where, paragraph.at, paragraph.end, {}, 'indentFirstLine,indentStart')]))
        else {
          const kind = (list ?? now) as ListKind | null
          if (kind === null) throw new BadInput(`${name} stands in no list. Say which one it gets: "list".`)
          const deep = (level ?? (paragraph.bullet?.level ?? 0) + 1) - 1
          if (deep > 0) requests.push({ insertText: { location: placeAt(where, paragraph.at), text: '\t'.repeat(deep) } })
          requests.push({ createParagraphBullets: { range: rangeAt(where, paragraph.at, paragraph.end + deep), bulletPreset: PRESETS[kind] } })
        }
      }
      if (requests.length === 0) return
      count += some?.length ?? 1
      draft.add({ tab, part }, paragraph.at, paragraph.end, requests)
      kept.push({ holder, paragraph, step: { do: 'look', style: own(paragraph.style), bullet: paragraph.bullet && { kind: tab.lists[paragraph.bullet.list]?.kind ?? 'bullets', level: paragraph.bullet.level }, runs: looksOf(paragraph) } })
    })
  }
  const requests = draft.finish()
  const after = new Marks(seen.doc)
  return { requests, output: { count, ...beforeOf(kept.map(({ holder, paragraph, step }): Step => ({ ...step, at: placeOf(after, holder, paragraph) }))) } }
})
/** The looks of a paragraph without its words: how many signs look how. */
const looksOf = (paragraph: Paragraph): Styled[] => {
  const all: Styled[] = []
  for (const { sign, piece } of unitsOf(paragraph)) {
    if (all.length > 0 && JSON.stringify(all.at(-1)!.style) === JSON.stringify(piece.look)) all.at(-1)!.text += sign
    else all.push({ text: sign, style: piece.look })
  }
  return all
}
export const SHOW: Readonly<Record<string, Show>> = { 'other-words': showing((seen, parts) => otherWords(seen, parts).goes), 'blocks-that-go': showing((seen, { input }) => blocksIn(seen, input).goes) }
export const RUN: Readonly<Record<string, AppFunction>> = { 'replace-text': replaceText, 'insert-text': insertText, 'delete-block': deleteBlock, 'change-look': changeLook }
