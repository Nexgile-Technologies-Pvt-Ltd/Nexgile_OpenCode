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
  // Safari scrolls to what gets the focus a moment later. Chromium does it at once, so here the page does it as Safari would
  test('the first new line, when the press comes before the page has moved to the button', async () => {
    const early = async (page: Page) => {
      await page.evaluate(() => (document.getElementById('more') as HTMLElement).focus({ preventScroll: true }))
      await page.keyboard.press('Enter')
    }
    const before = `by('list').prepend(...lines(40, 'old'))`
    const scrollsTo = `by('more').scrollIntoView({ block: 'center' })`
    // to where the button was, before the lines come; and past all of them, to where they have pushed it
    expect(await focusedAfter(`${before}; more(() => { ${scrollsTo}; setTimeout(() => by('list').append(...lines(20)), 100) })`, early)).toBe('new0')
    expect(await focusedAfter(`${before}; more(() => { by('list').append(...lines(20)); setTimeout(() => ${scrollsTo}) })`, early)).toBe('new0')
    // a list that is drawn anew
    expect(await focusedAfter(`${before}; more(() => { ${scrollsTo}; setTimeout(() => by('list').replaceChildren(...lines(60)), 100) })`, early)).toBe('new42')
    // so few that the first of them is in sight with the button
    expect(await focusedAfter(`${before}; more(() => { by('list').append(...lines(2)); setTimeout(() => ${scrollsTo}) })`, early)).toBe('more')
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
  test('after its end nothing happens', async () => {
    expect(await focusedAfter(`for (const end of ends) end(); more(() => by('list').append(...lines(20)))`)).toBe('more')
  })
})
