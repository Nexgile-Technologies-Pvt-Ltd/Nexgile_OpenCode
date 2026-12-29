/** The page of a document, in Chromium, that is asked for the agent before it knows that it has one: a link such as `?panel=agent`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { DocumentFramePage } from './fixtures/document-frame-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/document-frame-entry.tsx'))

describe.skipIf(fixture.isMissing)('the agent of a page that learns late which one it has', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const openTab = async (page: Page) => (await page.locator('[role="tab"][aria-selected="true"]').getAttribute('data-frame-tab')) ?? ''
  const ask = async (page: Page) => {
    await page.locator('[role="tab"]').first().waitFor()
    await page.evaluate(() => (window as unknown as DocumentFramePage).reveal('agent', 'address'))
  }
  /** The agent is known, and the page drew what follows from it. */
  const agentIsKnown = async (page: Page) => {
    await page.evaluate(() => {
      ;(window as unknown as DocumentFramePage).agentIsKnown()
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
  }

  test('opens once it is known, when the address asked for it', async () => {
    await fixture.open(async (page) => {
      expect(await openTab(page)).toBe('comments')
      await ask(page)
      await agentIsKnown(page)
      expect(await openTab(page)).toBe('agent')
    })
  }, 60_000)

  test('stays away from who opened another tab meanwhile, and where nobody asked', async () => {
    await fixture.open(async (page) => {
      await ask(page)
      await page.locator('[data-frame-tab="history"]').click()
      await agentIsKnown(page)
      expect(await openTab(page)).toBe('history')
    })
    await fixture.open(async (page) => {
      await agentIsKnown(page)
      expect(await openTab(page)).toBe('comments')
    })
  }, 60_000)

  test('comes by itself for who chose nothing, and does not take the place of a tab that was opened before it came', async () => {
    const comes = (page: Page) => page.evaluate(() => (window as unknown as DocumentFramePage).agentOpensByItself())
    await fixture.open(async (page) => {
      await page.locator('[role="tab"]').first().waitFor()
      await comes(page)
      await agentIsKnown(page)
      expect(await openTab(page)).toBe('agent')
    })
    for (const isKnownFirst of [true, false]) {
      await fixture.open(async (page) => {
        if (isKnownFirst) await agentIsKnown(page)
        await page.locator('[data-frame-tab="history"]').click()
        await comes(page)
        await agentIsKnown(page)
        expect(await openTab(page)).toBe('history')
      })
    }
  }, 60_000)
})
