/**
 * The tables of a page or a Word file while it is read. A row becomes one line, and each of its cells stands in its column, whatever is in
 * it: `Austria | 500 EUR | clerk`. A cell that lies over several rows or columns stands in each of them, because a line has to be understood
 * alone: who reads `| 5000 EUR | lead` does not know the country.
 *
 * Many old pages use a table only to put things beside each other. A cell that holds a chapter, a long text or a table of its own gives its
 * lines one by one, as they would stand without the table around it.
 */
import { MOST_CHARACTERS, type Block, type Blocks } from '@nexgile/agent-spec/documents'
import { eachStruck } from '@nexgile/agent-spec/documents'

/** What stands in a cell again keeps so much of it. */
const MOST_AGAIN = 200
/** Behind so many columns, a cell stands only in its first place. */
const MOST_COLUMNS = 200
/** So many cells of one document stand somewhere again. After them, each stands only in its first place. */
const MOST_REPEATED = 1_000_000
/** The tables in a cell of so many others are no tables any more: their cells are lines. */
const MOST_DEEP = 8
const MOST_HEAD_ROWS = 3
/** With more than this, the lines of a cell do not stand in one with their neighbours. */
const MOST_CELL = 1_600

interface Cell {
  /** How many columns and rows it lies over. */
  across: number
  down: number
  /** It names a column or a row. */
  isName: boolean
  /** Word writes a cell in each row that a cell lies over: the first one of them, or one below it. */
  merged?: 'first' | 'below'
  inside: Block[]
}

/** What stands in one column of a row. */
interface Place {
  text: string
  /** What was read here: null when the cell stood in a row above or a column before. */
  inside: Block[] | null
  /** It stood in the column before. */
  isAcross: boolean
}

interface Row {
  isHead: boolean
  /** Somebody deleted it, and Word keeps it until another one agrees. */
  isGone: boolean
  own: Cell[]
  places: Place[]
  /** The one that is open. */
  cell: Cell | null
}

interface Table {
  /** Its number in `Blocks`, from its first row on. */
  number: number | undefined
  head: string[]
  isHeadDone: boolean
  /** It is between `<thead>` and `</thead>`. */
  isInHead: boolean
  /** How many rows began. */
  rows: number
  row: Row | null
  /** By their column: what lies over other rows too, and the last one of them. */
  over: Map<number, Place & { last: number }>
  /** By their column: what the cells below in a Word file go on with. */
  above: Map<number, string>
}

export class Tables {
  private readonly open: Table[] = []
  /** How many are open that lie too deep. */
  private tooDeep = 0
  /** Characters in cells whose row is not at its end. */
  private waiting = 0
  private repeated = 0

  constructor(private readonly blocks: Blocks) {}

  /** Adds a block where the reader stands: to the cell that is open, or to the document. */
  add(block: Block): void {
    const cell = this.open.findLast(({ row }) => row?.cell)?.row?.cell
    if (!cell) return this.blocks.add(block)
    // one more than a document may have, so that the document knows that it is not all
    const free = MOST_CHARACTERS + 1 - this.waiting
    if (free <= 0 || block.text.trim() === '') return
    const kept = block.text.length > free ? { ...block, text: block.text.slice(0, free) } : block
    this.waiting += kept.text.length
    cell.inside.push(kept)
  }

  openTable(): void {
    if (this.open.length === MOST_DEEP) this.tooDeep++
    else this.open.push({ number: undefined, head: [], isHeadDone: false, isInHead: false, rows: 0, row: null, over: new Map(), above: new Map() })
  }

  closeTable(): void {
    if (this.tooDeep > 0) this.tooDeep--
    else {
      this.closeRow()
      this.open.pop()
    }
  }

  /** The head, the body or the foot of a table begins or ends: no cell lies over two of them. */
  openSection(isHead = false): void {
    const table = this.table
    if (!table) return
    this.closeRow()
    table.over.clear()
    table.isInHead = isHead
  }

  openRow(): void {
    const table = this.table
    if (!table) return
    this.closeRow()
    table.rows++
    if (!this.canRepeat) table.over.clear()
    table.row = { isHead: table.isInHead, isGone: false, own: [], places: [], cell: null }
  }

  /** What a Word file says about a row stands inside of it. `before`: so many columns are left free. */
  setRow({ before = 0, ...change }: Partial<Pick<Row, 'isHead' | 'isGone'>> & { before?: number }): void {
    const row = this.table?.row
    if (!row) return
    Object.assign(row, change)
    for (let i = 0; i < Math.min(before, MOST_COLUMNS); i++) row.places.push({ text: '', inside: null, isAcross: true })
  }

  openCell({ across = 1, down = 1, isName = false }: Partial<Pick<Cell, 'across' | 'down' | 'isName'>> = {}): void {
    const table = this.table
    if (!table) return
    this.closeCell()
    if (!table.row) this.openRow()
    const row = table.row!
    for (let over = overAt(table, row); over; over = overAt(table, row)) this.repeat(row, over)
    row.cell = { across, down, isName, inside: [] }
  }

