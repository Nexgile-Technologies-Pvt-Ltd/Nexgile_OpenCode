import { describe, expect, it } from 'bun:test'
import { DRAWN_WHOLE, rowsInView } from '../useRowsInView'

const ROW = 28
const WINDOW = 800

describe('the rows of a long list that are drawn', () => {
  it('are all of a short one', () => {
    expect(rowsInView(DRAWN_WHOLE, 0, ROW, WINDOW)).toEqual({ from: 0, to: DRAWN_WHOLE })
    expect(rowsInView(0, 0, ROW, WINDOW)).toEqual({ from: 0, to: 0 })
  })

  it('are those in the window and some beyond it, wherever the list is scrolled to', () => {
    for (const top of [400, 0, -5, -1_000, -70_001, -5_000 * ROW + WINDOW]) {
      const { from, to } = rowsInView(5_000, top, ROW, WINDOW)
      expect(from).toBeLessThanOrEqual(Math.max(0, Math.floor(-top / ROW) - 20))
      expect(to).toBeGreaterThanOrEqual(Math.min(5_000, Math.ceil((WINDOW - top) / ROW) + 20))
      expect(to - from).toBeLessThan(100)
    }
  })

  it('stay in the list when it is scrolled out of the window', () => {
    expect(rowsInView(500, 9_000, ROW, WINDOW)).toEqual({ from: 0, to: 20 })
    const after = rowsInView(500, -90_000, ROW, WINDOW)
    expect(after).toEqual({ from: 480, to: 500 })
  })

  it('change in steps and not with each pixel', () => {
    const places = new Set(Array.from({ length: ROW * 10 }, (_, i) => JSON.stringify(rowsInView(5_000, -20_000 - i, ROW, WINDOW))))
    expect(places.size).toBeLessThanOrEqual(3)
  })
})
