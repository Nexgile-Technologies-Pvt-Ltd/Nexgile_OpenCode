import { describe, expect, it } from 'bun:test'
import { SVG_FRAME_CSP, svgDrawnSize, svgFrameDocument, svgNaturalSize } from '../svg-frame'

describe('svgFrameDocument (ART-18)', () => {
  it('blocks every load but embedded pictures, and carries the theme', () => {
    const page = svgFrameDocument('<svg/>', { theme: 'dark', ink: 'rgb(240, 240, 240)' })
    expect(page).toContain(`content="${SVG_FRAME_CSP}"`)
    expect(SVG_FRAME_CSP).toContain("default-src 'none'")
    expect(SVG_FRAME_CSP).not.toContain('script')
    expect(page).toContain('data-theme="dark"')
    expect(page).toContain('color-scheme:dark')
    expect(page).toContain('color:rgb(240, 240, 240)')
    expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<svg/>'))
  })

  it('never writes an ink value that could break out of the style', () => {
    expect(svgFrameDocument('<svg/>', { theme: 'light', ink: 'red;}</style><script>x</script>' })).toContain('color:CanvasText')
  })
})

describe('svg sizes', () => {
  it('reads the natural size from width/height, then the viewBox', () => {
    expect(svgNaturalSize({ width: 120, height: 80 })).toEqual({ width: 120, height: 80 })
    expect(svgNaturalSize({ width: 200, viewBox: [0, 0, 100, 50] })).toEqual({ width: 200, height: 100 })
    expect(svgNaturalSize({ height: 100, viewBox: [0, 0, 100, 50] })).toEqual({ width: 200, height: 100 })
    expect(svgNaturalSize({ viewBox: [0, 0, 640, 480] })).toEqual({ width: 640, height: 480 })
    expect(svgNaturalSize({})).toEqual({ width: 300, height: 150 })
  })

  it('fits the well, up or down, keeping the aspect', () => {
    expect(svgDrawnSize({ width: 100, height: 50 }, 'fit', { width: 800, height: 600 })).toEqual({ width: 800, height: 400 })
    expect(svgDrawnSize({ width: 1000, height: 1000 }, 'fit', { width: 800, height: 600 })).toEqual({ width: 600, height: 600 })
  })

  it('zooms the natural size by a factor', () => {
    expect(svgDrawnSize({ width: 100, height: 50 }, 1, { width: 10, height: 10 })).toEqual({ width: 100, height: 50 })
    expect(svgDrawnSize({ width: 100, height: 50 }, 2, { width: 10, height: 10 })).toEqual({ width: 200, height: 100 })
    expect(svgDrawnSize({ width: 100, height: 50 }, -1, { width: 10, height: 10 })).toEqual({ width: 100, height: 50 })
  })
})
