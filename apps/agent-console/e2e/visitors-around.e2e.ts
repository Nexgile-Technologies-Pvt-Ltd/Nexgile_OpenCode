/**
 * The window for people without an account on a website that we have never seen (#2177, docs/agents/public-agents.md): its styles, its programs and its keys
 * do nothing to the window, and the window does nothing to the website.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { answer, expect, inWindow, opener, test, write, type VisitorsBench } from './support/visitors.ts'

interface Website {
  /** What stands in its head, beside the line for the window. */
  head?: string
  body?: string
  /** Its programs, by their path. */
  scripts?: Record<string, string>
}
const LAMPS = '<header><h1>Lamps</h1><nav><a href="#all">All</a> <a href="#new">New</a></nav></header><div id="all"><div>One</div><div>Two</div></div><p id="new">A lamp for a chair.</p><footer>The end</footer>'
const line = (bench: VisitorsBench): string => `<script async="" src="${bench.address}/talk/finance/help/window.js"></script>`
const html = (head: string, body: string): string => `<!DOCTYPE html><html lang="en"><head><title>Lamps</title><link rel="icon" href="data:,">${head}</head><body>${body}</body></html>`

/** Opens the website, with the line for the window or without it. */
async function visit(page: Page, bench: VisitorsBench, { head = '', body = LAMPS, scripts = {} }: Website, isWithLine = true): Promise<void> {
  const files = Object.entries(scripts).map(([path, text]) => [path, { type: 'text/javascript', body: text }])
  await bench.tell('pages', { '/around': { body: html(`${head}${isWithLine ? line(bench) : ''}`, body) }, ...Object.fromEntries(files) })
  await page.goto(`${bench.shop}/around`)
}
/** Where each thing of the website stands, and how far it can be scrolled. What takes no room is not on it. */
const placesOf = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const places = [...document.querySelectorAll('html, body, body *')].map((one) => [one.tagName, one.getBoundingClientRect()] as const).filter(([, { width, height }]) => width + height > 0)
    return [...places.map(([tag, { x, y, width, height }]) => [tag, x, y, width, height].join(' ')), `${document.documentElement.scrollWidth} × ${document.documentElement.scrollHeight}`]
  })
/** In its corner, as large as it is everywhere, and somebody can talk in the window. `scale`: how much larger the website draws everything. */
async function works(page: Page, text: string, scale = 1): Promise<void> {
  const { width, height } = page.viewportSize()!
  await expect
    .poll(async () => {
      const box = await opener(page).boundingBox()
      return box && [width - box.x - box.width, height - box.y - box.height, box.width, box.height].map((one) => Math.round(one / scale))
    })
    .toEqual([20, 20, 56, 56])
  await opener(page).click()
  await write(inWindow(page), text)
  await expect(answer(inWindow(page))).toHaveText(`You said: ${text}`)
  const frame = (await page.locator('iframe').boundingBox())!
  expect(frame.y).toBeGreaterThanOrEqual(20)
  expect(frame.y + frame.height).toBeLessThanOrEqual(height - 80)
}

const STYLES: Array<[what: string, css: string, scale?: number]> = [
  ['hides and turns every box, button and frame', 'div,button,iframe{display:none!important;opacity:0!important;transform:rotate(9deg)!important;width:10px!important;max-width:10px!important;pointer-events:none!important}'],
  ['writes everything from right to left, in capitals', '*{direction:rtl!important;unicode-bidi:bidi-override!important;letter-spacing:9px!important;text-transform:uppercase!important}'],
  ['lays its page out as a grid', 'html{display:grid;gap:40px;height:100%;place-items:center}body{display:grid;gap:30px;margin:0;grid-template-rows:auto 1fr auto auto}'],
  ['lays its page out as a row, with a distance to each thing before', 'html,body{display:flex;justify-content:space-between;gap:20px}body>*+*{margin-top:3em}'],
  ['moves its whole body', 'body{transform:translateZ(0);height:3000px}'],
  ['moves its whole page', 'html{transform:translateZ(0)}body{filter:grayscale(1);height:3000px}'],
  ['draws everything larger', 'html{zoom:1.25}', 1.25],
]
for (const [what, css, scale] of STYLES) {
  test(`a website that ${what}: the window is as everywhere, and nothing of the website moves`, async ({ page, bench }) => {
    await visit(page, bench, { head: `<style>${css}</style>` }, false)
    const before = await placesOf(page)
    await visit(page, bench, { head: `<style>${css}</style>` })
    await expect(opener(page)).toBeVisible()
    expect(await placesOf(page)).toEqual(before)
    await works(page, 'Do you see me?', scale)
    expect(await placesOf(page)).toEqual(before)
  })
}

test('a website that gets a filter later, such as for more contrast: the button stays in its corner', async ({ page, bench }) => {
  await visit(page, bench, { head: '<style>body{height:3000px}</style>' })
  await expect(opener(page)).toBeInViewport()
  await page.evaluate(() => (document.body.style.filter = 'contrast(2)'))
  await works(page, 'With more contrast')
})

