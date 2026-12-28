/**
 * KNW-5: what goes into the frame of a drawing, and what is taken from it. The drawing is somebody else's page and may say anything, so a
 * message is only ever what `readDrawingMessage` makes of it. How the script behaves in a page is in drawing-bridge.browser.test.ts.
 */
import { describe, expect, test } from 'bun:test'
import { DRAWING_PROTOCOL, drawingPage, PING, readDrawingMessage, runDrawingBridge, wishMessage, type DrawingWish } from '../bridge'

const APP = 'https://app.example.test'
const said = (message: Record<string, unknown>) => readDrawingMessage({ type: DRAWING_PROTOCOL, ...message })
const PLACE = { x: 0.25, y: 0.5, words: 'Send code', criterion: '4.1', slide: null }
const ID = '01a2273d-97a2-7000-9e62-918f72541ca0'

describe('what a drawing may say', () => {
  test('the words of our script are read as they are', () => {
    for (const op of ['begun', 'alive', 'printed', 'escape'] as const) expect(said({ op, more: 1 })).toEqual({ op })
    expect(said({ op: 'ready', marks: ['4.1', 'REQ-CHK-003'], slides: 3 })).toEqual({ op: 'ready', marks: ['4.1', 'REQ-CHK-003'], slides: 3 })
    expect(said({ op: 'pressed', ids: ['4.1'] })).toEqual({ op: 'pressed', ids: ['4.1'] })
    expect(said({ op: 'marked', id: '4.1', found: 'hidden' })).toEqual({ op: 'marked', id: '4.1', found: 'hidden' })
    expect(said({ op: 'place', place: PLACE })).toEqual({ op: 'place', place: PLACE })
    expect(said({ op: 'pin', id: ID })).toEqual({ op: 'pin', id: ID })
    expect(said({ op: 'slide', slide: 2 })).toEqual({ op: 'slide', slide: 2 })
    expect(said({ op: 'failed', words: 'x is not a function' })).toEqual({ op: 'failed', words: 'x is not a function' })
  })

  test('everything else is nothing', () => {
    for (const data of [null, undefined, 1, 'begun', [], {}, { op: 'begun' }, { type: 'nexgile-drawing/v2', op: 'begun' }, { type: DRAWING_PROTOCOL }, { type: DRAWING_PROTOCOL, op: ['begun'] }, { type: DRAWING_PROTOCOL, op: '__proto__' }]) {
      expect(readDrawingMessage(data)).toBeNull()
    }
    for (const message of [
      { op: 'wish', wish: {} }, { op: 'ping' }, { op: 'store', key: 'a' }, { op: 'pressed', ids: [] }, { op: 'pressed', ids: '4.1' }, { op: 'pressed', ids: [{ toString: () => '4.1' }] },
      { op: 'marked', id: '4.1', found: 'yes' }, { op: 'marked', id: '../..', found: 'none' }, { op: 'pin', id: 'javascript:alert(1)' }, { op: 'slide', slide: 0 }, { op: 'slide', slide: 1.5 },
      { op: 'slide', slide: Number.NaN }, { op: 'slide', slide: Number.POSITIVE_INFINITY }, { op: 'failed', words: {} },
      { op: 'place', place: null }, { op: 'place', place: { ...PLACE, x: -0.1 } }, { op: 'place', place: { ...PLACE, y: 1.01 } }, { op: 'place', place: { ...PLACE, x: '0.5' } }, { op: 'place', place: { ...PLACE, x: Number.NaN } }, { op: 'place', place: { ...PLACE, words: 5 } },
    ]) expect(said(message)).toBeNull()
  })

  test('what is too long is cut, and what is not an id is left out', () => {
    expect(said({ op: 'ready', marks: [...Array.from({ length: 500 }, (_, i) => `1.${i}`), 7, null], slides: -1 })).toMatchObject({ slides: 0 })
    expect((said({ op: 'ready', marks: Array.from({ length: 500 }, (_, i) => `1.${i}`), slides: 1e9 }) as { marks: string[] }).marks).toHaveLength(200)
    expect(said({ op: 'pressed', ids: ['4.1', '<img>', 'a b', 'x'.repeat(41), '4.2'] })).toEqual({ op: 'pressed', ids: ['4.1', '4.2'] })
    expect((said({ op: 'failed', words: 'x'.repeat(5000) }) as { words: string }).words).toHaveLength(300)
    expect(said({ op: 'place', place: { ...PLACE, words: `${'a'.repeat(500)}`, criterion: 'no id', slide: 21, more: 'x' } })).toEqual({ op: 'place', place: { x: 0.25, y: 0.5, words: 'a'.repeat(120), criterion: null, slide: null } })
    // signs that turn a line round, or break it, would change our own sentence around them
    expect(said({ op: 'place', place: { ...PLACE, words: 'Pay\u202Eyap\u2028\n now\u0000' } })).toMatchObject({ place: { words: 'Pay yap now' } })
    expect(said({ op: 'failed', words: 'a\u202Eb\nc' })).toEqual({ op: 'failed', words: 'a b c' })
  })
})

