import { describe, expect, test } from 'bun:test'
import { browserZoom } from '../browser-zoom'

/** A window of `outer` with a bar of `bar` px on top, `beside` px taken by something next to the page, at `zoom`. */
function windowAt(zoom: number, { outer = [1280, 800], bar = 88, beside = 0, edge = 0 } = {}) {
  const [outerWidth, outerHeight] = outer as [number, number]
  return {
    outerWidth: outerWidth + edge,
    outerHeight: outerHeight + edge,
    innerWidth: Math.round((outerWidth - beside) / zoom),
    innerHeight: Math.round((outerHeight - bar) / zoom),
  }
}

describe('how much the browser enlarges a page', () => {
  test.each([0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5])('Chrome and Edge at %p', (zoom) => {
    expect(browserZoom(windowAt(zoom))).toBe(zoom)
    expect(browserZoom(windowAt(zoom, { outer: [1920, 1040] }))).toBe(zoom)
  })

  test.each([0.3, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.2, 1.33, 1.5, 1.7, 2, 2.4, 3, 4, 5])('Firefox at %p', (zoom) => {
    expect(browserZoom(windowAt(zoom))).toBe(zoom)
  })

  test('the edge that Windows counts in the width of a window is no zoom, in a small window neither', () => {
    expect(browserZoom(windowAt(1, { edge: 16 }))).toBe(1)
    expect(browserZoom(windowAt(1, { outer: [500, 700], edge: 16 }))).toBe(1)
    expect(browserZoom(windowAt(1.5, { edge: 16 }))).toBe(1.5)
  })

  test('the whole screen without a bar', () => {
    expect(browserZoom(windowAt(1, { bar: 0 }))).toBe(1)
    expect(browserZoom(windowAt(1.1, { bar: 0 }))).toBe(1.1)
    expect(browserZoom(windowAt(5, { outer: [1366, 768], bar: 0 }))).toBe(5)
  })

  test('something beside the page is no zoom', () => {
    for (const beside of [40, 48, 240, 320, 400, 640, 900]) expect(browserZoom(windowAt(1, { beside }))).toBe(1)
    // A page made smaller, with a sidebar
    expect(browserZoom(windowAt(0.8, { beside: 320 }))).toBe(1)
  })

  test('the narrowest window of Firefox: a page of 390 px in a window that is no smaller than 615 px', () => {
    expect(browserZoom({ innerWidth: 390, innerHeight: 844, outerWidth: 615, outerHeight: 929 })).toBe(1)
  })

  test('a window without a size', () => {
    expect(browserZoom({ innerWidth: 1280, innerHeight: 720, outerWidth: 0, outerHeight: 0 })).toBe(1)
    expect(browserZoom({ innerWidth: 0, innerHeight: 0, outerWidth: 1280, outerHeight: 720 })).toBe(1)
  })
})
