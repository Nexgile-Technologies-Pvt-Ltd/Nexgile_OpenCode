/** What an administrator gives to the Runtime (`secret: stored`), with the real tables and the real record of the area. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readRuntimeKeys } from '../../record/index.ts'
import { deleteConnection, getSecret, listAreaEvents, listConnectionLooks, listTroubles, putConnection, putConnectionLook, putSecret } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { AreaSecrets, KeptSecrets, MOST_BYTES, MOST_OLD_DAYS, type SecretTimes } from '../index.ts'

const [NEW, OLD] = [{ id: 'k-2027', key: Buffer.alloc(32, 7).toString('base64') }, { id: 'k-2026', key: Buffer.alloc(32, 6).toString('base64') }]
const KEYS = readRuntimeKeys([NEW, OLD])
const OLIVIA = { kind: 'person', id: 'olivia' } as const

let t: TestStore
let sql: SQL
const clock = new ManualClock(new Date('2027-03-01T09:00:00Z'))
const make = (keys = KEYS) => new KeptSecrets({ store: t.store, clock, keys })
const read = (name: string, area = 'finance') => new AreaSecrets({ store: t.store, clock, keys: KEYS, env: {}, services: {}, log: { warn: () => {} } }).look(area, name)
const inFinance = <T>(run: Parameters<typeof t.store.inArea<T>>[1]) => t.store.inArea('finance', run)
const events = async () => (await inFinance((tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('connection.')).reverse()

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await sql.close()
  await t.drop()
})
beforeEach(async () => {
  await sql.unsafe('delete from connections; delete from secrets; delete from troubles')
  await inFinance(async (tx) => {
    const at = clock.now()
    const person = { authorize_url: 'https://desk.example.com/a', token_url: 'https://desk.example.com/t', client_id: 'agents' }
    await putConnection(tx, { name: 'ledger', kind: 'http', settings: { url: 'https://ledger.example.com', sign_in: 'bearer' }, secret: 'ledger', by: 'settings', at })
    await putConnection(tx, { name: 'desk', kind: 'http', settings: { url: 'https://desk.example.com', sign_in: { person } }, secret: 'desk', by: 'settings', at })
    await putConnection(tx, { name: 'crm', kind: 'mcp', settings: { url: 'https://crm.example.com', sign_in: 'bearer' }, secret: 'crm', by: 'settings', at })
    await putSecret(tx, { name: 'crm', source: 'vault', reference: 'kv/crm#key', by: 'settings', at })
    await putConnection(tx, { name: 'open', kind: 'mcp', settings: { url: 'https://open.example.com', sign_in: 'none' }, by: 'settings', at })
  })
})

test('a value goes in, holds at once, and what is shown says only who gave it and when', async () => {
  const kept = make()
  const none = { source: 'stored', named: null, kept: null } as const
  expect(await kept.list('finance')).toEqual({
    connections: [
      { name: 'crm', kind: 'mcp', pausedAt: null, isOfPeople: false, secret: { source: 'vault', named: null, kept: null }, functionSecrets: [], eventSecret: null },
      { name: 'desk', kind: 'http', pausedAt: null, isOfPeople: true, secret: none, functionSecrets: [], eventSecret: null },
      { name: 'ledger', kind: 'http', pausedAt: null, isOfPeople: false, secret: none, functionSecrets: [], eventSecret: null },
      { name: 'open', kind: 'mcp', pausedAt: null, isOfPeople: false, secret: null, functionSecrets: [], eventSecret: null },
    ],
    unused: [],
  })
  expect(await kept.put('finance', 'ledger', 'first-MARKER', OLIVIA)).toEqual({ kind: 'kept', wasCut: false })
  expect(await read('ledger')).toEqual({ value: 'first-MARKER', wasCut: false })
  await clock.advance(60_000)
  // what a person copies out of a file often ends with a line break
  expect(await kept.put('finance', 'ledger', 'second-MARKER\r\n', { kind: 'person', id: 'adam' })).toEqual({ kind: 'kept', wasCut: true })
  expect(await read('ledger')).toEqual({ value: 'second-MARKER', wasCut: false })
  const shown = await kept.list('finance')
  expect(shown.connections[2]).toEqual({ name: 'ledger', kind: 'http', pausedAt: null, isOfPeople: false, secret: { source: 'stored', named: null, kept: { changedBy: 'adam', changedAt: clock.now(), hasOldKey: false, endsAt: null, oldUntil: null } }, functionSecrets: [], eventSecret: null })

  const written = await events()
  expect(written.map(({ type, actor, details }) => [type, actor, details])).toEqual([
    ['connection.secret_stored', OLIVIA, { connection: 'ledger', version: 1 }],
    ['connection.secret_stored', { kind: 'person', id: 'adam' }, { connection: 'ledger', version: 2 }],
  ])
  const rows = await sql`select *, encode(ciphertext, 'escape') as bytes from secrets`
  expect(JSON.stringify([shown, written, rows])).not.toContain('MARKER')
})

test('a value for a connection that has none, needs none, or has it elsewhere is refused, and nothing changes', async () => {
  const kept = make()
  const before = await kept.list('finance')
  for (const [name, value, code, words] of [
    ['nothing', 'x', 'no_connection', 'The area has no connection "nothing".'],
    ['open', 'x', 'not_stored', 'signs in without a secret'],
    ['crm', 'x', 'not_stored', 'The settings of the installation say where the secret of "crm" lies.'],
    ['ledger', '', 'not_usable', 'is empty'],
    ['ledger', '\n\r\n', 'not_usable', 'is empty'],
    ['ledger', 'é'.repeat(MOST_BYTES / 2) + 'x', 'not_usable', 'has more than 64 KB'],
  ] as const) {
    const refused = await kept.put('finance', name, value, OLIVIA)
    expect(refused).toMatchObject({ kind: 'refused', code })
    expect((refused as { message: string }).message).toContain(words)
  }
  // the connection belongs to one area
  expect(await kept.put('sales', 'ledger', 'x', OLIVIA)).toMatchObject({ code: 'no_connection' })
  expect(await kept.list('finance')).toEqual(before)
  expect((await kept.list('sales')).connections).toEqual([])
  expect(await kept.put('finance', 'ledger', 'x'.repeat(MOST_BYTES), OLIVIA)).toMatchObject({ kind: 'kept' })
})

test('it is forgotten when an administrator says so, also while a connection needs it, and a place of the settings is not touched', async () => {
  const kept = make()
  await kept.put('finance', 'ledger', 'leaked', OLIVIA)
  const before = (await events()).length
  expect(await kept.remove('sales', 'ledger', OLIVIA)).toBe(false)
  expect(await kept.remove('finance', 'ledger', OLIVIA)).toBe(true)
  await expect(read('ledger')).rejects.toMatchObject({ code: 'not_there' })
  expect(await kept.remove('finance', 'ledger', OLIVIA)).toBe(false)
  expect(await kept.remove('finance', 'crm', OLIVIA)).toBe(false)
  expect((await kept.list('finance')).connections[0]).toMatchObject({ name: 'crm', secret: { source: 'vault' } })
  expect((await events()).slice(before).map(({ type, details }) => [type, details])).toEqual([['connection.secret_removed', { connection: 'ledger' }]])
})

test('an administrator sees which values still need an old key, and which ones no connection needs any more', async () => {
  await make(readRuntimeKeys([OLD])).put('finance', 'ledger', 'of last year', OLIVIA)
  await make().put('finance', 'desk', 'of this year', OLIVIA)
  const secretOf = async (name: string) => (await make().list('finance')).connections.find((one) => one.name === name)?.secret?.kept?.hasOldKey
  expect([await secretOf('ledger'), await secretOf('desk')]).toEqual([true, false])
  await make().put('finance', 'ledger', 'of last year', OLIVIA)
  expect(await secretOf('ledger')).toBe(false)

  await inFinance(async (tx) => {
    await deleteConnection(tx, 'ledger')
    await deleteConnection(tx, 'crm')
  })
  // the place of the settings is no value that lies here
  expect((await make().list('finance')).unused).toEqual([{ name: 'ledger', changedBy: 'olivia', changedAt: clock.now(), hasOldKey: false, endsAt: null, oldUntil: null }])
  expect(await make().remove('finance', 'ledger', OLIVIA)).toBe(true)
  expect((await make().list('finance')).unused).toEqual([])
})

test('the secret of the events says nothing about the sign-in: whose account it is stays known, and a new key makes it unknown', async () => {
  const kept = make()
  await inFinance((tx) => putConnection(tx, { name: 'issues', kind: 'app', settings: { app: 'linear', sign_in: 'key', events: true }, secret: 'issues', by: 'olivia', at: clock.now() }))
  const looks = async () => (await inFinance((tx) => listConnectionLooks(tx))).map(({ account }) => account?.name)
  const look = () => inFinance((tx) => putConnectionLook(tx, { connection: 'issues', of: 'digest', problem: null, account: { id: 'u-1', name: 'Service Desk' }, granted: null, at: clock.now() }))
  await kept.put('finance', 'issues', 'a key', OLIVIA)
  await look()
  const ofEvents = { events: 'a secret of 24 letters or more' }
  expect(await kept.put('finance', 'issues', ofEvents, OLIVIA)).toMatchObject({ kind: 'kept' })
  expect(await looks()).toEqual(['Service Desk'])
  expect(await kept.remove('finance', 'issues', OLIVIA, 'events')).toBe(true)
  // the same key once more, such as after a lost answer
  await kept.put('finance', 'issues', 'a key', OLIVIA)
  expect(await looks()).toEqual(['Service Desk'])
  await kept.put('finance', 'issues', 'another key', OLIVIA)
  expect(await looks()).toEqual([])
  await look()
  expect(await kept.remove('finance', 'issues', OLIVIA)).toBe(true)
  expect(await looks()).toEqual([])
})

// ── When it ends, and the one before beside it (CNX-1) ──────────────────────────────────────────────────────────────

const DAY = 86_400_000
const inDays = (days: number) => new Date(clock.now().getTime() + days * DAY)
/** The system of `ledger` takes two keys at a time, and a value that says so ends on that day, like a certificate. */
const overlapping = () =>
  new KeptSecrets({
    store: t.store, clock, keys: KEYS, mayGoOn: ({ name }) => name === 'ledger',
    look: async (_, value) => (value === 'broken' ? { problem: 'It is broken.' } : { problem: null, endsAt: value.startsWith('until ') ? new Date(value.slice(6)) : null }),
  })
