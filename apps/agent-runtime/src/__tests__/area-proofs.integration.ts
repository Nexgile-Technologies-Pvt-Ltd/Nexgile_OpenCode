/** What a start with another settings file or another key writes into the record of an area (GRD-1), and that a session ends when nobody works with it. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { noteSettingsFiles } from '../area-proofs.ts'
import type { PersonCaller } from '../http/caller.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const MINUTE = 60_000
let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation((text) => withFeatures('organization_rules')(text).replace('  clientId: agents\n', '  clientId: agents\n  idleMinutes: 15\n'))
})
afterAll(() => t.drop())
const inFile = () => ['organization_rules'] as const
const eventsOf = async (program: Program, area: string, type: string): Promise<Array<Record<string, unknown>>> => (await program.runtime.store.inArea(area, (tx) => listAreaEvents(tx, { types: [type], limit: 100 }))).map(({ actor, details }) => ({ actor, ...details }))

test('another settings file stands in the record of each area once, with the numbers that are others, whoever starts', async () => {
  const [first, again] = [await t.start({ parts: () => [] }), await t.start({ parts: () => [] })]
  // the first file that anybody notes is no change, and neither is the same one again
  const { store, clock, log } = first.runtime
  const [before, after, last] = ['a', 'b', 'c'].map((sign) => sign.repeat(64)) as [string, string, string]
  const withLonger = (text: string) => text.replace('  idleMinutes: 15\n', '  idleMinutes: 60\n  sessionHours: 24\n')
  const longer = { ...t.settings(withLonger), fileDigest: after }
  const noteBefore = () => noteSettingsFiles({ settings: { ...t.settings(), fileDigest: before }, inFile, store, clock, log })
  await noteBefore()
  await noteBefore()
  expect(await eventsOf(first, 'finance', 'settings_file.changed')).toEqual([])
  // four copies start with it in the same moment
  await Promise.all([1, 2, 3, 4].map(() => noteSettingsFiles({ settings: longer, inFile, store, clock, log })))
  const changed = { actor: { kind: 'system' }, file: after, before, changed: ['session_hours', 'idle_minutes'] }
  for (const area of ['finance', 'sales']) expect(await eventsOf(again, area, 'settings_file.changed')).toEqual([expect.objectContaining(changed)])
  // one that changes none of them is a change all the same, and names nothing
  await noteSettingsFiles({ settings: { ...longer, fileDigest: last }, inFile, store, clock, log })
  expect((await eventsOf(first, 'finance', 'settings_file.changed'))[0]).toMatchObject({ before: after, changed: [] })
  expect(t.lines.filter(({ event }) => event === 'settings_file_is_new')).toHaveLength(4)
  // an area without the switch notes nothing
  const off = { ...t.settings((text) => text.replace(/^ +features: .*\n/gm, '')), fileDigest: before }
  await noteSettingsFiles({ settings: off, inFile: () => [], store, clock, log })
  expect(await eventsOf(first, 'sales', 'settings_file.changed')).toHaveLength(2)
  // one where a page has turned the switch on does, and what the page has turned on is no change of the file
  await noteSettingsFiles({ settings: t.settings((text) => text.replaceAll('features: [organization_rules]', 'features: [organization_rules, files]')), inFile: () => [], store, clock, log })
  expect(await eventsOf(first, 'sales', 'settings_file.changed')).toHaveLength(2)
  const byPage = { ...t.settings((text) => text.replaceAll('features: [organization_rules]', 'features: [files, organization_rules]')), fileDigest: before }
  await noteSettingsFiles({ settings: byPage, inFile: () => [], store, clock, log })
  expect((await eventsOf(first, 'sales', 'settings_file.changed'))[0]).toMatchObject({ file: before, before: last, changed: ['session_hours', 'idle_minutes'] })
}, 60_000)

test('an area whose part "organization_rules" a page has turned on notes the settings file at the next start', async () => {
  const other = await createInstallation(withFeatures('settings'), undefined, { off: ['organization_rules'] })
  try {
    const digest = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
    const start = async (name: string) => await other.start({ parts: () => [] }, { ...other.settings(), fileDigest: digest(name) })
    const one = await start('one')
    const ada = await addPerson(one, 'ada', { finance: ['administrator'] })
    const put = await call(one, ada, 'PUT', '/api/v1/areas/finance/settings/parts.organization_rules', { value: true, reason: 'An auditor comes', replaces: null })
    expect([put.status, put.status < 300 ? '' : JSON.stringify(put.body)]).toEqual([200, ''])
    await one.stop()
    const two = await start('two')
    expect(await eventsOf(two, 'finance', 'settings_file.changed')).toEqual([])
    await two.stop()
    const three = await start('three')
    expect(await eventsOf(three, 'finance', 'settings_file.changed')).toEqual([expect.objectContaining({ file: digest('three'), before: digest('two'), changed: [] })])
    expect(await eventsOf(three, 'sales', 'settings_file.changed')).toEqual([])
  } finally {
    await other.drop()
  }
}, 60_000)

test('a session ends when nobody has done anything for so long, whatever the page asks by itself', async () => {
  const clock = new ManualClock(new Date())
  const program = await t.start({ clock, parts: () => [] })
  const ada = await addPerson(program, 'ada', { finance: ['administrator'] })
  const max = await addPerson(program, 'max', { finance: ['auditor'] })
  const key = await addKey(program, 'finance', 'auditor')
  const me = async (caller = ada, idle?: number | string) => (await call(program, caller, 'GET', '/api/v1/me', undefined, idle === undefined ? {} : { 'x-runtime-idle': String(idle) })).status
  // Ada works; the page of Max asks every minute, and says that nobody is there
  for (let minute = 1; minute <= 14; minute++) {
    await clock.advance(MINUTE)
    expect([await me(ada, 5), await me(max, minute * 60)]).toEqual([200, 200])
  }
  await clock.advance(2 * MINUTE)
  expect([await me(ada, 125), await me(max, 16 * 60)]).toEqual([200, 401])
  // the page of Max cannot bring it back by saying that somebody is there now
  expect(await me(max, 0)).toBe(401)
  // 15 minutes after the last thing that she did, which was 125 seconds before the last question
  await clock.advance(12 * MINUTE)
  expect(await me(ada, 14 * 60)).toBe(200)
  await clock.advance(2 * MINUTE)
  expect(await me(ada, 16 * 60)).toBe(401)
  // a key has an end of its own, and nobody sits before it
  expect(await me(key)).toBe(200)
}, 60_000)

test('an answer that stays open ends with the session, and holds nobody signed in', async () => {
  const clock = new ManualClock(new Date())
  const program = await t.start({ clock, parts: () => [], streamTimes: { lookEveryMs: 50, signEveryMs: 20 } })
  const ada = await addPerson(program, 'ada', { finance: ['administrator'] })
  const caller: PersonCaller = { kind: 'person', id: ada.id, name: 'ada', email: null, groups: [], signInId: `sign-in-${ada.id}`, signedInAt: clock.now(), areas: new Map() }
  const answer = (await program.runtime.streams.answer(new Request('http://localhost/'), caller, async () => ({ close: () => {} })))!
  let isOver = false
  const read = (async () => {
    for await (const _ of answer.body!) void 0
    isOver = true
  })()
  await clock.advance(14 * MINUTE)
  await Bun.sleep(300)
  expect(isOver).toBe(false)
  await clock.advance(2 * MINUTE)
  await until('it has ended', () => isOver)
  await read
}, 60_000)

test('without the word of the page, a change counts as use, and a question does not; a word that is no number counts as none', async () => {
  const clock = new ManualClock(new Date())
  const program = await t.start({ clock, parts: () => [] })
  const ada = await addPerson(program, 'ada', { finance: ['administrator'] })
  const me = async (idle?: string) => (await call(program, ada, 'GET', '/api/v1/me', undefined, idle === undefined ? {} : { 'x-runtime-idle': idle })).status
  await clock.advance(10 * MINUTE)
  expect(await me()).toBe(200)
  expect((await call(program, ada, 'POST', '/api/v1/areas/finance/stops', { package: 'refunds', reason: 'It books twice.' })).status).toBeLessThan(500)
  await clock.advance(10 * MINUTE)
  expect([await me(), await me('-5'), await me('1e3'), await me('now'), await me('99999999999')]).toEqual([200, 200, 200, 200, 200])
  await clock.advance(6 * MINUTE)
  expect(await me()).toBe(401)
}, 60_000)

test('without the setting a session holds until its hours are over, whatever the page says', async () => {
  const clock = new ManualClock(new Date())
  const program = await t.start({ clock, parts: () => [] }, t.settings((text) => text.replace('  idleMinutes: 15\n', '')))
  const ada = await addPerson(program, 'ada', { finance: ['administrator'] })
  await clock.advance(5 * 60 * MINUTE)
  expect((await call(program, ada, 'GET', '/api/v1/me', undefined, { 'x-runtime-idle': '18000' })).status).toBe(200)
}, 60_000)

test('a new key for encrypting stands in the record of each area once, with its name and the one of before', async () => {
  const url = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
  const { keysPart } = await import('../keys-part.ts')
  const program = await t.start({ parts: () => [] })
  const { store, clock, log } = program.runtime
  const begin = async (settings = t.settings()) => {
    const part = keysPart({ settings, store, clock, log })
    await part.start()
    return part
  }
  const parts = [await begin()]
  await until('the first key is noted', async () => (await url`select from encryption_keys`).length === 1)
  expect(await eventsOf(program, 'finance', 'encryption_key.changed')).toEqual([])
  const env = { NEW_KEY: Buffer.alloc(32, 9).toString('base64') }
  Object.assign(t.env, env)
  const two = t.settings((text) => text.replace('encryptionKeys:\n', 'encryptionKeys:\n  - { id: key-2, key: { env: NEW_KEY } }\n'))
  parts.push(...(await Promise.all([begin(two), begin(two)])))
  await until('it is noted', async () => (await eventsOf(program, 'sales', 'encryption_key.changed')).length > 0)
  for (const area of ['finance', 'sales']) expect(await eventsOf(program, area, 'encryption_key.changed')).toEqual([{ actor: { kind: 'system' }, key: 'key-2', before: 'key-1' }])
  for (const part of parts) await part.stop(new Date())
  await url.close()
}, 60_000)
