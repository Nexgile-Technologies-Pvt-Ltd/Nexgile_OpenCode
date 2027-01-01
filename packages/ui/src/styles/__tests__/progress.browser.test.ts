/**
 * The bar of how far something is (`progress` in base.css and forced-colors.css), painted by Chromium in the colours of the app: the
 * base rule for the border of every element takes the look of the system away, and what is left without a rule is green on grey.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions } from '@playwright/test'

const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8')
const PAGE = `<!doctype html><html><head><style>@layer theme, base, components, utilities; @layer base { *, ::before, ::after { border: 0 solid } } ${read('tokens.css')} ${read('base.css')}</style>
  <style>${read('forced-colors.css')} :root { --accent-solid: #0000ff; --border: #ff0000 } progress { display: block; width: 100px; height: 10px; margin-bottom: 10px }</style></head>
  <body><progress id="some" max="10" value="4"></progress><progress id="open"></progress></body></html>`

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
if (typeof browser === 'string') console.warn(`[progress.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** The colours in the middle of a bar at so many hundredths of its width. */
async function colours(id: string, at: number[], options: BrowserContextOptions = {}): Promise<string[]> {
  const context = await (browser as Browser).newContext({ viewport: { width: 200, height: 100 }, ...options })
  try {
    const page = await context.newPage()
    await page.setContent(PAGE)
    const picture = (await page.locator(`#${id}`).screenshot()).toString('base64')
    return await page.evaluate(async ({ picture, at }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${picture}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
      canvas.drawImage(image, 0, 0)
      return at.map((x) => [...canvas.getImageData((x * image.width) / 100, image.height / 2, 1, 1).data.slice(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join(''))
    }, { picture, at })
  } finally {
    await context.close()
  }
}

describe.skipIf(typeof browser === 'string')('a bar of how far something is', () => {
  test('is the accent on the colour of a line, and not the green and grey of the browser', async () => {
    expect(await colours('some', [20, 60])).toEqual(['0000ff', 'ff0000'])
  })

  test('without a value a part of it is filled, which stands in the middle for whoever wants less motion', async () => {
    expect(await colours('open', [10, 50, 90], { reducedMotion: 'reduce' })).toEqual(['ff0000', '0000ff', 'ff0000'])
  })

  test('in forced colours it has the colours of the person', async () => {
    const [done, left] = await colours('some', [20, 60], { forcedColors: 'active' })
    expect(left).toBe('ffffff')
    expect([done]).not.toContain('ffffff')
  })
})
