/**
 * Two lists without a common number (ONE-3, docs/agents/matching.md) on the local stack: made-up clients and customers in two sources, and the two objects of the company map that say what
 * stands in them. The match itself is written by the test, in the browser.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { isPlatformApiError } from '@nexgile/platform-client'
import { makeLists, type MadeLists } from '../../../../packages/data-across/bench/match/lists.ts'
import { setCompanyMap } from './company-map-ask.ts'
import { bodyOf, change, connect, inShop, openShop, setDatabases, type Shop } from './databases.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

export const COLUMNS = ['name', 'street', 'postal_code', 'town', 'country', 'phone', 'mail'] as const
const LISTS = { seed: 2443, left: 120, right: 110, both: 90, people: 0 }

const text = (value: unknown): string => (value === null || value === undefined ? 'null' : `'${String(value).replaceAll("'", "''")}'`)
const tableOf = (table: string, rows: MadeLists['left']): string => `
  create schema if not exists lists;
  create table lists.${table} (no text primary key, ${COLUMNS.map((column) => `${column} text`).join(', ')}, changed_at timestamptz not null default now());
  insert into lists.${table} (no, ${COLUMNS.join(', ')}) values ${rows.map((row) => `(${row.slice(0, COLUMNS.length + 1).map(text).join(', ')})`).join(', ')};
  grant usage on schema lists to public; grant select on lists.${table} to public;`

export interface Lists { shop: Shop; lists: MadeLists; sources: { support: string; crm: string } }

/** Both switches are on, and Support and the CRM are connected. Each of them shows its own list only. */
export async function connectLists(page: Page, org: TestOrg): Promise<Lists> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shop = await openShop(`match_${randomUUID().slice(0, 8)}`)
  const lists = makeLists(LISTS)
  await inShop(shop, tableOf('clients', lists.left))
  await inShop(shop, tableOf('customers', lists.right))
  const sources = { support: '', crm: '' }
  for (const [name, table] of [['support', 'clients'], ['crm', 'customers']] as const) {
    const { id } = await connect(page.request, org, bodyOf(shop, { name, about: 'Made up.' }))
    await change(page.request, org, id, { seen: { schemas: [], tables: [{ schema: 'lists', name: table }] } })
    sources[name] = id
  }
  const client = platformClient(page.request)
  // a database becomes a source of the map by itself, a moment later
  await expect.poll(async () => (await client.call('companySources.list', { params: { orgId: org.id }, query: {} as never })).items.map(({ key }) => key).sort(), { timeout: 120_000, intervals: [1_000] }).toEqual(['crm', 'support'])
  return { shop, lists, sources }
}

const field = (more: object = {}) => ({ type: 'string', personal: true, agents_may: ['show', 'join'], ...more })
const LABELS: Record<(typeof COLUMNS)[number], string> = { name: 'Name', street: 'Street', postal_code: 'Postal code', town: 'Town', country: 'Country', phone: 'Phone', mail: 'Mail address' }
/** An object of the map, as somebody wrote it. */
export const listObject = (id: string, title: string, table: string, source: string) => ({
  id, title, description: `The ${title.toLowerCase()}.`, table: `lists.${table}`, key: ['no'], questions: { connection: source, rows: [] },
  fields: { no: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, ...Object.fromEntries(COLUMNS.map((column) => [column, field({ title: LABELS[column] })])), changed_at: { type: 'string', format: 'date-time', title: 'Changed', agents_may: ['show'] } },
  source: { kind: 'database', ref: source, place: `lists.${table}` }, owner: 'role:support-lead', valid: { from: '2026-12-01', until: null },
})

export async function writeEntry(page: Page, org: TestOrg, kind: 'object' | 'match', content: object): Promise<void> {
  await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: { kind, content } as never })
}
export async function approveEntry(page: Page, org: TestOrg, kind: 'object' | 'match', entryId: string): Promise<void> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, kind, entryId } as never
  const entry = await client.call('companyMap.get', { params })
  await client.call('companyMap.decide', { params, body: { decision: 'approve', seen: entry.digest, revision: entry.revision, note: '' } as never })
}
/** What a route refuses with, or `ok`. */
export const answerOf = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', (error: unknown) => { if (isPlatformApiError(error)) return error.code; throw error })
