/**
 * What the pages of a run with NEXGILE_E2E_WRITES_ON (../writes-on.ts) write down, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { type LostWords, withWritingOn } from '../writes-on'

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
if (typeof browser === 'string') console.warn(`[writes-on.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'writes-on-'))
let files = 0

/** A form with one field. `becomes` is what the page does with the field as soon as the answer to its question after the change is there. */
const lostWith = async (becomes: string, { window: isWindow = false, atOnce = '', first = '', stands = undefined as string | undefined } = {}): Promise<LostWords[]> => {
  const file = join(folder, `${++files}.jsonl`)
  const context = await withWritingOn(browser as Browser, file).newContext()
  // a browser opens its contexts as before for the next test
  delete (browser as Partial<Browser>).newContext
  try {
    const page = await context.newPage()
    await page.route('http://form.test/**', (route) =>
      route.request().url().includes('/api/') ? route.fulfill({ json: { title: 'From the server' } }) : route.fulfill({ contentType: 'text/html', body: `<body><label>Title <input id="title" value="Mine"></label><dialog>Shall it be kept?</dialog><script>
        const title = document.querySelector('#title')
        async function save() {
          ${isWindow ? "document.querySelector('dialog').showModal()" : ''}
          await fetch('/api/form', { method: 'PATCH' })
          document.querySelector('dialog').close()
          ${atOnce}
          const { title: now } = await (await fetch('/api/form')).json()
          ${becomes}
          document.body.dataset.done = ''
        }
      </script></body>` }),
    )
    await page.goto('http://form.test/form')
    await page.evaluate(`{ ${first} }`)
    await page.evaluate('save()')
    await page.waitForSelector('[data-done]')
    await page.waitForTimeout(900)
    // the letter is taken away again
    const now = await page.evaluate(`document.querySelector('input')?.value ?? ''`)
    expect(now).not.toContain('ʘ')
    if (stands !== undefined) expect(now).toBe(stands)
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as LostWords) : []
  } finally {
    await context.close()
  }
}
const LINE = { path: '/form', request: 'PATCH /api/form', field: 'Title' }

describe.skipIf(typeof browser === 'string')('NEXGILE_E2E_WRITES_ON', () => {
  afterAll(async () => {
    await (browser as Browser).close()
    rmSync(folder, { recursive: true })
  })

  test('a field that goes back to what the server says has lost what was written after the change', async () => {
    expect(await lostWith('title.value = now')).toEqual([{ ...LINE, when: 'after', how: 'back', shows: 'From the server' }])
  }, 30_000)

  test('another field in its place is named too, and one that is there no more', async () => {
    expect(await lostWith('title.outerHTML = `<input value="${now}">`')).toEqual([{ ...LINE, when: 'after', how: 'new', shows: 'From the server' }])
    expect(await lostWith('title.parentElement.remove()')).toEqual([{ ...LINE, when: 'after', how: 'gone', shows: null }])
  }, 30_000)

  test('a field that shows for a moment what stood there before the change is named, when nobody wrote into it', async () => {
    // the letter goes into the first one
    const first = "document.body.prepend(Object.assign(document.createElement('textarea'), { ariaLabel: 'Note' }))"
    expect(await lostWith("title.value = 'Mine'", { atOnce: "title.value = 'Old'", first, window: true })).toEqual([{ ...LINE, when: 'after', how: 'before', shows: 'Old' }])
    // and a list, in which nobody writes
    const list = "document.body.append(Object.assign(document.createElement('select'), { ariaLabel: 'How often', innerHTML: '<option>day<option selected>week' }))"
    const choose = (what: string) => `document.querySelector('select').value = '${what}'`
    expect(await lostWith(choose('week'), { atOnce: choose('day'), first: list })).toEqual([{ ...LINE, field: 'How often', when: 'after', how: 'before', shows: 'day' }])
  }, 30_000)

  test('the letter goes alone: a question that was sent does not come back, and it goes from a field that was built anew too', async () => {
    // a chat takes out what it sent, and leaves what was written meanwhile
    expect(await lostWith('', { atOnce: "title.value = title.value.replace('Mine', '')", stands: '' })).toEqual([])
    expect(await lostWith('title.outerHTML = `<input value="${title.value}">`', { stands: 'Mine' })).toEqual([])
  }, 30_000)

  test('a form that keeps the words says nothing, and behind a window nobody writes', async () => {
    expect(await lostWith('')).toEqual([])
    // the whole group of fields is locked, and goes: nobody could write in it
    expect(await lostWith('title.remove()', { first: "const group = Object.assign(document.createElement('fieldset'), { disabled: true }); title.replaceWith(group); group.append(title)" })).toEqual([])
    expect(await lostWith('', { window: true })).toEqual([])
  }, 30_000)

  test('without a file the browser stays as it is', () => {
    const one = { newContext: async () => { throw new Error('not asked') } }
    expect(withWritingOn(one, '').newContext).toBe(one.newContext)
  })
})
