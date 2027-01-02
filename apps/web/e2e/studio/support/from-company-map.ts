/**
 * A company map and a project that takes from it and gives to it (CMP-5, docs/agents/from-company-map.md), on the local stack: a made-up ERP with invoices and customers, of which the map says what
 * counts, and the project "Sales desk", which connects the same ERP.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { stringify } from 'yaml'
import type { StudioMapTake, StudioProject, StudioProjectCompanyMap, StudioSaved, StudioSharedKey, StudioTakeEffect } from '@nexgile/platform-client'
import { readEntry } from '../../support/company-map.ts'
import { approved, connectErp, CUSTOMER, type Erp, INVOICE, numberOf } from '../../support/company-map-changes.ts'
import { expect, signedInRequestContext, type TestOrg } from '../../support/fixtures.ts'
import { platformClient } from '../../support/platform.ts'
import { en } from '../../support/session-checks.ts'
import { example, makeProject, type TextFile } from './projects.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`studio.companyMap.${key}`, values)
export const ADMIN = 'admin@acme.test', EDITOR = 'editor@acme.test', VIEWER = 'viewer@acme.test'

export const TURNOVER = { ...numberOf('turnover', 'Turnover', 'invoice', 'sum(amount)', { unit: 'EUR', day: 'day', also: ['revenue'] }), description: 'What we have billed in a time.' }
/** What counts in the map: two tables and a number over one of them. */
export async function withMap(page: Page, org: TestOrg, by = ADMIN): Promise<Erp> {
  const erp = await connectErp(page, org)
  await approved(page, org, [['object', INVOICE], ['object', CUSTOMER], ['number', TURNOVER]], by)
  return erp
}
/** Somebody changes what counts, and somebody else approves it: from now on every copy is behind. */
export async function changeInMap(page: Page, org: TestOrg, key: string, change: Record<string, unknown>, by = ADMIN): Promise<void> {
  const [kind, entryId] = key.split('/') as [StudioSharedKey['kind'], string]
  const params = { orgId: org.id, kind, entryId }
  const before = await readEntry(page, org, key)
  await platformClient(page.request).call('companyMap.change', { params, body: { revision: before.revision, content: { ...before.content, ...change }, note: '' } as never })
  const { digest: seen, revision } = await readEntry(page, org, key)
  await as(by, (request) => platformClient(request).call('companyMap.decide', { params, body: { decision: 'approve', seen, revision } }))
}
export async function as<T>(email: string, run: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(email)
  try { return await run(request) } finally { await request.dispose() }
}

const CONNECTIONS = { path: 'connections.yaml', content: stringify({ connections: { erp: { kind: 'sql', title: 'ERP', access: 'person' } } }) }
/** The project, which connects the ERP and has nothing about it yet. */
export const salesDesk = (request: APIRequestContext, org: TestOrg, more: readonly TextFile[] = [], title = 'Sales desk'): Promise<StudioProject> =>
  makeProject(request, org, title, [...example('smallest'), ...(more.some(({ path }) => path === CONNECTIONS.path) ? [] : [CONNECTIONS]), ...more])

/** An entry that only the project has. */
export const DISCOUNT: TextFile = {
  path: 'ontology/numbers/discount.yaml',
  content: stringify({
    id: 'discount', title: 'Discount', description: 'What we take off a bill.', object: 'invoice', formula: 'sum(amount) * 0.02', unit: 'EUR', day: 'day', state: 'draft',
    source: { kind: 'person', ref: 'someone' }, owner: 'role:finance-lead', valid: { from: '2026-12-01', until: null },
  }),
}
/** Two tests that ask for the turnover over rows of their own. */
const asks = (id: string, title: string, says: string): TextFile => ({
  path: `tests/${id}.yaml`,
  content: stringify({
    id, title, agent: 'reader', person: { account: 'mia', roles: ['role:employee'] },
    start: { erp: { invoice: [{ number: 1, customer: 'C1', amount: '100.00', day: '2026-12-02' }, { number: 2, customer: 'C2', amount: '-40.00', day: '2026-12-03' }] } },
    input: {}, talk: [says], expect: { state: 'done', judge: ['Does the answer say what the turnover is?'] },
  }),
})
export const TESTS = [asks('turnover-of-december', 'Turnover of December', 'What was the turnover in December 2026?'), asks('revenue-by-customer', 'Revenue by customer', 'How high was the revenue of each customer?')]

const paramsOf = (org: TestOrg, project: Pick<StudioProject, 'id'>) => ({ orgId: org.id, projectId: project.id })
export const keyOf = (name: string): StudioSharedKey => { const [kind, id] = name.split('/'); return { kind, id } as StudioSharedKey }
export const ofProject = (request: APIRequestContext, org: TestOrg, project: Pick<StudioProject, 'id'>): Promise<StudioProjectCompanyMap> =>
  platformClient(request).call('studio.companyMap.ofProject', { params: paramsOf(org, project) })
/** As the page does it: looks, then takes what it saw. Without names: what is newer. */
export async function take(request: APIRequestContext, org: TestOrg, project: Pick<StudioProject, 'id'>, names: readonly string[], more: Partial<StudioMapTake> = {}): Promise<StudioSaved> {
  const client = platformClient(request)
  const { connections, decisions, rowsFor, ...how } = more
  const said = { ...(connections && { connections }), ...(decisions && { decisions }), ...(rowsFor !== undefined && { rowsFor }) }
  const seen: StudioTakeEffect = await client.call('studio.companyMap.effect', { params: paramsOf(org, project), body: { entries: names.map(keyOf), ...said } })
  return client.call('studio.companyMap.take', { params: paramsOf(org, project), body: { entries: seen.entries.map(({ kind, id, at, inPart }) => ({ kind, id, at, ...(inPart && { inPart }) })), base: seen.projectVersion, ...said, ...how } })
}
/** Saves files over the newest version. */
export async function save(request: APIRequestContext, org: TestOrg, project: Pick<StudioProject, 'id'>, files: readonly TextFile[]): Promise<number> {
  const client = platformClient(request)
  const { version: base } = await client.call('studio.projects.get', { params: paramsOf(org, project) })
  const { version } = await client.call('studio.versions.save', { params: paramsOf(org, project), body: { base, files: [...files], deleted: [] } } as never) as StudioSaved
  return version.version
}

// ── the pages ──
export const line = (page: Page): Locator => page.locator('[data-company-map]')
export const said = (page: Page): Locator => page.locator('[data-map-said]')
export const dialog = (page: Page, name: 'take-from-map' | 'choose-from-map' | 'choose-for-map' | 'give-to-map'): Locator => page.locator(`[data-settings-dialog="${name}"]`)
/** The look at what would change is there, and the press works. */
export const looked = (page: Page): Promise<void> => expect(dialog(page, 'take-from-map').locator('[data-map-effect][data-ready]')).toBeVisible({ timeout: 30_000 })
