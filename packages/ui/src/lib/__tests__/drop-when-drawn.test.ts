import { describe, expect, test } from 'bun:test'
import { endsWhenDrawn, isDrawnAt, type DrawnDrag } from '../drop-when-drawn'

const drag = (over: Partial<DrawnDrag> = {}): DrawnDrag => ({ active: {}, draggingNodeRect: { left: 10, top: 10 }, collisionRect: { left: 60, top: 30 }, collisions: [{ id: 'b' }], over: { id: 'b' }, droppableRects: { size: 2 }, ...over })
const MOVED = { x: 50, y: 20 }

describe('the end of a drag', () => {
  test('a drag is drawn once the card is where the pointer took it, and what lies under it is known', () => {
    expect(isDrawnAt(drag(), MOVED)).toBe(true)
    expect(isDrawnAt(drag({ collisionRect: { left: 60.4, top: 29.7 } }), MOVED)).toBe(true)
    expect(isDrawnAt(drag({ collisions: [], over: null }), MOVED)).toBe(true)
    for (const behind of [{ active: null }, { collisionRect: null }, { draggingNodeRect: null }, { droppableRects: { size: 0 } }, { collisionRect: { left: 40, top: 30 } }, { collisionRect: { left: 60, top: 10 } }, { over: { id: 'a' } }, { over: null }, { collisions: null }] satisfies Partial<DrawnDrag>[]) {
      expect({ behind, isDrawn: isDrawnAt(drag(behind), MOVED) }).toEqual({ behind, isDrawn: false })
    }
  })

  /** A sensor's props, and what they were told. */
  function sensor(first: DrawnDrag) {
    const told: string[] = []
    const context = { current: first }
    const props = endsWhenDrawn({ context, options: 1, onStart: ({ x, y }: { x: number; y: number }) => void told.push(`start ${x} ${y}`), onMove: ({ x, y }: { x: number; y: number }) => void told.push(`move ${x} ${y}`), onEnd: () => void told.push('end') })
    props.onStart({ x: 100, y: 100 })
    props.onMove({ x: 150, y: 120 })
    return { told, context, props }
  }

  test('comes at once when the last move is drawn, and otherwise as soon as it is', async () => {
    const quick = sensor(drag())
    quick.props.onEnd()
    expect(quick.told).toEqual(['start 100 100', 'move 150 120', 'end'])

    const slow = sensor(drag({ over: { id: 'a' } }))
    slow.props.onEnd()
    await Bun.sleep(80)
    expect(slow.told).not.toContain('end')
    slow.context.current = drag()
    await Bun.sleep(80)
    expect(slow.told.filter((one) => one === 'end')).toHaveLength(1)
  })

  test('comes at once for a press that dragged nothing: a late one would stop the next drag', () => {
    const told: string[] = []
    const props = endsWhenDrawn({ context: { current: drag({ active: null }) }, onStart: () => void told.push('start'), onMove: () => void told.push('move'), onEnd: () => void told.push('end') })
    props.onEnd()
    expect(told).toEqual(['end'])
  })

  test('comes after two seconds at the latest', async () => {
    const stuck = sensor(drag({ active: null }))
    stuck.props.onEnd()
    await Bun.sleep(1_500)
    expect(stuck.told).not.toContain('end')
    await Bun.sleep(900)
    expect(stuck.told).toContain('end')
  }, 10_000)
})
