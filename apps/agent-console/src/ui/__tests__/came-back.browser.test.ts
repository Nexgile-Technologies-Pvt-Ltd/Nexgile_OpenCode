/**
 * What was unfolded, and the keyboard, after "back" (../came-back.ts), in Chromium, on a page whose parts come late as those of an answer do.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[came-back.browser.test] skipped: Chromium is not installed (${browser})`)
const [built] = (
  await Bun.build({
    entrypoints: ['in:page'], format: 'esm', target: 'browser',
    plugins: [{
      name: 'page',
      setup(build) {
        build.onResolve({ filter: /^in:page$/ }, () => ({ path: join(import.meta.dir, 'page.ts'), namespace: 'page' }))
        build.onLoad({ filter: /.*/, namespace: 'page' }, () => ({
          loader: 'ts',
          contents: `import { Address } from '${join(import.meta.dir, '../../state/address.ts')}'
            import { watchComingBack } from '${join(import.meta.dir, '../came-back.ts')}'
            const PAGES = (window as any).PAGES
            const address = new Address({ base: '/r/' })
            const main = document.querySelector('main')!
            let shows = 0
            const show = async () => {
              const mine = ++shows
              main.innerHTML = '<h1 tabindex="-1">A page</h1>'
              if (address.hasMoved) main.querySelector('h1')!.focus()
              for (const part of PAGES[address.here().split('?')[0]] ?? []) {
                await new Promise((done) => setTimeout(done, 60))
                if (mine !== shows) return
                main.insertAdjacentHTML('beforeend', part)
              }
            }
            address.subscribe(() => void show())
            Object.assign(window, { address, go: (to: string, nth = 0) => address.go(to, { nth }) })
            await show()
            watchComingBack(address)
            document.body.dataset.ready = ''`,
        }))
      },
    }],
  })
).outputs
const script = await built!.text()

const fold = (words: string, inside = 'The inside', more = '') => `<details ${more}><summary>${words}</summary><p>${inside}</p></details>`
const LINKS = '<p><a id="one" href="/r/other">Other</a> <a id="two" href="/r/other">Open</a></p>'

async function opened(parts: string[]): Promise<Page> {
  const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
  await page.route('http://127.0.0.1:9/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>x</title><main></main>' }))
  await page.addInitScript((pages) => void Object.assign(window, { PAGES: pages }), { '/list': parts, '/other': ['<p>Other</p>'] })
  await begin(page)
  return page
}
async function begin(page: Page): Promise<void> {
  await page.goto('http://127.0.0.1:9/r/list')
  await run(page)
}
async function run(page: Page): Promise<void> {
  await page.addScriptTag({ type: 'module', content: script })
  await page.waitForSelector('body[data-ready]')
}
const isOpen = (page: Page) => page.locator('details').evaluateAll((all) => all.map((one) => (one as HTMLDetailsElement).open))
const press = (page: Page, nth: number) => page.locator('summary').nth(nth).click()
const thereAndBack = async (page: Page, nth = 0, parts = 2) => {
  await page.evaluate((which) => (window as never as { go(to: string, nth: number): void }).go('other', which), nth)
  await page.getByText('Other', { exact: true }).waitFor()
  await page.goBack()
  await page.waitForTimeout(60 * parts + 150)
}
const focused = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)

describe.skipIf(typeof browser === 'string')('whoever goes back', () => {
  afterAll(async () => {
    if (typeof browser !== 'string') await browser.close()
  })
  const on = (name: string, parts: string[], work: (page: Page) => Promise<void>) => test(name, async () => {
    const page = await opened(parts)
    try {
      await work(page)
    } finally {
      await page.close()
    }
  }, 30_000)

  on('finds open what they had unfolded, the second of two with the same words too, and it is closed for whoever comes by a link', [fold('Show 12 parts'), fold('The text') + fold('The text'), LINKS], async (page) => {
    await press(page, 0)
    await press(page, 2)
    await thereAndBack(page, 0, 3)
    expect(await isOpen(page)).toEqual([true, false, true])
    await page.evaluate(() => (window as never as { go(to: string): void }).go('other'))
    await page.evaluate(() => (window as never as { go(to: string): void }).go('list'))
    await page.waitForTimeout(350)
    expect(await isOpen(page)).toEqual([false, false, false])
  })

  on('finds closed what they closed: what they had opened, and what the page opens by itself', [fold('Mine') + fold('Of the page', '', 'open')], async (page) => {
    await press(page, 0)
    await press(page, 0)
    await press(page, 1)
    await thereAndBack(page)
    expect(await isOpen(page)).toEqual([false, false])
    await press(page, 1)
    await thereAndBack(page)
    expect(await isOpen(page)).toEqual([false, true])
  })

  on('finds it after a reload, and by the keyboard too; another number in its words makes no other one of it', [fold('3 more')], async (page) => {
    await page.locator('summary').press('Enter')
    await page.waitForTimeout(50)
    await page.addInitScript((pages) => void Object.assign(window, { PAGES: pages }), { '/list': [fold('4 more')], '/other': ['<p>Other</p>'] })
    await page.reload()
    await run(page)
    await page.waitForTimeout(150)
    expect(await isOpen(page)).toEqual([true])
  })

  on('finds no form and no menu open', [`<form>${fold('More fields')}</form>`, `<details><summary>Save as</summary><ul style="position:absolute"><li>CSV</li></ul></details>`, fold('More fields')], async (page) => {
    for (const nth of [0, 1, 2]) await press(page, nth)
    await thereAndBack(page, 0, 3)
    expect(await isOpen(page)).toEqual([false, false, true])
  })

  on('has the keyboard at the very link that they pressed, though it comes late, and again when a part is read once more', ['<p>First</p>', `<div id="part">${LINKS}</div>`], async (page) => {
    await thereAndBack(page, 1)
    expect(await focused(page)).toBe('two')
    await page.evaluate(() => { const part = document.getElementById('part')!; part.innerHTML = String(part.innerHTML) })
    await page.waitForTimeout(50)
    expect(await focused(page)).toBe('two')
  })

  on('stands as far down as before, though the page gets its length only later', ['<div style="height:900px">First</div>', fold('Slow'), LINKS, '<div style="height:2000px">Last</div>'], async (page) => {
    await page.evaluate(() => scrollTo(0, 1500))
    await thereAndBack(page, 0, 4)
    expect(await page.evaluate(() => scrollY)).toBe(1500)
    // and whoever goes up meanwhile is not taken down again
    await page.evaluate(() => (window as never as { go(to: string): void }).go('other'))
    await page.getByText('Other', { exact: true }).waitFor()
    await page.goBack()
    await page.mouse.wheel(0, -10)
    await page.waitForTimeout(400)
    expect(await page.evaluate(() => scrollY)).toBeLessThan(1500)
  })

  on('and goes on at once: nothing takes the keyboard from them or opens something that they have just closed', ['<button id="own">Own</button>', fold('Slow'), LINKS], async (page) => {
    await press(page, 0)
    await page.evaluate(() => (window as never as { go(to: string): void }).go('other'))
    await page.getByText('Other', { exact: true }).waitFor()
    await page.goBack()
    await page.locator('#own').waitFor()
    await page.keyboard.press('Tab')
    const before = await focused(page)
    await page.waitForTimeout(300)
    expect(await focused(page)).toBe(before)
  })
})
