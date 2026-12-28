/** The changes of settings in the database (BAS-2, #1981): only added to, one after the other, and each area for itself. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { Json } from '../../contracts/index.ts'
import {
  addSetting, addSettingProposal, type AreaTx, endSettingProposal, getNewestSetting, getSetting, getSettingProposal, getSettingsNumberOfRun, holdSettings, listNewestSettings, listOlderSettings, listSettingChanges,
  listSettingNumbers, listSettingProposals, PROGRAM_ROLE, putPerson, putSettingSeal, type SettingRow, takeSealedSettings,
} from '../index.ts'
import { addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const AT = new Date('2027-01-28T01:30:00.123Z')
let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator(async (tx) => {
    for (const [id, name] of [['ada', 'Ada Lovelace'], ['bo', 'Bo']] as const) await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: `${id}@acme.test`, name, at: AT })
  })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inArea = <T>(area: string, work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const row = (name: string, value: Json | null, more: Partial<SettingRow> = {}): Omit<SettingRow, 'number' | 'replaces'> & Partial<SettingRow> => ({ name, value, backTo: null, by: 'ada', approvedBy: null, at: AT, reason: 'because', keyId: 'test', seal: new Uint8Array([1, 2, 3]), ...more })
/** As the desk does it: holds the area, looks at the newest one of the name, and adds the next. */
const add = (area: string, name: string, value: Json | null, more: Partial<SettingRow> = {}): Promise<number> =>
  inArea(area, async (tx) => {
    const { next } = (await holdSettings(tx))!
    await addSetting(tx, { ...row(name, value, more), number: next, replaces: (await getNewestSetting(tx, name))?.number ?? null, ...more })
    return next
  })
const refused = (work: Promise<unknown>): Promise<string> => work.then(() => 'taken', (err: unknown) => (err instanceof Error ? err.message : String(err)))

test('what is written comes back as it was, the newest of each name, and the numbers of all areas together', async () => {
  const value = { places: { to_model: { email: 'hide' } }, own: [{ name: 'Ünïcode 😀 <b>', words: ['שלום'] }] }
  expect(await add('finance', 'content', value)).toBe(1)
  expect(await add('finance', 'models.main', { connection: 'a', model: 'm' })).toBe(2)
  expect(await add('finance', 'content', null, { backTo: 0, approvedBy: 'bo', reason: 'back to the file' })).toBe(3)
  await inArea('finance', async (tx) => {
    expect(await getSetting(tx, 1)).toEqual({ ...row('content', value), number: 1, replaces: null } as SettingRow)
    expect((await listNewestSettings(tx)).map(({ number, name, value, replaces, backTo, approvedBy }) => ({ number, name, value, replaces, backTo, approvedBy }))).toEqual([
      { number: 3, name: 'content', value: null, replaces: 1, backTo: 0, approvedBy: 'bo' },
      { number: 2, name: 'models.main', value: { connection: 'a', model: 'm' }, replaces: null, backTo: null, approvedBy: null },
    ])
    expect((await listNewestSettings(tx, 2)).map(({ number }) => number)).toEqual([1, 2])
    expect((await listOlderSettings(tx, 'content', 3)).map(({ number }) => number)).toEqual([1])
    expect(await getSetting(tx, 9)).toBeNull()
  })
  expect(await t.store.asAdministrator(listSettingNumbers)).toEqual(new Map([['finance', 3], ['sales', 0]]))
})

test('another area sees nothing of it, by no number', async () => {
  await inArea('sales', async (tx) => {
    expect(await listNewestSettings(tx)).toEqual([])
    expect(await listSettingChanges(tx, {})).toEqual([])
    expect(await getSetting(tx, 1)).toBeNull()
  })
  expect(await add('sales', 'content', {})).toBe(1)
})

test('no row is changed or deleted, also not by the login of the program', async () => {
  const as = (work: (sql: SQL) => Promise<unknown>) => refused(owner.begin(async (sql) => {
    await sql.unsafe(`set local role ${PROGRAM_ROLE}`)
    await sql`select set_config('agent_runtime.area_id', 'finance', true)`
    await work(sql as unknown as SQL)
  }))
  expect(await as((sql) => sql`update area_settings set value = '{}'::jsonb where number = 1`)).toContain('permission denied')
  expect(await as((sql) => sql`delete from area_settings where number = 1`)).toContain('permission denied')
  expect(await as((sql) => sql`update area_setting_proposals set value = '{}'::jsonb`)).toContain('permission denied')
  expect(await as((sql) => sql`delete from area_setting_proposals`)).toContain('permission denied')
})

test('of two changes that replace the same one, the database takes one', async () => {
  const before = await add('finance', 'pageOwners', ['a'])
  await add('finance', 'pageOwners', ['b'])
  const late = refused(inArea('finance', async (tx) => addSetting(tx, { ...row('pageOwners', ['c']), number: (await holdSettings(tx))!.next, replaces: before })))
  expect(await late).toContain('area_settings_replaces_idx')
  expect(await inArea('finance', (tx) => getNewestSetting(tx, 'pageOwners'))).toMatchObject({ value: ['b'], replaces: before })
})

