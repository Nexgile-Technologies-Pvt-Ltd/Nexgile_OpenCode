import { describe, expect, it } from 'bun:test'
import { svgToThemedDataUrl } from '../icon-cache'
import { svgDataUrl } from '../svg-data-url'

const text = (url: string) => Buffer.from(url.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf-8')

describe('svgDataUrl', () => {
  it('takes an SVG with letters outside Latin-1', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Straße 🏛️</title><text>水 ماء</text></svg>'
    expect(text(svgDataUrl(svg))).toBe(svg)
    expect(text(svgToThemedDataUrl(svg, '#123456'))).toContain('水 ماء')
  })
})
