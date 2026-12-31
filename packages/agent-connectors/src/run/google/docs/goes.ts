/**
 * What a person sees before words of a document go away or become others: the words themselves, because a mark says nothing to them. The yes is for
 * exactly these words, so somebody who writes into them in the meantime does not lose what they have written.
 */
import { ChangedThere } from '../../../calls/fill.ts'
import type { FunctionParts } from '../../index.ts'
import type { Show, ShownPart, ShowParts } from '../../shown.ts'
import { documentIn, readDocument, Seen } from './engine.ts'
import { blockShown, shownOf } from './markdown.ts'
import { type Block, type Cell, type Paragraph, type Row, type Tab, type Table, THING, wordsInCell } from './model.ts'

/** `goes` works on a document of its own. It says what would go away, or what is wrong with the input. */
export const showing = (goes: (seen: Seen, parts: ShowParts) => ShownPart[]): Show => async (parts) => {
  // begun already: it may be gone
  if (parts.known !== null) return { parts: [] }
  const doc = await readDocument(parts, documentIn(parts.input))
  return { parts: goes(new Seen(doc, parts.input), parts), facts: [{ kind: 'stands_in', value: doc.title }] }
}
export function holdTo({ agreed, isAgreed }: Pick<FunctionParts, 'agreed' | 'isAgreed'>, goes: readonly ShownPart[]): void {
  if (isAgreed && agreed && agreed.parts.length > 0 && JSON.stringify(agreed.parts) !== JSON.stringify(goes)) throw new ChangedThere('Somebody has written into it in the meantime, so it stays. Read the document once more.')
}

/** The words of a cell in one line. */
const inLine = (cell: Cell): string => wordsShown(cell).replace(/\s+/g, ' ')
export const wordsShown = (cell: Cell): string => wordsInCell(cell).replaceAll(THING, '').trim()
/** What stands above a column, or its number. */
export const headOf = (table: Table, nth: number): string => { const head = table.rows[0]?.cells[nth]; return (head && inLine(head)) || String(nth + 1) }
const LONGEST_NAME = 100
/** Which cell it is, as people know it: the first other words in its row, and what stands above its column. */
export function nameOfCell(table: Table, row: Row, cell: Cell): string {
  const head = headOf(table, row.cells.indexOf(cell))
  // the first words of a row name it, and when they are the ones that change, they stand there anyway
  const first = row.cells.find((one) => one === cell || inLine(one) !== '')!
  const about = row === table.rows[0] || first === cell ? '' : inLine(first)
  return about === '' ? head : `${about.length > LONGEST_NAME ? `${about.slice(0, LONGEST_NAME - 1).replace(/[\ud800-\udbff]$/, '')}…` : about}, ${head}`
}
/** The table, the row and the cell in which a paragraph stands. */
export function cellAround(blocks: readonly Block[], paragraph: Paragraph): { table: Table; row: Row } | null {
  for (const table of blocks) if (table.kind === 'table') for (const row of table.rows) for (const cell of row.cells) {
    if (cell.blocks.includes(paragraph)) return { table, row }
    const inner = cellAround(cell.blocks, paragraph)
    if (inner) return inner
  }
  return null
}

/** So many paragraphs somebody reads word for word, and so many letters of them. Of the others stands how each begins. */
const [MOST_WHOLE, MOST_SIGNS] = [200, 500_000]
/** The words of paragraphs before a change. Whoever asks afterwards gets both. */
export class Compared {
  private readonly all = new Map<Paragraph, { tab: Tab; before: string; title?: string }>()
  /** `at`: when it stands in a table. Without its row nobody could say which "9,400 EUR" it is. */
  add(paragraph: Paragraph, tab: Tab, at: { table: Table; row: Row } | null): void {
    if (this.all.has(paragraph)) return
    const cell = at?.row.cells.find(({ blocks }) => blocks.includes(paragraph))
    this.all.set(paragraph, { tab, before: blockShown(paragraph, tab), ...(cell && { title: nameOfCell(at!.table, at!.row, cell) }) })
  }
  parts(): ShownPart[] {
    let signs = 0
    return [...this.all].map(([paragraph, { tab, before, title }], nth) => {
      const text = blockShown(paragraph, tab)
      signs += text.length + before.length
      return nth < MOST_WHOLE && signs <= MOST_SIGNS ? { ...(title !== undefined && { title }), before, text } : { title: shownOf(paragraph, 100) }
    })
  }
}
