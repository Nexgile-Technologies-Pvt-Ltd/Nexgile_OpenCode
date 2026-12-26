/**
 * Studio on the local stack (STU-1): its switch is off by default, so a test opens it for its own organisation only and
 * closes it again. Both wait until the platform answers with the new value, so a page that loads afterwards has it.
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { setFlag } from '../../support/admin.ts'
import { platformClient } from '../../support/platform.ts'

export interface StudioOrg {
  id: string
  slug: string
}

/** Studio's addresses, as in apps/web/src/studio/paths.ts. */
export const studioPaths = { home: (slug: string) => `/o/${slug}/studio` }

/** Waits until `studio.enabled` reads `on` for the organisation, asked by a member (`request`). */
async function reads(request: APIRequestContext, org: StudioOrg, on: boolean): Promise<void> {
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['studio.enabled'], { timeout: 30_000 }).toBe(on)
}

export async function openStudio(request: APIRequestContext, org: StudioOrg): Promise<void> {
  await setFlag('studio.enabled', '--allow-org', org.slug)
  await reads(request, org, true)
}

export async function closeStudio(request: APIRequestContext, org: StudioOrg): Promise<void> {
  await setFlag('studio.enabled', '--remove-allow-org', org.slug)
  await reads(request, org, false)
}

/**
 * Turns Studio off when a test is over. The page goes first: an open page asks for its project again every few seconds,
 * and a 403 in this moment would fail a test that had passed.
 */
export async function leaveStudio(page: Page, org: StudioOrg): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  await closeStudio(page.request, org)
}

/** The header's link of a product. */
export const productLink = (page: Page, area: 'agents' | 'specs' | 'studio') => page.locator(`header [data-product-nav] [data-product-link="${area}"]`)

/** No part of the page is wider than the window. */
export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, [data-shell-frame] > header')].map(e => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client + 1)
}

/**
 * Closes the messages that come while a test runs. One about another test of the same person covers the buttons of a phone, and it stays while
 * the mouse is over it. Without a press of the mouse, because after that a page rightly leaves the focus alone.
 */
export async function closeMessages(page: Page): Promise<void> {
  // The next one can be there before this one is gone
  await page.addLocatorHandler(page.locator('[data-sonner-toast]').first(), (message) => message.locator('[data-close-button]').dispatchEvent('click'), { noWaitAfter: true })
}
