import { describe, expect, it } from 'bun:test'
import { FIRST_VIEW, fitted, FROM_ABOVE, moved, pinched, turned, viewByKey, zoomed } from '../view'

describe('from where a model is seen', () => {
  it('turns around it without an end, and stops straight above and below', () => {
    expect(turned(FROM_ABOVE, 0, 1).above).toBe(Math.PI / 2)
    expect(turned(FROM_ABOVE, 0, -9).above).toBe(-Math.PI / 2)
    let view = FIRST_VIEW
    for (let i = 0; i < 100; i++) view = turned(view, 1, 0)
    expect(Math.abs(view.around)).toBeLessThan(2 * Math.PI)
  })

  it('zooms within its ends, and fits again from anywhere without turning back', () => {
    expect(zoomed(FIRST_VIEW, 1e9).zoom).toBe(200)
    expect(zoomed(FIRST_VIEW, 0).zoom).toBe(0.2)
    const view = fitted(moved(zoomed(turned(FIRST_VIEW, 1, 0), 5), 0.4, 0.2))
    expect(view).toEqual({ ...turned(FIRST_VIEW, 1, 0), zoom: 1, moved: [0, 0] })
  })

  it('moves the model with the hand, as far as it goes on the screen when it is larger too', () => {
    expect(moved(FIRST_VIEW, 0.5, 0.25).moved).toEqual([-0.5, 0.25])
    expect(moved(zoomed(FIRST_VIEW, 5), 0.5, 0).moved).toEqual([-0.1, 0])
  })

  it('does by keys what the mouse does, and leaves the other keys alone', () => {
    expect(viewByKey(FIRST_VIEW, 'ArrowRight', false)!.around).toBeLessThan(FIRST_VIEW.around)
    expect(viewByKey(FIRST_VIEW, 'ArrowUp', false)!.above).toBeLessThan(FIRST_VIEW.above)
    expect(viewByKey(FIRST_VIEW, 'ArrowLeft', true)!.moved[0]).toBeGreaterThan(0)
    expect(viewByKey(FIRST_VIEW, '+', true)!.zoom).toBeCloseTo(1.2)
    expect(viewByKey(viewByKey(FIRST_VIEW, '-', false)!, 'f', false)!.zoom).toBe(1)
    expect(['Tab', 'Escape', 'Enter', 'a', 'PageDown'].map(key => viewByKey(FIRST_VIEW, key, false))).toEqual([null, null, null, null, null])
  })

  it('zooms and moves with two fingers', () => {
    const view = pinched(FIRST_VIEW, [{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ x: 0, y: 0 }, { x: 200, y: 0 }], 400)
    expect(view.zoom).toBeCloseTo(2)
    expect(view.moved[0]).toBeCloseTo(-0.125)
    expect(pinched(FIRST_VIEW, [{ x: 5, y: 5 }, { x: 5, y: 5 }], [{ x: 5, y: 5 }, { x: 5, y: 5 }], 400).zoom).toBe(1)
  })
})
