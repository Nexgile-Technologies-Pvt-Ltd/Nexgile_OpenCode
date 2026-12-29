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
  test('the rim of a large place is not worth a move, and of several free corners it takes the one with the fewest buttons, which it only counts when it has to move', () => {
    const place = box(408, 233, 848, 300)
    let asked = 0
    const controls = () => { asked += 1; return [box(28, 676, 90, 32), box(128, 676, 108, 32), box(32, 80, 90, 20), box(32, 170, 60, 30), box(280, 170, 60, 30), box(906, 80, 54, 22), box(982, 80, 74, 22), box(1077, 80, 40, 22)] }
    expect(freeCorner(CARD, [place], { width: 1280, height: 720 }, { controls })).toBe('bottom-end')
    expect(asked).toBe(0)
    expect(freeCorner(CARD, [place], { width: 1280, height: 640 }, { controls: () => [...controls(), box(28, 596, 90, 32)] })).toBe('bottom-start')
    // as many at the bottom as at the top: the first of them, else the one with fewer
    expect(freeCorner(CARD, [box(408, 209, 872, 511)], WINDOW, { controls: () => [box(20, 600, 90, 32), box(20, 100, 90, 32)] })).toBe('bottom-start')
    expect(freeCorner(CARD, [box(408, 209, 872, 511)], WINDOW, { controls: () => [box(20, 600, 90, 32), box(20, 640, 90, 32), box(20, 100, 90, 32)] })).toBe('top-start')
  })
  test('something is everywhere: where it covers the least', () => {
    expect(freeCorner(CARD, [box(0, 0, 1280, 600)], WINDOW)).toBe('bottom-end')
    expect(freeCorner({ width: 358, height: 220 }, [box(0, 300, 390, 500)], { width: 390, height: 844 })).toBe('top-end')
  })
  test('no corner is free: it covers the field rather than the place, which stands first, however large each one is, and what is not shown counts for nothing', () => {
    const [phone, card] = [{ width: 320, height: 640 }, { width: 288, height: 260 }]
    const [place, field] = [box(200, 110, 110, 40), box(16, 500, 288, 110)]
    expect(freeCorner(card, [place, field], phone)).toBe('bottom-end')
    expect(freeCorner(card, [field, place], phone)).toBe('top-end')
    // the button of a form with two long fields above it
    expect(freeCorner({ width: 358, height: 226 }, [box(32, 596, 72, 36), box(32, 139, 324, 34), box(32, 207, 324, 34)], { width: 390, height: 844 })).toBe('top-end')
    expect(freeCorner(card, [box(0, 0, 0, 0), field], phone)).toBe('top-end')
  })
  test('from right to left, the end is on the left', () => {
    expect(freeCorner(CARD, [box(900, 600, 300, 60)], WINDOW, { isRightToLeft: true })).toBe('bottom-end')
    expect(freeCorner(CARD, [box(20, 600, 300, 60)], WINDOW, { isRightToLeft: true })).toBe('bottom-start')
  })
})
