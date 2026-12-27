/**
 * A spec opens at its text (#1324): its steps come to the top when the first line would be below the window,
 * what loads above later does not push the text out again, and the page stays where a person puts it. The page is a fake: a
 * header of 57 px and a `main` that scrolls below it.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { openAtText, scrollToText } from '../open-at-text'

const HEADER = 57
const WINDOW = 860
const stops: Array<() => void> = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))
const ticks = () => new Promise((done) => setTimeout(done, 250))

/** A page whose steps stand `above` px and whose first line stands `above + between` px below the top of `main`. */
function page(above: number, { between = 160, steps = false, line = true, width = 1280 } = {}) {
  const acts = new Map<string, () => void>()
  const at = { above, scroll: 0 }
  const win = { innerHeight: WINDOW, innerWidth: width, getComputedStyle: () => ({ overflowY: 'auto' }) }
  const document = { defaultView: win, body: null, addEventListener: (act: string, run: () => void) => acts.set(act, run), removeEventListener: (act: string) => acts.delete(act) }
  const main = { scrollHeight: 100_000, clientHeight: WINDOW - HEADER, parentElement: null, ownerDocument: document, getBoundingClientRect: () => ({ top: HEADER, bottom: WINDOW }), scrollBy: ({ top }: { top: number }) => { at.scroll = Math.max(0, at.scroll + top) } }
  const element = (below: () => number) => ({ parentElement: main, matches: (what: string) => steps && what === '.spec-steps', ownerDocument: document, getBoundingClientRect: () => ({ top: HEADER + below() - at.scroll }) }) as unknown as Element
  stops.push(openAtText(document as unknown as Document, () => element(() => at.above), () => (line ? element(() => at.above + between) : null)))
  return { at, act: (name: string) => acts.get(name)?.() }
}

describe('how far to scroll', () => {
  const at = { top: HEADER, bottom: WINDOW }
  test('not at all while the first line is in the window', () => {
    expect(scrollToText({ ...at, tabs: 400, line: { top: 700, height: 30 } })).toBe(0)
    expect(scrollToText({ ...at, tabs: 400, line: null })).toBe(0)
  })
  test('the steps come to the top when it is below, or when the text that is loading would be', () => {
    expect(scrollToText({ ...at, tabs: 1103, line: { top: 1587, height: 30 } })).toBe(1103 - HEADER - 8)
    expect(scrollToText({ ...at, tabs: 800, line: null })).toBe(800 - HEADER - 8)
    // one line has to be seen whole, and a title of two lines; of a picture the beginning is enough
    expect(scrollToText({ ...at, tabs: 700, line: { top: WINDOW - 10, height: 30 } })).not.toBe(0)
    expect(scrollToText({ ...at, tabs: 700, line: { top: WINDOW - 40, height: 72 } })).not.toBe(0)
    expect(scrollToText({ ...at, tabs: 700, line: { top: WINDOW - 100, height: 900 } })).toBe(0)
  })
  test('and when another document was opened from far down', () => {
    expect(scrollToText({ ...at, tabs: -3000, line: { top: -2800, height: 30 } })).toBeLessThan(0)
  })
})

describe('opening a spec', () => {
  test('a short head stays, a long one is scrolled past', () => {
    expect(page(300).at.scroll).toBe(0)
    expect(page(1100).at.scroll).toBe(1100 - 8)
  })

  test('below the steps of a spec more comes before the text than below the controls of the editor, on a phone most', () => {
    const loading = { steps: true, line: false }
    expect(page(390, loading).at.scroll).toBe(0)
    expect(page(450, loading).at.scroll).toBe(450 - 8)
    expect(page(390, { ...loading, width: 390 }).at.scroll).toBe(390 - 8)
    expect(page(450, { ...loading, steps: false }).at.scroll).toBe(0)
  })

  test('what loads above the text later does not push it out of the window again', async () => {
    const p = page(300)
    p.at.above = 1300
    await ticks()
    expect(p.at.scroll).toBe(1300 - 8)
  })

  test('once a person does something the page stays where they put it', async () => {
    for (const act of ['wheel', 'pointerdown', 'keydown', 'touchstart']) {
      const p = page(1100)
      p.act(act)
      p.at.scroll = 0
      await ticks()
      expect([act, p.at.scroll]).toEqual([act, 0])
    }
  })
})
