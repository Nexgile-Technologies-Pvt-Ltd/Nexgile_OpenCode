/** A document as Markdown, with the mark of its block before each line, so that an agent can say where something is to be changed. */
import { type Block as Tree, type Inline, inlineOf, joined, type ListItem, type Look, markdownOf, partOf, partText, type Side } from '@nexgile/agent-spec/text-tree'
import type { JsonObject } from '../../../json.ts'
import type { Marks } from './marks.ts'
import { type Block, type Doc, type Paragraph, paragraphsIn, type Part, type Piece, type Row, type Tab, type Table, THING, wordsOf } from './model.ts'

const at = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((one, name) => (typeof one === 'object' && one !== null ? (one as Record<string, unknown>)[name] : undefined), value)
const MONOSPACED = /mono|courier|consolas|\bcode\b/i

/** How letters look, as far as Markdown can say it. */
export function lookIn(style: JsonObject): Look {
  const link = at(style, 'link', 'url')
  const offset = style.baselineOffset
  return {
    ...(style.bold === true && { strong: true as const }), ...(style.italic === true && { em: true as const }), ...(style.strikethrough === true && { struck: true as const }),
    // every link has a line below it
    ...(style.underline === true && style.link === undefined && { underlined: true as const }),
    ...(MONOSPACED.test(String(at(style, 'weightedFontFamily', 'fontFamily') ?? '')) && { code: true as const }),
    ...(offset === 'SUBSCRIPT' && { sub: true as const }), ...(offset === 'SUPERSCRIPT' && { sup: true as const }),
    ...(typeof link === 'string' && /^(?:https?|mailto):\S/i.test(link) && { link }),
  }
}

