/** A template that was read: what stays as it is, and what comes from the data. It is filled as often as somebody wants. */
import { sayMark, type Mark, type WrongMark } from './marks.ts'

/** `At`: what the kind of file has to know to write something at this place. */
export type Piece<At> = string | ValuePiece<At> | PartPiece<At> | LinkedPiece | OwnNumber

export interface ValuePiece<At> {
  is: 'value' | 'count' | 'free'
  way: readonly string[]
  /** Where it stands, for a person: the words around it. */
  where: string
  /** A cell of a sheet, which can be empty. Everywhere else, a hole would stand in a sentence. */
  isCell?: true
  /** The value is a picture, which stands in the page. */
  isPicture?: true
  at: At
}
/** What is there for each entry of a list, or only when something is there. `isWithout`: only when nothing is there. */
export interface PartPiece<At> {
  is: 'part'
  way: readonly string[]
  isWithout: boolean
  where: string
  body: Array<Piece<At>>
}
/** Words or a picture with a link whose address has places. */
export interface LinkedPiece {
  is: 'linked'
  xml: string
  /** The places in the addresses, for the check. */
  addresses: Array<Piece<null>>
}
/** A number that every drawing of a file has for itself, also when a part of the file is there more than once. */
export interface OwnNumber {
  is: 'own_number'
}

/** A place without what a file needs to write it, for the check of a package and for a page. */
export type Place = { is: 'value' | 'count' | 'free'; way: readonly string[]; where: string; isCell?: true; isPicture?: true } | { is: 'part'; way: readonly string[]; isWithout: boolean; where: string; inside: Place[] }

export const placesOf = <At>(pieces: ReadonlyArray<Piece<At>>): Place[] =>
  pieces.flatMap((piece): Place[] => {
    if (typeof piece === 'string' || piece.is === 'own_number') return []
    if (piece.is === 'linked') return placesOf(piece.addresses)
    if (piece.is === 'part') return [{ is: 'part', way: piece.way, isWithout: piece.isWithout, where: piece.where, inside: placesOf(piece.body) }]
    return [{ is: piece.is, way: piece.way, where: piece.where, ...(piece.isCell && { isCell: true as const }), ...(piece.isPicture && { isPicture: true as const }) }]
  })

export interface TemplateProblem {
  /** The words around it, or the name of a sheet and a cell. Empty: the whole file. */
  where: string
  message: string
}

/** Collects what is wrong with a template. A person repairs all of it at once, and not one after the other. */
export class Problems {
  readonly all: TemplateProblem[] = []
  add(where: string, message: string): void {
    if (this.all.length < 50 && !this.all.some((one) => one.where === where && one.message === message)) this.all.push({ where, message })
  }
  wrong(where: string, marks: readonly WrongMark[]): void {
    for (const { message } of marks) this.add(where, message)
  }
}

/** A mark with where it stands. */
export interface MarkAt<Spot> {
  mark: Mark
  spot: Spot
  where: string
}
export interface PairOfMarks<Spot> {
  begin: MarkAt<Spot>
  end: MarkAt<Spot>
}

/** Which mark closes which one. What is left alone, or crosses another one, is a problem. */
export function pairsOf<Spot>(marks: ReadonlyArray<MarkAt<Spot>>, problems: Problems): Array<PairOfMarks<Spot>> {
  const pairs: Array<PairOfMarks<Spot>> = []
  const open: Array<MarkAt<Spot>> = []
  for (const one of marks) {
    const { kind, way } = one.mark
    if (kind === 'begin' || kind === 'without') open.push(one)
    if (kind !== 'end') continue
    const last = open.at(-1)
    if (last && last.mark.way.join('.') === way.join('.')) {
      pairs.push({ begin: open.pop()!, end: one })
      continue
    }
    const at = open.findLastIndex(({ mark }) => mark.way.join('.') === way.join('.'))
    if (at < 0) problems.add(one.where, `${sayMark(one.mark)} closes a part that does not begin before it.`)
    else {
      // what stands open in between has no end of its own
      for (const { mark, where } of open.splice(at + 1)) problems.add(where, `${sayMark(mark)} has to be closed before ${sayMark(one.mark)}.`)
      open.pop()
    }
  }
  for (const { mark, where } of open) problems.add(where, `${sayMark(mark)} has no end. Write ${sayMark({ kind: 'end', way: mark.way })} behind the part.`)
  return pairs
}

/** The words around a place, short enough for a sentence. */
export function shortly(text: string, at = 0): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= 80) return line
  const from = Math.max(0, Math.min(at - 30, line.length - 80))
  return `${from > 0 ? '…' : ''}${line.slice(from, from + 78).trim()}${from + 78 < line.length ? '…' : ''}`
}
