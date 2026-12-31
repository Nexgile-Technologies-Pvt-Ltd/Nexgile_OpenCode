/** From where somebody looks at the whole graph, and which circles are open because they are near (KNW-5). Pure. */
import { type Box, boxOf, type Circle, type Spot } from './layout.ts'

/** What of the picture is in the middle, and how many pixels one unit of it has. */
export interface Camera {
  x: number
  y: number
  zoom: number
}
export interface Size {
  width: number
  height: number
}
export interface Point {
  x: number
  y: number
}

export const onScreen = ({ x, y, zoom }: Camera, { width, height }: Size, spot: Point): Point => ({ x: (spot.x - x) * zoom + width / 2, y: (spot.y - y) * zoom + height / 2 })
export const inPicture = ({ x, y, zoom }: Camera, { width, height }: Size, point: Point): Point => ({ x: (point.x - width / 2) / zoom + x, y: (point.y - height / 2) / zoom + y })

/** Around everything, for the lines that bend and for the names above. Below it the buttons lie over the picture. */
const EDGE = 20
const BUTTONS = 40
/** Nothing is drawn larger at first sight, also when there are only two circles. */
const FIRST = 1.25
/** So that everything in the box is seen. */
export function seesAll({ left, top, right, bottom }: Box, { width, height }: Size, most = FIRST): Camera {
  const zoom = Math.max(Math.min((width - 2 * EDGE) / Math.max(right - left, 1), (height - 2 * EDGE - BUTTONS) / Math.max(bottom - top, 1), most), 1e-4)
  return { x: (left + right) / 2, y: (top + bottom) / 2 + BUTTONS / 2 / zoom, zoom }
}
/** Near enough that a circle opens: it fills the picture. */
export const seesInto = ({ x, y, r }: Spot, { width, height }: Size): Camera => ({ x, y, zoom: (Math.min(width, height) * 0.45) / r })
/** A thing with what lies around it. */
export const seesAt = ({ x, y, r }: Spot, { width, height }: Size): Camera => ({ x, y, zoom: Math.min(34, Math.min(width, height) * 0.09) / r })
/** Several at once, such as the things of a way: all of them, and none too near. */
export function seesEach(spots: readonly Spot[], size: Size): Camera {
  if (spots.length === 1) return seesAt(spots[0]!, size)
  const camera = seesAll(boxOf(spots), size, 34 / Math.min(...spots.map(({ r }) => r)))
  return { ...camera, zoom: camera.zoom * 0.82 }
}

/** Closer by a factor, and what is under this point stays there. */
export function closer(camera: Camera, size: Size, factor: number, point: Point, { least, most }: { least: number; most: number }): Camera {
  const zoom = Math.min(Math.max(camera.zoom * factor, Math.min(least, camera.zoom)), Math.max(most, camera.zoom))
  const fixed = inPicture(camera, size, point)
  return { x: fixed.x - (point.x - size.width / 2) / zoom, y: fixed.y - (point.y - size.height / 2) / zoom, zoom }
}

/** On the way from one place to another one, `part` from 0 to 1. It comes closer evenly, and goes sideways as fast as it comes closer. */
export function onWay(from: Camera, to: Camera, part: number): Camera {
  if (part >= 1) return to
  const zoom = from.zoom * (to.zoom / from.zoom) ** part
  const [start, end, now] = [1 / from.zoom, 1 / to.zoom, 1 / zoom]
  const gone = Math.abs(start - end) < 1e-3 * Math.max(start, end) ? part : (start - now) / (start - end)
  return { x: from.x + (to.x - from.x) * gone, y: from.y + (to.y - from.y) * gone, zoom }
}

/** A circle as large as this on the screen is open, and one that is open already stays so until it is much smaller. */
export const opensAt = ({ width, height }: Size): number => Math.min(130, Math.min(width, height) * 0.36)
const STAYS = 0.55
/** As many as the Runtime opens at once. */
const MOST_OPEN = 60

type Placed = Pick<Circle, 'place' | 'opens' | 'isOpen'> & { spot: Spot }
/** Which circles are near enough to be open, the largest ones first. `isAll`: somebody sees everything, as at the beginning, and then none stays open. */
export function openNow(circles: readonly Placed[], camera: Camera, size: Size, isAll = false): string[] {
  const from = opensAt(size)
  return circles
    .flatMap(({ place, opens, isOpen: wasOpen, spot }) => {
      const isOpen = wasOpen && !isAll
      const r = spot.r * camera.zoom
      if (!opens || r < (isOpen ? from * STAYS : from)) return []
      const { x, y } = onScreen(camera, size, spot)
      // what is beside the picture is not seen. One that is open already stays for a while, for whoever moves the picture to and fro
      const [wide, high] = isOpen ? [size.width * 0.5, size.height * 0.5] : [0, 0]
      return x + r < -wide || x - r > size.width + wide || y + r < -high || y - r > size.height + high ? [] : [{ place, r }]
    })
    .sort((a, b) => b.r - a.r)
    .slice(0, MOST_OPEN)
    .map(({ place }) => place)
}

/** The innermost circle at this point of the picture. `slack`: a finger means one that is so near. */
export function circleAt<T extends Placed>(circles: readonly T[], point: Point, slack = 0): T | null {
  let found: T | null = null
  for (const circle of circles) {
    const { x, y, r } = circle.spot
    if ((!found || r < found.spot.r) && Math.hypot(x - point.x, y - point.y) <= r + (circle.isOpen ? 0 : slack)) found = circle
  }
  return found
}

export type Direction = 'left' | 'right' | 'up' | 'down'
const WAYS: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }
/** The next one of these in a direction, as a finger on the keys means it: near, and not too far aside. Null: there is none. */
export function nextIn(direction: Direction, from: Point, others: ReadonlyArray<{ place: string; spot: Spot }>): string | null {
  const [wx, wy] = WAYS[direction]
  let best: { place: string; far: number } | null = null
  for (const { place, spot } of others) {
    const [x, y] = [spot.x - from.x, spot.y - from.y]
    const [ahead, aside] = [x * wx + y * wy, Math.abs(x * wy - y * wx)]
    if (ahead <= 1e-9 || aside > ahead * 2) continue
    const far = ahead + aside * 1.6
    if (!best || far < best.far) best = { place, far }
  }
  return best?.place ?? null
}