const secrets = () => new AreaSecrets({ store: t.store, clock, keys: KEYS, env: {}, services: {}, log: { warn: () => {} } })
/** Both values that a connector would try now. */
const both = async (from = secrets()) => { const { value, old } = await from.toTry('finance', 'ledger'); return [value, old?.value ?? null] }
const timesOf = async (kept = overlapping()) => { const { endsAt, oldUntil } = (await kept.list('finance')).connections.find(({ name }) => name === 'ledger')!.secret!.kept!; return [endsAt, oldUntil] }

test('a new one with the one before beside it: both are there until the time is over, and then the old one is used by nobody and is deleted', async () => {
  const kept = overlapping()
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  expect([await both(), await timesOf()]).toEqual([['first', null], [null, null]])
  const [endsAt, oldUntil] = [inDays(365), inDays(7)]
  expect(await kept.put('finance', 'ledger', 'second', OLIVIA, { endsAt, oldUntil })).toEqual({ kind: 'kept', wasCut: false })
  expect([await both(), await timesOf()]).toEqual([['second', 'first'], [endsAt, oldUntil]])
  // the same once more, such as after a lost answer, does not push the first one out
  await kept.put('finance', 'ledger', 'second', OLIVIA, { endsAt, oldUntil })
  expect(await both()).toEqual(['second', 'first'])
  // a third one: the second is the one before now, and the first is gone
  await kept.put('finance', 'ledger', 'third', OLIVIA, { oldUntil: inDays(1) })
  expect(await both()).toEqual(['third', 'second'])
  await kept.endOldOnes('finance')
  expect(await both()).toEqual(['third', 'second'])

  await clock.advance(DAY)
  // over at this second, before anybody has cleaned up
  expect([await both(), await timesOf()]).toEqual([['third', null], [null, null]])
  expect(await sql`select old_ciphertext is null as gone from secrets where name = 'ledger'`).toEqual([{ gone: false }] as never)
  await kept.endOldOnes('sales')
  await kept.endOldOnes('finance')
  await kept.endOldOnes('finance')
  expect(await sql`select old_ciphertext is null and old_key_id is null and old_until is null as gone from secrets where name = 'ledger'`).toEqual([{ gone: true }] as never)
  expect((await events()).filter(({ type }) => type !== 'connection.secret_end_set').slice(-4).map(({ type, actor, details }) => [type, actor, details])).toEqual([
    ['connection.secret_stored', OLIVIA, { connection: 'ledger', version: 1 }],
    ['connection.secret_stored', OLIVIA, { connection: 'ledger', version: 2, endsAt: endsAt.toISOString(), oldUntil: oldUntil.toISOString() }],
    ['connection.secret_stored', OLIVIA, { connection: 'ledger', version: 3, oldUntil: expect.any(String) }],
    ['connection.old_secret_ended', { kind: 'system' }, { connection: 'ledger' }],
  ])
})