/** The name of a note stands in the text as a part, and becomes `[^1]` at the end. Nobody can type one: a typed one is written with a sign before it. */
const noteName = (number: string) => partOf(`note ${number}`, 'note')
const NOTE = /\[\[note (\S{1,12}) #[0-9a-f]{8}\]\]/g
const withNotes = (text: string): string => text.replace(NOTE, (whole, number: string) => (partText(noteName(number)) === whole ? `[^${number}]` : whole))

function insideOf({ pieces }: Pick<Paragraph, 'pieces'>, tab: Tab): Inline[] {
  const all = pieces.filter(({ isNew }) => !isNew)
  return joined(all.flatMap((piece, index): Inline[] => {
    const look = lookIn(piece.look)
    switch (piece.kind) {
      // letters of an own range are signs of Google that nobody sees
      case 'text': return (index === all.length - 1 ? piece.text.replace(/\n$/, '') : piece.text).replace(/[\ue000-\uf8ff]/g, '').split('\v').flatMap((line, nth): Inline[] => [...(nth > 0 ? [{ kind: 'break' as const }] : []), ...line.split(THING).flatMap((text, more): Inline[] => [...(more > 0 ? [partOf('something else', piece.id || String(piece.at))] : []), { kind: 'text', text, ...look }])])
      case 'note': return [noteName(piece.text || '?')]
      case 'picture': return [partOf(`${tab.pictures.get(piece.id)?.address === null ? 'drawing' : 'picture'} ${tab.pictures.get(piece.id)?.title ?? ''}`, piece.id)]
      case 'person': return [{ kind: 'text', text: piece.text, ...look, ...(piece.id !== '' && { link: `mailto:${piece.id}` }) }]
      case 'link': return [{ kind: 'text', text: piece.text, ...look, ...(/^https?:\/\/\S+$/i.test(piece.id) && { link: piece.id }) }]
      case 'date': return [{ kind: 'text', text: piece.text, ...look }]
      case 'page': return [PAGE]
      case 'column': return [partOf('column break', 'column')]
      case 'line': return [partOf('line', 'line')]
      case 'other': return [partOf(piece.text, `${piece.text} ${piece.at}`)]
    }
  }))
}
export const PAGE = partOf('page break', 'page')
/** Whoever writes it by hand knows no number. */
export const withPages = (markdown: string): string => markdown.replace(/^[ \t]*\[\[page break\]\][ \t]*$/gim, partText(PAGE))

const magnitude = (style: JsonObject, name: string): number => Number(at(style, name, 'magnitude') ?? 0)
const isLine = ({ style, pieces }: Paragraph): boolean => (pieces.length > 0 && pieces.every(({ kind, text }) => kind === 'line' || (kind === 'text' && text.trim() === '')) && pieces.some(({ kind }) => kind === 'line')) || (wordsOf({ pieces }).trim() === '' && Number(at(style, 'borderBottom', 'width', 'magnitude') ?? 0) > 0)
/** A paragraph in letters of one width with a colour behind it. */
const isCode = (paragraph: Paragraph): boolean => {
  const said = paragraph.pieces.filter(({ kind, text }) => kind !== 'text' || text.trim() !== '')
  return said.length > 0 && at(paragraph.style, 'shading', 'backgroundColor', 'color') !== undefined && said.every(({ kind, look }) => kind === 'text' && lookIn(look).code)
}
const isQuote = ({ style, bullet }: Paragraph): boolean => bullet === null && Number(at(style, 'borderLeft', 'width', 'magnitude') ?? 0) > 0 && magnitude(style, 'indentStart') > 0
const LEVELS: Readonly<Record<string, 1 | 2 | 3 | 4 | 5 | 6>> = { TITLE: 1, HEADING_1: 1, HEADING_2: 2, HEADING_3: 3, HEADING_4: 4, HEADING_5: 5, HEADING_6: 6 }

/** One paragraph for itself, whatever stands beside it. An empty one: null. */
function paragraphTree(paragraph: Paragraph, tab: Tab): Tree | null {
  if (isLine(paragraph)) return { kind: 'line' }
  if (isCode(paragraph)) return { kind: 'code', text: wordsOf(paragraph).replaceAll('\v', '\n').replace(/[\ue000-\uf8ff]/g, ''), language: null }
  const inside = insideOf(paragraph, tab)
  if (inside.every((piece) => piece.kind === 'break' || (piece.kind === 'text' && piece.text.trim() === ''))) return null
  if (inside.length === 1 && inside[0]!.kind === 'part') return inside[0]!
  const level = LEVELS[String(paragraph.style.namedStyleType)]
  // no line of Markdown can be a heading and an entry of a list
  if (level !== undefined && paragraph.bullet === null) return { kind: 'heading', level, inside: inside.map((piece) => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece)) }
  return { kind: 'paragraph', inside }
}

const cellInside = (blocks: readonly Block[], tab: Tab): Inline[] => inlineOf(treesOf(blocks, tab, new Counts(), true))
const SIDES: Readonly<Record<string, Side>> = { CENTER: 'center', END: 'right' }
function sideOf(table: Table, column: number): Side | null {
  const all = table.rows.flatMap(({ cells }) => (cells[column] ? paragraphsIn(cells[column].blocks).map(({ style }) => SIDES[String(style.alignment)] ?? null) : []))
  return all.length > 0 && all.every((side) => side === all[0]) ? all[0]! : null
}
const cellsOf = (row: Row, tab: Tab): Inline[][] => row.cells.map(({ blocks }) => cellInside(blocks, tab))
const isBold = (inside: readonly Inline[]): boolean => inside.every((piece) => piece.kind !== 'text' || piece.text.trim() === '' || piece.strong === true)
/** The first row is bold by itself when Google knows it as the head, or when somebody has made it so. */
const hasHead = ({ rows }: Table, cells: readonly Inline[][]): boolean => rows[0]?.style.tableHeader === true || (rows.length > 1 && cells.some((cell) => cell.length > 0) && cells.every(isBold))
/** `rows`: only these. Every table in Markdown has a head, so the first row stands above them. */
function tableTree(table: Table, tab: Tab, rows: readonly Row[] = table.rows): Tree {
  const [first] = table.rows
  const cells = first ? cellsOf(first, tab) : []
  const isBolder = first !== undefined && hasHead(table, cells)
  const width = Math.max(0, ...table.rows.map((row) => row.cells.length))
  return {
    kind: 'table', sides: Array.from({ length: width }, (_, column) => sideOf(table, column)),
    head: isBolder ? cells.map((cell) => joined(cell.map((piece) => (piece.kind === 'text' ? { ...piece, strong: undefined } : piece)))) : first ? cells : null,
    rows: rows.filter((row) => row !== first).map((row) => cellsOf(row, tab)),
  }
}

/** How far the numbers of the lists have come. */
class Counts {
  private readonly lists = new Map<string, number[]>()
  /** The number of this entry. */
  next({ list, level }: NonNullable<Paragraph['bullet']>, tab: Tab): number {
    const counted = this.lists.get(list) ?? []
    counted.length = Math.max(counted.length, level + 1)
    counted[level] = (counted[level] ?? (tab.lists[list]?.starts[level] ?? 1) - 1) + 1
    this.lists.set(list, counted.slice(0, level + 1))
    return counted[level]
  }
}

interface Entry { level: number; kind: string; number: number; tree: Tree }
/** Entries one below the other, with those that stand deeper inside of the one above. */
function listTrees(entries: readonly Entry[]): Tree[] {
  const lists: Array<Extract<Tree, { kind: 'list' }>> = []
  for (let index = 0; index < entries.length;) {
    const { level, kind, number, tree } = entries[index]!
    let end = index + 1
    while (end < entries.length && entries[end]!.level > level) end++
    const item: ListItem = { blocks: [tree, ...listTrees(entries.slice(index + 1, end))], done: kind === 'boxes' ? false : null }
    const last = lists.at(-1)
    const isMore = last !== undefined && last.isNumbered === (kind === 'numbers') && (last.items[0]!.done === null) === (item.done === null) && (!last.isNumbered || last.from + last.items.length === number)
    if (isMore) last.items.push(item)
    else lists.push({ kind: 'list', isNumbered: kind === 'numbers', from: number, items: [item] })
    index = end
  }
  return lists
}

function treesOf(blocks: readonly Block[], tab: Tab, counts: Counts, inCell = false, rows?: { of: Table; only: readonly Row[] }): Tree[] {
  const trees: Tree[] = []
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!
    if (block.kind === 'table') {
      // a table in a table stands below it, for itself
      if (!inCell) trees.push(tableTree(block, tab, rows?.of === block ? rows.only : undefined), ...innerTables(block, rows?.of === block ? rows.only : block.rows).map((table) => tableTree(table, tab)))
      else trees.push(partOf('table', `table ${block.at}`))
    } else if (block.kind === 'contents') trees.push(partOf('table of contents', 'contents'))
    else if (block.bullet !== null) {
      const entries: Entry[] = []
      for (let one: Block | undefined = block; one?.kind === 'paragraph' && one.bullet !== null; one = blocks[++index]) {
        entries.push({ level: one.bullet.level, kind: tab.lists[one.bullet.list]?.kind ?? 'bullets', number: counts.next(one.bullet, tab), tree: paragraphTree(one, tab) ?? { kind: 'paragraph', inside: [] } })
      }
      index--
      trees.push(...listTrees(entries))
    } else {
      const tree = paragraphTree(block, tab)
      const last = trees.at(-1)
      if (tree === null) continue
      if (tree.kind !== 'paragraph' || !isQuote(block)) trees.push(tree)
      else if (last?.kind === 'quote' && blocks[index - 1]?.kind === 'paragraph' && isQuote(blocks[index - 1] as Paragraph)) last.blocks.push(tree)
      else trees.push({ kind: 'quote', blocks: [tree] })
    }
  }
  return trees
}
const innerTables = (_table: Table, rows: readonly Row[]): Table[] => rows.flatMap(({ cells }) => cells.flatMap(({ blocks }) => blocks.flatMap((block) => (block.kind === 'table' ? [block, ...innerTables(block, block.rows)] : []))))