test('50 changes at the same moment: each has a number of its own, in an unbroken row', async () => {
  const from = (await t.store.asAdministrator(listSettingNumbers)).get('sales')!
  const numbers = await Promise.all(Array.from({ length: 50 }, (_, at) => add('sales', at % 2 ? 'content' : `models.m${at % 7}`, { at })))
  expect(numbers.toSorted((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, at) => from + 1 + at))
  const all = await inArea('sales', (tx) => listSettingChanges(tx, { limit: 200 }))
  const last = new Map<string, number>()
  for (const { number, name, replaces } of all.toReversed()) {
    expect(replaces).toBe(last.get(name) ?? null)
    last.set(name, number)
  }
})

test('the list is searched by name, reason and person, without their values', async () => {
  await add('finance', 'content', { a: 1 }, { reason: '100 % of the _letters_' })
  const find = (query: Parameters<typeof listSettingChanges>[1]) => inArea('finance', (tx) => listSettingChanges(tx, query))
  expect((await find({ search: '100 %' })).map(({ name }) => name)).toEqual(['content'])
  expect(await find({ search: '100 %x' })).toEqual([])
  expect((await find({ search: '_LETTERS_' })).length).toBe(1)
  expect((await find({ search: 'letters' })).length).toBe(1)
  expect((await find({ search: 'lovelace', name: 'models.main' })).map(({ number }) => number)).toEqual([2])
  expect((await find({ search: 'bo@acme' })).map(({ number }) => number)).toEqual([3])
  const [first, second] = await find({ limit: 1 })
  expect(second).toBeUndefined()
  expect(first).not.toHaveProperty('value')
  expect((await find({ before: first!.number, limit: 1 }))[0]!.number).toBeLessThan(first!.number)
})

test('a proposal waits alone for its name, and ends once', async () => {
  const propose = (id: string, name: string) => inArea('finance', (tx) => addSettingProposal(tx, { id, name, value: ['x'], replaces: null, backTo: null, by: 'ada', at: AT, reason: 'why' }))
  expect(await propose('p1', 'pageOwners')).toBe(true)
  expect(await propose('p2', 'pageOwners')).toBe(false)
  expect(await propose('p3', 'content')).toBe(true)
  await inArea('finance', async (tx) => {
    expect((await listSettingProposals(tx)).map(({ id }) => id)).toEqual(['p1', 'p3'])
    expect(await getSettingProposal(tx, { waitsFor: 'pageOwners' })).toMatchObject({ id: 'p1', state: 'waits', value: ['x'], decidedBy: null, number: null })
  })
  const ends = await Promise.all(Array.from({ length: 8 }, () => inArea('finance', (tx) => endSettingProposal(tx, 'p1', { state: 'refused', by: 'bo', at: AT, reason: 'no', number: null }))))
  expect(ends.filter(Boolean)).toHaveLength(1)
  expect(await inArea('finance', (tx) => getSettingProposal(tx, { id: 'p1' }))).toMatchObject({ state: 'refused', decidedBy: 'bo', decidedReason: 'no' })
  expect(await inArea('sales', (tx) => getSettingProposal(tx, { id: 'p1' }))).toBeNull()
  expect(await propose('p4', 'pageOwners')).toBe(true)
})

test('a run has the number of the area at its beginning, and what it starts has the same one', async () => {
  const before = (await t.store.asAdministrator(listSettingNumbers)).get('finance')!
  const runId = await addTestRun(t.store, 'finance')
  await add('finance', 'content', { later: true })
  const next = await addTestRun(t.store, 'finance')
  await inArea('finance', async (tx) => {
    expect(await getSettingsNumberOfRun(tx, runId)).toBe(before)
    expect(await getSettingsNumberOfRun(tx, next)).toBe(before + 1)
    expect(await getSettingsNumberOfRun(tx, 'no-such-run')).toBeNull()
  })
})

test('the seals of a key are found and made anew, part by part', async () => {
  await add('sales', 'content', { sealed: 1 }, { keyId: 'old' })
  await add('sales', 'content', { sealed: 2 }, { keyId: 'old' })
  await inArea('sales', async (tx) => {
    const [first] = await takeSealedSettings(tx, { keys: ['old'], after: 0, limit: 1 })
    await putSettingSeal(tx, { number: first!.number, keyId: 'next', seal: new Uint8Array([9]) })
    const rest = await takeSealedSettings(tx, { keys: ['old'], after: 0, limit: 10 })
    expect(rest.map(({ value }) => value)).toEqual([{ sealed: 2 }])
    expect(await getSetting(tx, first!.number)).toMatchObject({ keyId: 'next', value: { sealed: 1 } })
  })
})
