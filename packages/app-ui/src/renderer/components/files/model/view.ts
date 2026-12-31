/** From where the viewer looks at a model: an angle around it, one above it, how far away, and the point in the middle of the picture. */
export interface View {
  /** Around the model, 0 is the front; it goes on to the right. */
  around: number
  /** Above it, from straight below (−90°) to straight above (90°). */
  above: number
  /** 1 fits the whole model; 2 shows it twice as large. */
  zoom: number
  /** How far the middle was moved, as a part of the size of the model: to the right and up in the picture. */
  moved: readonly [number, number]
}

/** From a corner, a little above: three sides are seen at once. */
export const FIRST_VIEW: View = { around: Math.PI / 5, above: Math.PI / 6, zoom: 1, moved: [0, 0] }
export const FROM_ABOVE: View = { around: 0, above: Math.PI / 2, zoom: 1, moved: [0, 0] }
const LEAST_ZOOM = 0.2
const MOST_ZOOM = 200

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))

/** `dx` and `dy` in radians, as the hand moves the front of the model. */
export const turned = (view: View, dx: number, dy: number): View => ({ ...view, around: (view.around - dx) % (2 * Math.PI), above: within(view.above + dy, -Math.PI / 2, Math.PI / 2) })
export const zoomed = (view: View, times: number): View => ({ ...view, zoom: within(view.zoom * times, LEAST_ZOOM, MOST_ZOOM) })
/** `dx` and `dy` as a part of the height of the picture. */
export const moved = (view: View, dx: number, dy: number): View => ({ ...view, moved: [view.moved[0] - dx / view.zoom, view.moved[1] + dy / view.zoom] })
export const fitted = (view: View): View => ({ ...view, zoom: 1, moved: [0, 0] })

/** What a key does, or null for one that means nothing here. */
export function viewByKey(view: View, key: string, isShift: boolean): View | null {
  const step = isShift ? 0.08 : Math.PI / 24
  const by = isShift ? moved : turned
  switch (key) {
    case 'ArrowLeft': return by(view, -step, 0)
    case 'ArrowRight': return by(view, step, 0)
    case 'ArrowUp': return by(view, 0, -step)
    case 'ArrowDown': return by(view, 0, step)
    case '+': case '=': return zoomed(view, 1.2)
    case '-': case '_': return zoomed(view, 1 / 1.2)
    case 'f': case 'F': case '0': return fitted(view)
    default: return null
  }
}

/** Two fingers: they pull apart to zoom and move together. */
export function pinched(view: View, before: readonly [Point, Point], after: readonly [Point, Point], height: number): View {
  const wide = ([a, b]: readonly [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y) || 1
  const middle = ([a, b]: readonly [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const [from, to] = [middle(before), middle(after)]
  return zoomed(moved(view, (to.x - from.x) / height, (to.y - from.y) / height), wide(after) / wide(before))
}
export interface Point {
  x: number
  y: number
}
