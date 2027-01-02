/**
 * The text of a document has no box around it in the frame of a page. Where somebody writes, the caret says where the keyboard is; a text that
 * can only be read (the text of a variant, a template, a page that waits for its takeover) has no caret, and showed nothing at all (#2497).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const css = ['editor.css', 'spec-details.css', 'document-frame.css'].map((name) => readFileSync(join(import.meta.dir, '..', name), 'utf8')).join('\n')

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
if (typeof browser === 'string') console.warn(`[focus-of-a-text.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const text = (id: string, editable: boolean) =>
  `<div class="spec-editor"><div id="${id}" class="spec-editor-content" role="textbox" tabindex="0" contenteditable="${editable}"><p>Cart</p></div></div>`

describe.skipIf(typeof browser === 'string')('the line of the focus around the text of a document', () => {
  test('is there when the text can only be read, and the caret says it where somebody writes', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><style>:root { --focus-ring: rgb(0, 145, 133) } ${css}</style>
        <div class="frame-column">${text('written', true)}${text('read', false)}</div>
        <div class="frame-column" data-grouped-editor>${text('grouped-written', true)}${text('grouped-read', false)}</div>
        ${text('alone', false)}`)
      const seen: Record<string, string> = {}
      for (const id of ['written', 'read', 'grouped-written', 'grouped-read', 'alone']) {
        await page.locator(`#${id}`).focus()
        seen[id] = await page.locator(`#${id}`).evaluate((one) => getComputedStyle(one).boxShadow)
      }
      const inside = 'rgb(0, 145, 133) 0px 0px 0px 2px inset'
      expect(seen).toEqual({ written: 'none', read: inside, 'grouped-written': 'none', 'grouped-read': inside, alone: 'rgb(0, 145, 133) 0px 0px 0px 2px' })
    } finally {
      await page.close()
    }
  }, 60_000)
})
