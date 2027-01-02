/**
 * The focus after "Show more" (focus-new-lines.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

// a page for each case, also on a busy machine
setDefaultTimeout(30_000)

const codeOf = (file: string) => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', file), 'utf8')).replace(/^import .*$/gm, '').replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

const PAGE = `<!doctype html><html><head><style>* { margin: 0 } li, tr, button { height: 40px } main { height: 400px; overflow: auto }</style></head><body>
<main><h1 id="title">History</h1><p id="status"></p>
  <ul id="list"><li id="a"><a href="#a">A</a></li><li id="b"><a href="#b">B</a></li></ul><button id="more">Show more</button><p>About</p><ul id="below"></ul>
</main><button id="outside">Search</button>
<script>${codeOf('focus-soon.ts')}\n${codeOf('focus-when-gone.ts')}\n${codeOf('focus-new-lines.ts')}
  const by = (id) => document.getElementById(id)
  const lines = (n, name = 'new') => Array.from({ length: n }, (_, i) => { const li = document.createElement('li'); li.id = name + i; li.innerHTML = '<a href="#' + name + i + '">' + name + i + '</a>'; return li })
  const more = (then) => by('more').addEventListener('click', then, { once: true })
  const ends = [keepFocusIn(document.querySelector('main')), focusNewLinesIn(document.querySelector('main'))]
</script></body></html>`

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[focus-new-lines.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const byKey = async (page: Page) => {
  await page.locator('#more').focus()
  await page.keyboard.press('Enter')
}

describe.skipIf(typeof browser === 'string')('what has the focus after "Show more"', () => {
  /** `code` says what the press does. Where the focus is 400 ms after `press`. */
  async function focusedAfter(code: string, press: (page: Page) => Promise<unknown> = byKey, look: (page: Page) => Promise<void> = async () => {}): Promise<string> {
    const page = await (browser as Browser).newPage({ viewport: { width: 600, height: 500 } })
    try {
      await page.setContent(PAGE)
      await page.evaluate(code)
      await press(page)
      await page.waitForTimeout(400)
      // and the next picture, which a busy machine draws late
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
      await look(page)
      return await page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName)
    } finally {
      await page.close()
    }
  }

  test('the first new line, at once and after an answer of the server', async () => {
    expect(await focusedAfter(`more(() => by('list').append(...lines(20)))`)).toBe('new0')
    expect(await focusedAfter(`more(() => { by('status').textContent = 'Loading'; setTimeout(() => by('list').append(...lines(20)), 200) })`)).toBe('new0')
    // a sentence between the list and its button
    expect(await focusedAfter(`by('list').after(Object.assign(document.createElement('p'), { textContent: 'Nobody else works.', style: 'height: 60px' })); more(() => by('list').append(...lines(20)))`)).toBe('new0')
    // a list that is drawn anew: the line that came to the place of the button
    expect(await focusedAfter(`more(() => by('list').replaceChildren(...lines(20)))`)).toBe('new2')
    // the button is locked while it is answered, and a browser takes the focus from it
    expect(await focusedAfter(`more(() => { by('more').disabled = true; setTimeout(() => { by('more').disabled = false; by('list').append(...lines(20)) }, 200) })`)).toBe('new0')
  })
  test('a press before the browser has brought the button into sight (Safari does that a moment after the focus)', async () => {
    const outOfSight = `by('list').append(...lines(30, 'old')); const toButton = () => by('more').scrollIntoView({ block: 'nearest' })`
    const atOnce = async (page: Page) => {
      await page.evaluate(() => document.getElementById('more')!.focus({ preventScroll: true }))
      expect(await page.evaluate(() => document.getElementById('more')!.getBoundingClientRect().top)).toBeGreaterThan(1_000)
      await page.keyboard.press('Enter')
    }
    const isShown = async (page: Page) => expect(await page.locator('#new0').evaluate((line) => line.contains(document.elementFromPoint(200, line.getBoundingClientRect().top + 20)))).toBe(true)
    // the page goes to the button before the lines come, and after that
    expect(await focusedAfter(`${outOfSight}; more(() => { setTimeout(toButton, 20); setTimeout(() => by('list').append(...lines(20)), 80) })`, atOnce, isShown)).toBe('new0')
    expect(await focusedAfter(`${outOfSight}; more(() => { by('list').append(...lines(20)); setTimeout(toButton, 20) })`, atOnce, isShown)).toBe('new0')
    // a list that scrolls by itself, with its button below it
    expect(await focusedAfter(`by('list').style.cssText = 'height: 200px; overflow: auto'; by('list').append(...lines(30, 'old')); by('list').scrollTop = 9999; more(() => by('list').append(...lines(20)))`)).toBe('more')
    // a browser that scrolls to keep the place, because something above it has grown
    expect(await focusedAfter(`${outOfSight}; const main = document.querySelector('main'); main.style.overflowAnchor = 'none'; toButton(); more(() => { by('status').style.height = '300px'; main.scrollTop += 300; by('list').append(...lines(20)) })`)).toBe('new0')
    // few lines: both are in sight then
    expect(await focusedAfter(`${outOfSight}; more(() => { by('list').append(...lines(2)); setTimeout(toButton, 20) })`, atOnce, isShown)).toBe('more')
  })
  test('a group that comes as a whole, such as a new day', async () => {
    const day = `const day = (n, name) => { const one = document.createElement('section'); one.innerHTML = '<h2 style="height: 70px">' + name + '</h2><ul></ul>'; one.lastChild.append(...lines(n, name)); return one }
      by('list').replaceWith(day(3, 'today'))`
    expect(await focusedAfter(`${day}; more(() => by('more').before(day(20, 'yesterday')))`)).toBe('yesterday0')
    expect(await focusedAfter(`${day}; more(() => by('more').before(day(2, 'yesterday'), day(20, 'before')))`)).toBe('yesterday0')
    // the rest of the day that was there comes first
    expect(await focusedAfter(`${day}; more(() => { document.querySelector('section ul').append(...lines(2)); by('more').before(day(20, 'yesterday')) })`)).toBe('new0')
    // a line with lines in it is one line
    expect(await focusedAfter(`${day}; more(() => { const one = day(20, 'yesterday'); one.querySelector('li').innerHTML = '<ul><li id="inside">1</li></ul>'; by('more').before(one) })`)).toBe('yesterday0')
    // a group in the place of another list says nothing about this one
    expect(await focusedAfter(`${day}; more(() => by('title').before(day(20, 'yesterday')))`)).toBe('more')
  })
  test('from there Tab goes to what can be pressed in it, a second Enter opens nothing, and the line keeps no trace', async () => {
    await focusedAfter(`more(() => by('list').append(...lines(20)))`, byKey, async (page) => {
      await page.keyboard.press('Enter')
      expect(await page.evaluate(() => location.hash)).toBe('')
      expect(await page.locator('#new0').getAttribute('tabindex')).toBe('-1')
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => (document.activeElement as HTMLAnchorElement).textContent)).toBe('new0')
      expect(await page.locator('#new0').getAttribute('tabindex')).toBeNull()
    })
  })
  test('the button that is gone because there are no more', async () => {
    expect(await focusedAfter(`more(() => { by('list').append(...lines(3)); by('more').remove() })`)).toBe('new0')
    // drawn anew and without the button: that is for what looks after a place that is gone
    expect(await focusedAfter(`more(() => { by('list').replaceChildren(...lines(3)); by('more').remove() })`)).toBe('title')
  })
  test('nothing changes while the button is in sight, for a mouse, for new lines somewhere else, and once the person goes on', async () => {
    expect(await focusedAfter(`more(() => by('list').append(...lines(2)))`)).toBe('more')
    expect(await focusedAfter(`more(() => by('list').append(...lines(20)))`, (page) => page.locator('#more').click())).toBe('more')
    expect(await focusedAfter(`more(() => by('below').append(...lines(20)))`)).toBe('more')
    expect(await focusedAfter(`more(() => by('list').prepend(...lines(20)))`)).toBe('more')
    // text that unfolds is no line
    expect(await focusedAfter(`more(() => { by('b').style.height = '900px' })`)).toBe('more')
    const late = `more(() => setTimeout(() => by('list').append(...lines(20)), 200))`
    for (const goesOn of [(page: Page) => page.keyboard.press('Shift'), (page: Page) => page.mouse.wheel(0, 1), (page: Page) => page.locator('#outside').focus()]) {
      expect(await focusedAfter(late, async (page) => { await byKey(page); await goesOn(page) })).not.toBe('new0')
    }
    // a page that moves the focus itself is left alone
    expect(await focusedAfter(`more(() => { by('list').append(...lines(20)); by('title').tabIndex = -1; by('title').focus() })`)).toBe('title')
  })
  test('the button that was the last line of its list, and is gone before the new lines come', async () => {
    expect(await focusedAfter(`const li = document.createElement('li'); by('list').append(li); li.append(by('more')); more(() => { li.remove(); by('list').append(...lines(3)) })`)).toBe('new0')
  })
  test('a line that something else on the page writes beside or below a button that is gone, such as a history', async () => {
    // the button asks for something, and what it did is written into the history in the next column
    const history = `const all = lines(3, 'said'); by('below').append(...all.slice(0, 2)); const say = () => by('below').append(all[2])`
    const beside = `${history}; by('below').style = 'position: absolute; left: 300px; width: 200px; top: 0'; by('more').style = 'display: block; width: 100px'`
    expect(await focusedAfter(`${beside}; more(() => { by('more').remove(); say() })`)).toBe('title')
    expect(await focusedAfter(`${beside}; more(() => { by('more').remove(); setTimeout(say, 200) })`)).toBe('title')
    // in the same column, below it
    expect(await focusedAfter(`${history}; more(() => { by('more').remove(); say() })`)).toBe('title')
  })
  test('after its end nothing happens', async () => {
    expect(await focusedAfter(`for (const end of ends) end(); more(() => by('list').append(...lines(20)))`)).toBe('more')
  })
})
