/**
 * What the pages of a run with NEXGILE_E2E_LOW_WINDOW (../low-window.ts) write down, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { lostInLowWindow, type LostInLowWindow, lowWindow, withLowWindow } from '../low-window'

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
if (typeof browser === 'string') console.warn(`[low-window.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'low-window-'))

async function inLowWindow<Result>(options: BrowserContextOptions, act: (page: Page) => Promise<Result>, log?: string): Promise<Result> {
  const context = await withLowWindow(browser as Browser, 400, log).newContext(options)
  // a browser opens its contexts as before for the next test
  delete (browser as Partial<Browser>).newContext
  try {
    return await act(await context.newPage())
  } finally {
    await context.close()
  }
}

const lostOf = (body: string): Promise<string[]> => inLowWindow({}, async (page) => {
  await page.setContent(`<body style="margin:0">${body}</body>`)
  return lostInLowWindow(page)
})

const WINDOW = (inside: string, style = '') => `<div role="dialog" aria-modal="true" aria-label="Add a key" style="position:fixed;top:20px;left:0;width:300px;${style}">${inside}</div>`
const HIGH = '<p style="height:500px;margin:0">Words</p>'

describe.skipIf(typeof browser === 'string')('a window that is low', () => {
  afterAll(async () => {
    if (typeof browser !== 'string') await browser.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('no window is higher, and each keeps its width', async () => {
    const sizes = await Promise.all([{}, { viewport: { width: 1440, height: 900 } }, { viewport: { width: 390, height: 300 } }].map((options) => inLowWindow(options, async (page) => page.viewportSize())))
    expect(sizes).toEqual([{ width: 1280, height: 400 }, { width: 1440, height: 400 }, { width: 390, height: 300 }])
    expect(await inLowWindow({}, async (page) => {
      await page.setViewportSize({ width: 768, height: 1024 })
      return page.viewportSize()
    })).toEqual({ width: 768, height: 400 })
  })

  test('a button below the edge of a window that does not scroll', async () => {
    expect(await lostOf(WINDOW(`${HIGH}<button>Save</button>`))).toEqual([expect.stringMatching(/^out: button "Save" in dialog "Add a key", 1\d\d$/)])
  })

  test('a button that a box cuts off', async () => {
    expect(await lostOf(`<div style="height:100vh;overflow:hidden">${HIGH}<button>Save</button></div>`)).toEqual([expect.stringMatching(/^out: button "Save"/)])
  })

  test('nothing where the page or the window scrolls', async () => {
    expect(await lostOf(`${HIGH}<button>Save</button>`)).toEqual([])
    expect(await lostOf(WINDOW(`${HIGH}<button>Save</button>`, 'max-height:300px;overflow-y:auto'))).toEqual([])
  })

  test('nothing behind a window that is open', async () => {
    expect(await lostOf(`<div style="height:100vh;overflow:hidden">${HIGH}<button>Behind</button></div>${WINDOW('<button>Close</button>')}`)).toEqual([])
  })

  test('a part that scrolls in a strip', async () => {
    expect(await lostOf(WINDOW(`<div aria-label="What is in it" style="height:60px;overflow-y:auto">${HIGH}</div><button>Save</button>`))).toEqual(['squeezed: div "What is in it" in dialog "Add a key", 60'])
  })

  test('bars that take more than half, and not a column beside the page or a panel that scrolls', async () => {
    const bars = '<header aria-label="The bar" style="position:sticky;top:0;height:250px;background:#eee"></header>'
    expect(await lostOf(`${bars}<main style="height:2000px">Words</main>`)).toEqual([expect.stringMatching(/^bars: header "The bar" in main "", 6\d$/)])
    expect(await lostOf('<nav style="position:fixed;inset:0 0 0 0;width:60%;height:100vh"></nav><main style="height:2000px">Words</main>')).toEqual([])
    expect(await lostOf(`<aside style="position:fixed;bottom:0;width:60%;height:300px;overflow-y:auto">${HIGH}</aside><main style="height:2000px">Words</main>`)).toEqual([])
  })

  test('what stays beside a long page and is higher than the window, unless it scrolls by itself', async () => {
    const beside = (style: string) => `<div style="display:flex;align-items:flex-start;height:2000px"><div aria-label="The picture" style="position:sticky;top:10px;${style}">${HIGH}<button>Turn</button></div><main>Words</main></div>`
    expect(await lostOf(beside(''))).toEqual([expect.stringMatching(/^held: div "The picture" in body "", 1\d\d$/)])
    expect(await lostOf(beside('max-height:380px;overflow-y:auto'))).toEqual([])
  })

  test('each page writes down by itself what it loses, once', async () => {
    const file = join(folder, 'log.jsonl')
    await inLowWindow({}, async (page) => {
      await page.goto('data:text/html,<body></body>')
      await page.evaluate((html) => void (document.body.innerHTML = html), WINDOW(`${HIGH}<button>Save</button>`))
      await page.waitForTimeout(4_500)
    }, file)
    expect(existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as LostInLowWindow) : []).toMatchObject([{ kind: 'out', what: 'button "Save"', width: 1280, height: 400 }])
  })
})

test('the height is a number of pixels', () => {
  expect([lowWindow(''), lowWindow('500')]).toEqual([null, 500])
  for (const wrong of ['low', '50', '500.5']) expect(() => lowWindow(wrong)).toThrow('NEXGILE_E2E_LOW_WINDOW')
})
