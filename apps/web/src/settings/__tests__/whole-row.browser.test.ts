/**
 * On a phone the words of a choice take the presses of their whole row (components/form-fields.tsx), in Chromium with the real rules of
 * the style sheet: a thumb beside the words chooses, and a press in the middle of the round button is a press on the button. What lies
 * over it there is taken for something in its way by every program that works the page for somebody, our own browser tests included.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compile } from 'tailwindcss'
import { Choice } from '../components/form-fields'

const ROWS = renderToStaticMarkup(createElement(Choice<'all' | 'some'>, {
  legend: 'Which meetings', name: 'which', value: 'all', busy: false, onPick: () => undefined,
  options: [{ value: 'all', label: 'All of them' }, { value: 'some', label: 'With certain words', hint: 'You write the words below.' }],
}))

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
if (typeof browser === 'string') console.warn(`[whole-row.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a choice under a thumb', () => {
  for (const [what, options] of [['a narrow window', { viewport: { width: 320, height: 640 } }], ['a wide screen that is touched', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }]] as const) {
    test(`${what}: the button takes its own press, the end of the row chooses too`, async () => {
      const sheet = (await compile('@theme { --spacing: 0.25rem; --breakpoint-sm: 40rem } @tailwind utilities;')).build([...ROWS.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.replaceAll('&quot;', '"').split(' ')))
      const page = await (browser as Browser).newPage(options)
      try {
        await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${sheet}</style><main>${ROWS}</main>`)
        const some = page.locator('[data-choice="which:some"]')
        await some.check({ timeout: 2_000 })
        expect(await some.isChecked()).toBe(true)
        // the last pixels of the first row, far from its words
        const row = (await page.locator('[data-choice="which:all"]').locator('..').boundingBox())!
        expect(row.height).toBeGreaterThanOrEqual(40)
        await page.mouse.click(row.x + row.width - 4, row.y + row.height - 4)
        expect(await page.locator('[data-choice="which:all"]').isChecked()).toBe(true)
      } finally {
        await page.close()
      }
    }, 60_000)
  }
})

test('wherever words take the presses of their row, the button or the box of the row lies above them', async () => {
  const src = join(import.meta.dir, '../..')
  const rows: string[] = []
  for (const file of new Bun.Glob('**/*.tsx').scanSync(src)) {
    const text = await Bun.file(join(src, file)).text()
    for (const label of text.matchAll(/<label [^>]*after:inset-0/g)) {
      const box = text.slice(0, label.index).split('<input').at(-1)!
      // `isolate` on the row: above the words, and not above the foot of a window that the row scrolls under
      const row = text.slice(0, label.index).split('<div').at(-1)!
      rows.push(`${file.replaceAll('\\', '/')}: ${box.includes('relative z-1 ') && row.includes('relative isolate') ? 'above' : 'below'}`)
    }
  }
  expect(rows.sort()).toEqual(['cloud/chat-programs/RoomDialog.tsx: above', 'settings/components/form-fields.tsx: above'])
})
