/** From where somebody looks at the whole graph, and which circles are open because they are near (KNW-5). Pure. What every large picture needs is in `@nexgile/agent-picture/stage`. */
import { type Camera, onScreen, type Point, seesAll, type Size } from '@nexgile/agent-picture/stage'
import { boxOf, type Circle, type Spot } from './layout.ts'

export { type Camera, closer, type Direction, inPicture, nextIn, onScreen, onWay, type Point, seesAll, type Size } from '@nexgile/agent-picture/stage'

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
