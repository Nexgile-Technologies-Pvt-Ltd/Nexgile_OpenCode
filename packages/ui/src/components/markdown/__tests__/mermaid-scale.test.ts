import { describe, expect, it } from 'bun:test'
import { scaleDiagramToWidth } from '../MarkdownMermaidBlock'

describe('scaleDiagramToWidth', () => {
  it('draws a diagram that fits at its natural size', () => {
    expect(scaleDiagramToWidth({ width: 400, height: 900 }, 570)).toEqual({ scale: 1, needsScroll: false })
  })

  it('fits a diagram that is wider than the column and taller than a screen', () => {
    // An answer that ended with such a flowchart ended with an empty well: its nodes and its scroll
    // bar were far outside the part that showed.
    const scaled = scaleDiagramToWidth({ width: 1436, height: 3357 }, 570)
    expect(scaled.needsScroll).toBe(false)
    expect(scaled.width).toBe(570)
    expect(Math.round(scaled.height!)).toBe(1333)
  })

  it('scrolls a wide diagram of ordinary height sideways, at its natural size', () => {
    expect(scaleDiagramToWidth({ width: 1000, height: 600 }, 570)).toEqual({
      scale: 1,
      width: 1000,
      height: 600,
      needsScroll: true,
    })
  })

  it('fits a diagram that is a little too wide', () => {
    expect(scaleDiagramToWidth({ width: 700, height: 600 }, 570).needsScroll).toBe(false)
  })

  it('keeps a flat, wide diagram readable, never larger than its natural size', () => {
    expect(scaleDiagramToWidth({ width: 3000, height: 400 }, 570)).toMatchObject({ width: 2100, height: 280, needsScroll: true })
    expect(scaleDiagramToWidth({ width: 300, height: 100 }, 570)).toMatchObject({ scale: 1, needsScroll: false })
  })
})
