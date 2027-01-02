/** Puts the data into the pieces of a template. */
import { countAt, isMissing, type Level, levelsOfPart, lookUp, NotWritten, textOfValue, valueAt, type Writing } from './data.ts'
import type { Piece } from './pieces.ts'

/** How a kind of file writes something at a place. */
export interface Hand<At> {
  /** A value, as the text that a person reads. */
  value(text: string, at: At, levels: readonly Level[]): string
  /** Markdown that somebody wrote. */
  free(markdown: string, at: At, levels: readonly Level[]): string
  ownNumber(): number
  /** Words with a link whose address has places. */
  linked?(xml: string, levels: readonly Level[]): string
  /** A program reads the file and not a person, so numbers, days and yes or no stand there as in the data. */
  asInData?: true
}

/** Lists in lists multiply. Whatever a template says, nothing grows without an end. */
export const MOST_SIGNS = 200_000_000
export class Room {
  private left: number
  constructor(signs = MOST_SIGNS) {
    this.left = signs
  }
  take(signs: number): void {
    this.left -= signs
    if (this.left < 0) throw new NotWritten('With these values the file would be too large. Give it fewer entries, or write several files.')
  }
}

export function writePieces<At>(pieces: ReadonlyArray<Piece<At>>, levels: readonly Level[], writing: Writing, hand: Hand<At>, room: Room): string {
  const written: string[] = []
  const put = (text: string) => {
    room.take(text.length)
    written.push(text)
  }
  const write = (some: ReadonlyArray<Piece<At>>, around: readonly Level[]): void => {
    for (const piece of some) {
      if (typeof piece === 'string') put(piece)
      else if (piece.is === 'own_number') put(String(hand.ownNumber()))
      else if (piece.is === 'linked') put(hand.linked!(piece.xml, around))
      else if (piece.is === 'part') for (const inside of levelsOfPart(piece.way, piece.isWithout, around)) write(piece.body, inside)
      else if (piece.is === 'count') put(hand.value(String(countAt(around)), piece.at, around))
      else if (!piece.isCell || !isMissing(lookUp(piece.way, around).value)) {
        const { value, type } = valueAt(piece.way, around, piece.where)
        put(piece.is === 'free' ? hand.free(String(value), piece.at, around) : hand.value(hand.asInData ? String(value) : textOfValue(value, type, writing), piece.at, around))
      }
    }
  }
  write(pieces, levels)
  return written.join('')
}
