/** What a page keeps of itself when it is left (given-back.ts), on a made-up page in Chromium. */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { keepsSomething, keptByAVisit, watchKept } from '../given-back.ts'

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
if (typeof browser === 'string') console.warn(`[given-back.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** A list of 40 rows that is shown and taken away again, and what each of these leaves behind. */
const LEAVES: Record<string, string> = {
  'nothing': '',
  'the first one only, as a cache of one': 'window.last = list',
  'its rows': '(window.all ??= []).push(list)',
  'a listener on the window': 'addEventListener("resize", () => list.id)',
  'a timer': 'setInterval(() => {}, 60_000)',
  'a stream': 'new EventSource("/nobody")',
}

describe.skipIf(typeof browser === 'string')('a page that is opened and left again and again', () => {
  const kept = async (what: string) => {
    const context = await (browser as Browser).newContext()
    try {
      await watchKept(context)
      // an answer that never ends is a stream that stays open
      await context.route('**/*', (route) => (route.request().url().endsWith('/nobody') ? new Promise(() => {}) : route.fulfill({ contentType: 'text/html', body: '<main></main>' })))
      const page = await context.newPage()
      await page.goto('http://made-up.test/')
      const open = () => page.evaluate((leaves) => {
        const list = document.createElement('ul')
        for (let i = 0; i < 40; i++) list.append(Object.assign(document.createElement('li'), { textContent: String(i) }))
        document.querySelector('main')!.append(list)
        new Function('list', leaves)(list)
      }, LEAVES[what]!)
      return await keptByAVisit(page, open, () => page.evaluate(() => document.querySelector('main')!.replaceChildren()))
    } finally {
      await context.close()
    }
  }

  test('gives everything back, or has one thing more in a cache', async () => {
    for (const what of ['nothing', 'the first one only, as a cache of one']) {
      const all = await kept(what)
      expect([what, { ...all, megabytes: 0 }, keepsSomething(all)]).toEqual([what, { nodes: 0, listeners: 0, timers: 0, connections: 0, megabytes: 0 }, false])
    }
  }, 60_000)

  test('keeps what nobody takes away', async () => {
    const found = []
    for (const what of ['its rows', 'a listener on the window', 'a timer', 'a stream']) {
      const all = await kept(what)
      found.push([what, all.nodes >= 80, all.listeners, all.timers, all.connections, keepsSomething(all)])
    }
    expect(found).toEqual([
      ['its rows', true, 0, 0, 0, true],
      // it holds the rows too
      ['a listener on the window', true, 1, 0, 0, true],
      ['a timer', false, 0, 1, 0, true],
      ['a stream', false, 0, 0, 1, true],
    ])
  }, 60_000)
})