const library = (file: string): string => readFileSync(resolve(import.meta.dirname, '../../../node_modules', file), 'utf8')
/** As a website loads them. */
const REACT = { '/react.js': library('react/umd/react.production.min.js'), '/react-dom.js': library('react-dom/umd/react-dom.production.min.js') }
for (const at of ['head', 'body']) {
  test(`a website whose program takes over the whole document (React 18), the line in its ${at}: nothing is drawn again, and the button stays`, async ({ page, bench }) => {
    const src = `${bench.address}/talk/finance/help/window.js`
    const program = `
      const e = React.createElement
      const line = e('script', { key: 'line', async: true, src: ${JSON.stringify(src)} })
      const page = e('html', { lang: 'en' },
        e('head', null, e('title', null, 'Lamps'), e('link', { rel: 'icon', href: 'data:,' }), ${at === 'head' ? 'line' : 'null'}),
        e('body', null, e('h1', null, 'Lamps'), e('button', { id: 'more', style: { display: 'block' }, onClick: () => { document.title = 'More lamps' } }, 'More'), ${at === 'body' ? 'line' : 'null'}))
      window.begin = () => { window.title1 = document.querySelector('h1'); ReactDOM.hydrateRoot(document, page) }`
    // its programs come after the page has loaded, as on a slow line, so the button is there before them
    await visit(page, bench, {
      head: at === 'head' ? line(bench) : '',
      body: `<h1>Lamps</h1><button id="more" style="display:block">More</button>${at === 'body' ? line(bench) : ''}`,
      scripts: { ...REACT, '/program.js': program },
    }, false)
    await expect(opener(page)).toBeVisible()
    await page.evaluate(async () => {
      for (const path of ['/react.js', '/react-dom.js', '/program.js']) (0, eval)(await (await fetch(path)).text())
      ;(window as unknown as { begin(): void }).begin()
    })
    await page.locator('#more').click()
    await expect(page).toHaveTitle('More lamps')
    expect(await page.evaluate(() => (window as unknown as { title1: Element }).title1 === document.querySelector('h1'))).toBe(true)
    await works(page, 'After React')
  })
}

const ANEW: Array<[how: string, draw: () => void]> = [
  ['puts another document there', () => {
    const next = document.createElement('html')
    next.append(document.createElement('head'), document.createElement('body'))
    next.lastElementChild!.append('Floor lamps')
    document.documentElement.replaceWith(next)
  }],
  ['writes its document anew', () => {
    document.open()
    document.write('<!DOCTYPE html><title>Lamps</title><h1>Floor lamps</h1>')
    document.close()
  }],
]
for (const [how, draw] of ANEW) {
  test(`a website that ${how}: the button comes back, and works`, async ({ page, bench }) => {
    await visit(page, bench, {})
    await expect(opener(page)).toBeVisible()
    await page.evaluate(draw)
    await expect(page.getByText('Floor lamps')).toBeVisible()
    await works(page, 'After the change')
  })
}

for (const [where, viewport] of [['a screen', { width: 1280, height: 720 }], ['a telephone', { width: 390, height: 700 }]] as const) {
  test(`two agents of one website, on ${where}: no button lies over the window of the other`, async ({ page, bench }) => {
    await bench.open({ agent: 'bulbs' })
    await page.setViewportSize(viewport)
    await page.goto(`${bench.shop}/lamps?names=help,bulbs`)
    await expect(opener(page, 'All about bulbs')).toBeVisible()
    for (const [name, other] of [['Help for the shop', 'All about bulbs'], ['All about bulbs', 'Help for the shop']] as const) {
      await opener(page, name).click()
      const frame = page.locator(`iframe[title="${name}"]`)
      await write(inWindow(page, name), 'Which one are you?')
      await expect(answer(inWindow(page, name))).toHaveText('You said: Which one are you?')
      const [inside, button] = [(await frame.boundingBox())!, (await opener(page, other).boundingBox())!]
      if (viewport.width > 480) expect(button.y).toBeGreaterThan(inside.y + inside.height)
      else {
        const seen = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.shadowRoot?.elementFromPoint(x!, y!)?.tagName, [button.x + button.width / 2, button.y + button.height / 2])
        expect(seen).toBe('IFRAME')
      }
      await page.keyboard.press('Escape')
      await expect(frame).toBeHidden()
    }
  })
}

test('a website that takes away whatever it does not know: it is not kept busy', async ({ page, bench }) => {
  const program = 'window.taken=0;new MutationObserver((all)=>{for(const {addedNodes} of all)for(const one of addedNodes)if(one.tagName==="DIV"&&!one.id&&!one.textContent){window.taken++;one.remove()}}).observe(document,{childList:true,subtree:true})'
  await visit(page, bench, { head: '<script src="/guard.js"></script>', scripts: { '/guard.js': program } })
  const taken = (): Promise<number> => page.evaluate(() => (window as unknown as { taken: number }).taken)
  await expect.poll(taken).toBe(2)
  expect(await taken()).toBeLessThanOrEqual(3)
})

test('a website with keys of its own: the button listens to the keyboard, and the website hears nothing of it', async ({ page, bench }) => {
  const program = 'window.keys=[];for(const kind of ["keydown","keyup"])document.addEventListener(kind,(event)=>{keys.push(event.key);event.preventDefault()})'
  const keys = (): Promise<string[]> => page.evaluate(() => (window as unknown as { keys: string[] }).keys)
  await visit(page, bench, { head: '<script src="/slides.js"></script>', scripts: { '/slides.js': program } })
  await opener(page).focus()
  await page.keyboard.press('Space')
  await write(inWindow(page), 'By hand')
  await expect(answer(inWindow(page))).toHaveText('You said: By hand')
  await page.keyboard.press('Escape')
  await expect(opener(page)).toBeFocused()
  await expect(opener(page)).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(opener(page)).toHaveAttribute('aria-expanded', 'true')
  expect(await keys()).toEqual([])
  // its own ones are still its own
  await page.locator('a').first().press('a')
  expect(await keys()).toEqual(['a', 'a'])
})
