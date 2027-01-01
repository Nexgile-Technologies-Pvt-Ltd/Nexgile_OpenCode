/**
 * Which files the switch of ../keep-files.ts keeps, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
import { placeOf, withKeptFiles } from '../keep-files'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    // a Chromium that runs without a language calls each file with an umlaut `download`
    return await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8' } as Record<string, string> })
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[keep-files.browser.test] skipped: Chromium is not installed (${browser})`)

test('a file lies in the folder of its test, whatever the two are called', () => {
  expect(placeOf('/kept', '"Größe": what / comes, and when?', 3, 'a/b.csv')).toBe(join('/kept', 'Größe-what-comes-and-when', '3', 'a_b.csv'))
  expect(placeOf('/kept', '…', 1, '..\\x')).toBe(join('/kept', 'test', '1', '..\\x'))
})

describe.skipIf(typeof browser === 'string')('the files that a page gives', () => {
  const folder = mkdtempSync(join(tmpdir(), 'keep-files-'))
  afterAll(async () => {
    await (browser as Browser).close()
    rmSync(folder, { recursive: true, force: true })
  })
  const press = async (context: BrowserContext, name: string) => {
    const page = await context.newPage()
    await page.route('**/*', (route) => route.request().url().endsWith('/file')
      ? route.fulfill({ headers: { 'content-type': 'text/csv', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }, body: 'a;b' })
      : route.fulfill({ contentType: 'text/html', body: '<a href="/file">Save</a>' }))
    await page.goto('http://page.test/')
    await Promise.all([page.waitForEvent('download'), page.getByText('Save').click()])
  }

  test('stay after the window has closed, two of one name beside each other, and without the switch nothing does', async () => {
    const { newContext } = browser as Browser
    expect(withKeptFiles(browser as Browser, () => 'a test', '').newContext).toBe(newContext)
    const keeping = withKeptFiles(browser as Browser, () => 'a test', folder)
    const [own, colleague] = [await keeping.newContext(), await keeping.newContext()]
    await press(own, 'Übersicht.csv')
    await press(colleague, 'Übersicht.csv')
    await own.close()
    await colleague.close()
    expect(readdirSync(join(folder, 'a-test')).sort()).toEqual(['1', '2'])
    for (const at of ['1', '2']) expect(readFileSync(join(folder, 'a-test', at, 'Übersicht.csv'), 'utf8')).toBe('a;b')
  })
})
