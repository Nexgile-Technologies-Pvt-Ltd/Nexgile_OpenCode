/**
 * QAL (#1865): where a notice is less in the way (`free-place.ts`). What a person is about to press or writes in is never under it as long as the
 * other place is free; what goes away with a scroll does not count.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/free-place-entry.ts'))

const SAVE = '<button style="width: 90px; height: 32px">Save</button>'
/** A box that stays in its place, with `inside` at its end. */
const box = (style: string, inside: string, attributes = '') => `<div ${attributes} style="position: fixed; display: flex; align-items: flex-end; justify-content: flex-end; ${style}">${inside}</div>`
/** 56 pixels high, at the foot of the window. */
const BAR = box('left: 0; right: 0; bottom: 0; padding: 12px 30px', SAVE)
const ROWS = (n: number) => Array.from({ length: n }, (_, at) => `<a href="#${at}" style="display: block; height: 40px">Row ${at}</a>`).join('')
/** The foot of the window is full up to so many pixels. */
const FULL = (height: number, attributes = '') => box(`right: 0; bottom: 0; width: 360px; height: ${height}px; align-content: space-between; flex-wrap: wrap`, `<button style="width: 100%; height: ${height - 40}px">Card</button>${SAVE}`, attributes)

interface Where {
  isUpper: boolean
  edge: number
}

/** `lower`: in the corner; a number: so many pixels above the lower edge; `upper`: at the top in the middle. */
async function placeOn(page: Page, html: string, { count = 1, spread = false, then }: { count?: number; spread?: boolean; then?: () => Promise<unknown> } = {}): Promise<string | number> {
  await page.evaluate((inside) => {
    document.body.style.margin = '0'
    document.body.innerHTML = inside
  }, spread ? `${html}<ol data-sonner-toaster hidden><li data-expanded="true"></li></ol>` : html)
  await then?.()
  const { isUpper, edge } = await page.evaluate((n) => (window as unknown as { freePlace(count: number): Where }).freePlace(n), count)
  if (isUpper) return `upper ${edge}`
  return edge === (page.viewportSize()!.width <= 600 ? 16 : 24) ? 'lower' : edge
}

