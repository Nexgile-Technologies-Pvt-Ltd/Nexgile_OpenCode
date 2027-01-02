/**
 * What the switch NEXGILE_E2E_CLOSE_TARGETS (../close-targets.ts) finds on a page of its own, in Chromium: each pair once, and nothing where a page does right.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
import { type TooClose, tooCloseTogether, withCloseTargets } from '../close-targets'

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
if (typeof browser === 'string') console.warn(`[close-targets.browser.test] skipped: Chromium is not installed (${browser})`)

const STYLE = `* { box-sizing: border-box } body { font: 12px/18px Arial, sans-serif; margin: 20px; width: 600px } p, ul { margin: 0; padding: 0; list-style: none }
  button { all: unset; display: block; line-height: 18px } .row { display: flex; flex-wrap: wrap; column-gap: 12px } .large { width: 40px; height: 24px }`
const link = (name: string, more = '') => `<a href="#${name}" ${more}>${name}</a>`

describe.skipIf(typeof browser === 'string')('what stands too close together', () => {
  const folder = mkdtempSync(join(tmpdir(), 'close-targets-'))
  const log = join(folder, 'found.jsonl')
  let context: BrowserContext | null = null
  afterAll(async () => {
    await context?.close()
    await (browser as Browser).close()
    rmSync(folder, { recursive: true, force: true })
  })
  const found = async (body: string): Promise<[string, string, number][]> => {
    rmSync(log, { force: true })
    context ??= await withCloseTargets(browser as Browser, log).newContext({ viewport: { width: 800, height: 600 } })
    const page = await context.newPage()
    await page.goto('about:blank')
    await page.setContent(`<!doctype html><style>${STYLE}</style>${body}`)
    await page.waitForTimeout(2_600)
    const once = await tooCloseTogether(page)
    await page.close()
    const told = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as TooClose) : []
    // asked once, the page says the same
    expect(once.length).toBe(told.length)
    const name = (said: string) => /"(.*)"$/.exec(said)![1]!
    return told.map(({ what, beside, apart }) => [name(what), name(beside), apart])
  }

  test('a row of small links that stands in two lines, and a column of them', async () => {
    const row = (gap: number) => `<div class="row" style="width: 120px; row-gap: ${gap}px">${link('Download')}${link('Replace')}${link('Remove it')}</div>`
    expect((await found(row(4))).map(([, , apart]) => apart < 24)).toEqual([true])
    expect(await found(row(8))).toEqual([])
    const column = (gap: number) => `<ul>${['One', 'Two', 'Three'].map((name) => `<li style="margin-bottom: ${gap}px">${link(name)}</li>`).join('')}</ul>`
    expect((await found(column(4))).map(([one, other]) => [one, other].sort().join(' and ')).sort()).toEqual(['One and Two', 'Three and Two'])
    expect(await found(column(6))).toEqual([])
  }, 60_000)

  test('a small button beside a large one, and two signs side by side', async () => {
    expect((await found('<div class="row" style="column-gap: 0"><button style="width: 14px">x</button><button class="large">Send</button></div>')).map(([small]) => small)).toEqual(['x'])
    expect(await found('<div class="row" style="column-gap: 8px"><button style="width: 16px">+</button><button style="width: 16px">-</button></div>')).toEqual([])
    expect((await found('<div class="row" style="column-gap: 4px"><button style="width: 16px">+</button><button style="width: 16px">-</button></div>')).length).toBe(1)
  }, 60_000)

  test('a link in a sentence, a box to tick with its words, what is large enough, off, hidden, under a window or in a document that somebody writes', async () => {
    expect(await found(`<p>Somebody has changed ${link('this page')} since. Look at ${link('the versions')} before you go on with it and with everything that is ${link('written in it')} by now, because the ${link('other page')} is older.</p>`)).toEqual([])
    expect(await found('<div class="row"><label style="display: block; height: 24px"><input type="checkbox"> Also by email</label><label style="display: block; height: 24px"><input type="checkbox"> And in Slack</label></div>')).toEqual([])
    expect(await found('<div class="row" style="column-gap: 0"><button class="large">Yes</button><button class="large">No</button></div>')).toEqual([])
    expect(await found('<button>One</button><button disabled>Two</button><div style="height: 30px"></div><button style="visibility: hidden">Three</button><button>Four</button>')).toEqual([])
    expect(await found('<button>One</button><button>Two</button><div style="position: fixed; inset: 0; background: white">A window over the page</div>')).toEqual([])
    expect(await found(`<div contenteditable="true"><p>${link('One')}</p><p>${link('Two')}</p></div>`)).toEqual([])
  }, 90_000)

  test('a button that holds another place to press, and a list below the edge of the window', async () => {
    expect(await found('<div role="button" class="large" style="width: 200px"><a href="#in" style="display: block">Its name</a></div>')).toEqual([])
    expect((await found(`<div style="height: 900px"></div>${link('One', 'style="display: block"')}${link('Two', 'style="display: block"')}`)).length).toBe(1)
  }, 60_000)
})