  setCell(change: Partial<Pick<Cell, 'across' | 'merged'>>): void {
    const cell = this.table?.row?.cell
    if (cell) Object.assign(cell, change)
  }

  closeCell(): void {
    const table = this.table
    const row = table?.row
    const cell = row?.cell
    if (!table || !row || !cell) return
    row.cell = null
    row.own.push(cell)
    const { across, down, merged, inside } = cell
    const column = row.places.length
    const above = merged === 'below' ? table.above.get(column) : undefined
    const text = above ?? lineOf(inside)
    const next = again(text)
    if (merged === 'first') table.above.set(column, next)
    row.places.push({ text, inside: above === undefined ? inside : null, isAcross: false })
    while (row.places.length < Math.min(column + across, MOST_COLUMNS) && this.canRepeat) this.repeat(row, { text: next, inside: null, isAcross: true })
    if (down === 1 || !this.canRepeat) return
    for (let at = column; at < Math.min(row.places.length, MOST_COLUMNS); at++) table.over.set(at, { text: next, inside: null, isAcross: at > column, last: table.rows + down - 1 })
  }

  closeRow(): void {
    this.closeCell()
    const table = this.table
    const row = table?.row
    if (!table || !row) return
    table.row = null
    const { own, places } = row
    for (const { inside } of own) for (const { text } of inside) this.waiting -= text.length
    // every cell of it began in a row above
    if (places.every(({ inside }) => !inside) || row.isGone || this.blocks.isFull) return
    // what lies over this row behind its last own cell
    let last = -1
    for (const [column, over] of table.over) {
      if (over.last < table.rows) table.over.delete(column)
      else last = Math.max(last, column)
    }
    while (places.length <= last) this.repeat(row, overAt(table, row) ?? { text: '', inside: null, isAcross: true })

    const isNamed = row.isHead || own.every(({ isName }) => isName)
    const isOne = own.length === 1 && own[0]!.across >= places.length
    if (isOne ? own[0]!.inside.length > 1 || (places.length === 1 && !isNamed && table.number === undefined) : own.some(isApart)) {
      for (const { text, inside, isAcross } of places) {
        if (inside) for (const block of inside) this.add({ ...(table.number === undefined ? {} : { table: table.number }), ...block })
        else if (!isAcross) this.add({ text, ...(table.number === undefined ? {} : { table: table.number }) })
      }
      return
    }
    const text = isOne ? places[0]!.text : places.map((place) => place.text).join(' | ')
    if (!/[^\s|]/.test(text)) return
    table.number ??= this.blocks.addTable()
    const isHead = this.isHead(table, text, isOne, isNamed)
    this.add({ text, table: table.number, ...(isHead ? { isHead } : {}), ...(own.some(({ inside }) => inside.some(({ isQuoted }) => isQuoted)) ? { isQuoted: true } : {}) })
  }

  /** The table whose rows and cells are read now. */
  private get table(): Table | undefined {
    return this.tooDeep > 0 ? undefined : this.open.at(-1)
  }

  private get canRepeat(): boolean {
    return this.repeated < MOST_REPEATED
  }

  private repeat(row: Row, { text, inside, isAcross }: Place): void {
    this.repeated++
    row.places.push({ text, inside, isAcross })
  }

  /** Whether the row is one of the first ones, which say what the columns are. Where none is marked so, the first row with columns is taken for it. */
  private isHead(table: Table, text: string, isTitle: boolean, isNamed: boolean): boolean {
    if (table.isHeadDone) return false
    const isHead = isNamed || !table.head.some((line) => line.includes(' | '))
    if (isHead) table.head.push(text)
    table.isHeadDone = table.head.length === MOST_HEAD_ROWS || !(isTitle || isNamed)
    this.blocks.setHead(table.number!, table.head.join('\n'))
    return isHead
  }
}

const overAt = ({ over, rows }: Table, { places }: Row): Place | undefined => {
  const found = over.get(places.length)
  return found && found.last >= rows ? found : undefined
}
const lineOf = (inside: readonly Block[]): string => inside.flatMap(({ text }) => text.split('\n')).map((line) => line.trim()).filter((line) => line !== '').join(' ')
const again = (text: string): string => (text.length <= MOST_AGAIN ? text : `${eachStruck([text.slice(0, MOST_AGAIN).toWellFormed()])[0]}…`)

/** A cell with a chapter, a long text or a table of its own in it. */
const isApart = ({ inside }: Cell): boolean =>
  inside.length > 1 &&
  (inside.some(({ level }, at) => level !== undefined && at + 1 < inside.length && inside[at + 1]!.level === undefined) ||
    inside.filter(({ table }) => table !== undefined).length > 1 ||
    inside.reduce((sum, { text }) => sum + text.length, 0) > MOST_CELL)
