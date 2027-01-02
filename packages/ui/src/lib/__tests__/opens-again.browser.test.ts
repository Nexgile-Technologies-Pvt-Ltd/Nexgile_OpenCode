/**
 * What the pages of a run with NEXGILE_E2E_OPENS_AGAIN (../opens-again.ts) write down, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { type OldValue, withOpeningAgain } from '../opens-again'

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
if (typeof browser === 'string') console.warn(`[opens-again.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'opens-again-'))
let files = 0

/** Somebody writes another name in the window of a page and saves it. `saved`: what the page does when it is done, and `waits` whether the window waits for what the page asks then. */
const oldWith = async ({ saved = '', waits = false, kind = 'dialog' }: { saved?: string; waits?: boolean; kind?: 'dialog' | 'div' } = {}): Promise<{ old: OldValue[]; isOpen: boolean; opensThen: boolean }> => {
  const file = join(folder, `${++files}.jsonl`)
  const context = await withOpeningAgain(browser as Browser, file).newContext()
  // a browser opens its contexts as before for the next test
  delete (browser as Partial<Browser>).newContext
  try {
    const page = await context.newPage()
    let name = 'Old name'
    await page.route('http://form.test/**', async (route) => {
      if (route.request().method() === 'PATCH') ({ name } = route.request().postDataJSON() as { name: string })
      return route.request().url().includes('/api/') ? route.fulfill({ json: { name } }) : route.fulfill({ contentType: 'text/html', body: `<body><button id="change">Change</button><script>
        let known = 'Old name'
        let asks = null
        const button = document.querySelector('#change')
        const ask = async () => { known = (await (await fetch('/api/thing')).json()).name }
        // the page keeps for itself whether its window is open, as the web app does
        let isOpen = false
        button.onclick = async () => {
          if (isOpen) return
          isOpen = true
          if (${String(waits)}) await asks
          const place = document.createElement('${kind}')
          place.setAttribute('role', 'dialog')
          place.innerHTML = '<label>Name <input id="name"></label><label>Note <input></label><label><input type="checkbox">Sure</label><button id="save">Save</button>'
          place.querySelector('#name').value = known
          document.body.append(place)
          const close = () => { isOpen = false; place.remove(); button.focus() }
          place.addEventListener('cancel', (event) => { event.preventDefault(); close() })
          place.onkeydown = ({ key }) => { if (key === 'Escape') close() }
          if (place.showModal) place.showModal()
          place.querySelector('#name').focus()
          place.querySelector('#save').onclick = async () => {
            const wanted = place.querySelector('#name').value
            await fetch('/api/thing', { method: 'PATCH', body: JSON.stringify({ name: wanted }) })
            ${saved}
            asks = ask()
            close()
          }
        }
      </script></body>` })
    })
    await page.goto('http://form.test/thing')
    await page.locator('#change').focus()
    await page.keyboard.press('Enter')
    await page.getByLabel('Name').fill('New name')
    await page.getByLabel('Note').fill('Because')
    await page.locator('#save').click()
    await page.waitForTimeout(2_200)
    const isOpen = (await page.getByRole('dialog').count()) > 0
    await page.locator('#change').click()
    const opensThen = await page.getByRole('dialog').waitFor({ timeout: 2_000 }).then(() => true, () => false)
    return { old: existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as OldValue) : [], isOpen, opensThen }
  } finally {
    await context.close()
  }
}
const LINE = { path: '/thing', request: 'PATCH /api/thing', button: 'Change', field: 'Name', saved: 'New name', shows: 'Old name' }

describe.skipIf(typeof browser === 'string')('NEXGILE_E2E_OPENS_AGAIN', () => {
  afterAll(async () => {
    await (browser as Browser).close()
    rmSync(folder, { recursive: true })
  })

  test('a window that shows what stood there before the change is named, and is closed again as with Escape, so that it can be opened later', async () => {
    for (const kind of ['dialog', 'div'] as const) expect([kind, await oldWith({ kind })]).toEqual([kind, { old: [LINE], isOpen: false, opensThen: true }])
  }, 30_000)

  test('a page that keeps the answer to the change, and one whose next window waits for what holds, say nothing', async () => {
    expect(await oldWith({ saved: 'known = wanted' })).toEqual({ old: [], isOpen: false, opensThen: true })
    expect(await oldWith({ waits: true })).toEqual({ old: [], isOpen: false, opensThen: true })
  }, 30_000)

  test('without a file the browser stays as it is', () => {
    const one = { newContext: async () => { throw new Error('not asked') } }
    expect(withOpeningAgain(one, '').newContext).toBe(one.newContext)
  })
})
