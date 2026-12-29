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
 * A group of new parts of Studio (plan #1959, `studio.gaps.<group>`), off by default like Studio. Close what a test opened. With `lib`, no short tour
 * comes to whoever asks: its card would lie on a page that the test is not about. A test of the tours (tours.e2e.ts) wants them.
 */
export async function setGaps(request: APIRequestContext, org: StudioOrg, group: 'org' | 'lib' | 'kbs' | 'qua' | 'fil' | 'flw' | 'sbx' | 'opn' | 'dat' | 'mem' | 'saf' | 'cht' | 'hst' | 'obs' | 'cnx' | 'mdl', on: boolean, { tours = false } = {}): Promise<void> {
  const key = `studio.gaps.${group}` as const
  await setFlag(key, on ? '--allow-org' : '--remove-allow-org', org.slug)
  const client = platformClient(request)
  await expect.poll(async () => (await client.call('flags.org', { params: { orgId: org.id } })).flags[key], { timeout: 30_000 }).toBe(on)
  if (group === 'lib' && on && !tours) await client.call('studio.tours.keep', { params: { orgId: org.id, tour: 'first_project' }, body: { step: null, address: null, quiet: true } })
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
export const productLink = (page: Page, area: 'home' | 'agents' | 'specs' | 'studio') => page.locator(`header [data-product-nav] [data-product-link="${area}"]`)

/** No part of the page is wider than the window. */
export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, [data-shell-frame] > header')].map(e => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client + 1)
}
