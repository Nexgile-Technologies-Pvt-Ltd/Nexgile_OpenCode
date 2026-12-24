/**
 * The frame of every page (index.css, `#root`): the header stays where it is whatever is focused. Text for screen
 * readers (`sr-only`) is placed absolutely, so far down a long page it is part of what `#root` holds, not of what
 * `<main>` scrolls; a frame that only hides its overflow can still be scrolled by `focus()`, and nobody can scroll it
 * back.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

/** The rules of `html`, `body` and `#root` as index.css writes them. */
const FRAME_RULES = [...readFileSync(join(import.meta.dir, '../index.css'), 'utf8').matchAll(/^(?:html(?:, body(?:, #root)?)?|#root) \{[^}]*\}/gm)].map(([rule]) => rule).join('\n')

const PAGE = `<!doctype html><html><head><style>${FRAME_RULES}
  body { margin: 0 }
  #frame { display: flex; flex-direction: column; height: 100% }
  header { height: 56px; flex-shrink: 0 }
  main { min-height: 0; flex: 1; overflow: auto; padding: 24px }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border-width: 0 }
</style></head><body><div id="root"><div id="frame"><header>Nexgile</header><main>
  <div style="height: 1500px"></div><input id="field"><div style="height: 1500px"></div><p class="sr-only">Saved</p>
</main></div></div></body></html>`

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
if (typeof browser === 'string') console.warn(`[page-frame.browser.test] skipped: Chromium is not installed (${browser})`)

describe.skipIf(typeof browser === 'string')('the frame of a page in a browser', () => {
  test('a field far down a long page takes the focus: the text scrolls, the header stays', async () => {
    const page = await (browser as Browser).newPage({ viewport: { width: 1280, height: 800 } })
    try {
      await page.setContent(PAGE)
      expect(await page.evaluate(() => {
        document.getElementById('field')!.focus()
        document.getElementById('field')!.scrollIntoView({ block: 'center' })
        const top = (selector: string) => document.querySelector(selector)!.scrollTop
        return { header: document.querySelector('header')!.getBoundingClientRect().top, root: top('#root'), text: top('main') > 0 }
      })).toEqual({ header: 0, root: 0, text: true })
    } finally {
      await page.close()
      await Promise.race([(browser as Browser).close().catch(() => {}), Bun.sleep(15_000)])
    }
  }, 60_000)
})
