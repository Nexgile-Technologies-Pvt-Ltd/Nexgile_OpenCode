/**
 * What a browser may remember of a field (field-history.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const CODE = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', 'field-history.ts'), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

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
if (typeof browser === 'string') console.warn(`[field-history.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

test.skipIf(typeof browser === 'string')('a field about which nobody has decided is not remembered from its first letter on, and one that wants to be filled stays as it is', async () => {
  const tab = await (browser as Browser).newPage()
  await tab.setContent(`<!doctype html><input id="first" autofocus><input id="search" type="search" name="search"><input id="mail" type="email" autocomplete="email"><input id="key" type="password" autocomplete="new-password">
    <textarea id="long"></textarea><select id="choice"><option>1</option></select><div id="other"></div><script>
    document.querySelector('#other').attachShadow({ mode: 'open' }).innerHTML = '<input id="inside">'
    document.querySelector('#first').focus()
    ${CODE}
    window.over = installFieldHistory()
    // what the field says when the first letter arrives
    window.heard = {}
    addEventListener('beforeinput', (event) => { const [one] = event.composedPath(); window.heard[one.id] ??= one.getAttribute('autocomplete') }, true)</script>`)
  for (const id of ['first', 'search', 'mail', 'key', 'long', 'inside']) {
    await tab.locator(`#${id}`).click()
    await tab.keyboard.type('Mia')
  }
  await tab.locator('#choice').focus()
  expect(await tab.evaluate(() => (window as unknown as { heard: object }).heard)).toEqual({ first: 'off', search: 'off', mail: 'email', key: 'new-password', long: null, inside: 'off' })
  // one that comes later has it too, and none after the end
  await tab.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<input id="later"><input id="after">')
    document.querySelector<HTMLInputElement>('#later')!.focus()
    ;(window as unknown as { over(): void }).over()
    document.querySelector<HTMLInputElement>('#after')!.focus()
  })
  expect(await tab.locator('#later').getAttribute('autocomplete')).toBe('off')
  expect(await tab.locator('#after').getAttribute('autocomplete')).toBeNull()
  await tab.close()
})
