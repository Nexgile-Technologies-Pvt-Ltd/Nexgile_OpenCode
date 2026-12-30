/** What stands beside a conversation, on a PostgreSQL of this machine: one version after the other, whoever writes at the same time, and gone with its message. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MIA, TalkWorld } from '../../conversations/__tests__/world.ts'
import { addSheetVersion, getSheet, listSheets, type NewSheetVersion, type SheetKept } from '../index.ts'

setDefaultTimeout(60_000)
let t: TalkWorld
let talk: { conversation: string; runId: string }
beforeAll(async () => {
  t = await TalkWorld.open()
  await t.activate()
  t.says(() => ({ text: 'Good.' }))
})
afterAll(() => t?.drop())

const fresh = async (): Promise<void> => {
  const first = await t.begin('Hello')
  await t.answer(first)
  talk = { conversation: first.conversation, runId: first.runId }
}
const wanted = (more: Partial<NewSheetVersion> = {}): NewSheetVersion => ({
  conversationId: talk.conversation, number: null, kind: 'chart', by: 'agent', basedOn: null, isForAll: false, runId: talk.runId, turn: 1, requestKey: crypto.randomUUID(), head: new Uint8Array([1]), body: new Uint8Array([2, 3]), digest: 'd', size: 2, rests: ['seen-1'],
  at: t.w.clock.now(), mostSheets: 3, mostVersions: 4, ...more,
})
const add = (more: Partial<NewSheetVersion> = {}): Promise<SheetKept> => t.w.t.store.inArea('finance', (tx) => addSheetVersion(tx, wanted(more)))
const placeOf = (kept: SheetKept) => (kept.kind === 'kept' ? [kept.row.number, kept.row.version, kept.isNew] : kept)

test('counts the sheets and the versions of each, and gives the newest or the one that is asked for', async () => {
  await fresh()
  expect(placeOf(await add())).toEqual([1, 1, true])
  expect(placeOf(await add({ kind: 'page' }))).toEqual([2, 1, true])
  expect(placeOf(await add({ number: 1, basedOn: 1, by: 'person', newest: 1, body: new Uint8Array([9]) }))).toEqual([1, 2, true])
  expect(await t.w.t.store.inArea('finance', async (tx) => [(await listSheets(tx, talk.conversation)).map(({ number, version, kind, by, basedOn, rests }) => [number, version, kind, by, basedOn, rests.join()]), (await getSheet(tx, talk.conversation, 1))?.body, (await getSheet(tx, talk.conversation, 1, 1))?.body, await getSheet(tx, talk.conversation, 1, 3), await getSheet(tx, talk.conversation, 4)])).toEqual([
    [[1, 1, 'chart', 'agent', null, 'seen-1'], [1, 2, 'chart', 'person', 1, 'seen-1'], [2, 1, 'page', 'agent', null, 'seen-1']], new Uint8Array([9]), new Uint8Array([2, 3]), null, null,
  ])
})

test('the same call again gives the version that is there, also when others came behind it', async () => {
  await fresh()
  await add({ requestKey: 'run/show' })
  await add({ number: 1, basedOn: 1 })
  expect(placeOf(await add({ requestKey: 'run/show' }))).toEqual([1, 1, false])
  expect(placeOf(await add({ number: 1, basedOn: 1, requestKey: 'run/show' }))).toEqual([1, 1, false])
})

test('two at the same moment make two versions, and whoever has seen the older one alone hears that there is a newer one', async () => {
  await fresh()
  await add()
  const both = await Promise.all([add({ number: 1, basedOn: 1 }), add({ number: 1, basedOn: 1 })])
  expect(both.map(placeOf).toSorted()).toEqual([[1, 2, true], [1, 3, true]])
  expect(await add({ number: 1, basedOn: 1, newest: 1 })).toEqual({ kind: 'changed', newest: 3 })
  const race = await Promise.all([add({ number: 1, basedOn: 3, newest: 3 }), add({ number: 1, basedOn: 3, newest: 3 })])
  expect(race.map(({ kind }) => kind).toSorted()).toEqual(['changed', 'kept'])
  const sheets = await Promise.all([add(), add()])
  expect(sheets.map(placeOf).toSorted()).toEqual([[2, 1, true], [3, 1, true]])
})

test('says what has no room, and what is not there', async () => {
  await fresh()
  for (let count = 0; count < 3; count++) await add()
  expect(await add()).toEqual({ kind: 'too_many_sheets' })
  for (let version = 2; version <= 4; version++) await add({ number: 1, basedOn: 1 })
  expect(await add({ number: 1, basedOn: 1 })).toEqual({ kind: 'too_many_versions' })
  expect(await add({ number: 7, basedOn: 1 })).toEqual({ kind: 'no_such_sheet' })
  expect(await add({ conversationId: 'none' })).toEqual({ kind: 'gone' })
  // its message was deleted while it was made
  expect(await add({ number: 2, basedOn: 1, turn: 5 })).toEqual({ kind: 'gone' })
})

test('no version is ever written again, and the conversation takes all of them with it', async () => {
  await fresh()
  await add()
  const change = t.w.sql.begin(async (sql) => {
    await sql`set local role nexgile_agents`
    await sql`select set_config('agent_runtime.area_id', 'finance', true)`
    await sql`update conversation_sheets set size = 9`
  })
  expect(await change.then(() => 'changed', (error: Error) => error.message)).toContain('permission denied')
  expect(await t.talks.remove('finance', MIA.id, talk.conversation)).toBe(true)
  expect((await t.w.sql`select 1 from conversation_sheets where conversation_id = ${talk.conversation}`).length).toBe(0)
  expect(await add()).toEqual({ kind: 'gone' })
})
