/** USE-3 (#2467): what an export holds of a page over the company map, and what is left of it when its person, the one who ordered it or the organisation goes. What a source takes along: `pages.integration.ts`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import { exported, rowsIn } from '../../../../test/helpers/exported.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { registerDataExportParts } from '../../../data-connections/privacy.ts'
import { type KeptWorld, keptWorld, LAST_MONTH } from './kept-world.ts'

let k: KeptWorld
let colleague: Person
let page: DataPage
beforeAll(async () => {
  registerDataExportParts()
  k = await keptWorld()
  colleague = await k.person('colleague@a.test')
  await k.clean()
  page = await k.keep({ who: colleague })
  await k.order(page, {}, colleague)
  await k.order(page, { time: '09:00' })
  for (const who of [colleague, k.a.editor]) expect((await k.status(who, 'PUT', k.at(page.id, '/changes-read'), { upTo: new Date(k.a.x.w.clock.now).toISOString() })).code).toBe(200)
}, 180_000)
afterAll(() => k?.a.close(), 60_000)

const left = async (): Promise<Record<string, unknown[]>> => Object.fromEntries(await Promise.all([['data_pages', 'created_by'], ['data_schedules', 'person_id'], ['data_page_changes_read', 'person_id']].map(async ([table, person]) =>
  [table, ((await k.a.x.w.t.admin.unsafe(`select ${person} as who from ${table} order by 1`)) as Array<{ who: string | null }>).map(({ who }) => who)] as const)))

test('the organisation gets the question, the sources and who has read what, and a person their own pages and schedules', async () => {
  const files = await exported(k.a.x.w, k.a.admin.userId, k.a.x.A)
  expect(rowsIn(files, 'data_pages')).toEqual([expect.objectContaining({ id: page.id, connection_id: null, title: page.title, statement: LAST_MONTH, source_ids: expect.arrayContaining([k.a.crm.id, k.a.erp.id]), created_by: colleague.userId })])
  expect(rowsIn(files, 'data_page_changes_read').map(({ page_id, person_id }) => [page_id, person_id]).toSorted()).toEqual([[page.id, colleague.userId], [page.id, k.a.editor.userId]].toSorted())
  const mine = async (who: Person) => JSON.parse((await exported(k.a.x.w, who.userId))['data-pages.json']!) as Array<{ kept: Array<Record<string, unknown>>; schedules: Array<Record<string, unknown>> }>
  expect(await mine(colleague)).toEqual([expect.objectContaining({ kept: [expect.objectContaining({ title: page.title, database: 'CRM, ERP', statement: LAST_MONTH })], schedules: [expect.objectContaining({ page: page.title, minute: 480 })] })])
  expect(await mine(k.a.editor)).toEqual([expect.objectContaining({ kept: [], schedules: [expect.objectContaining({ page: page.title, minute: 540 })] })])
})

test('a person who goes takes their schedule and what they have read along, and the page stays for the others', async () => {
  await k.a.x.w.t.admin`delete from users where id = ${colleague.userId}`
  expect(await left()).toEqual({ data_pages: [null], data_schedules: [k.a.editor.userId], data_page_changes_read: [k.a.editor.userId] })
  expect((await k.open(page.id)).card.value).toBe((page.kept as { value: string }).value)
})

test('nothing of it is left when the organisation goes', async () => {
  // as the last step of its deletion does it: the audit log goes only with the whole organisation
  await k.a.x.w.t.admin.begin(async (tx) => {
    await tx`select set_config('app.erase_org_id', ${k.a.x.A}, true)`
    await tx`delete from organizations where id = ${k.a.x.A}`
  })
  expect(await left()).toEqual({ data_pages: [], data_schedules: [], data_page_changes_read: [] })
})
