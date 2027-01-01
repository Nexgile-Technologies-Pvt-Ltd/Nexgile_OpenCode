/**
 * The focus after what had it is gone (focus-when-gone.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const codeOf = (file: string) => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', file), 'utf8')).replace(/^import .*$/gm, '').replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

const PAGE = `<!doctype html><html><body>
<nav><button id="outside">Search</button></nav>
<main><header><h1 id="title">Refunds</h1></header>
  <div id="view"><h2 id="view-title">Releases</h2>
    <section id="tests"><h3 id="tests-title">Tests</h3><div id="slot"><form id="form"><button id="run">Run</button></form></div><p>About</p></section>
    <section id="list"><h3 id="list-title">People</h3><ul id="people">
      <li id="ada"><button id="take-ada">Take away</button></li><li id="ben"><button id="take-ben">Take away</button></li><li id="cem"><button id="take-cem">Take away</button></li>
    </ul></section>
  </div>
</main>
<script>${codeOf('focus-soon.ts')}\n${codeOf('focus-when-gone.ts')}
  const by = (id) => document.getElementById(id)
  const html = (text) => { const box = document.createElement('div'); box.innerHTML = text; return box.firstElementChild }
  const end = keepFocusIn(document.querySelector('main'))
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
if (typeof browser === 'string') console.warn(`[focus-when-gone.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('what has the focus after what had it is gone', () => {
  /** `code` runs in the page, `then` is what the person does 40 ms later. Where the focus is after 350 ms. */
  async function focusedAfter(code: string, then?: (page: Page) => Promise<void>): Promise<string> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      await page.evaluate(code)
      if (then) {
        await page.waitForTimeout(40)
        await then(page)
      }
      await page.waitForTimeout(350)
      return await page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName)
    } finally {
      await page.close()
    }
  }

  test('a form that its answer takes the place of: the heading of what came, or of the part around it', async () => {
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(html('<p>They run.</p>'))`)).toBe('tests-title')
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(html('<div><h4 id="came">Three passed</h4></div>'))`)).toBe('came')
    expect(await focusedAfter(`by('run').focus(); by('form').remove()`)).toBe('tests-title')
    // without a heading in the part, the next one around it; one that nobody sees does not count
    expect(await focusedAfter(`by('run').focus(); by('tests-title').hidden = true; by('form').remove()`)).toBe('view-title')
    expect(await focusedAfter(`by('run').focus(); by('tests').remove()`)).toBe('view-title')
    // locked first, gone later
    expect(await focusedAfter(`by('run').focus(); by('run').disabled = true; setTimeout(() => by('form').remove(), 60)`)).toBe('tests-title')
  }, 60_000)

  test('never a heading that a person writes in an editor: the editor takes the mark away again, and the focus would come and go for ever', async () => {
    const editor = `html('<div contenteditable="true" id="editor"><h4 id="written">Acceptance criteria</h4><p>Text</p></div>')`
    // an editor draws what it changed itself, and nothing else may
    const keeps = `const editor = by('editor'); let drawn = 0; const watch = new MutationObserver(() => { if (++drawn < 50) { editor.replaceChildren(html('<h4 id="written">Acceptance criteria</h4>')); watch.takeRecords() } }); watch.observe(editor, { attributes: true, subtree: true });`
    expect(await focusedAfter(`by('slot').before(${editor}); ${keeps} by('run').focus(); by('form').remove()`)).toBe('tests-title')
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(${editor}); ${keeps}`)).toBe('tests-title')
  }, 60_000)

  test('what went wrong in its place, so that nobody hears only the heading: with "Try again" behind it, and not one that stood there before', async () => {
    const wrong = `html('<div><div role="alert" id="wrong"><h4 id="no">It did not work</h4><button id="again">Try again</button></div></div>')`
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(${wrong})`)).toBe('wrong')
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(${wrong})`, async (page) => { await page.waitForTimeout(200); await page.keyboard.press('Tab') })).toBe('again')
    // empty, or beside the place since before
    expect(await focusedAfter(`by('run').focus(); by('form').replaceWith(html('<div role="alert" id="wrong"></div>'))`)).toBe('tests-title')
    expect(await focusedAfter(`by('slot').after(html('<div role="alert" id="wrong">It did not work</div>')); by('run').focus(); by('slot').remove()`)).toBe('tests-title')
  }, 60_000)

  test('far below its heading, such as under a long list: what stands before it, so that Tab goes on there', async () => {
    const many = (count: number) => `by('list').append(html('<button id="more">More</button>')); by('people').innerHTML = Array.from({ length: ${count} }, (_, n) => '<li><button id="one-' + n + '">Open</button></li>').join(''); by('more').focus(); by('more').remove()`
    expect(await focusedAfter(many(5))).toBe('list-title')
    expect(await focusedAfter(many(9))).toBe('list-title')
    expect(await focusedAfter(many(10))).toBe('one-9')
    expect(await focusedAfter(many(300))).toBe('one-299')
    expect(await focusedAfter(`by('run').focus(); by('form').remove()`, async page => {
      await page.waitForTimeout(250)
      await page.keyboard.press('Tab')
    })).toBe('take-ada')
  }, 60_000)

  test('another view: its heading, also when it comes later', async () => {
    const other = `by('run').focus(); by('view').replaceWith(html('<div id="view" data-view-loads>Loading</div>'));`
    expect(await focusedAfter(`by('run').focus(); by('view').replaceWith(html('<div><h2 id="versions">Versions</h2></div>'))`)).toBe('versions')
    expect(await focusedAfter(`${other} setTimeout(() => by('view').replaceWith(html('<div><h2 id="versions">Versions</h2></div>')), 200)`)).toBe('versions')
    expect(await focusedAfter(`${other} setTimeout(() => by('view').replaceWith(html('<div>A picture</div>')), 200)`)).toBe('title')
    // in several parts: the heading that the page marks, also behind another one, but not one that stood there before
    const parts = `html('<h2 id="all">Workflow</h2>'), html('<div><h3 id="step" tabindex="-1">Ask</h3></div>')`
    expect(await focusedAfter(`by('run').focus(); by('view').replaceWith(${parts})`)).toBe('step')
    expect(await focusedAfter(`by('view').after(html('<div><h2 id="beside" tabindex="-1">Notes</h2></div>')); by('run').focus(); by('view').replaceWith(${parts})`)).toBe('step')
    expect(await focusedAfter(`by('view').after(html('<div><h2 id="beside" tabindex="-1">Notes</h2></div>')); by('run').focus(); by('view').replaceWith(html('<h2 id="all">Workflow</h2>'))`)).toBe('all')
    // what stood beside it is gone as well
    const two = `by('view').before(html('<h2 id="all">Workflow</h2>')); by('run').focus(); by('all').remove();`
    expect(await focusedAfter(`${two} by('view').replaceWith(html('<div><p>Files</p><h2 id="files">Files</h2><h2 id="file" tabindex="-1">refund</h2></div>'))`)).toBe('file')
    expect(await focusedAfter(`${two} by('view').replaceWith(html('<div id="view" data-view-loads>Loading</div>')); setTimeout(() => by('view').replaceWith(html('<div><h2 id="versions">Versions</h2></div>')), 200)`)).toBe('versions')
    // hidden while the next one loads, and shown again because the person went back at once
    expect(await focusedAfter(`by('run').focus(); by('view').hidden = true; by('view').after(html('<div id="wait" data-view-loads>Loading</div>')); setTimeout(() => { by('wait').remove(); by('view').hidden = false }, 100)`)).toBe('run')
    // the page can say which of its headings it is
    expect(await focusedAfter(`by('run').focus(); by('view').replaceWith(html('<div><h2>Files</h2><h2 id="file" tabindex="-1">refund.yaml</h2></div>'))`)).toBe('file')
  }, 60_000)

  test('an entry of a list: the next one, after the last one the one before, after the only one the heading', async () => {
    expect(await focusedAfter(`by('take-ada').focus(); by('ada').remove()`)).toBe('take-ben')
    expect(await focusedAfter(`by('take-ben').focus(); by('ben').remove()`)).toBe('take-cem')
    expect(await focusedAfter(`by('take-cem').focus(); by('cem').remove()`)).toBe('take-ben')
    expect(await focusedAfter(`by('ada').remove(); by('cem').remove(); by('take-ben').focus(); by('ben').remove()`)).toBe('list-title')
    // an entry that moves keeps it
    expect(await focusedAfter(`by('take-cem').focus(); by('people').prepend(by('cem'))`)).toBe('take-cem')
  }, 60_000)

  test('two entries of a list that go together, such as a person and what the person wrote: the next one that is left', async () => {
    expect(await focusedAfter(`by('take-cem').focus(); by('ben').remove(); by('cem').remove()`)).toBe('take-ada')
    expect(await focusedAfter(`by('take-ada').focus(); by('ben').remove(); by('ada').remove()`)).toBe('take-cem')
  }, 60_000)

  test('on a page that is slow to draw it does not wait for the next frame', async () => {
    const slow = `window.requestAnimationFrame = () => 0;`
    expect(await focusedAfter(`${slow} by('take-ada').focus(); by('ada').remove()`)).toBe('take-ben')
    expect(await focusedAfter(`${slow} by('run').focus(); by('form').remove()`)).toBe('tests-title')
  }, 60_000)

  test('a dialog keeps its own, and afterwards the focus is where it was, or near it', async () => {
    const dialog = `by('take-ben').focus(); document.body.append(html('<dialog id="ask"><h2 id="ask-title">Take away?</h2><p id="step"><button id="yes">Yes</button></p></dialog>')); by('ask').showModal(); by('yes').focus();`
    expect(await focusedAfter(`${dialog} by('step').replaceWith(html('<p>Wait</p>'))`)).toBe('ask-title')
    expect(await focusedAfter(`${dialog} by('ask').remove()`)).toBe('take-ben')
    expect(await focusedAfter(`${dialog} by('ben').remove(); setTimeout(() => by('ask').remove(), 20)`)).toBe('take-cem')
  }, 60_000)

  test('a page that moves it itself and a person who goes on are left alone', async () => {
    const gone = `by('run').focus(); by('form').remove();`
    expect(await focusedAfter(`${gone} setTimeout(() => by('outside').focus(), 50)`)).toBe('outside')
    // also when the page is slower
    expect(await focusedAfter(`${gone} focusSoon(() => by('late')); setTimeout(() => by('slot').append(html('<button id="late">Again</button>')), 200)`)).toBe('late')
    expect(await focusedAfter(gone, page => page.keyboard.press('Shift'))).toBe('BODY')
    expect(await focusedAfter(gone, page => page.mouse.click(400, 500))).toBe('BODY')
    // pressed elsewhere before it went
    expect(await focusedAfter(`by('run').focus(); setTimeout(() => by('form').remove(), 100)`, page => page.mouse.click(400, 500))).toBe('BODY')
    // and what stood in for it is no answer to a page that asks whether it is lost
    expect(await focusedAfter(`${gone} setTimeout(() => focusSoon(() => (isFocusLost() ? by('outside') : null)), 200)`)).toBe('outside')
    expect(await focusedAfter(`end(); ${gone}`)).toBe('BODY')
  }, 60_000)
})
