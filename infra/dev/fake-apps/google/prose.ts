/**
 * Text with looks, as Docs and Slides of the made-up Google Workspace keep it (BAS-3, #1982): one long line of signs in which tables
 * and their cells are signs too, so that every place has the index that Google gives it.
 *
 * - https://developers.google.com/workspace/docs/api/concepts/structure (indexes count UTF-16 code units)
 * - https://developers.google.com/workspace/docs/api/how-tos/move-text
 */

/**
 * A style as JSON with its names in order: the same look is the same text. `{}` is plain. A name that begins with "_" is no style: what a sign
 * holds (a picture, a note at the foot), and which suggestions put it in or take it away.
 */
export type Look = string
export interface Paragraph { style: Look; bullet: { list: string; level: number } | null }
export interface Run { start: number; text: string; look: Look }
export type Block =
  | { kind: 'section'; start: number; end: number }
  | { kind: 'paragraph'; start: number; end: number; runs: Run[]; paragraph: Paragraph }
  | { kind: 'table'; start: number; end: number; style: Look; rows: { start: number; end: number; style: Look; cells: { start: number; end: number; style: Look; blocks: Block[] }[] }[] }
/** What a text is made of, before it has places. */
export type Part =
  | { kind: 'paragraph'; runs: readonly (readonly [text: string, look: Look])[]; paragraph: Paragraph }
  | { kind: 'table'; rows: readonly (readonly (readonly Part[])[])[] }
interface Piece { signs: string; looks: Look[]; paragraphs: (Paragraph | null)[] }
export interface Edit extends Piece { from: number; to: number }
export interface Named { id: string; name: string; from: number; to: number }
/** Where a change was, and how many signs stand there now. */
export interface Moved { from: number; to: number; put: number }

export const PLAIN: Look = '{}'
export const NORMAL: Paragraph = { style: '{"namedStyleType":"NORMAL_TEXT"}', bullet: null }
export const PAGE_BREAK = '\u000C'
/** "Any non-text elements in the run are replaced with the Unicode character U+E907": a picture or the number of a note, which its look names. */
export const OBJECT = '\uE907'
const [SECTION, TABLE, ROW, CELL, END] = ['\u000E', '\u0010', '\u0012', '\u001C', '\u0011'] as const
const STRUCTURE = /[\u000E\u0010\u0011\u0012\u001C]/

/** A change that the text does not allow. */
export class ProseError extends Error {}

/** "Some control characters (U+0000-U+0008, U+000C-U+001F) and characters from the Private Use Area (U+E000-U+F8FF) will be stripped" */
export const cleaned = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000C-\u001F\uE000-\uF8FF]/g, '')

export const lookOf = (style: Record<string, unknown>): Look => JSON.stringify(Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined && value !== null && value !== false).sort(([a], [b]) => (a < b ? -1 : 1))))

type Json = Record<string, unknown>
/** A new cell looks like the one beside it, and is not merged with others. */
const alone = (look: Look): Look => {
  const { rowSpan: _rows, columnSpan: _columns, ...rest } = JSON.parse(look) as Json
  return lookOf(rest)
}

const join = (pieces: readonly Piece[]): Piece => ({ signs: pieces.map(p => p.signs).join(''), looks: pieces.map(p => p.looks).flat(), paragraphs: pieces.map(p => p.paragraphs).flat() })
/** What a new text takes over from the one beside it: its style, and nothing else. */
export const styleOnly = (look: Look): Look => (look.includes('"_') ? JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(look) as Record<string, unknown>).filter(([name]) => !name.startsWith('_')))) : look)
const signs = (text: string, look: Look = PLAIN, paragraph: Paragraph | null = null): Piece => ({ signs: text, looks: Array.from<Look>({ length: text.length }).fill(look), paragraphs: Array.from({ length: text.length }, (_, i) => (text[i] === '\n' ? paragraph : null)) })
const NOTHING = signs('')

function pieceOf(parts: readonly Part[]): Piece {
  return join(parts.map(part => (part.kind === 'paragraph'
    ? join([...part.runs.map(([text, look]) => signs(text === OBJECT && look.includes('"_') ? text : text.replaceAll('\n', '\u000B').replace(/[\u0000-\u0008\u000D-\u001F\uE000-\uF8FF]/g, ''), look)), signs('\n', part.runs.at(-1)?.[1] ?? PLAIN, part.paragraph)])
    : join([signs(TABLE), ...part.rows.flatMap(row => [signs(ROW), ...row.flatMap(cell => [signs(CELL), pieceOf(cell.length > 0 && cell.at(-1)!.kind === 'paragraph' ? cell : [...cell, EMPTY])])]), signs(END)]))))
}
export const EMPTY: Part = { kind: 'paragraph', runs: [], paragraph: NORMAL }

