/** Lines, lists and tables of a rich text as a page: `rich-text-words.ts` says each as it comes. */

export interface Line {
  html: string
  /** Something in it can be seen. */
  isSeen: boolean
  /** There is room above it or below it. */
  isApart: boolean
  /** Of a heading: 1 to 6. */
  heading: number | null
  /** What stands in front of an item of a list, as the file says it. */
  marker: string | null
  /** How far an item stands in. */
  depth: number
}

interface List {
  tag: 'ol' | 'ul'
  depth: number
}

const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
/** Signs in front of an item, and the letter o, which Word takes for a circle. */
const IS_BULLET = /^(?:[^\p{L}\p{N}]{1,3}|o)$/u
const IS_NUMBER = /^(\d{1,6})[.)]?$/

/** A part of the page: the whole of it, or a cell. */
export class Part {
  readonly #html: string[] = []
  readonly #lists: List[] = []
  /** A paragraph is open, and the next line can stand in it. */
  #isOpen = false
  #wasApart = false

  get isEmpty(): boolean {
    return this.#html.length === 0
  }

  line({ html, isSeen, isApart, heading, marker, depth }: Line): void {
    const number = marker === null ? undefined : IS_NUMBER.exec(marker)?.[1]
    if (isSeen && marker !== null && (number !== undefined || IS_BULLET.test(marker))) return this.#item(html, number === undefined ? null : Number(number), depth)
    this.#endLists(-1)
    if (!isSeen) return this.#endParagraph()
    // "a)", "1.2" and "§ 4" are no numbers that a page gives, and somebody may ask for them
    const own = marker ? `${escaped(marker)} ${html}` : html
    if (heading !== null) {
      this.#endParagraph()
      this.#html.push(`<h${heading}>${own}</h${heading}>`)
      return
    }
    const isBelow = this.#isOpen && !isApart && !this.#wasApart
    if (!isBelow) this.#endParagraph()
    this.#html.push(isBelow ? '<br>' : '<p>', own)
    this.#isOpen = true
    this.#wasApart = isApart
  }

  block(html: string): void {
    this.#endLists(-1)
    this.#endParagraph()
    this.#html.push(html)
  }

  end(): string {
    this.#endLists(-1)
    this.#endParagraph()
    return this.#html.join('')
  }

  #endParagraph(): void {
    if (this.#isOpen) this.#html.push('</p>')
    this.#isOpen = false
  }

  /** Those that stand further in than this. */
  #endLists(depth: number): void {
    while (this.#lists.length > 0 && this.#lists.at(-1)!.depth > depth) this.#html.push(`</li></${this.#lists.pop()!.tag}>`)
  }

  #item(html: string, number: number | null, depth: number): void {
    this.#endParagraph()
    this.#endLists(depth)
    const tag = number === null ? 'ul' : 'ol'
    const last = this.#lists.at(-1)
    if (last?.depth === depth && last.tag !== tag) this.#endLists(depth - 1)
    const value = number === null ? '' : ` value="${number}"`
    if (this.#lists.at(-1)?.depth === depth) this.#html.push('</li>')
    else {
      this.#html.push(`<${tag}>`)
      this.#lists.push({ tag, depth })
    }
    this.#html.push(`<li${value}>${html}`)
  }
}

/** A cell as its row describes it, before its words are known. */
export interface CellPlan {
  /** Where it ends, from the edge of the page on. */
  right: number
  across: 'first' | 'next' | null
  down: 'first' | 'next' | null
  behind: string | null
}
interface Cell {
  from: number
  to: number
  rows: number
  html: string
  plan: CellPlan | undefined
}

/** Edges that are this near to each other are one: nobody sees the difference, and programs write it. */
const SAME_EDGE = 60
/** A table of more columns is none that a person reads. */
const MOST_COLUMNS = 1_000

export class Table {
  cell = new Part()
  #row: string[] = []
  readonly #rows: Array<{ cells: string[]; plans: readonly CellPlan[] }> = []

  endCell(): void {
    if (this.#row.length < MOST_COLUMNS) this.#row.push(this.cell.end())
    this.cell = new Part()
  }

  endRow(plans: readonly CellPlan[]): void {
    if (!this.cell.isEmpty) this.endCell()
    if (this.#row.length > 0) this.#rows.push({ cells: this.#row, plans })
    this.#row = []
  }

  end(): string {
    this.endRow([])
    const isEven = this.#rows.every(({ cells }) => cells.length === this.#rows[0]!.cells.length)
    const edges = isEven ? [] : edgesOf(this.#rows.flatMap(({ cells, plans }) => plans.slice(0, cells.length).map(({ right }) => right)))
    const above = new Map<number, Cell>()
    const rows = this.#rows.map(({ cells, plans }) => {
      const own: Cell[] = []
      let from = 0
      for (const [at, html] of cells.entries()) {
        const plan = plans[at]
        const to = Math.max(from + 1, isEven || !plan ? from + 1 : edges.findIndex((edge) => plan.right <= edge + SAME_EDGE) + 1)
        const before = own.at(-1)
        const over = above.get(from)
        if (plan?.across === 'next' && before) {
          before.to = to
          before.html += html
        } else if (plan?.down === 'next' && over?.plan?.down) {
          over.rows += 1
          over.html += html
        } else {
          const cell: Cell = { from, to, rows: 1, html, plan }
          own.push(cell)
          above.set(from, cell)
        }
        from = to
      }
      return own
    })
    const written = rows.map((cells) => `<tr>${cells.map(({ from, to, rows, html, plan }) => `<td${to - from > 1 ? ` colspan="${to - from}"` : ''}${rows > 1 ? ` rowspan="${rows}"` : ''}${plan?.behind ? ` style="background-color:${plan.behind}"` : ''}>${html}</td>`).join('')}</tr>`)
    return written.length === 0 ? '' : `<table>${written.join('')}</table>`
  }
}

/** The lines between the columns, from left to right. */
function edgesOf(rights: readonly number[]): number[] {
  const edges: number[] = []
  for (const right of [...new Set(rights)].sort((a, b) => a - b)) if (edges.length === 0 || right - edges.at(-1)! > SAME_EDGE) edges.push(right)
  return edges
}
