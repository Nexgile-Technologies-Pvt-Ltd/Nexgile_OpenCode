/**
 * A project with a past for the tests of the browser (PAS-2): a repository, features, and the phases and finished items as the reading of
 * its history leaves them, without an agent (`apps/platform-api/scripts/seed-past-work.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { PlatformClient, SpecProjectDetail, SpecsRole } from '@nexgile/platform-client'
import type { SeedItem, SeedPastWork } from '../../../../platform-api/src/specs/past-work/seed-form.ts'
import { platformScript, setFlag } from '../../support/admin.ts'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export type { SeedItem }

export interface ProjectWithPast {
  project: SpecProjectDetail
  client: PlatformClient
  params: { orgId: string; projectId: string }
  /** The features' documents, by title. */
  features: Record<string, string>
  /** The addresses of the page and of the work items. */
  page: string
  items: string
}

/** Three phases; one item stands under a wrong feature, two are the same work, and one has only a ticket. */
export const A_SHOP: SeedItem[] = [
  { title: 'Keep the basket on the server', phase: 'Foundation', feature: { name: 'Basket' }, sources: [{ request: 12, title: 'A basket that stays', day: '2023-02-01', url: 'https://github.com/acme/shop/pull/12' }] },
  { title: 'Sum in the basket', phase: 'Foundation', feature: { name: 'Basket' }, sources: [{ title: 'Sum in the basket', day: '2023-02-20' }] },
  { title: 'Place an order in one step', phase: 'Checkout', feature: { name: 'Place an order' }, sources: [{ request: 118, title: 'Order in one step', day: '2023-07-03' }, { title: 'Round the sum', day: '2023-07-05' }] },
  { title: 'Order in a single step', phase: 'Checkout', feature: { name: 'Place an order' }, sources: [{ request: 119, title: 'One step to order', day: '2023-07-09' }] },
  { title: 'Refuse to cancel a paid order', phase: 'Checkout', feature: { name: 'Basket' }, sources: [{ ticket: 'SHP-77', title: 'No cancelling of paid orders', day: '2023-08-14' }] },
  { title: 'Find products by meaning', phase: 'Search', feature: { name: 'Search' }, sources: [{ request: 402, title: 'Search that understands', day: '2025-03-10' }] },
]
export const FEATURES = ['Basket', 'Place an order', 'Cancel an order'] as const

interface Options {
  key?: string
  items?: readonly SeedItem[]
  leftOut?: SeedPastWork['leftOut']
  /** So many made-up items over seven phases instead. */
  many?: number
  members?: ReadonlyArray<[email: string, role: SpecsRole]>
  /** The switch is on for the organisation, unless told otherwise. */
  isOn?: boolean
  /** Its history was read already, unless told otherwise. */
  isRead?: boolean
}

export async function projectWithPast(team: SpecsTeam, github: FakeGithubHelpers, { key = 'SHOP', items = A_SHOP, leftOut = [], many, members = [], isOn = true, isRead = true }: Options = {}): Promise<ProjectWithPast> {
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const client = clientOf(team)
  const app = await github.installApp(team.org, { repositories: ['specs-demo'] })
  const project = await createProject(team, { name: 'Storefront', key, visibility: 'private' })
  for (const [email, role] of members) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: app.repositories[0]!.id } })
  await client.call('specs.drift.updateSettings', { params, body: { checks: 'off' } })
  const features: Record<string, string> = {}
  for (const title of FEATURES) features[title] = (await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } })).id
  if (isRead) await seedPast(team, key, many === undefined ? { items, leftOut } : { many })
  const home = specsPaths.project(team.orgSlug, key)
  return { project, client, params, features, page: `${home}/items/past`, items: `${home}/items` }
}

/** What another reading would add. */
export async function seedPast(team: SpecsTeam, key: string, what: { many: number } | Pick<SeedPastWork, 'items' | 'leftOut'>): Promise<void> {
  const seed = (...args: string[]) => platformScript(['scripts/seed-past-work.ts', '--org', team.orgId, '--project', key, ...args])
  if ('many' in what) return void (await seed('--items', String(what.many)))
  const dir = mkdtempSync(join(tmpdir(), 'past-work-'))
  try {
    writeFileSync(join(dir, 'past.json'), JSON.stringify(what))
    await seed('--file', join(dir, 'past.json'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---- the page ----

export const pastPage = (page: Page) => page.locator('[data-past-work="done"]')
export const phaseOf = (page: Page, name: string) => page.locator('[data-past-phase]').filter({ has: page.locator('h3', { hasText: name }) })
export const rowOf = (page: Page, title: string) => page.locator('[data-past-phase] [data-row]').filter({ hasText: title })
/** What the foot of the page says was done. */
export const said = (page: Page) => page.locator('[data-past-said]')

export async function openPast(page: Page, team: SpecsTeam, past: Pick<ProjectWithPast, 'page'>): Promise<void> {
  await openShown(page, team, past.page, pastPage(page))
  await expect(page.locator('[data-past-heading]')).toBeVisible()
}

export async function unfold(page: Page, name: string): Promise<void> {
  const fold = phaseOf(page, name).locator('[data-past-fold]')
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click()
  await expect(phaseOf(page, name).locator('[data-row]').first()).toBeVisible()
}

/** One entry of the menu of a row. */
export async function fromMenu(page: Page, title: string, action: string): Promise<void> {
  await rowOf(page, title).hover()
  await rowOf(page, title).locator('[data-row-menu]').click()
  await page.locator(`[data-row-action="${action}"]`).click()
}
