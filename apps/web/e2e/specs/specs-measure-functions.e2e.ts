/**
 * The functions that `specs-screen-measures.e2e.ts` measures the pages with (`support/measure.ts`, UIK-5), each on a small page
 * whose numbers are known: what counts as a control, where a text starts, what is an error and not 0 pixels.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { REPO_ROOT } from '../support/people.ts'
import { controlsAbove, firstTextLine, openStill, overflow, pressesTo, pressesToEach, rowsShown, SIDE_MENU } from './support/measure.ts'
import { expect, test } from './support/specs-fixtures.ts'
import { problemsOf, type Row } from './support/screen-rows.ts'

const PLAIN = '<!doctype html><style>*{margin:0;box-sizing:border-box}body{font:16px/20px sans-serif}button,a,input,select{display:inline-block;height:20px}</style>'
const show = (page: Page, body: string) => page.setContent(PLAIN + body)

/** Answers `path` of the app's own origin with a small page. */
async function serve(page: Page, pages: Record<string, string>): Promise<void> {
  await page.route(url => url.pathname in pages, route => route.fulfill({ contentType: 'text/html', body: PLAIN + pages[new URL(route.request().url()).pathname]! }))
}

test.describe('firstTextLine', () => {
  test('is the top of the first drawn text, whatever comes before it in the page', async ({ page }) => {
    await show(page, `
      <div style="height:100px">Above the content</div>
      <main id="content">
        <span style="display:none">Hidden</span>
        <span style="position:absolute;top:10px;clip-path:inset(50%);width:1px;height:1px;overflow:hidden">For screen readers</span>
        <img alt="" style="display:block;height:30px">
        <p style="padding-top:12px"><b>The basket</b> survives</p>
        <aside style="position:absolute;top:300px">Beside it</aside>
      </main>`)
    const line = await firstTextLine(page, '#content')
    expect(line.text).toBe('The basket')
    // 100 and 30 above, 12 of padding, and the letters are up to 2 px smaller than their line of 20
    expect(line.top).toBeGreaterThanOrEqual(142)
    expect(line.top).toBeLessThanOrEqual(144)
  })

  test('takes the first container that has text', async ({ page }) => {
    await show(page, '<div class="part" style="height:50px"></div><div class="part">Second</div><div class="part">Third</div>')
    expect((await firstTextLine(page, '.part')).text).toBe('Second')
  })

  test('waits for a font that comes late and moves the text', async ({ page }) => {
    await page.route('**/measured/late.woff2', async route => {
      await new Promise(resolve => setTimeout(resolve, 1_500))
      await route.fulfill({ contentType: 'font/woff2', path: join(REPO_ROOT, 'packages/agent-resources/resources/artifact-kit/fonts/fraunces-latin-wght-normal.woff2') })
    })
    await serve(page, { '/measured/font': `<style>
      @font-face { font-family: Late; src: url(/measured/late.woff2); font-display: swap; ascent-override: 500% }
      header { font: 40px/normal Late, sans-serif }</style><header>Title</header><main>Text</main>` })
    await page.goto('/measured/font', { waitUntil: 'commit' })
    // 500 % of 40 px: with the font of the system the header is some 46 px high
    expect((await firstTextLine(page, 'main')).top).toBeGreaterThanOrEqual(200)
  })

  test('waits until the line stands still', async ({ page }) => {
    await show(page, `<div id="above"></div><main>Text</main><script>
      let height = 0; const timer = setInterval(() => { height += 20; above.style.height = height + 'px'; if (height === 200) clearInterval(timer) }, 100)
    </script>`)
    expect((await firstTextLine(page, 'main')).top).toBeGreaterThanOrEqual(200)
  })

  test('turns a page that opens further down, and holds that place, to its top first', async ({ page }) => {
    await show(page, `<style>#main{position:absolute;inset:60px 0 0;overflow:auto}</style>
      <div id="main"><button>Rename</button><div style="height:300px"></div><p id="text">Text</p><div style="height:2000px"></div></div>
      <script>const hold = setInterval(() => { main.scrollTop = 250 }, 50); addEventListener('wheel', () => clearInterval(hold), true)</script>`)
    await page.waitForFunction(() => document.getElementById('main')!.scrollTop === 250)
    const { top } = await firstTextLine(page, '#text')
    expect(top).toBeGreaterThanOrEqual(380)
    expect(await controlsAbove(page, top)).toEqual(['button "Rename"'])
  })

  test('a page without the content is an error that names it, not 0 pixels', async ({ page }) => {
    test.setTimeout(60_000)
    await show(page, '<main><button>Try again</button></main><div id="content" hidden>Not drawn</div>')
    await expect(firstTextLine(page, '#content', { timeout: 1_000 })).rejects.toThrow(/no text in #content within 1 s, so there is nothing to measure/)
  })
})

test.describe('controlsAbove', () => {
  test('counts buttons, links, fields and what has their role, by name, down to the line', async ({ page }) => {
    await show(page, `
      <button>Share</button><a href="/x">Home</a><a>Not a link</a>
      <label>Title <input></label><input type="hidden"><input placeholder="Filter"><select aria-label="Phase"><option>One</option></select>
      <div role="tab">Table</div><details><summary>More</summary><button>Folded away</button></details>
      <div style="height:200px"></div><button>Below</button>`)
    expect(await controlsAbove(page, 100)).toEqual(['button "Share"', 'link "Home"', 'input "Title"', 'input "Filter"', 'select "Phase"', 'tab "Table"', 'summary "More"'])
    expect(await controlsAbove(page, 1_000)).toContain('button "Below"')
  })

  test('the middle of a control decides', async ({ page }) => {
    await show(page, '<button style="position:absolute;top:100px;height:40px">Here</button>')
    expect(await controlsAbove(page, 120)).toEqual([])
    expect(await controlsAbove(page, 121)).toEqual(['button "Here"'])
  })

  test('leaves out what nobody sees, what is in the side menu, and a message in the corner', async ({ page }) => {
    await show(page, `
      <ol><li data-sonner-toast>You were given a role<button data-button>Open</button><button data-close-button>Close</button></li></ol>
      <nav ${SIDE_MENU.slice(1, -1)}><a href="/items">Work</a><button>Fold</button></nav>
      <button style="display:none">1</button><button style="visibility:hidden">2</button><div style="opacity:0"><button>3</button></div>
      <button style="position:absolute;clip-path:inset(50%)">4</button><button style="position:absolute;left:-500px">5</button>
      <div style="height:40px;overflow:auto"><button style="display:block">Seen</button><div style="height:100px"></div><button>6</button></div>
      <div style="height:0;overflow:hidden"><button>7</button></div>
      <button disabled>Switched off</button>`)
    expect(await controlsAbove(page, 1_000)).toEqual(['button "Seen"', 'button "Switched off"'])
  })

  test('counts a control in another once, and a choice that is drawn as its label', async ({ page }) => {
    await show(page, `
      <div role="treeitem">Basket <button>Fold</button></div>
      <label><input type="radio" style="position:absolute;clip-path:inset(50%);width:1px;height:1px">Tree</label>`)
    expect(await controlsAbove(page, 100)).toEqual(['treeitem "Basket Fold"', 'input "Tree"'])
  })

  test('waits for buttons that come one after the other', async ({ page }) => {
    await show(page, `<div id="bar"></div><script>
      let count = 0; const timer = setInterval(() => { bar.append(Object.assign(document.createElement('button'), { textContent: 'B' + ++count })); if (count === 6) clearInterval(timer) }, 150)
    </script>`)
    expect(await controlsAbove(page, 100)).toHaveLength(6)
  })
})

test('a finished page turns red with its sixteenth button, and the message names every control', async ({ page }) => {
  const row: Row = { path: '', content: 'main', today: { wide: [591, 63] }, reached: ['first', 'controls'] }
  const problems = async () => {
    const { top: first, text: line } = await firstTextLine(page, 'main')
    return problemsOf(row, { page: 'saved basket', size: 'wide', first, line, controls: await controlsAbove(page, first), wide: await overflow(page) })
  }
  await show(page, `<div id="bar">${Array.from({ length: 15 }, (_, at) => `<button>Button ${at + 1}</button>`).join('')}</div><main>Saved basket</main>`)
  expect(await problems()).toEqual([])
  await page.evaluate(() => document.getElementById('bar')!.append(Object.assign(document.createElement('button'), { textContent: 'One more' })))
  const [problem] = await problems()
  expect(problem).toContain('16 controls above "Saved basket", at most 15')
  expect(problem?.split('\n')).toHaveLength(17)
  expect(problem).toContain('button "Button 1"')
  expect(problem).toContain('button "One more"')
  await page.getByRole('button', { name: 'One more' }).evaluate(button => button.remove())
  expect(await problems()).toEqual([])
})

test('overflow names what is wider than the window, and rowsShown counts the rows that stand whole in it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await show(page, `<ul>${'<li style="height:100px">Row</li>'.repeat(12)}</ul>`)
  expect(await overflow(page)).toEqual([])
  expect(await rowsShown(page, 'li')).toBe(8)
  await show(page, '<div id="wide" style="width:600px">Wide</div>')
  expect((await overflow(page)).join()).toContain('600')
})

