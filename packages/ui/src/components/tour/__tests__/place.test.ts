import { describe, expect, test } from 'bun:test'
import { freeCorner } from '../place.ts'

const WINDOW = { width: 1280, height: 720 }
const CARD = { width: 384, height: 180 }
const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })

describe('the corner of the card', () => {
  test('it begins at the bottom at the end, and goes where it covers nothing', () => {
    expect(freeCorner(CARD, [], WINDOW)).toBe('bottom-end')
    expect(freeCorner(CARD, [box(0, 0, 300, 300)], WINDOW)).toBe('bottom-end')
    expect(freeCorner(CARD, [box(900, 600, 300, 60)], WINDOW)).toBe('bottom-start')
    expect(freeCorner(CARD, [box(0, 500, 1280, 200)], WINDOW)).toBe('top-end')
    expect(freeCorner(CARD, [box(0, 500, 1280, 200), box(900, 70, 300, 200)], WINDOW)).toBe('top-start')
  })
  test('it stays where it is while it covers nothing there', () => {
    expect(freeCorner(CARD, [box(0, 0, 100, 100)], WINDOW, { first: 'top-end' })).toBe('top-end')
    expect(freeCorner(CARD, [box(900, 70, 300, 200)], WINDOW, { first: 'top-end' })).toBe('bottom-end')
  })
  test('something is everywhere: where it covers the least', () => {
    expect(freeCorner(CARD, [box(0, 0, 1280, 600)], WINDOW)).toBe('bottom-end')
    expect(freeCorner({ width: 358, height: 220 }, [box(0, 300, 390, 500)], { width: 390, height: 844 })).toBe('top-end')
  })
  test('from right to left, the end is on the left', () => {
    expect(freeCorner(CARD, [box(900, 600, 300, 60)], WINDOW, { isRightToLeft: true })).toBe('bottom-end')
    expect(freeCorner(CARD, [box(20, 600, 300, 60)], WINDOW, { isRightToLeft: true })).toBe('bottom-start')
  })
})
