/**
 * What a model or a service says of a page, as pieces of the page (BLD-4). It saw the page upright and smaller than the file has it, so each place is
 * brought back. What it says of a place where there is no ink it has made up, and nobody gets it.
 */
import type { Shown } from '@nexgile/text-recognition'
import { type InkGrid, inkIn } from '@nexgile/text-recognition/pieces/ink-grid'
import { type PieceContent, textOfPiece } from '@nexgile/text-recognition/pieces/piece'
import type { KeptPiece, KeptPieces } from './kept.ts'

/** A piece as somebody says it who saw the picture: its place in the dots of that picture. */
export interface SeenPiece {
  content: PieceContent
  box: { left: number; top: number; right: number; bottom: number }
  /** 0 to 100, in their own words. */
  certainty: number
}
/** The picture as it was sent: how large, how often it was turned to the left before, and where it has ink. */
export interface SentPicture extends Pick<Shown, 'width' | 'height'> {
  quarters: number
  ink: InkGrid
}

/** Nobody names a place to the dot. So much around it, as a part of the longer side, is looked at too. */
const AROUND = 0.012
/** A letter has ink in at least so many squares. */
const SQUARES_A_LETTER = 0.3
/** For what has no letters: a line on which nobody signed, or an empty box. */
const LEAST_SQUARES = 3

export function placed({ width, height, quarters, ink }: SentPicture, angle: number, seen: readonly SeenPiece[]): KeptPieces {
  const inkOf = inkIn(ink)
  const more = AROUND * Math.max(width, height)
  const pieces = seen.flatMap(({ content, box, certainty }): KeptPiece[] => {
    const [left, right] = [Math.max(0, Math.min(box.left, box.right)), Math.min(width, Math.max(box.left, box.right))]
    const [top, bottom] = [Math.max(0, Math.min(box.top, box.bottom)), Math.min(height, Math.max(box.top, box.bottom))]
    if (right <= left || bottom <= top) return []
    const letters = textOfPiece(content).replace(/[^\p{L}\p{N}]/gu, '').length
    if (inkOf({ left: left - more, top: top - more, right: right + more, bottom: bottom + more }) < Math.max(LEAST_SQUARES, SQUARES_A_LETTER * letters)) return []
    const [x, y] = back((left + right) / 2, (top + bottom) / 2, width, height, quarters)
    return [{ ...content, place: { x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(right - left)), h: Math.max(1, Math.round(bottom - top)) }, certainty: Math.max(1, Math.min(99, Math.round(certainty))) }]
  })
  const [wide, high] = quarters % 2 === 0 ? [width, height] : [height, width]
  return { width: wide, height: high, angle, pieces }
}

/** A place of the upright picture, in the picture as it lies in the file. */
function back(x: number, y: number, width: number, height: number, quarters: number): [x: number, y: number] {
  let [atX, atY, wide, high] = [x, y, width, height]
  for (let left = quarters; left > 0; left--) [atX, atY, wide, high] = [high - atY, atX, high, wide]
  return [atX, atY]
}
