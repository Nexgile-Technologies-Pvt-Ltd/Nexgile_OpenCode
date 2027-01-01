/**
 * In Chromium: a page whose code did not come is loaded again by itself, but not while a link leads the person to another page. Firefox and Safari break off
 * what a page still loads in that moment; here the fixture does it, 100 ms after the press.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/leaving-entry.tsx'))

describe.skipIf(fixture.isMissing)('a page whose code did not come', () => {
  let slow: ReturnType<typeof Bun.serve>
  beforeAll(async () => {
    slow = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch() {
        await Bun.sleep(4_000)
        return new Response('<title>There</title><h1>The other system</h1>', { headers: { 'content-type': 'text/html' } })
      },
    })
    await fixture.start()
  }, 60_000)
  afterAll(async () => {
    slow.stop(true)
    await fixture.stop()
  }, 30_000)

  /** The pages that the browser was sent to since `work` began. */
  async function pagesOf(work: (page: Page) => Promise<void>): Promise<string[]> {
    const begun: string[] = []
    await fixture.open(async (page) => {
      await page.goto(`${new URL(page.url()).origin}/?there=${encodeURIComponent(slow.url.href)}`)
      await page.getByRole('link').waitFor()
      page.on('request', (request) => { if (request.isNavigationRequest()) begun.push(new URL(request.url()).origin === slow.url.origin ? 'there' : 'loaded again') })
      await work(page)
    })
    return begun
  }

  test('whoever follows a link gets there', async () => {
    expect(await pagesOf(async (page) => {
      await page.getByRole('link').click({ noWaitAfter: true })
      await page.getByRole('heading', { name: 'The other system' }).waitFor({ timeout: 15_000 })
    })).toEqual(['there'])
  }, 60_000)

  test('whoever stays gets the page again, also with the key that stops a browser', async () => {
    expect(await pagesOf(async (page) => {
      await page.getByRole('button', { name: 'Lose the page' }).click()
      await page.waitForEvent('load')
    })).toEqual(['loaded again'])
    expect(await pagesOf(async (page) => {
      await page.getByRole('link').click({ noWaitAfter: true })
      await Bun.sleep(1_000)
      await page.keyboard.press('Escape')
      await page.waitForEvent('load')
    })).toEqual(['there', 'loaded again'])
  }, 60_000)
})