test('a secret of before ends at the moment in which somebody gives the same connection a new one: nobody waits for the other one', async () => {
  const kept = overlapping()
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  await kept.put('finance', 'ledger', 'second', OLIVIA, { oldUntil: inDays(1) })
  await clock.advance(2 * DAY)
  const { ended } = await sql.begin(async (tx) => {
    // the area first, and then the secret, as whoever gives one does it
    await tx`select 1 from areas where id = 'finance' for no key update`
    const ended = kept.endOldOnes('finance')
    while ((await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length === 0) await Bun.sleep(2)
    await tx`select 1 from secrets where name = 'ledger' for update`
    return { ended }
  })
  await ended
  expect(await sql`select old_ciphertext is null as gone from secrets where name = 'ledger'`).toEqual([{ gone: true }] as never)
})

test('without a word about it the one before ends at once, and an administrator can end it sooner', async () => {
  const kept = overlapping()
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  await kept.put('finance', 'ledger', 'second', OLIVIA)
  expect(await both()).toEqual(['second', null])
  await kept.put('finance', 'ledger', 'third', OLIVIA, { oldUntil: inDays(30) })
  expect(await both()).toEqual(['third', 'second'])
  expect([await kept.endOld('sales', 'ledger', OLIVIA), await kept.endOld('finance', 'nothing', OLIVIA), await kept.endOld('finance', 'ledger', OLIVIA), await kept.endOld('finance', 'ledger', OLIVIA)]).toEqual([false, false, true, false])
  expect(await both()).toEqual(['third', null])
  expect((await events()).at(-1)).toMatchObject({ type: 'connection.old_secret_ended', actor: OLIVIA, details: { connection: 'ledger' } })
  // a new one after a leak: the leaked one is gone in the same moment
  await kept.put('finance', 'ledger', 'fourth', OLIVIA, { oldUntil: inDays(30) })
  await kept.put('finance', 'ledger', 'fifth', OLIVIA)
  expect(await both()).toEqual(['fifth', null])
  await kept.put('finance', 'ledger', 'sixth', OLIVIA, { oldUntil: inDays(30) })
  await kept.remove('finance', 'ledger', OLIVIA)
  await expect(both()).rejects.toMatchObject({ code: 'not_there' })
})

test('times that cannot be are refused with the field, and nothing changes', async () => {
  const kept = overlapping()
  await kept.put('finance', 'desk', 'first', OLIVIA)
  const refused = async (name: string, times: SecretTimes, value = 'second') => { const answer = await kept.put('finance', name, value, OLIVIA, times); return answer.kind === 'refused' ? [answer.code, answer.time ?? null] : answer.kind }
  expect(await refused('ledger', { oldUntil: inDays(7) })).toEqual(['wrong_time', 'oldUntil'])
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  expect(await refused('ledger', { endsAt: clock.now() })).toEqual(['wrong_time', 'endsAt'])
  expect(await refused('ledger', { oldUntil: inDays(-1) })).toEqual(['wrong_time', 'oldUntil'])
  expect(await refused('ledger', { oldUntil: new Date(inDays(MOST_OLD_DAYS).getTime() + 1) })).toEqual(['wrong_time', 'oldUntil'])
  // an account with a password has one, and too many wrong ones lock it
  expect(await refused('desk', { oldUntil: inDays(7) })).toEqual(['wrong_time', 'oldUntil'])
  expect(await refused('ledger', { oldUntil: inDays(7) }, 'broken')).toEqual(['not_right', null])
  expect([await both(), await timesOf()]).toEqual([['first', null], [null, null]])
  expect(await refused('ledger', { oldUntil: inDays(MOST_OLD_DAYS) })).toBe('kept')
})

test('its end can be written later, and one that says its own end holds no longer than that', async () => {
  const kept = overlapping()
  const setEnd = async (endsAt: Date | null, name = 'ledger') => { const answer = await kept.setEnd('finance', name, endsAt, OLIVIA); return answer.kind === 'refused' ? answer.code : answer.kind }
  expect([await setEnd(inDays(9)), await setEnd(inDays(9), 'crm'), await setEnd(inDays(9), 'nothing')]).toEqual(['no_connection', 'no_connection', 'no_connection'])
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  await kept.put('finance', 'ledger', 'second', OLIVIA, { oldUntil: inDays(7) })
  expect([await setEnd(inDays(90)), await timesOf()]).toEqual(['kept', [inDays(90), inDays(7)]])
  const count = (await events()).length
  // nothing is new, so nothing is written down
  expect([await setEnd(inDays(90)), (await events()).length - count]).toEqual(['kept', 0])
  expect([await setEnd(inDays(-1)), await timesOf()]).toEqual(['wrong_time', [inDays(90), inDays(7)]])
  expect([await setEnd(null), await timesOf()]).toEqual(['kept', [null, inDays(7)]])
  expect((await events()).slice(count - 1).map(({ type, details }) => [type, details])).toEqual([
    ['connection.secret_end_set', { connection: 'ledger', endsAt: inDays(90).toISOString() }],
    ['connection.secret_end_set', { connection: 'ledger', endsAt: null }],
  ])
  // the value itself, and who gave it, did not change
  expect(await inFinance((tx) => getSecret(tx, 'ledger'))).toMatchObject({ version: 2, changedBy: 'olivia' })

  const own = inDays(20)
  await kept.put('finance', 'ledger', `until ${own.toISOString()}`, OLIVIA, { endsAt: inDays(400) })
  expect(await timesOf()).toEqual([own, null])
  expect([await setEnd(inDays(10)), await timesOf()]).toEqual(['kept', [inDays(10), null]])
  expect([await setEnd(null), await timesOf()]).toEqual(['kept', [own, null]])
})

test('two administrators write another end at the same moment: the one that stands there was the first, and the other one hears of it', async () => {
  const kept = overlapping()
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  let was: Date | null = null
  for (let round = 0; round < 20; round++) {
    const wishes = [inDays(30 + round), inDays(90 + round)]
    const answers = await Promise.all(wishes.map((wish, index) => overlapping().setEnd('finance', 'ledger', wish, index === 0 ? OLIVIA : { kind: 'person', id: 'adam' }, null, was)))
    expect(answers.map((answer) => (answer.kind === 'refused' ? answer.code : answer.kind)).toSorted()).toEqual(['changed', 'kept'])
    was = wishes[answers.findIndex(({ kind }) => kind === 'kept')]!
    expect((await timesOf())[0]).toEqual(was)
  }
})

test('two administrators give a new one at the same moment: one of them is there whole, and the one before it is the other one or the first', async () => {
  const kept = overlapping()
  for (let round = 0; round < 10; round++) {
    await kept.put('finance', 'ledger', 'first', OLIVIA)
    const until = inDays(7)
    const answers = await Promise.all(['olivia', 'adam'].map((id) => overlapping().put('finance', 'ledger', `of ${id}`, { kind: 'person', id }, { oldUntil: until })))
    expect(answers.map(({ kind }) => kind)).toEqual(['kept', 'kept'])
    const [value, old] = await both()
    expect([['of olivia', 'of adam'], ['of adam', 'of olivia']]).toContainEqual([value!, old!])
    expect(await inFinance((tx) => getSecret(tx, 'ledger'))).toMatchObject({ changedBy: value!.slice(3) })
  }
})

test('the operators hear once that the system does not take the new one, and by when it has to', async () => {
  const kept = overlapping()
  await kept.put('finance', 'ledger', 'first-MARKER', OLIVIA)
  await kept.put('finance', 'ledger', 'second-MARKER', OLIVIA, { oldUntil: new Date('2027-04-06T10:30:00Z') })
  const from = secrets()
  for (let i = 0; i < 3; i++) (await from.toTry('finance', 'ledger')).old!.used()
  await Bun.sleep(50)
  const troubles = await inFinance((tx) => listTroubles(tx))
  expect(troubles).toMatchObject([{ code: 'secret.new_refused', about: { secret: 'ledger' } }])
  expect(JSON.stringify(troubles)).not.toContain('MARKER')
  // in the time of the area
  expect(troubles[0]!.message).toContain('ledger')
  expect(troubles[0]!.message).toMatch(/2027/)
})

test('that news ends with another secret, with the end of the one before and with the secret itself, and an old call does not bring it back', async () => {
  const kept = overlapping()
  const said = async () => (await inFinance((tx) => listTroubles(tx))).map(({ code }) => code)
  /** A call has read both, and the system refuses the new one. */
  const refuse = async (from = secrets()) => { const { old } = await from.toTry('finance', 'ledger'); return async () => { old!.used(); await Bun.sleep(50); return said() } }
  const isWrong = ['secret.new_refused']
  const giveWrong = async (value: string) => kept.put('finance', 'ledger', value, OLIVIA, { oldUntil: inDays(7) })
  const from = secrets()
  await kept.put('finance', 'ledger', 'first', OLIVIA)
  await giveWrong('wrong')
  expect(await (await refuse(from))()).toEqual(isWrong)
  // the same request once more gives no other one, so it is as true as before
  await giveWrong('wrong')
  expect(await said()).toEqual(isWrong)
  const late = await refuse()
  await kept.put('finance', 'ledger', 'right', OLIVIA)
  expect(await said()).toEqual([])
  expect(await late()).toEqual([])

  // the next one that is wrong is news at once, also within the minutes in which nobody hears the same thing twice
  await giveWrong('wrong too')
  expect(await (await refuse(from))()).toEqual(isWrong)
  expect([await kept.endOld('finance', 'ledger', OLIVIA), await said()]).toEqual([true, []])
  await giveWrong('wrong as well')
  expect(await (await refuse(from))()).toEqual(isWrong)
  expect([await kept.remove('finance', 'ledger', OLIVIA), await said()]).toEqual([true, []])
})

test('one whose old key is gone from the settings: the new one works, and the old one is as good as ended', async () => {
  await new KeptSecrets({ store: t.store, clock, keys: readRuntimeKeys([OLD]), mayGoOn: () => true }).put('finance', 'ledger', 'first', OLIVIA)
  await new KeptSecrets({ store: t.store, clock, keys: KEYS, mayGoOn: () => true }).put('finance', 'ledger', 'second', OLIVIA, { oldUntil: inDays(7) })
  expect(await both()).toEqual(['second', 'first'])
  const without = new AreaSecrets({ store: t.store, clock, keys: readRuntimeKeys([NEW]), env: {}, services: {}, log: { warn: () => {} } })
  expect(await both(without)).toEqual(['second', null])
})
