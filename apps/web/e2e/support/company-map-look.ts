/** "Look at these" of a match (ONE-4, docs/agents/matching.md): the pair on the page, and what a person says about it. */
import { expect, type Page } from '@playwright/test'
import { MATCH } from './company-map-match.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { steady } from './waits.ts'

export const pathOf = (org: TestOrg, query = '') => `/o/${org.slug}/map/entries?entry=match/${MATCH.id}${query}`
export const card = (page: Page) => page.locator('[data-match-look]')
export const beside = (page: Page) => page.locator('[data-match-beside]')
/** The two keys of the pair on the page. */
export const keysOn = async (page: Page): Promise<[string, string]> => (await beside(page).getAttribute('data-match-beside', { timeout: 30_000 }))!.split(' ') as [string, string]
export const numberOf = async (page: Page, name: string): Promise<number> => Number((await page.locator(`[data-match-number="${name}"] dd`).textContent())!.replace(/\D/g, ''))
export const matchOf = (page: Page, org: TestOrg) => platformClient(page.request).call('companyMap.match.get', { params: { orgId: org.id, entryId: MATCH.id } })
export const answersOf = (page: Page, org: TestOrg) => platformClient(page.request).call('companyMap.match.answers', { params: { orgId: org.id, entryId: MATCH.id }, query: {} })
export const isStored = (page: Page, org: TestOrg, count: number) => expect.poll(async () => (await matchOf(page, org)).answers?.said ?? 0, { timeout: 20_000 }).toBe(count)

export async function openLook(page: Page, org: TestOrg): Promise<void> {
  await page.goto(pathOf(org))
  await page.locator('[data-match-look-at]').click()
  await expect(beside(page)).toBeVisible({ timeout: 30_000 })
}
/** A pair that has just come is not decided by the second press of a double one. */
export const isReadable = (page: Page) => steady(() => keysOn(page), 260, { what: 'the pair' })
export async function say(page: Page, key: string): Promise<void> {
  const before = await isReadable(page)
  await page.keyboard.press(key)
  await expect(page.locator(`[data-match-beside="${before.join(' ')}"]`)).toHaveCount(0)
}
