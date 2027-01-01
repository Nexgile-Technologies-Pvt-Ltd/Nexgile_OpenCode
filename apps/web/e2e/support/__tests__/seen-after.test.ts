/** The switch that notes what is different in the window after each press (seen-after.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser, Page } from '@playwright/test'
import { type SeenAfter, withSeenAfter } from '../seen-after.ts'

const LOG = `${process.env.TMPDIR ?? '/tmp'}/seen-after-${process.pid}-${Date.now()}.jsonl`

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
if (typeof browser === 'string') console.warn(`[seen-after.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  await Bun.file(LOG).delete().catch(() => {})
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe('what is seen after a press', () => {
  test('is off as long as nobody asks for it', () => {
    const untouched = { newContext: async () => ({}) } as unknown as Browser
    const { newContext } = untouched
    for (const nothing of [undefined, '']) expect(withSeenAfter(untouched, nothing).newContext).toBe(newContext)
  })

  test.skipIf(typeof browser === 'string')('each press that sent something is a line, and says what a person saw of it', async () => {
    const context = await withSeenAfter(browser as Browser, LOG).newContext({ viewport: { width: 500, height: 400 } })
    const page = await context.newPage()
    await page.route('http://made-up.test/**', (route) =>
      route.request().url().endsWith('/form')
        ? route.fulfill({
          contentType: 'text/html',
          body: `<body style="margin: 0"><p id="above">As it was</p><div style="height: 250px"></div><button>Go</button><p id="below" style="height: 20px"></p><div style="height: 900px"></div><p id="far"></p>
            <script>const go = (method, path, id) => { document.querySelector('button').onclick = () => fetch(path, { method }).finally(() => { if (id) document.getElementById(id).append('It is done') }) }</script>`,
        })
        : route.request().url().endsWith('/away') ? route.abort() : route.fulfill({ status: route.request().url().endsWith('/no') ? 409 : 200, body: '{}' }))
    await page.goto('http://made-up.test/form')
    const written = async (): Promise<string[]> => ((await Bun.file(LOG).exists()) ? (await Bun.file(LOG).text()).trim().split('\n').filter(Boolean) : [])
    /** `lines`: as many are in the log before the next press. Without it the next one comes as soon as this one was answered. */
    const press = async (tab: Page, method: string, path: string, id: string | null, lines?: number): Promise<void> => {
      await tab.evaluate(`go(${JSON.stringify(method)}, ${JSON.stringify(path)}, ${JSON.stringify(id)})`)
      if (lines === undefined) {
        await Promise.all([tab.waitForEvent('requestfinished', (request) => request.url().endsWith(path)), tab.click('button')])
        return
      }
      await tab.click('button')
      while ((await written()).length < lines) await Bun.sleep(50)
    }
    await press(page, 'POST', '/api/seen', 'above', 1)
    await press(page, 'POST', '/api/below', 'below', 2)
    await press(page, 'PUT', '/api/far', 'far', 3)
    await press(page, 'DELETE', '/api/no', 'above', 4)
    await press(page, 'POST', '/api/away', 'above', 5)
    // what only asks, and what goes somewhere else, is no change
    await press(page, 'GET', '/api/asks', 'above')
    await press(page, 'POST', '/other', 'above')
    // the next press comes before anybody could have looked
    await press(page, 'POST', '/api/soon', null)
    await press(page, 'POST', '/api/last', 'above', 7)
    await context.close()
    const lines = (await Bun.file(LOG).text()).trim().split('\n').map((line) => JSON.parse(line) as SeenAfter)
    expect(lines.map(({ what, sent, on }) => [what, sent, on])).toEqual([
      ['seen', ['POST /api/seen'], 'Go'],
      ['below', ['POST /api/below'], 'Go'],
      ['nothing', ['PUT /api/far'], 'Go'],
      ['refused', ['DELETE /api/no'], 'Go'],
      ['refused', ['POST /api/away'], 'Go'],
      ['soon', ['POST /api/soon'], 'Go'],
      ['seen', ['POST /api/last'], 'Go'],
    ])
    expect(lines[1]!.came).toEqual(['It is done'])
  }, 60_000)
})
