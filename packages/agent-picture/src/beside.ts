/** Two pictures beside each other in one room, such as two runs of a workflow. Their steps keep their places, and their keys say whose they are. */
import type { Arrangement, PlacedStep } from './arrange.ts'
import type { PictureLane, PictureStep } from './picture.ts'

const GAP = 56
const SIDES = ['one:', 'other:'] as const
export type Side = 0 | 1

export const besideKey = (side: Side, key: string): string => SIDES[side] + key
/** Whose step it is, and its key in its own picture. */
export const besideOf = (key: string): { side: Side; key: string } => (key.startsWith(SIDES[1]) ? { side: 1, key: key.slice(SIDES[1].length) } : { side: 0, key: key.slice(SIDES[0].length) })

/** `starts`: the box above the first step of each. That of the whole lies between them, so that a room opens in the middle. */
export function beside(one: Arrangement, other: Arrangement): Arrangement & { starts: [Arrangement['start'], Arrangement['start']] } {
  const put = ({ start, steps, lanes, lines }: Arrangement, side: Side, x: number): Pick<Arrangement, 'start' | 'steps' | 'lanes' | 'lines'> => {
    const named = (key: string) => besideKey(side, key)
    const box = <B extends { x: number }>(given: B): B => ({ ...given, x: given.x + x })
    const step = (given: PictureStep): PictureStep => ({ ...given, key: named(given.key) })
    const lane = (given: PictureLane): PictureLane => ({ ...given, key: named(given.key) })
    return {
      start: box(start),
      steps: steps.map((placed): PlacedStep => ({ ...box(placed), step: step(placed.step), frame: placed.frame && box(placed.frame) })),
      lanes: lanes.map((placed) => ({ ...box(placed), lane: lane(placed.lane) })),
      lines: lines.map(({ key, kind, points }) => ({ key: named(key), kind, points: points.map(box) })),
    }
  }
  const [left, right] = [put(one, 0, 0), put(other, 1, one.width + GAP)]
  const until = right.start.x + right.start.width
  return {
    width: one.width + GAP + other.width, height: Math.max(one.height, other.height),
    start: { ...left.start, width: until - left.start.x }, starts: [left.start, right.start],
    steps: [...left.steps, ...right.steps], lanes: [...left.lanes, ...right.lanes], lines: [...left.lines, ...right.lines],
  }
}
