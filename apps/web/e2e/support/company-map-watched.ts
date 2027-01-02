/**
 * Numbers that somebody watches (USE-6, docs/cloud/company-map-watched-numbers.md), on the local stack: one source with the deliveries of yesterday, of which a test says how many were on time, and
 * three numbers of the company map. The clock is not waited for: a look is asked for with "Look now", which goes the same way.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Locator, type Page } from '@playwright/test'
import type { NumberWatch, NumberWatchBody } from '@nexgile/platform-client'
import { setCompanyMap } from './company-map-ask.ts'
import { approveAll, entriesPath, sendDrafts } from './company-map.ts'
import { bodyOf, change, closeShop, connect, inShop, openShop, setDatabases } from './databases.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.watched.${key}`, values)
export const TITLE = 'Delivered on time'
const PERSON = { kind: 'person', ref: 'Olivia Owner' }
const ENTRIES = [
  {
    kind: 'object',
    content: {
      source: { kind: 'database', ref: 'erp', place: 'sales.deliveries' }, id: 'delivery', title: 'Delivery', description: 'What left our house.', table: 'sales.deliveries', key: ['no'],
      questions: { connection: 'erp', time_zone: 'UTC', rows: [{ who: 'role:sales', all: true }] },
      fields: {
        no: { type: 'integer', title: 'Number', description: 'Its number.', agents_may: ['show'] }, state: { type: 'string', title: 'State', description: 'How it went.', enum: ['on time', 'late'], agents_may: ['show', 'group'] },
        sent_on: { type: 'string', format: 'date', title: 'Sent on', description: 'The day on which it left our house.', agents_may: ['show', 'group'] },
      },
    },
  },
  { kind: 'number', content: { source: PERSON, id: 'on-time', title: TITLE, description: 'How many of a hundred deliveries were on time.', object: 'delivery', formula: '100 * count(state == "on time") / count()', unit: '%', day: 'sent_on' } },
  { kind: 'number', content: { source: PERSON, id: 'deliveries', title: 'Deliveries', description: 'All that left our house.', object: 'delivery', formula: 'count()', unit: 'deliveries', day: 'sent_on' } },
  { kind: 'number', content: { source: PERSON, id: 'all-late', title: 'Late since the first day', description: 'All that was ever late.', object: 'delivery', formula: 'count(state == "late")', unit: 'deliveries' } },
] as const

export interface Deliveries { erp: string; /** So many of yesterday, and so many of them on time. Those of before stay as they are: 20 each day, 19 on time. */ yesterday(all: number, onTime: number): Promise<void>; close(): Promise<void> }
export async function deliveries(page: Page, org: TestOrg): Promise<Deliveries> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shop = await openShop(`watched_${randomUUID().slice(0, 8)}`)
  try {
    await inShop(shop, `
      create table sales.deliveries (no serial primary key, state text not null, sent_on date not null);
      insert into sales.deliveries (state, sent_on) select case when n = 1 then 'late' else 'on time' end, (now() at time zone 'UTC')::date - d from generate_series(1, 20) n, generate_series(1, 40) d;
      grant select on sales.deliveries to ${shop.user}; analyze`)
    const { id } = await connect(page.request, org, bodyOf(shop, { name: 'ERP', about: 'Deliveries.' }))
    await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
    const taken = await sendDrafts(page, org, ENTRIES.map(({ kind, content }) => ({ kind, content: { ...content } })))
    if (taken.added !== ENTRIES.length) throw new Error(`the map did not take them all: ${JSON.stringify(taken)}`)
    await approveAll(page, org, ENTRIES.map(({ kind, content }) => `${kind}/${content.id}`))
    return {
      erp: id, close: () => closeShop(shop).then(() => {}),
      yesterday: async (all, onTime) => { await inShop(shop, `
        delete from sales.deliveries where sent_on >= (now() at time zone 'UTC')::date - 1;
        insert into sales.deliveries (state, sent_on) select case when n <= ${onTime} then 'on time' else 'late' end, (now() at time zone 'UTC')::date - 1 from generate_series(1, ${all}) n`) },
    }
  } catch (error) {
    await closeShop(shop)
    throw error
  }
}

// ── the page ──
export const watchedPath = (org: Pick<TestOrg, 'slug'>): string => `/o/${org.slug}/map/watched`
export const watchCard = (page: Page): Locator => page.locator('[data-watch-card]')
export const form = (page: Page): Locator => page.locator('[data-watch-form]')
export const rows = (page: Page): Locator => page.locator('li[data-watch]')
export const button = (within: Locator | Page, name: string): Locator => within.locator(`button[data-watch-${name}]`)
export const limit = (page: Page): Locator => page.locator('[data-watch-limit]')
export const part = (page: Page, name: 'over' | 'look' | 'then'): Locator => page.locator(`[data-watch-part="${name}"]`)
export const openPart = async (page: Page, name: 'over' | 'look' | 'then'): Promise<void> => { const head = part(page, name).locator('button[aria-expanded]').first(); if ((await head.getAttribute('aria-expanded')) === 'false') await head.click() }
export const says = (within: Locator | Page, name: 'over' | 'look' | 'then'): Locator => within.locator(`[data-watch-says="${name}"]`)
export async function openNumber(page: Page, org: Pick<TestOrg, 'slug'>, id = 'on-time'): Promise<void> {
  await page.goto(entriesPath(org, `entry=number/${id}`))
  await expect(watchCard(page)).toBeVisible({ timeout: 60_000 })
}
/** Somebody types a few letters and takes the first that is found. */
export async function choose(page: Page, what: 'people' | 'tasks', letters: string, name: string | RegExp): Promise<void> {
  const box = page.locator(`[data-watch-add="${what}"] input`)
  await box.click()
  await box.pressSequentially(letters)
  await page.locator('[role="option"]').filter({ hasText: name }).first().click()
  await expect(page.locator(`[data-watch-chosen="${what}"] [data-watch-one]`).filter({ hasText: name })).toBeVisible()
}
/** What a look that was asked for now came to. */
export async function lookNow(row: Locator, state: string): Promise<void> {
  await button(row, 'look').click()
  await expect(row).toHaveAttribute('data-watch-state', state, { timeout: 60_000 })
}

// ── without the page ──
export const makeWatch = (page: Page, org: Pick<TestOrg, 'id'>, over: Partial<NumberWatchBody> = {}): Promise<NumberWatch> =>
  platformClient(page.request).call('companyMapWatched.add', {
    params: { orgId: org.id },
    body: { id: randomUUID(), numberId: 'on-time', days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, twice: false, quietDays: 3, when: { days: [1, 2, 3, 4, 5, 6, 7] }, time: '07:00', timeZone: 'UTC', me: true, people: [], rooms: [], ...over },
  }).then(({ watch }) => watch)
export const watchesOf = (page: Page, org: Pick<TestOrg, 'id'>): Promise<NumberWatch[]> => platformClient(page.request).call('companyMapWatched.list', { params: { orgId: org.id }, query: {} }).then(({ watches }) => watches)