/** One line of the text with marks. */
interface Line {
  /** What the next question begins with, when the text ends before it. */
  mark: string
  text: string
  /** Stands above it when it is the first one of a tab, a header or a footer. */
  above: string
  tab: Tab
  part: Part
  /** Of the part, or a table in a cell. */
  block: Block
  row: Row | null
}

function linesOf(doc: Doc, tabs: readonly Tab[], marks: Marks): Line[] {
  const lines: Line[] = []
  for (const tab of tabs) {
    let above = doc.tabs.length > 1 ? partText(tabName(tab)) : ''
    const add = (part: Part, all: readonly Block[], name = '') => {
      if (name !== '') above = above === '' ? name : `${above}\n${name}`
      const counts = new Counts()
      const line = (block: Block, text: string, row: Row | null = null) => {
        const mark = marks.of(row ?? block)
        lines.push({ mark, text: `[${mark}]${text === '' ? '' : `${text.startsWith('```') || row === null && block.kind === 'table' ? '\n' : ' '}${text}`}`.trimEnd(), above, tab, part, block, row })
        above = ''
      }
      const table = (block: Table) => {
        const { sides, head, rows } = tableTree(block, tab) as Extract<Tree, { kind: 'table' }>
        lines.push({ mark: marks.of(block), text: `[${marks.of(block)}] ${partText(partOf('table', 'table'))}`, above, tab, part, block, row: null })
        above = ''
        const every = [...(head ? [head] : []), ...rows]
        block.rows.forEach((row, index) => {
          // the row alone, and below the head the line that every table in Markdown has
          const [first, rule] = withNotes(markdownOf([{ kind: 'table', sides, head: every[index]!.some((cell) => cell.length > 0) ? every[index]! : [[{ kind: 'text', text: ' ' }]], rows: [] }])).split('\n')
          line(block, `${every[index]!.every((cell) => cell.length === 0) ? `| ${every[index]!.map(() => '').join(' | ')} |` : first}${index === 0 && head ? `\n${rule}` : ''}`, row)
        })
        for (const one of block.rows.flatMap(({ cells }) => cells.flatMap(({ blocks }) => blocks.filter((inner) => inner.kind === 'table')))) table(one)
      }
      for (const block of all) {
        if (block.kind === 'table') table(block)
        else if (block.kind === 'contents') line(block, partText(partOf('table of contents', 'contents')))
        else {
          const tree = paragraphTree(block, tab)
          const written = tree === null ? '' : withNotes(markdownOf([isQuote(block) && tree.kind === 'paragraph' ? { kind: 'quote', blocks: [tree] } : tree]))
          if (block.bullet === null) line(block, written)
          else {
            const kind = tab.lists[block.bullet.list]?.kind ?? 'bullets'
            const number = counts.next(block.bullet, tab)
            line(block, `${'  '.repeat(block.bullet.level)}${kind === 'numbers' ? `${number}.` : kind === 'boxes' ? '- [ ]' : '-'} ${written}`)
          }
        }
      }
    }
    for (const part of tab.headers) add(part, part.blocks, partText(partOf('header', 'header')))
    add(tab.body, tab.body.blocks, tab.headers.length > 0 ? partText(partOf('text', 'text')) : '')
    for (const part of tab.footers) add(part, part.blocks, partText(partOf('footer', 'footer')))
    tab.notes.forEach((part, index) => add(part, part.blocks, `[^${index + 1}]:`))
  }
  return lines
}
export const tabName = ({ title }: Tab) => partOf(`tab ${title}`, title)

