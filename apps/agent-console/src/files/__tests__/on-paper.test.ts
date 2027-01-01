import { describe, expect, test } from 'bun:test'
import { isOnPaper, wordsAsked, wordsIn } from '../on-paper.ts'
import { boxAround } from '../recognised.ts'

describe('which part of a document stands on a scan', () => {
  test('a page that is a picture, a photo, and a scan in an archive', () => {
    const recognised = { on: [2, 12] }
    expect(['Page 1', 'Page 2', 'Page 12', 'Page 22', 'Chapter 2', 'Page 2 of 3'].map((place) => isOnPaper(recognised, place))).toEqual([false, true, true, false, false, false])
    expect(['', 'note.JPG', 'mail.zip, note.pdf, Page 3', 'note.docx'].map((place) => isOnPaper({ on: [1] }, place))).toEqual([true, true, true, false])
    // nothing in it was read by a program
    expect(isOnPaper(null, 'Page 2')).toBe(false)
  })
  test('its words in an address: as many as the Runtime takes, and nothing else', () => {
    expect([wordsAsked([]), wordsAsked([{ start: 12, end: 40 }]), wordsAsked([{ start: 12, end: 40 }, { start: 55, end: 80 }])]).toEqual([null, '12-40', '12-40,55-80'])
    const many = wordsAsked(Array.from({ length: 900 }, (_, at) => ({ start: at * 10, end: at * 10 + 5 })))!
    expect(many.length).toBeLessThanOrEqual(1000)
    expect(wordsIn(many)).toBe(many)
    expect(['12-40', '12-40,55-80', '', '12', '12-', 'a-b', '1-2,', '1-2 ', '-', `${'1-2,'.repeat(300)}1-2`, null].map(wordsIn)).toEqual(['12-40', '12-40,55-80', ...Array(9).fill(null)])
  })
})

describe('the strip of a page around a place', () => {
  const page = { width: 1000, height: 1400, angle: 0 }
  test('is as wide as the page, shows a little above and below, and stays on the page', () => {
    const middle = boxAround(page, [{ x: 300, y: 700, w: 200, h: 40 }])
    expect([middle.x, middle.width]).toEqual([0, 1000])
    expect(middle.y).toBeLessThan(680)
    expect(middle.y + middle.height).toBeGreaterThan(720)
    expect(middle.y + middle.height / 2).toBeCloseTo(700, 6)
    expect(boxAround(page, [{ x: 300, y: 5, w: 200, h: 10 }]).y).toBe(0)
    const last = boxAround(page, [{ x: 300, y: 1395, w: 200, h: 10 }])
    expect(last.y + last.height).toBeCloseTo(1400, 6)
  })
  test('holds all of several places, and never more than the page', () => {
    const both = boxAround(page, [{ x: 300, y: 200, w: 200, h: 40 }, { x: 300, y: 900, w: 200, h: 40 }])
    expect([both.y <= 180, both.y + both.height >= 920]).toEqual([true, true])
    expect(boxAround(page, [{ x: 500, y: 700, w: 1000, h: 1400 }])).toEqual({ x: 0, y: 0, width: 1000, height: 1400 })
  })
  test('lies along the lines of a page that lies on its side', () => {
    const box = boxAround({ ...page, angle: 90 }, [{ x: 900, y: 100, w: 200, h: 40 }])
    expect([box.width, box.height < 1000]).toEqual([1400, true])
  })
})
