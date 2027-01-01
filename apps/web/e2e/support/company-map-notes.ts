/**
 * Notes on a database and terms of Specs beside the company map (CMP-6, docs/cloud/company-map-notes.md) on the local stack: people write them as they do without a map, and the program of the
 * platform that reads them once a minute puts them into the map.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Locator, type Page } from '@playwright/test'
import type { CompanyNote, CompanyNoteState, DataNote, SpecTerm } from '@nexgile/platform-client'
import { setCompanyMap } from './company-map-ask.ts'
import { readEntry } from './company-map.ts'
import { bodyOf, change, connect, openShop, setDatabases, type Shop } from './databases.ts'
import { signedInRequestContext, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.notes.${key}`, values)
export const notesPath = (org: Pick<TestOrg, 'slug'>, query = ''): string => `/o/${org.slug}/map/notes${query && `?${query}`}`
export const termsPath = (org: Pick<TestOrg, 'slug'>, key = 'SHOP'): string => `/o/${org.slug}/specs/${key}/settings/terms`
export const noteRow = (page: Page, about: string): Locator => page.locator('[data-note]').filter({ hasText: about })

export interface Written { shop: Shop; connectionId: string; projectId: string }
/** The switches are on, a made-up shop is connected as "sales", and there is a project of Specs that everybody may read, where `editors` write. */
export async function withPlaces(page: Page, org: TestOrg, editors: readonly string[] = []): Promise<Written> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shop = await openShop(`notes_${randomUUID().slice(0, 8)}`)
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop, { name: 'sales', about: 'Made up.' }))
  await change(page.request, org, connectionId, { seen: { schemas: ['sales'], tables: [] } })
  const { id: projectId } = await platformClient(page.request).call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Shop', key: 'SHOP', visibility: 'organisation' } })
  for (const userId of editors) await platformClient(page.request).call('specs.members.put', { params: { orgId: org.id, projectId, userId }, body: { role: 'editor' } })
  return { shop, connectionId, projectId }
}
async function asSomebody<T>(email: string, use: (client: ReturnType<typeof platformClient>) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(email)
  try {
    return await use(platformClient(request))
  } finally {
    await request.dispose()
  }
}
export const writeNote = (org: TestOrg, { connectionId }: Pick<Written, 'connectionId'>, by: string, about: { term: string } | { schema: string; table: string }, note: string): Promise<DataNote> =>
  asSomebody(by, async (client) => (await client.call('data.addNote', { params: { orgId: org.id, connectionId }, body: { about, note } })).note)
export const writeTerm = (org: TestOrg, { projectId }: Pick<Written, 'projectId'>, by: string, term: string, meaning: string): Promise<SpecTerm> =>
  asSomebody(by, (client) => client.call('specs.terms.create', { params: { orgId: org.id, projectId }, body: { term, meaning } }))

export const notesOf = async (page: Page, org: TestOrg, query: { entry?: string; state?: CompanyNoteState } = {}): Promise<CompanyNote[]> => (await platformClient(page.request).call('companyMapNotes.list', { params: { orgId: org.id }, query: { limit: 100, ...query } })).items
/** Waits until the program has read it, which it does once a minute. */
export async function becomes(page: Page, org: TestOrg, of: string, state: CompanyNoteState): Promise<CompanyNote> {
  await expect.poll(async () => (await notesOf(page, org)).find((one) => one.of === of)?.state, { timeout: 150_000, intervals: [1_000] }).toBe(state)
  return (await notesOf(page, org)).find((one) => one.of === of)!
}
/** Somebody else than the one who wrote it says yes. */
export async function approveEntry(page: Page, org: TestOrg, key: string): Promise<void> {
  const { digest: seen, revision, kind, id: entryId } = await readEntry(page, org, key)
  await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind, entryId }, body: { decision: 'approve', seen, revision } })
}
