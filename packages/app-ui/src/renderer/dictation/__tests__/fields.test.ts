import { describe, expect, test } from 'bun:test'
import { barPlace, micPlace, type Box } from '../fields'
import { insertWords, wordsAt } from '../insert'

const WINDOW: Box = { left: 0, top: 0, right: 1_280, bottom: 720 }
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height })
const everywhere = () => true
const FIELD = box(100, 200, 400, 80)

describe('where the microphone stands', () => {
  test('on the lower edge of a field, on the upper one when a button is there', () => {
    expect(micPlace(FIELD, FIELD, 28, WINDOW, everywhere)).toEqual({ left: 464, top: 266 })
    expect(micPlace(FIELD, FIELD, 28, WINDOW, ({ top }) => top < 230)).toEqual({ left: 464, top: 186 })
  })
  test('at the end of a field of one line', () => {
    const line = box(100, 200, 400, 36)
    expect(micPlace(line, line, 28, WINDOW, everywhere)).toEqual({ left: 464, top: 204 })
  })
  test('inside what one sees of a field that goes on under the edge of a list', () => {
    const long = box(100, -400, 400, 900)
    expect(micPlace(long, { ...long, top: 60, bottom: 260 }, 28, WINDOW, everywhere)).toEqual({ left: 464, top: 228 })
  })
  test('beside the line that is written in a document', () => {
    const page = box(100, 100, 600, 600)
    expect(micPlace(page, page, 28, WINDOW, everywhere, { top: 300, bottom: 324 })).toEqual({ left: 664, top: 298 })
    // The caret was scrolled away
    expect(micPlace(page, page, 28, WINDOW, everywhere, { top: -200, bottom: -176 })!.top).toBe(100)
  })
  test('nowhere for a field that is scrolled away, and inside when every place is taken', () => {
    expect(micPlace(FIELD, { ...FIELD, top: 300, bottom: 280 }, 28, WINDOW, everywhere)).toBeNull()
    expect(micPlace(FIELD, FIELD, 28, WINDOW, () => false)).toEqual({ left: 464, top: 248 })
  })
})

describe('where the bar stands', () => {
  const size = { width: 480, height: 120 }
  test('under the field, over it where that covers no button, and at the lower edge without room', () => {
    expect(barPlace(FIELD, size, WINDOW, everywhere)).toEqual({ left: 100, top: 288, side: 'under' })
    expect(barPlace(FIELD, size, WINDOW, ({ top }) => top < 200)).toEqual({ left: 100, top: 72, side: 'over' })
    expect(barPlace(FIELD, size, WINDOW, () => false).side).toBe('under')
    expect(barPlace(box(100, 50, 400, 640), size, WINDOW, everywhere)).toEqual({ left: 100, top: 592, side: 'edge' })
  })
  test('stays on its side while it can, and inside the window', () => {
    expect(barPlace(FIELD, size, WINDOW, everywhere, 'over').side).toBe('over')
    expect(barPlace(box(100, 20, 400, 80), size, WINDOW, everywhere, 'over').side).toBe('under')
    expect(barPlace(box(1_000, 200, 270, 80), size, WINDOW, everywhere).left).toBe(792)
  })
})

describe('where the words go', () => {
  test('with a space where one belongs', () => {
    expect(insertWords('Hello', 5, { end: '', text: 'dear reader' }, '')).toEqual({ value: 'Hello dear reader', at: 17, added: ' dear reader' })
    expect(insertWords('Hello world', 5, { end: '', text: 'dear' }, '').value).toBe('Hello dear world')
    expect(insertWords('see (', 5, { end: '', text: 'below' }, '').value).toBe('see (below')
    expect(insertWords('', 0, { end: '', text: 'こんにちは' }, '').value).toBe('こんにちは')
    expect(insertWords('この', 2, { end: '', text: 'コードを' }, '').value).toBe('このコードを')
  })
  test('the end of a sentence stands behind its last word, or nowhere', () => {
    expect(insertWords('Fix it', 6, { end: '.', text: 'Then test' }, 'Fix it').value).toBe('Fix it. Then test')
    expect(insertWords('Fix it now', 10, { end: '.', text: 'Then test' }, 'Fix it').value).toBe('Fix it now Then test')
    expect(wordsAt('Fix it', '', { end: '.', text: '' }, 'Fix it')).toBe('.')
  })
})
