/**
 * From where somebody looks at a picture that is larger than the page: the whole graph of a knowledge base (KNW-5) and the company map
 * (GRF-1) both use it. Pure.
 */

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
export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

export const onScreen = ({ x, y, zoom }: Camera, { width, height }: Size, spot: Point): Point => ({ x: (spot.x - x) * zoom + width / 2, y: (spot.y - y) * zoom + height / 2 })
export const inPicture = ({ x, y, zoom }: Camera, { width, height }: Size, point: Point): Point => ({ x: (point.x - width / 2) / zoom + x, y: (point.y - height / 2) / zoom + y })

/** Around everything, for the lines that bend and for the names above. Below it the buttons lie over the picture. */
const EDGE = 20
const BUTTONS = 40
/** Nothing is drawn larger at first sight, also when there are only two things. */
const FIRST = 1.25
/** So that everything in the box is seen. */
export function seesAll({ left, top, right, bottom }: Edges, { width, height }: Size, most = FIRST): Camera {
  const zoom = Math.max(Math.min((width - 2 * EDGE) / Math.max(right - left, 1), (height - 2 * EDGE - BUTTONS) / Math.max(bottom - top, 1), most), 1e-4)
  return { x: (left + right) / 2, y: (top + bottom) / 2 + BUTTONS / 2 / zoom, zoom }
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

export type Direction = 'left' | 'right' | 'up' | 'down'
const WAYS: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }
/** The next one of these in a direction, as a finger on the keys means it: near, and not too far aside. Null: there is none. */
export function nextIn(direction: Direction, from: Point, others: Iterable<{ place: string; spot: Point }>): string | null {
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
