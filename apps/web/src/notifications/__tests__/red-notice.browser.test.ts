/**
 * A red notice (`notifications/notices.css`): each button in it shows that the keyboard stands on it, in light and in dark. On the red, the colour that the line of
 * the focus has on a page cannot be seen. A button with a long name leaves the words room to be read. And a notice that waits behind three others is passed
 * over by the keyboard.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { compile } from 'tailwindcss'
import { palePartsOf } from '@nexgile/ui/pale-parts'

const SRC = join(import.meta.dir, '../..')
const read = (file: string) => readFileSync(join(SRC, file), 'utf8')
const shared = (file: string) => read(`../../../packages/ui/src/styles/${file}`)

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
if (typeof browser === 'string') console.warn(`[red-notice.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const styles = [
  readFileSync(Bun.resolveSync('sonner/dist/styles.css', SRC), 'utf8'),
  (await compile(`@layer theme, base, components, utilities; ${shared('tokens.css')} ${shared('base.css')}`)).build([]),
  // the web app's own rules for a notice
  ...(read('notifications/notices.css').match(/^\[data-sonner-toast\][^{}]*\{[^}]*\}/gm) ?? []),
].join('\n')

const notice = (theme: string) => `<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles}</style></head><body>
  <ol data-sonner-toaster data-sonner-theme="${theme}" data-x-position="right" data-y-position="bottom" style="--width: 356px; position: static">
    <li data-sonner-toast class="web-request-error" data-styled="true" data-mounted="true" data-visible="true" data-front="true" data-type="error" tabindex="0" style="position: static">
      <button data-close-button aria-label="Dismiss"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      <div data-content><div data-title>Not done: Delete test case</div><div data-description>The server did not answer.</div></div>
      <button data-button data-action="true">Open</button>
    </li>
  </ol></body></html>`

describe.skipIf(typeof browser === 'string')('a red notice', () => {
  test.each(['light', 'dark'])('one sees on which of its buttons the keyboard stands, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(notice(theme))
      await page.keyboard.press('Tab')
      const ground = await page.locator('[data-sonner-toast]').evaluate((one) => getComputedStyle(one).backgroundColor)
      expect(ground, 'the rules of the web app are there').toBe('rgba(225, 8, 34, 0.92)')
      expect(await palePartsOf(page, { stops: 4 })).toEqual([])
    } finally {
      await page.close()
    }
  }, 60_000)
})

/** The same words and button in a notice of this width. */
const withButton = (button: string, width: number, type: string) => notice('light')
  .replace('--width: 356px', `--width: ${width}px; width: ${width}px`)
  .replace('data-type="error"', type)
  .replace('Not done: Delete test case', 'The last change in Dark mode toggle: Requirements was not saved.')
  .replace('The server did not answer.', 'This did not go through. Your text is kept, so you can try again.')
  .replace('>Open</button>', `>${button}</button>`)
const LONG = `Open ${'A basket is kept for thirty days on every phone and computer '.repeat(3).trim()}: Requirements`

describe.skipIf(typeof browser === 'string')('the words of a notice', () => {
  test.each(['Try again', 'Open Dark mode toggle: Requirements', LONG])('have room to be read beside or above "%s"', async (button) => {
    const page = await (browser as Browser).newPage()
    try {
      for (const width of [356, 288]) for (const type of ['data-type="error"', 'data-type="default"']) {
        await page.setContent(withButton(button, width, type))
        const at = await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON() as DOMRect
          return { all: box('[data-sonner-toast]'), words: box('[data-content]'), button: box('[data-action]') }
        })
        expect(at.words.width, `${type} ${width}`).toBeGreaterThanOrEqual(160)
        expect(at.all.height, `${type} ${width}`).toBeLessThan(260)
        expect(at.button.left).toBeGreaterThanOrEqual(at.all.left)
        expect(at.button.right).toBeLessThanOrEqual(at.all.right)
        // on a computer a short one stays beside them
        if (width === 356) expect(at.button.top >= at.words.bottom, type).toBe(button !== 'Try again')
      }
    } finally {
      await page.close()
    }
  }, 60_000)
})

test.skipIf(typeof browser === 'string')('the keyboard does not stop at a notice that waits unseen behind three others', async () => {
  const page = await (browser as Browser).newPage()
  try {
    await page.setContent(`<style>${styles}</style><ol data-sonner-toaster>${['true', 'false'].map((isVisible) => `<li data-sonner-toast data-styled="true" data-mounted="true" data-visible="${isVisible}" tabindex="0"><button>${isVisible}</button></li>`).join('')}</ol><a href="#">after</a>`)
    const reached: string[] = []
    for (let press = 0; press < 3; press++) {
      await page.keyboard.press('Tab')
      reached.push(await page.evaluate(() => document.activeElement!.textContent!))
    }
    expect(reached).toEqual(['true', 'true', 'after'])
  } finally {
    await page.close()
  }
}, 60_000)
