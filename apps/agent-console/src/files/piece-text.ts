/** What a thing on a scanned page says (BLD-4), in one text: a line of a note, a table, the values of a chart, or whether somebody has signed. */
import type { PieceContent } from '@nexgile/agent-runtime/recognition'
import type { Texts } from '../i18n/index.ts'

type Says = Pick<Texts, 't'>
const lines = (rows: ReadonlyArray<readonly string[]>): string => rows.map((cells) => cells.join(' | ')).join('\n')

export function pieceText({ t }: Says, piece: PieceContent): string {
  switch (piece.kind) {
    case 'print':
    case 'handwriting':
    case 'picture':
      return piece.text
    case 'stamp':
      return [piece.text, piece.day === null ? '' : `(${piece.day})`].filter(Boolean).join(' ')
    case 'table':
      return lines(piece.rows)
    case 'formula':
      return piece.latex
    case 'chart': {
      const { title, series, rows } = piece.chart
      const head = series.some((name) => name !== '') ? [['', ...series]] : []
      return lines([...(title === '' ? [] : [[title]]), ...head, ...rows.map(({ name, values }) => [name, ...values.map((value) => (value === null ? '?' : String(value)))])])
    }
    case 'signature':
      return t(piece.isThere ? 'files.piece.signed' : 'files.piece.notSigned')
    case 'tick':
      return t(piece.isOn ? 'files.piece.ticked' : 'files.piece.notTicked', { text: piece.text }).trim()
    // of a newer Runtime
    default:
      return ''
  }
}