describe('the page that its frame gets', () => {
  const html = '<!doctype html><html><head><title>Cart</title></head><body><p>Hello</p></body></html>'

  test('our script stands before the drawing, which is as it was written', () => {
    const page = drawingPage(html, { kind: 'clickable', app: APP })
    expect(page).toEndWith(html)
    expect(page.indexOf('<script')).toBeLessThan(page.indexOf(html))
    expect(page).toStartWith('<meta charset="utf-8">')
    expect(page).toContain(JSON.stringify(APP))
    // a design runs its own script: that is what it is for
    expect(page).not.toContain('Content-Security-Policy')
  })

  test('slides, and every page on its way to the printer, run no script but ours', () => {
    for (const of of [{ kind: 'slides' as const }, { kind: 'clickable' as const, isPrint: true }]) {
      const page = drawingPage(html, { ...of, app: APP, nonce: 'n0nce' })
      expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n0nce'">`)
      expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<script nonce="n0nce">'))
    }
    // nobody can guess it, and each page has another one
    const nonces = Array.from({ length: 20 }, () => /'nonce-([^']+)'/.exec(drawingPage(html, { kind: 'slides', app: APP }))![1]!)
    expect(new Set(nonces).size).toBe(20)
    expect(nonces.every((nonce) => nonce.length >= 24)).toBe(true)
  })

  test('a slide is a page of the PDF', () => {
    expect(drawingPage(html, { kind: 'slides', app: APP, isPrint: true })).toContain('@page{size:1280px 720px}')
    expect(drawingPage(html, { kind: 'clickable', app: APP, isPrint: true })).not.toContain('@page{size')
  })

  test('nothing in what we say can end our script', () => {
    const page = drawingPage(html, { kind: 'clickable', app: 'https://x.test/</script><script>alert(1)' })
    expect(page).not.toContain('</script><script>alert(1)')
  })

  test('the script stands on its own: as text, away from this module, it begins and says so', () => {
    const words: unknown[] = []
    const run = new Function('win', 'config', `return (${runDrawingBridge.toString()})(win, config)`) as (win: unknown, config: unknown) => void
    const nothing = () => undefined
    const element = { style: {}, setAttribute: nothing, attachShadow: () => ({ addEventListener: nothing, children: [] }) }
    const doc = { documentElement: { appendChild: nothing }, createElement: () => element, addEventListener: nothing, readyState: 'loading', querySelectorAll: () => [] }
    run({ document: doc, addEventListener: nothing, parent: { postMessage: (message: unknown, to: string) => words.push([message, to]) } }, { type: DRAWING_PROTOCOL, app: APP, isSlides: false, isPrint: false, maxWords: 120 })
    // and only our own page hears it
    expect(words).toEqual([[{ type: DRAWING_PROTOCOL, op: 'begun' }, APP]])
  })
})

test('a wish holds only what can be sent to another window', () => {
  const pin = { id: ID, number: 1, label: 'Comment 1', x: 0, y: 1, slide: null, isOpen: true }
  const wish: DrawingWish = { isCommenting: true, pins: [pin], marked: '4.1', slide: 2, pin: ID }
  const message = wishMessage(wish, true)
  expect(structuredClone(message)).toEqual({ type: DRAWING_PROTOCOL, op: 'wish', wish: { ...wish, pins: [pin] }, isAsked: true })
  expect(message.wish.pins[0]).not.toBe(pin)
  // our own words are no words of a drawing
  expect(readDrawingMessage(message)).toBeNull()
  expect(readDrawingMessage(PING)).toBeNull()
})
