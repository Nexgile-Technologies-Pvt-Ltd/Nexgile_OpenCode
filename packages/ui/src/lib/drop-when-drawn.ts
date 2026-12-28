/**
 * A card that is let go lands where the pointer is, also on a slow computer. `@dnd-kit/core` ends a drag with what the
 * page drew last: when the pointer was faster than the drawing, the card landed in a column that it only passed, or
 * nowhere. Here the end waits until the last move is drawn (on a quick computer it is, and nothing waits).
 *
 * For the constructor of a sensor: `super(endsWhenDrawn(props))`. The board draws the card in a `DragOverlay` and has no
 * modifiers. This package does not depend on dnd-kit, so the types name only what is read.
 */

interface Point {
  x: number
  y: number
}
interface Corner {
  left: number
  top: number
}
/** What a sensor sees of the drag as it is drawn (`SensorContext`). */
export interface DrawnDrag {
  active: unknown
  collisionRect: Corner | null
  draggingNodeRect: Corner | null
  collisions: readonly { id: string | number }[] | null
  over: { id: string | number } | null
  droppableRects: { readonly size: number }
}
interface SensorProps {
  context: { readonly current: DrawnDrag }
  onStart(from: Point): void
  onMove(to: Point): void
  onEnd(): void
}

/** How long the page may take to draw the last move; then the drag ends with what is drawn. */
const DRAWN_WITHIN_MS = 2_000
const LOOK_EVERY_MS = 16

/** The card is drawn where the pointer took it, and what lies under it there is known. */
export function isDrawnAt({ active, collisionRect: at, draggingNodeRect: from, collisions, over, droppableRects }: DrawnDrag, moved: Point): boolean {
  if (!active || !at || !from || droppableRects.size === 0) return false
  if (Math.abs(at.left - from.left - moved.x) > 1 || Math.abs(at.top - from.top - moved.y) > 1) return false
  return (over?.id ?? null) === (collisions?.[0]?.id ?? null)
}

export function endsWhenDrawn<P extends SensorProps>(props: P): P {
  let from: Point = { x: 0, y: 0 }
  let to = from
  let isDragged = false
  return {
    ...props,
    onStart(at: Point) {
      from = to = at
      isDragged = true
      props.onStart(at)
    },
    onMove(at: Point) {
      to = at
      props.onMove(at)
    },
    onEnd() {
      // A press that moved nothing ends here too: nothing is ever drawn for it, and its late end would stop the next drag
      if (!isDragged) return props.onEnd()
      const until = performance.now() + DRAWN_WITHIN_MS
      const look = () => {
        if (isDrawnAt(props.context.current, { x: to.x - from.x, y: to.y - from.y }) || performance.now() > until) props.onEnd()
        else setTimeout(look, LOOK_EVERY_MS)
      }
      look()
    },
  }
}
