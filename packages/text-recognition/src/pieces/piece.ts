/**
 * What stands on a page that is a picture (BLD-4), piece by piece: not only its printed words, but also what somebody wrote by hand, tables, formulas,
 * charts, stamps, signatures, pictures and tick boxes. Three readers give the same pieces: the small models on this machine (`here`), a model that can
 * see, and a service of the customer. This file imports nothing, so a page in a browser can use it.
 */

export const PIECE_KINDS = ['print', 'handwriting', 'table', 'formula', 'chart', 'stamp', 'signature', 'picture', 'tick'] as const
export type PieceKind = (typeof PIECE_KINDS)[number]

/** The middle of the piece in the dots of the picture, and its size. It is turned around its middle by the `angle` of the page, as the words are. */
export interface Place {
  x: number
  y: number
  w: number
  h: number
}

/** One row of a chart: a name under a bar, and a value of each colour. Null: nobody can say it. */
export interface ChartRow {
  name: string
  values: Array<number | null>
}
export interface Chart {
  form: 'bars' | 'lines' | 'pie' | 'other'
  title: string
  /** The names of the colours. Without a legend: one, and it is empty. */
  series: string[]
  rows: ChartRow[]
  /** What the values are: numbers of the axis, or parts of a whole in percent. `none`: the chart has no numbers, and the values say only how the bars compare, the largest is 100. */
  scale: 'axis' | 'percent' | 'none'
}

/** What is said of each kind. */
export type PieceContent =
  | { kind: 'print'; text: string }
  /** `isCrossedOut`: who wrote it has taken it back. */
  | { kind: 'handwriting'; text: string; isCrossedOut?: true }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'formula'; latex: string }
  | { kind: 'chart'; chart: Chart }
  /** `day`: as 2026-03-14. Null: there is none on it, or it is not clear which one. */
  | { kind: 'stamp'; text: string; day: string | null }
  /** Whether somebody has signed. Whose signature it is, nobody says. */
  | { kind: 'signature'; isThere: boolean }
  /** What is written beside or on it. */
  | { kind: 'picture'; text: string }
  | { kind: 'tick'; isOn: boolean; text: string }

export type Piece = PieceContent & {
  place: Place
  /** 0 to 100. */
  certainty: number
}

/** Less than this, and a person should look at it. */
export const SURE_FROM = 80

/** What a piece says, as one text: for a search, for a check of a value, and for a list. */
export function textOfPiece(piece: PieceContent): string {
  switch (piece.kind) {
    case 'print':
    case 'handwriting':
    case 'stamp':
    case 'picture':
      return piece.text
    case 'table':
      return piece.rows.map((cells) => cells.join(' | ')).join('\n')
    case 'formula':
      return piece.latex
    case 'chart':
      return tableOfChart(piece.chart).map((cells) => cells.join(' | ')).join('\n')
    case 'signature':
      return ''
    case 'tick':
      return piece.text
  }
}

/** The chart as a table: a row with the names of the colours, when there are some, and one for each name under it. */
export function tableOfChart({ title, series, rows }: Chart): string[][] {
  const head = series.some((name) => name !== '') ? [['', ...series]] : []
  return [...(title === '' ? [] : [[title]]), ...head, ...rows.map(({ name, values }) => [name, ...values.map((value) => (value === null ? '?' : String(value)))])]
}
