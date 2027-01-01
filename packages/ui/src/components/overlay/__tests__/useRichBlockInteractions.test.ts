import { describe, expect, it } from 'vitest'
import {
  clampScale,
  computeFitScale,
  cursorAnchoredTranslate,
  steppedTranslate,
  zoomStepScale,
} from '../useRichBlockInteractions'

describe('useRichBlockInteractions helpers', () => {
  it('clamps scale within bounds', () => {
    expect(clampScale(0.1, 0.25, 4)).toBe(0.25)
    expect(clampScale(10, 0.25, 4)).toBe(4)
    expect(clampScale(1.5, 0.25, 4)).toBe(1.5)
  })

  it('computes step zoom in and out', () => {
    expect(zoomStepScale(1, 'in', 1.25, 0.25, 4)).toBe(1.25)
    expect(zoomStepScale(1, 'out', 1.25, 0.25, 4)).toBeCloseTo(0.8)
  })

  it('keeps cursor-anchored point stable when zooming', () => {
    const result = cursorAnchoredTranslate({ x: 20, y: -10 }, { x: 100, y: 50 }, 1.5)
    expect(result).toEqual({ x: -20, y: -40 })
  })

  it('computes zoom-to-fit scale with 90% padding', () => {
    const fit = computeFitScale(
      { width: 1000, height: 800 },
      { width: 2000, height: 1000 },
      0.25,
      4,
    )
    // min((1000*0.9)/2000 = 0.45, (800*0.9)/1000 = 0.72) = 0.45
    expect(fit).toBeCloseTo(0.45)
  })

  it('goes by an arrow key as far as the edge of the picture in the middle, and leaves the other direction as it is', () => {
    const content = { width: 200, height: 100 }
    expect(steppedTranslate({ x: 0, y: 7 }, [1, 0], content)).toEqual({ x: 60, y: 7 })
    expect(steppedTranslate({ x: 60, y: 7 }, [1, 0], content)).toEqual({ x: 100, y: 7 })
    // pulled farther away with the mouse, the other direction does not bring it back by itself
    expect(steppedTranslate({ x: 0, y: 900 }, [-1, 0], content)).toEqual({ x: -60, y: 900 })
    expect(steppedTranslate({ x: 0, y: -40 }, [0, -1], content)).toEqual({ x: 0, y: -50 })
  })
})