test.describe('openStill', () => {
  test('waits for answers that take 3 seconds, one after the other', async ({ page }) => {
    await serve(page, { '/measured/slow': '<main></main><script>fetch("/measured/one").then(r => r.text()).then(() => fetch("/measured/two")).then(r => r.text()).then(text => { document.querySelector("main").textContent = text })</script>' })
    await page.route(/\/measured\/(one|two)$/, async route => {
      await new Promise(resolve => setTimeout(resolve, 3_000))
      await route.fulfill({ body: `Answer ${route.request().url().split('/').at(-1)}` })
    })
    await openStill(page, '/measured/slow')
    await expect(page.locator('main')).toHaveText('Answer two', { timeout: 1 })
  })

  test('waits while a part of the page says that it is busy', async ({ page }) => {
    await serve(page, { '/measured/busy': '<main aria-busy="true">Loading</main><script>setTimeout(() => { const main = document.querySelector("main"); main.removeAttribute("aria-busy"); main.textContent = "There" }, 2000)</script>' })
    await openStill(page, '/measured/busy')
    await expect(page.locator('main')).toHaveText('There', { timeout: 1 })
  })

  test('closes the messages in the corner, so that nobody counts them', async ({ page }) => {
    await serve(page, { '/measured/message': `<main>Text</main><div data-sonner-toast>Saved <button data-close-button onclick="this.parentElement.remove()">Close</button></div>` })
    await openStill(page, '/measured/message')
    expect(await controlsAbove(page, 500)).toEqual([])
  })

  test('an answer that never comes is an error that names it', async ({ page }) => {
    await serve(page, { '/measured/never': '<main>Text</main><script>fetch("/measured/nothing").catch(() => {})</script>' })
    await page.route('**/measured/nothing', () => {})
    await expect(openStill(page, '/measured/never', { timeout: 1_500 })).rejects.toThrow(/measured\/nothing/)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})

test('pressesTo counts a link, a menu, a page of the side menu, and says when nothing leads there', async ({ page }) => {
  const menu = `<nav ${SIDE_MENU.slice(1, -1)}><a href="/measured/home">Home</a><a href="/measured/tools">All tools</a></nav>`
  await serve(page, {
    '/measured/home': `${menu}<main><a href="/measured/work?view=board#top">Work</a>
      <button aria-haspopup="menu" onclick="setTimeout(() => { document.getElementById('more').hidden = false }, 700)">More</button><div id="more" hidden><a href="/measured/history">History</a></div>
      <button aria-haspopup="menu" disabled>Off</button></main>
      <script>addEventListener('keydown', event => { if (event.key === 'Escape') document.getElementById('more').hidden = true })</script>`,
    '/measured/tools': `${menu}<main><a href="/measured/drift">Drift</a></main>`,
  })
  await page.goto('/measured/home')
  const presses = (to: string) => pressesTo(page, '/measured/home', to)
  expect(await presses('/measured/home')).toBe(0)
  expect(await presses('/measured/work')).toBe(1)
  expect(await presses('/measured/history')).toBe(2)
  await expect(page.locator('#more')).toBeHidden()
  expect(await presses('/measured/drift')).toBe(2)
  expect(await presses('/measured/nowhere')).toBeNull()

  // All at once, with every page opened a single time
  await page.goto('/measured/home')
  const opened: string[] = []
  page.on('framenavigated', frame => opened.push(new URL(frame.url()).pathname))
  const all = await pressesToEach(page, '/measured/home', ['/measured/home', '/measured/work', '/measured/history', '/measured/drift', '/measured/nowhere'])
  expect(Object.fromEntries(all)).toEqual({ '/measured/home': 0, '/measured/work': 1, '/measured/history': 2, '/measured/drift': 2, '/measured/nowhere': null })
  expect(opened).toEqual(['/measured/tools'])
})
