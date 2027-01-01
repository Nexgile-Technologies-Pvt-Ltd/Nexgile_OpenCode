/** What the browser tests of the page of all agents with its folders, tags and owners share (LIB-1, behind `studio.gaps.lib`). */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { StudioRegistryItem, StudioRegistryList, StudioRegistryNote } from '@nexgile/platform-client'
import { expect } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import type { TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

/** A file of an agent. `more`: other values for its fields. */
export const agentFile = (id: string, title: string, more: Record<string, unknown> = {}): TextFile => ({
  path: `agents/${id}.yaml`,
  content: Object.entries({ id, title, role: 'You work here.', instructions: 'Do it.', model: 'main', mode: 'read', tools: [], ...more }).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join(''),
})

export const registryPath = (org: StudioOrg, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `/o/${org.slug}/studio/agents${search && `?${search}`}`
}
export async function openRegistry(page: Page, org: StudioOrg, query: Record<string, string> = {}): Promise<void> {
  await page.goto(registryPath(org, query))
  await isReady(page)
}
export const isReady = (page: Page) => expect(page.locator('[data-studio-registry][data-ready]')).toBeVisible()

export const rows = (page: Page): Locator => page.locator('[data-registry-row]')
export const names = (page: Page): Locator => rows(page).locator('[data-agent-name]')
export const rowOf = (page: Page, name: string): Locator => rows(page).filter({ has: page.getByRole('link', { name, exact: true }) })
export const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)

/** Opens a filter as a person does with the mouse: the one above the list, or a new one from "+ Filter". */
export async function openFilter(page: Page, name: string): Promise<Locator> {
  const filter = page.locator(`[data-registry-filter="${name}"]`)
  if ((await filter.count()) > 0) await filter.locator('[data-filter-open]').click()
  else {
    await page.locator('[data-filter-add]').click()
    await page.locator(`[data-registry-choices] [data-choice="${name}"]`).click()
  }
  await expect(filter.locator('[data-registry-choices]')).toBeVisible()
  return filter
}
/** Chooses values of a filter. */
export async function filterBy(page: Page, name: string, ...choices: string[]): Promise<void> {
  const filter = await openFilter(page, name)
  for (const choice of choices) await filter.locator(`[data-choice="${choice}"]`).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-registry-choices]')).toHaveCount(0)
}

/** The whole list as the service gives it to this person. */
export async function registryOf(request: APIRequestContext, org: StudioOrg, query: Record<string, string> = {}): Promise<StudioRegistryItem[]> {
  const client = platformClient(request)
  const items: StudioRegistryItem[] = []
  for (let after = 0; ;) {
    const said: StudioRegistryList = await client.call('studio.registry.list', { params: { orgId: org.id }, query: { ...query, after } })
    items.push(...said.items)
    if (said.next === null) return items
    after = said.next
  }
}
export const nameOf = (item: StudioRegistryItem): string => (item.kind === 'own' ? (item.agent.title ?? item.agent.id) : item.outside.name)
const refOf = (item: StudioRegistryItem) => (item.kind === 'own' ? { projectId: item.agent.project.id, agent: item.agent.id, revision: item.revision } : { outsideId: item.outside.id, revision: item.revision })

/** Somebody notes something about the agents with these names, without a page. */
export async function note(request: APIRequestContext, org: StudioOrg, named: readonly string[], what: Omit<StudioRegistryNote, 'agents'>): Promise<void> {
  const items = await registryOf(request, org)
  await platformClient(request).call('studio.registry.note', { params: { orgId: org.id }, body: { agents: items.filter((item) => named.includes(nameOf(item))).map(refOf), ...what } })
}
