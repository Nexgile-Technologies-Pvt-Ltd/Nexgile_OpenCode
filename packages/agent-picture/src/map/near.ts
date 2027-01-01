/**
 * One box in the middle and what it is joined with around it (GRF-4): for a screen on which all of the map would be too small to be read. Two stand beside each other, above the middle and
 * below it, and each line goes to the side of its box that looks at the gap between the two. So no line lies under a box that it does not belong to, however many there are. Pure.
 */
import type { Point } from '../stage/camera.ts'
import { BOX, type Place } from './arrange.ts'

/** Between the two of a row, and from row to row. */
const GAP = 44
const ROW = BOX.height + 28

export interface Around {
  places: Map<string, Place>
  gates: Map<string, Point>
  /** The middle with the rows beside it: what is seen first. */
  first: string[]
}

/** `others`: the most important first. They come as near as they can: above, below, above those, and so on. */
export function aroundOf(middle: string, others: readonly string[]): Around {
  const [places, gates] = [new Map<string, Place>([[middle, { x: 0, y: 0 }]]), new Map<string, Point>()]
  for (let at = 0; at < others.length; at += 2) {
    const row = at / 2
    const isAbove = row % 2 === 0
    const y = (Math.floor(row / 2) + 1) * ROW * (isAbove ? -1 : 1)
    const two = others.slice(at, at + 2)
    two.forEach((key, side) => {
      // one alone stands in the gap itself
      const x = two.length === 1 ? 0 : (side === 0 ? -1 : 1) * ((BOX.width + GAP) / 2)
      places.set(key, { x, y })
      gates.set(key, two.length === 1 ? { x: 0, y: (isAbove ? 1 : -1) * (BOX.height / 2) } : { x: (side === 0 ? 1 : -1) * (BOX.width / 2), y: 0 })
    })
  }
  return { places, gates, first: [middle, ...others.slice(0, 4)] }
}