/** So many letters go into one answer. With what stands beside them it stays below what an agent hears. */
export const MOST_LETTERS = 30_000

/**
 * The text of these tabs. `from`: the block or the row with which it begins. `next`: the mark with which the next part begins; null when there is no more.
 * Without marks it is Markdown like any other, and headers and footers are left out.
 */
export function textOf(doc: Doc, tabs: readonly Tab[], marks: Marks, { hasMarks = true, from = null, most = MOST_LETTERS }: { hasMarks?: boolean; from?: Block | Row | null; most?: number } = {}): { text: string; next: string | null } {
  const lines = linesOf(doc, tabs, marks).filter(({ part }) => hasMarks || part.kind === 'body' || part.kind === 'note')
  const start = from === null ? 0 : Math.max(0, lines.findIndex(({ block, row }) => (row ?? block) === from))
  let [end, length] = [start, 0]
  // at least one, however long it is
  while (end < lines.length && (end === start || length + lines[end]!.text.length + lines[end]!.above.length + 2 <= most)) length += lines[end]!.text.length + lines[end++]!.above.length + 2
  const next = lines[end]?.mark ?? null
  const some = lines.slice(start, end)
  if (hasMarks) return { text: some.map(({ above, text }) => (above === '' ? text : `${above}\n${text}`)).join('\n'), next }

  let text = ''
  const put = (more: string, sign = '\n\n') => { if (more !== '') text += `${text === '' ? '' : sign}${more}` }
  let before: Line | undefined
  for (const group of groupsOf(some)) {
    const { tab, part } = group[0]!
    if (doc.tabs.length > 1 && before?.tab !== tab && group[0]!.above !== '') put(`# ${withNotes(markdownOf([{ kind: 'paragraph', inside: [{ kind: 'text', text: tab.title }] }]))}`)
    before = group[0]
    const blocks = [...new Set(group.map(({ block }) => block))].filter((block) => part.blocks.includes(block))
    // a table that begins or ends in the middle
    const cut = blocks.filter((block) => block.kind === 'table').find((table) => group.filter(({ block, row }) => block === table && row !== null).length < table.rows.length)
    const only = cut ? group.flatMap(({ block, row }) => (block === cut && row !== null ? [row] : [])) : []
    // an entry goes on with the number that it has in the whole text
    const counts = new Counts()
    for (const block of part.blocks.slice(0, part.blocks.indexOf(blocks[0]!))) if (block.kind === 'paragraph' && block.bullet !== null) counts.next(block.bullet, tab)
    const written = withNotes(markdownOf(treesOf(blocks, tab, counts, false, cut && { of: cut, only })))
    if (part.kind === 'note') put(`[^${tab.notes.indexOf(part) + 1}]: ${written.replaceAll('\n', '\n    ')}`)
    else put(written)
  }
  return { text, next }
}
/** Lines of the same part, one after the other. */
function groupsOf(lines: readonly Line[]): Line[][] {
  const groups: Line[][] = []
  for (const line of lines) {
    if (groups.at(-1)?.[0]!.part === line.part) groups.at(-1)!.push(line)
    else groups.push([line])
  }
  return groups
}

/** One block by itself, for a person who decides about it: plain words where nothing else is in it, and Markdown for a table or a picture. */
export const blockShown = (block: Block, tab: Tab): string =>
  block.kind === 'contents' ? block.text : block.kind === 'paragraph' && block.pieces.every(({ kind, isNew }) => kind === 'text' || isNew) ? wordsOf(block) : withNotes(markdownOf(treesOf([block], tab, new Counts())))
/** The words of a block as an agent reads them, on one line and without marks, to say which one is meant. */
export const shownOf = (paragraph: Pick<Paragraph, 'pieces'>, most = 300): string => {
  const words = wordsOf(paragraph).replaceAll(THING, ' ').replace(/[\s\ue000-\uf8ff]+/g, ' ').trim()
  return words.length <= most ? words : `${words.slice(0, most - 1).replace(/[\ud800-\udbff]$/, '')}…`
}
export type { Piece }