describe.skipIf(fixture.isMissing)('where a notice is least in the way', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  for (const [width, height] of [[1280, 800], [910, 512], [390, 844], [320, 640]] as const) {
    test(`at ${width} x ${height}: in the corner, or 8 pixels above what stands there`, () => fixture.open(async (page) => {
      await page.setViewportSize({ width, height })
      expect(await placeOn(page, ''), 'nothing there').toBe('lower')
      expect(await placeOn(page, '<p>Words only</p>'.repeat(40)), 'words are read when it is gone').toBe('lower')
      expect(await placeOn(page, BAR), 'a bar at the foot').toBe(64)
      expect(await placeOn(page, `${ROWS(100)}${BAR}`), 'a bar over a long list').toBe(64)
      expect(await placeOn(page, `${ROWS(100)}<div style="position: sticky; bottom: 0; text-align: right; padding: 12px 30px; height: 32px">${SAVE}</div>`), 'a bar at the foot of the list itself').toBe(64)
      expect(await placeOn(page, `${BAR}${box('left: 0; right: 0; bottom: 70px; padding: 12px 30px', SAVE)}`), 'a bar over a bar').toBe(134)
      expect(await placeOn(page, `${BAR}${box('left: 0; right: 0; bottom: 120px', SAVE)}`), 'one more bar where the notice would go then').toBe(160)
      // a frame as high as the window, with its buttons in the flow of it
      expect(await placeOn(page, box('inset: 0', SAVE)), 'the buttons of a dialog that fills the window').toBe(40)
      expect(await placeOn(page, `<div style="display: flex; flex-direction: column; height: 100vh"><div style="flex: 1; overflow: auto">${ROWS(100)}</div><div style="padding: 12px 30px; text-align: right">${SAVE}</div></div>`), 'buttons below what scrolls').toBe(52)
      // hidden, under something else, or as high as a text
      expect(await placeOn(page, `<div style="visibility: hidden">${BAR}</div>`), 'a bar that is not shown').toBe('lower')
      expect(await placeOn(page, `${BAR}${box('inset: 0; background: white; z-index: 1', '')}`), 'a bar under something else').toBe('lower')
      expect(await placeOn(page, `<div contenteditable="true" style="position: fixed; right: 0; bottom: 0; width: 100px; top: 40%"><p>A long text</p></div>`), 'a long text').toBe('lower')
    }), 60_000)
  }

  test('at the top where there is no room above it, and never above the box of a chat', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    expect(await placeOn(page, FULL(300))).toBe(308)
    expect(await placeOn(page, FULL(300), { count: 3, spread: true }), 'three have no room above it').toBe('upper 112')
    expect(await placeOn(page, FULL(120, 'data-chat-form=""'))).toBe('upper 112')
    expect(await placeOn(page, FULL(120, 'data-assistant-form=""'))).toBe('upper 112')
    expect(await placeOn(page, `${FULL(120)}${box('left: 0; bottom: 0', SAVE, 'data-chat-form=""')}`), 'a chat elsewhere').toBe(128)
    const top = (buttons: number) => box('left: 460px; top: 120px; width: 360px', '<button style="width: 60px; height: 40px">Go</button>'.repeat(buttons))
    expect(await placeOn(page, `${FULL(120, 'data-chat-form=""')}${top(3)}`), 'right below what stands there').toBe('upper 168')
    expect(await placeOn(page, `${FULL(120, 'data-chat-form=""')}${top(3)}${box('left: 460px; top: 180px; width: 360px', SAVE)}`), 'two bars').toBe('upper 220')
    const high = (buttons: number) => Array.from({ length: 5 }, (_, at) => box(`left: 460px; top: ${120 + at * 90}px; width: 360px`, '<button style="width: 60px; height: 80px">Go</button>'.repeat(buttons))).join('')
    expect(await placeOn(page, `${FULL(120, 'data-chat-form=""')}${high(1)}`), 'less in the way there').toBe('upper 112')
    expect(await placeOn(page, `${FULL(120, 'data-chat-form=""')}${high(3)}`), 'more in the way there').toBe('lower')
  }), 60_000)

  test('no place is free: the one with the least under it, on a phone above the ways at its foot', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 390, height: 640 })
    const field = box('left: 0; right: 0; bottom: 56px', '<button style="width: 100%; height: 200px">A picture</button>')
    const top = box('left: 20px; top: 120px', `${SAVE}${SAVE}`)
    expect(await placeOn(page, `${BAR}${field}${top}`, { count: 3, spread: true })).toBe(64)
    expect(await placeOn(page, `${BAR}${field}${top}`, { count: 1 }), 'one has room above both').toBe(264)
    expect(await placeOn(page, `${BAR}${field}`, { count: 3, spread: true }), 'the top is free').toBe('upper 112')
  }), 60_000)

  test('what the person can scroll away does not count, as long as there is something to scroll', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const toEnd = () => page.evaluate(() => scrollTo(0, 100_000))
    expect(await placeOn(page, ROWS(100)), 'in the middle of a list').toBe('lower')
    const chips = `<div style="width: 400px; margin-left: auto">${'<a href="#1" style="display: inline-block; width: 40px; height: 20px">Chip</a>'.repeat(1_000)}</div>`
    expect(await placeOn(page, chips), 'many small ones').toBe('lower')
    expect(await placeOn(page, ROWS(100), { then: toEnd }), 'a few rows at its end are no reason to go elsewhere').toBe('lower')
    const panel = (rows: number) => `<div style="position: fixed; right: 0; top: 0; bottom: 0; width: 360px; overflow-y: auto">${ROWS(rows)}</div>`
    expect(await placeOn(page, panel(100)), 'a panel that scrolls').toBe('lower')
    const panelToEnd = () => page.evaluate(() => document.querySelector('div')!.scrollTo(0, 100_000))
    expect(await placeOn(page, panel(100), { then: panelToEnd }), 'the end of a panel is as the end of a page').toBe('lower')
    // a bar that scrolls in itself: its last button stays at the foot of the window however far it is scrolled
    const bar = `<div style="position: sticky; bottom: 0; height: 200px; overflow-y: auto; background: white">${'<p style="margin: 0; height: 40px">Words</p>'.repeat(6)}<div style="text-align: right">${SAVE}</div></div>`
    expect(await placeOn(page, `${'<p style="height: 40px">Words</p>'.repeat(60)}${bar}`, { then: panelToEnd }), 'a bar that scrolls').toBe(208)
    expect(await placeOn(page, panel(20)), 'a panel that is full and does not').toBe('upper 112')
  }), 60_000)

  test('the button that was just pressed stays free, also in the text of a page: the notice may ask to press it again', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    // 21 pixels to scroll, which do not bring the button out of the corner
    const form = `<button style="height: 32px">Back</button><div style="height: 708px"></div><div style="text-align: right; padding: 0 30px 49px">${SAVE}</div>`
    const press = (name: string) => () => page.getByRole('button', { name }).evaluate((one: HTMLButtonElement) => one.click())
    expect(await placeOn(page, form), 'nobody pressed it').toBe('lower')
    expect(await placeOn(page, form, { then: press('Back') }), 'another one').toBe('lower')
    expect(await placeOn(page, form, { then: press('Save') }), 'without the focus, as in Safari').toBe(68)
    expect(await placeOn(page, `${ROWS(100)}${form}`, { then: press('Save') }), 'far below the window').toBe('lower')
    expect(await placeOn(page, form), 'one that came in its place').toBe('lower')
  }), 60_000)

  test('what the keyboard is on stays free, also where the page can be scrolled: whoever goes through it with Tab presses what they stand on', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const card = (on: string) => `<button>First</button><div style="height: 690px"></div><div style="display: flex; justify-content: flex-end; padding: 0 30px">${on}</div><p style="height: 2000px">Words</p>`
    const tab = (times: number) => async () => { for (let at = 0; at < times; at++) await page.keyboard.press('Tab') }
    const link = '<a href="#more" style="height: 32px; width: 180px">See what goes wrong</a>'
    expect(await placeOn(page, card(link)), 'nobody is on it').toBe('lower')
    expect(await placeOn(page, card(link), { then: tab(1) }), 'on another one').toBe('lower')
    expect(await placeOn(page, card(link), { then: tab(2) }), 'on the link').toBeGreaterThan(80)
    // a row that takes the focus as a whole
    expect(await placeOn(page, card('<div tabindex="0" style="height: 32px; width: 300px">Row 7</div>'), { then: tab(2) }), 'on a row').toBeGreaterThan(80)
    // what fills a large part of the window, such as an editor or a drawing, leaves no place for a notice
    expect(await placeOn(page, `<button>First</button><div tabindex="0" style="height: 2000px">A drawing</div>`, { then: tab(2) }), 'on a whole page').toBe('lower')
  }), 60_000)

  test('on a phone three notices with long texts give way to what the keyboard is on, also to a place with many other buttons', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 390, height: 700 })
    const notice = (height: number, isSpread: boolean) => `<li data-sonner-toast data-removed="false" data-expanded="${isSpread}" style="height: ${height}px"></li>`
    /** They lie outside the window, so that only their height counts. */
    const notices = (isSpread: boolean, ...heights: number[]) => `<ol data-sonner-toaster style="position: fixed; top: 2000px">${heights.map((one) => notice(one, isSpread)).join('')}</ol>`
    const many = Array.from({ length: 20 }, (_, at) => `<a href="#${at}" style="display: inline-block; width: 90px; height: 30px">Way ${at}</a>`).join('')
    const ways = box('left: 0; right: 0; bottom: 0; padding: 12px 15px', SAVE.repeat(4))
    /** So many pixels above a link lie the many others. */
    const pageWith = (above: number) => `<div style="height: ${above}px; overflow: hidden">${many}</div><a href="#all" style="display: block; height: 26px; width: 140px">All simulated users</a><p style="height: 2000px">Words</p>${ways}`
    const onAll = () => page.evaluate(() => document.querySelector<HTMLElement>('[href="#all"]')!.focus({ preventScroll: true, focusVisible: true } as FocusOptions))
    const on = { count: 3, then: onAll }
    expect(await placeOn(page, `${pageWith(330)}${notices(true, 110, 58, 110)}`, { count: 3 }), 'nobody is on it').toBe(64)
    expect(await placeOn(page, `${pageWith(330)}${notices(true, 58, 58, 58)}`, on), 'three short ones have room below it').toBe(64)
    expect(await placeOn(page, `${pageWith(330)}${notices(true, 110, 58, 110)}`, on), 'three long ones only over the ways at the foot').toBe('lower')
    expect(await placeOn(page, `${pageWith(330)}${notices(true, 100, 100)}`, on), 'the third only comes now').toBe('lower')
    expect(await placeOn(page, `${pageWith(330)}${notices(false, 110, 110, 110)}`, on), 'behind each other they have room').toBe(64)
    expect(await placeOn(page, `${pageWith(450)}${notices(true, 58, 58, 58)}`, on), 'further down, where the top is the only place').toBe('upper 112')
    expect(await placeOn(page, `${pageWith(450)}${notices(false, 250)}`, { ...on, count: 1 }), 'one as high as a list of errors').toBe('upper 112')
  }), 60_000)

  test('it is never over the words that somebody writes', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    // the page can be scrolled, so the field alone is no reason; that somebody writes in it is one
    const field = `<p style="height: 700px">Words</p><textarea aria-label="Question" style="display: block; margin-left: auto; width: 400px; height: 80px"></textarea><p style="height: 2000px">Words</p>`
    expect(await placeOn(page, field), 'nobody writes').toBe('lower')
    expect(await placeOn(page, field, { then: () => page.locator('textarea').focus() }), 'somebody writes').toBe(76)
    // in a long text only the line of the cursor counts
    const text = `<div contenteditable="true" style="height: 800px; overflow-y: auto">${'<p style="margin: 0; height: 40px; text-align: right">One line of the text</p>'.repeat(20)}</div>`
    const cursorIn = (line: number) => () => page.evaluate((at) => {
      const words = document.querySelectorAll('p')[at]!.firstChild!
      document.querySelector<HTMLElement>('[contenteditable]')!.focus({ preventScroll: true })
      getSelection()!.collapse(words, 5)
    }, line)
    expect(await placeOn(page, text, { then: cursorIn(17) }), 'the cursor in a line at the lower right').toBeGreaterThan(100)
    expect(await placeOn(page, text, { then: cursorIn(9) }), 'the cursor in the middle').toBe('lower')
  }), 60_000)

  test('it is not over the change that somebody decides, wherever that is in the text', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const text = (above: number) => `<div style="height: 780px; overflow-y: auto"><p style="margin: 0; height: ${above}px">Words</p><p class="spec-change-framed" style="margin: 0; height: 60px">What changes</p><div data-change-card="1" style="height: 90px; text-align: right">${SAVE}</div><p style="height: 3000px">Words</p></div>`
    expect(await placeOn(page, `${text(560)}${BAR}`), 'right above it').toBe(292)
    expect(await placeOn(page, `${text(560)}${BAR}`, { count: 3 }), 'three behind each other').toBe(292)
    expect(await placeOn(page, `${text(400)}${BAR}`, { count: 3 }), 'and with room below it').toBe(64)
    expect(await placeOn(page, `${text(400)}${BAR}`, { count: 3, spread: true }), 'three above each other have no room there').toBe('upper 112')
    // on a phone the bar of the page is there, and the change begins too high for a place above it
    expect(await placeOn(page, `${text(340)}${BAR}${box('left: 0; right: 0; top: 100px', SAVE)}${box('left: 0; right: 0; bottom: 56px', '<button style="width: 90px; height: 270px">Go</button>')}`), 'below the bar of the page').toBe('upper 140')
    expect(await placeOn(page, `${text(100)}${BAR}`, { count: 3, spread: true }), 'it is further up').toBe(64)
    // the text goes on under the bar of the page: a change there is not seen, so nothing is over it
    expect(await placeOn(page, `${text(790)}${BAR}`), 'it is below what can be seen').toBe(64)
    expect(await placeOn(page, text(560).replaceAll(/ (?:data-change-card="1"|class="spec-change-framed")/g, '')), 'no change is decided there').toBe('lower')
  }), 60_000)

  test('three notices take more room than one, most of all when the mouse is on them, and a fourth none', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const higher = box('right: 40px; bottom: 200px', SAVE)
    expect(await placeOn(page, higher, { count: 1, spread: true })).toBe('lower')
    expect(await placeOn(page, higher, { count: 3 })).toBe('lower')
    const near = box('right: 40px; bottom: 115px', SAVE)
    expect(await placeOn(page, near, { count: 1 })).toBe('lower')
    expect(await placeOn(page, near, { count: 3 }), 'the edges of those behind the first').toBe(155)
    expect(await placeOn(page, box('right: 40px; bottom: 135px', SAVE), { count: 4 }), 'a fourth is not seen').toBe('lower')
    expect(await placeOn(page, higher, { count: 3, spread: true })).toBe(240)
    expect(await placeOn(page, box('right: 40px; bottom: 290px', SAVE), { count: 4, spread: true })).toBe('lower')
  }), 60_000)

  test('the browser is asked what lies at a point only where a button is: a letter typed in a long text while three notices stand there costs nothing', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.evaluate(() => {
      const counted = window as unknown as { asked: number }
      counted.asked = 0
      for (const name of ['elementFromPoint', 'elementsFromPoint'] as const) {
        const ask = document[name].bind(document) as (x: number, y: number) => never
        Object.assign(document, { [name]: (x: number, y: number) => (counted.asked += 1, ask(x, y)) })
      }
    })
    const askedOn = async (html: string, where: string | number, count = 3) => {
      await page.evaluate(() => Object.assign(window, { asked: 0 }))
      expect(await placeOn(page, html, { count, then: () => page.locator('[contenteditable]').focus() })).toBe(where)
      return page.evaluate(() => (window as unknown as { asked: number }).asked)
    }
    const text = `<div contenteditable="true">${'<p>Words of a long text</p>'.repeat(200)}</div>`
    expect(await askedOn(text, 'lower')).toBe(0)
    // each button that is seen is met once; one that lies under something else is looked for at each of its points
    expect(await askedOn(`${text}${BAR}`, 64)).toBeLessThan(5)
    const change = (attributes: string) => `<div ${attributes} style="position: fixed; right: 40px; bottom: 56px; width: 500px; height: 60px; background: white">What changes</div>`
    expect(await askedOn(`${text}${change('data-change-card="1"')}${BAR}`, 124), 'a change above the bar').toBeLessThan(20)
    expect(await askedOn(`${text}<div style="position: fixed; right: 40px; bottom: 100px">${SAVE}</div>${box('right: 0; bottom: 90px; width: 200px; height: 60px; background: white', '')}`, 'lower')).toBeLessThan(40)
  }), 60_000)
})