export class Prose {
  named: Named[] = []
  /** Where comments are. They move with the text as the named ranges do. */
  anchors: Named[] = []
  /** What has changed since this copy was made, one after the other. */
  readonly moves: Moved[][] = []
  private piece: Piece

  /** `section`: the body of a document, which begins with a section break. */
  constructor(parts: readonly Part[] = [EMPTY], readonly section = false) {
    const all = parts.at(-1)?.kind === 'paragraph' ? parts : [...parts, EMPTY]
    // "The table must be inserted inside the bounds of an existing paragraph": before one there is always a line
    this.piece = join([section ? signs(SECTION) : NOTHING, pieceOf(all[0]!.kind === 'table' ? [EMPTY, ...all] : all)])
  }
  copy(): Prose {
    const other = new Prose([EMPTY], this.section)
    // The lists are never changed in place: each edit makes new ones
    other.piece = this.piece
    other.named = this.named.map(range => ({ ...range }))
    other.anchors = this.anchors.map(range => ({ ...range }))
    return other
  }
  get signs(): string {
    return this.piece.signs
  }
  get length(): number {
    return this.piece.signs.length
  }
  /** Whether something stands in it that is no text, or that was only suggested. */
  hasHidden(): boolean {
    return this.piece.looks.some(look => look.includes('"_'))
  }
  /** Without the signs of tables, and with a line for each paragraph. */
  get text(): string {
    return this.signs.replace(/[\u000C\u000E\u0010\u0011\u0012\u001C\uE907]/g, '')
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────

  blocks(): Block[] {
    const { signs: all, looks, paragraphs } = this.piece
    let at = 0
    const read = (): Block[] => {
      const out: Block[] = []
      while (at < all.length) {
        const start = at
        const sign = all[at]!
        if (sign === SECTION) out.push({ kind: 'section', start, end: ++at })
        else if (sign === TABLE) {
          at++
          const rows: Extract<Block, { kind: 'table' }>['rows'] = []
          while (all[at] === ROW) {
            const row: (typeof rows)[number] = { style: looks[at]!, start: at++, end: 0, cells: [] }
            while (all[at] === CELL) {
              const cell = { style: looks[at]!, start: at++, end: 0, blocks: read() }
              cell.end = at
              row.cells.push(cell)
            }
            row.end = at
            rows.push(row)
          }
          out.push({ kind: 'table', start, end: ++at, style: looks[start]!, rows })
        } else if (sign === CELL || sign === ROW || sign === END) return out
        else {
          const end = all.indexOf('\n', at) + 1
          const runs: Run[] = []
          for (let i = at; i < end;) {
            let next = i + 1
            if (all[i] !== PAGE_BREAK && all[i] !== OBJECT) while (next < end && looks[next] === looks[i] && all[next] !== PAGE_BREAK && all[next] !== OBJECT) next++
            runs.push({ start: i, text: all.slice(i, next), look: looks[i]! })
            i = next
          }
          at = end
          out.push({ kind: 'paragraph', start, end, runs, paragraph: paragraphs[end - 1]! })
        }
      }
      return out
    }
    return read()
  }
  /** The paragraphs of all depths that touch the range. */
  paragraphs(from = 0, to = this.length): Extract<Block, { kind: 'paragraph' }>[] {
    const every = (blocks: readonly Block[]): Extract<Block, { kind: 'paragraph' }>[] => blocks.flatMap(block => (block.end <= from || block.start >= to ? [] : block.kind === 'paragraph' ? [block] : block.kind === 'table' ? block.rows.flatMap(row => row.cells.flatMap(cell => every(cell.blocks))) : []))
    return every(this.blocks())
  }
  tables(): Extract<Block, { kind: 'table' }>[] {
    const every = (blocks: readonly Block[]): Extract<Block, { kind: 'table' }>[] => blocks.flatMap(block => (block.kind === 'table' ? [block, ...block.rows.flatMap(row => row.cells.flatMap(cell => every(cell.blocks)))] : []))
    return every(this.blocks())
  }

  // ── Changing ────────────────────────────────────────────────────────────────────────

  /** Several changes at once, from the first place to the last; none may overlap. */
  rewrite(edits: readonly Edit[]): void {
    if (edits.length === 0) return
    const pieces: Piece[] = []
    let at = 0
    const cut = (from: number, to: number) => pieces.push({ signs: this.piece.signs.slice(from, to), looks: this.piece.looks.slice(from, to), paragraphs: this.piece.paragraphs.slice(from, to) })
    for (const edit of edits) {
      cut(at, edit.from)
      pieces.push(edit)
      at = edit.to
    }
    cut(at, this.length)
    this.piece = join(pieces)
    this.moves.push(edits.map(({ from, to, signs: put }) => ({ from, to, put: put.length })))
    const moved = (place: number, end: boolean) => {
      let by = 0
      for (const { from, to, signs: put } of edits) {
        // What is put in at the first sign pushes a named range on, inside of it the range grows, and at its end it does not
        if (place < from || (place === from && (end || to > from))) break
        if (place < to) return from + by + (end ? put.length : 0)
        by += put.length - (to - from)
      }
      return place + by
    }
    const follow = (all: readonly Named[]) => all.map(range => ({ ...range, from: moved(range.from, false), to: moved(range.to, true) })).filter(range => range.from < range.to)
    this.named = follow(this.named)
    this.anchors = follow(this.anchors)
  }
  private inside(index: number): void {
    if (!Number.isInteger(index) || index < 0) throw new ProseError(`Index ${index} must be a number from 0.`)
    if (index >= this.length) throw new ProseError(`Index ${index} must be less than the end index of the referenced segment, ${this.length}.`)
    // One half of a sign of two units
    if (/[\uDC00-\uDFFF]/.test(this.signs[index]!) && /[\uD800-\uDBFF]/.test(this.signs[index - 1] ?? '')) throw new ProseError(`Index ${index} cannot be within a grapheme cluster.`)
  }
  private paragraphAt(index: number): Paragraph {
    this.inside(index)
    if (STRUCTURE.test(this.signs[index]!)) throw new ProseError('The insertion index must be inside the bounds of an existing paragraph. You can still create new paragraphs by inserting newlines.')
    return this.piece.paragraphs[this.signs.indexOf('\n', index)]!
  }
  /** "In most cases, the text style for the inserted text will match the text immediately before the insertion index" */
  private lookAt(index: number): Look {
    const [before, here] = [styleOnly(this.piece.looks[index - 1] ?? PLAIN), styleOnly(this.piece.looks[index] ?? PLAIN)]
    if (index === 0 || /[\n\u000C\u000E\u0010\u0011\u0012\u001C]/.test(this.signs[index - 1]!)) return here
    const [a, b] = [JSON.parse(before) as Record<string, unknown>, JSON.parse(here) as Record<string, unknown>]
    if (a.link === undefined || JSON.stringify(a.link) === JSON.stringify(b.link)) return before
    // Behind a link the text goes on without it
    const { link: _link, underline: _line, foregroundColor: _colour, ...rest } = a
    return lookOf(rest)
  }
  insert(index: number, text: string): void {
    const paragraph = this.paragraphAt(index)
    this.rewrite([{ from: index, to: index, ...signs(cleaned(text), this.lookAt(index), paragraph) }])
  }
  /** The content of a named range is another one now, and the range is around it. */
  put(range: Named, text: string): void {
    // The last line end stays
    const [from, to] = [range.from, Math.min(range.to, this.length - 1)]
    const [look, paragraph] = [styleOnly(this.piece.looks[from]!), this.piece.paragraphs[this.signs.indexOf('\n', from)]!]
    if (from < to) this.remove(from, to)
    this.rewrite([{ from, to: from, ...signs(text, look, paragraph) }])
    this.named = [...this.named.filter(one => one.id !== range.id), ...(text === '' ? [] : [{ ...range, from, to: from + text.length }])]
  }
  /** What another one holds, behind the last line. */
  append(other: Prose): void {
    const from = other.section ? 1 : 0
    this.piece = join([this.piece, { signs: other.piece.signs.slice(from), looks: other.piece.looks.slice(from), paragraphs: other.piece.paragraphs.slice(from) }])
  }
  /** A picture, or the number of a note: one sign, and its look says what it is. */
  insertObject(index: number, what: Record<string, unknown>): void {
    this.paragraphAt(index)
    this.rewrite([{ from: index, to: index, ...signs(OBJECT, lookOf({ ...(JSON.parse(this.lookAt(index)) as Json), ...what })) }])
  }
  insertPageBreak(index: number): void {
    const paragraph = this.paragraphAt(index)
    this.rewrite([{ from: index, to: index, ...signs(`${PAGE_BREAK}\n`, this.lookAt(index), paragraph) }])
  }
  /** "A newline character will be inserted before the inserted table" */
  insertTable(index: number, rows: number, columns: number): void {
    const paragraph = this.paragraphAt(index)
    const cells = Array.from({ length: rows }, () => Array.from({ length: columns }, () => [EMPTY]))
    this.rewrite([{ from: index, to: index, ...join([signs('\n', this.lookAt(index), paragraph), pieceOf([{ kind: 'table', rows: cells }])]) }])
  }
  private range(from: number, to: number): void {
    this.inside(from)
    if (to !== this.length) this.inside(to)
    if (from >= to) throw new ProseError('The range should not be empty.')
  }
  remove(from: number, to: number): void {
    this.range(from, to)
    if (to === this.length) throw new ProseError('The range cannot include the newline character at the end of the segment.')
    const invalid = () => new ProseError('Invalid deletion range. Cannot delete the requested range.')
    const check = (blocks: readonly Block[]): void => {
      for (const [i, block] of blocks.entries()) {
        const next = blocks[i + 1]
        if (block.kind === 'section' && from < block.end) throw invalid()
        // The newline before a table goes only together with the table
        if (block.kind === 'paragraph' && next?.kind === 'table' && from < block.end && to >= block.end && to < next.end) throw invalid()
        if (block.kind !== 'table' || to <= block.start || from >= block.end || (from <= block.start && to >= block.end)) continue
        const cell = block.rows.flatMap(row => row.cells).find(one => from > one.start && to < one.end)
        if (!cell) throw invalid()
        check(cell.blocks)
      }
    }
    check(this.blocks())
    this.rewrite([{ from, to, ...NOTHING }])
  }
  /** Finds a text within a paragraph, also where its looks change, and gives the new one the look of its first sign. */
  replaceAll(find: string, put: string, exactCase: boolean): number {
    if (find.includes('\n')) return 0
    const text = cleaned(put)
    const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exactCase ? 'gu' : 'giu')
    const edits = [...this.signs.matchAll(pattern)].map(({ index, 0: found }) => ({ from: index, to: index + found.length, ...signs(text, styleOnly(this.piece.looks[index]!), text.includes('\n') ? this.paragraphAt(index) : null) }))
    this.rewrite(edits)
    return edits.length
  }
  style(from: number, to: number, change: (look: Look) => Look): void {
    this.range(from, to)
    const known = new Map<Look, Look>()
    const looks = this.piece.looks.slice()
    for (let i = from; i < to; i++) {
      const before = looks[i]!
      if (STRUCTURE.test(this.signs[i]!)) continue
      if (!known.has(before)) known.set(before, change(before))
      looks[i] = known.get(before)!
    }
    this.piece = { ...this.piece, looks }
  }
  looksIn(from: number, to: number): Look[] {
    return this.piece.looks.slice(from, to)
  }
  /** The looks of single signs, those of tables, rows and cells too. */
  mark(from: number, to: number, change: (look: Look, sign: string) => Look): void {
    const looks = this.piece.looks.slice()
    for (let i = from; i < to; i++) looks[i] = change(looks[i]!, this.signs[i]!)
    this.piece = { ...this.piece, looks }
  }
  /** Takes single signs out, whatever they are: a suggestion that was refused. */
  takeOut(isGone: (look: Look, sign: string) => boolean): void {
    const edits: Edit[] = []
    for (let i = 0; i < this.length; i++) {
      if (!isGone(this.piece.looks[i]!, this.signs[i]!)) continue
      const last = edits.at(-1)
      if (last && last.to === i) last.to++
      else edits.push({ from: i, to: i + 1, ...NOTHING })
    }
    this.rewrite(edits)
  }
  /** Changes the paragraphs that touch the range. */
  each(from: number, to: number, change: (paragraph: Paragraph, start: number) => Paragraph): void {
    this.range(from, to)
    const paragraphs = this.piece.paragraphs.slice()
    for (const { start, end, paragraph } of this.paragraphs(from, to)) paragraphs[end - 1] = change(paragraph, start)
    this.piece = { ...this.piece, paragraphs }
  }
  /** "The nesting level of each paragraph will be determined by counting leading tabs", and "these leading tabs are removed" */
  bullets(from: number, to: number, list: string): void {
    const tabs = (start: number) => /^\t*/.exec(this.signs.slice(start, start + 9))![0].length
    const here = this.paragraphs(from, to)
    this.each(from, to, ({ style }, start) => ({ style, bullet: { list, level: Math.min(8, tabs(start)) } }))
    this.rewrite(here.flatMap(({ start }) => (tabs(start) === 0 ? [] : [{ from: start, to: start + tabs(start), ...NOTHING }])))
  }
  private tableAt(start: number, row: number, column: number) {
    const table = this.tables().find(one => one.start === start)
    if (!table) throw new ProseError(`The provided table start location is invalid: there is no table at ${start}.`)
    const cell = table.rows[row]?.cells[column]
    if (!cell) throw new ProseError(`The table has ${table.rows.length} rows and ${table.rows[0]!.cells.length} columns: there is no cell ${row}, ${column}.`)
    return { table, cell }
  }
  addRow(start: number, row: number, column: number, below: boolean): void {
    const { table } = this.tableAt(start, row, column)
    const at = below ? table.rows[row]!.end : table.rows[row]!.start
    const { tableHeader: _head, ...like } = JSON.parse(table.rows[row]!.style) as Json
    this.rewrite([{ from: at, to: at, ...join([signs(ROW, lookOf(like)), ...table.rows[row]!.cells.flatMap(cell => [signs(CELL, alone(cell.style)), pieceOf([EMPTY])])]) }])
  }
  addColumn(start: number, row: number, column: number, right: boolean): void {
    const { table } = this.tableAt(start, row, column)
    this.rewrite(table.rows.map(one => {
      const at = right ? one.cells[column]!.end : one.cells[column]!.start
      return { from: at, to: at, ...join([signs(CELL, alone(one.cells[column]!.style)), pieceOf([EMPTY])]) }
    }))
    this.columns(start, widths => widths.splice(column + (right ? 1 : 0), 0, widths[column]!), table.rows[0]!.cells.length)
  }
  /** The properties of the columns, which stand at the sign of the table. */
  columns(start: number, change: (columns: Json[]) => void, count = this.tableAt(start, 0, 0).table.rows[0]!.cells.length): void {
    this.mark(start, start + 1, look => {
      const { columns, ...rest } = JSON.parse(look) as { columns?: Json[] }
      const all = columns ? [...columns] : Array.from({ length: count }, (): Json => ({ widthType: 'EVENLY_DISTRIBUTED' }))
      change(all)
      return lookOf({ ...rest, columns: all })
    })
  }
  /** Rows, cells: their style. */
  styleTable(start: number, isMeant: (row: number, column: number | null) => boolean, change: (look: Look) => Look): void {
    const { table } = this.tableAt(start, 0, 0)
    for (const [r, row] of table.rows.entries()) {
      if (isMeant(r, null)) this.mark(row.start, row.start + 1, change)
      for (const [c, cell] of row.cells.entries()) if (isMeant(r, c)) this.mark(cell.start, cell.start + 1, change)
    }
  }
  /** "Any text in the cells being merged will be concatenated and stored in the head cell of the range" */
  merge(start: number, row: number, column: number, rows: number, columns: number): void {
    const { table } = this.tableAt(start, row, column)
    this.tableAt(start, row + rows - 1, column + columns - 1)
    const words: string[] = []
    for (let r = row + rows - 1; r >= row; r--) for (let c = column + columns - 1; c >= column; c--) {
      const cell = table.rows[r]!.cells[c]!
      if ((r === row && c === column) || cell.blocks.some(block => block.kind === 'table')) continue
      const text = this.signs.slice(cell.start + 1, cell.end - 1)
      if (text === '') continue
      words.unshift(text)
      this.remove(cell.start + 1, cell.end - 1)
    }
    const head = this.tableAt(start, row, column).cell
    if (words.length > 0) this.insert(head.end - 1, `\n${words.join('\n')}`)
    this.styleTable(start, (r, c) => r === row && c === column, look => lookOf({ ...(JSON.parse(look) as Json), rowSpan: rows, columnSpan: columns }))
  }
  /** "If no rows remain in the table after this deletion, the whole table is deleted" */
  removeRow(start: number, row: number, column: number): void {
    const { table } = this.tableAt(start, row, column)
    const gone = table.rows.length === 1 ? table : table.rows[row]!
    this.rewrite([{ from: gone.start, to: gone.end, ...NOTHING }])
  }
  removeColumn(start: number, row: number, column: number): void {
    const { table } = this.tableAt(start, row, column)
    const gone = table.rows[0]!.cells.length === 1 ? [table] : table.rows.map(one => one.cells[column]!)
    this.rewrite(gone.map(one => ({ from: one.start, to: one.end, ...NOTHING })))
    if (gone[0] !== table) this.columns(start, widths => widths.splice(column, 1), table.rows[0]!.cells.length)
  }
}
