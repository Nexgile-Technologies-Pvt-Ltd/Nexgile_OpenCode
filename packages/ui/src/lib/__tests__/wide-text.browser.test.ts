/**
 * What the switch NEXGILE_E2E_WIDE_TEXT (../wide-text.ts) finds on a page of its own, in Chromium: each fault once, and nothing where a page does right.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
import { type LostWithWideText, lostWithWideText, withWideText } from '../wide-text'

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
if (typeof browser === 'string') console.warn(`[wide-text.browser.test] skipped: Chromium is not installed (${browser})`)

const STYLE = 'body { font: 16px/1.2 Arial, sans-serif; margin: 20px; width: 700px } * { box-sizing: border-box } button { font: inherit; transition: all 0.3s } div, p { margin: 0 0 12px }'
const WORDS = 'Who may press this button, and when'

describe.skipIf(typeof browser === 'string')('wider spaces', () => {
  const folder = mkdtempSync(join(tmpdir(), 'wide-text-'))
  const log = join(folder, 'found.jsonl')
  let context: BrowserContext | null = null
  afterAll(async () => {
    await context?.close()
    await (browser as Browser).close()
    rmSync(folder, { recursive: true, force: true })
  })
  const found = async (body: string): Promise<LostWithWideText[]> => {
    rmSync(log, { force: true })
    context ??= await withWideText(browser as Browser, log).newContext()
    const page = await context.newPage()
    await page.goto('about:blank')
    await page.setContent(`<!doctype html><style>${STYLE}</style>${body}`)
    await page.waitForTimeout(2_600)
    // asked once, the page says the same, without what ends in "…" on purpose
    const once = await lostWithWideText(page)
    // it looks as it did, and nothing in it moves
    expect(await page.evaluate(() => [getComputedStyle(document.body).letterSpacing, document.getAnimations().length, document.adoptedStyleSheets.length])).toEqual(['normal', 0, 0])
    await page.close()
    const told = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as LostWithWideText) : []
    expect(once).toEqual(told.filter(({ kind }) => kind !== 'short').map(({ kind, what, box, by }) => `${kind}: ${what} in ${box}, by ${by}`))
    return told
  }

  test.each([
    ['a box that is as high as its text was', `<div id="a" style="height: 20px; width: 275px; overflow: hidden">${WORDS}</div>`, 'cut'],
    ['a line that ends in "…"', `<div style="width: 270px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${WORDS}</div>`, 'short'],
    ['a button that is as wide as its text was', `<button style="width: 275px; white-space: nowrap; height: 32px; padding: 4px">${WORDS}</button>`, 'out'],
    ['two texts of which one has a place of its own', `<div style="position: relative; height: 20px"><span>${WORDS}</span><span style="position: absolute; left: 275px; top: 0">Yesterday</span></div>`, 'on'],
    ['a table that is wider than the window', `<div style="white-space: nowrap; width: max-content">${WORDS}: ${WORDS}. ${WORDS}: ${WORDS}</div>`, 'sideways'],
  ])('%s is told once', async (_, body, kind) => {
    expect((await found(body)).map((one) => one.kind)).toEqual([kind as 'cut'])
  })

  test('a bar that decides itself what stands in it is no fault: it is told that the letters are wider after this look', async () => {
    const bar = (mark: string) => `<div style="display: flex; width: 560px">${mark}<button style="flex: none">${WORDS}</button><button style="flex: none">${WORDS}</button></div><button style="position: absolute; left: 585px; top: 20px">Depth</button>`
    expect((await found(bar(''))).map(({ kind }) => kind)).toEqual(['on'])
    expect(await found(bar('<span data-width-of-letters></span>'))).toEqual([])
  }, 20_000)

  test('what grows with its text, what scrolls and what was cut before are no faults', async () => {
    expect(await found(`<button style="min-height: 32px">${WORDS}</button><div style="height: 20px; width: 200px; overflow: auto">${WORDS}</div>
      <div style="width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${WORDS}</div><p>${WORDS}</p><p>${WORDS}</p>
      <div style="height: 60px; width: 200px; overflow: auto"><p>${WORDS}</p><p>${WORDS}</p></div><button>Below what scrolls</button>
      <p style="width: 420px">Somebody reads on in <a href="#a">${WORDS}</a> and in <a href="#b">${WORDS}</a> and in <a href="#c">what is new</a></p>
      <div style="width: 278px; overflow: hidden; white-space: pre-wrap">${WORDS} ${WORDS} ${WORDS}</div>`)).toEqual([])
  })
})
