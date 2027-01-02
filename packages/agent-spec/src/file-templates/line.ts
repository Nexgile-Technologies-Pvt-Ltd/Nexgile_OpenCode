/** The places of a text that stands by itself: a title in the properties of a file, the foot of a printed page, the address of a link. */
import { marksIn, type Mark } from './marks.ts'
import { type MarkAt, pairsOf, type Piece, type Problems } from './pieces.ts'

export interface LineHow<At> {
  /** Where it stands, for a person. */
  where: string
  at: At
  /** The words around the places, as the file writes them. */
  keep(text: string): string
  /** Without a value, nothing stands there. Everywhere else the file would not be written. */
  canBeEmpty?: boolean
}

export function readLine<At>(text: string, { where, at, keep, canBeEmpty }: LineHow<At>, problems: Problems): Array<Piece<At>> {
  const { marks, wrong } = marksIn(text)
  problems.wrong(where, wrong)
  const placed = marks.map((mark): MarkAt<Mark> => ({ mark, spot: mark, where }))
  const ends = new Map(pairsOf(placed, problems).map(({ begin, end }) => [begin, end]))
  const between = (from: number, to: number, some: ReadonlyArray<MarkAt<Mark>>): Array<Piece<At>> => {
    const pieces: Array<Piece<At>> = []
    let here = from
    for (let index = 0; index < some.length; index++) {
      const one = some[index]!
      const { kind, way, from: begins, to: behind } = one.mark
      if (kind === 'end') continue
      pieces.push(keep(text.slice(here, begins)))
      here = behind
      if (kind !== 'begin' && kind !== 'without') {
        pieces.push({ is: kind, way, where, at, ...(canBeEmpty && { isCell: true as const }) })
        continue
      }
      const end = ends.get(one)
      if (!end) continue
      const last = some.indexOf(end)
      pieces.push({ is: 'part', way, isWithout: kind === 'without', where, body: between(behind, end.mark.from, some.slice(index + 1, last)) })
      here = end.mark.to
      index = last
    }
    pieces.push(keep(text.slice(here, to)))
    return pieces.filter((piece) => piece !== '')
  }
  return between(0, text.length, placed)
}
