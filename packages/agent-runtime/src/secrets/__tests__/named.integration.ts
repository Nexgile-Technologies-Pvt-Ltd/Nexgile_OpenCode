/** The named secrets of an area (TOL-1) with the real tables, the real record of the area and made-up key services: giving a value, a new one beside it, and the end of the one before. */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { aboutKey, madeUpKeyText, madeUpPublicText } from '@nexgile/protect'
import type { AreaActor } from '../../store/index.ts'
import { readRuntimeKeys } from '../../record/index.ts'
import { getSecret, listAreaEvents, listTroubles, putSecret } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { madeUpGoogle, madeUpVault } from '../../testing/key-services.ts'
import { AreaSecrets, forgetNamedSecret, FRESH_MS, HOLDS_MS, keyServices, KeptSecrets, localSecrets, type Looks, MOST_BYTES, MOST_KEPT_KEYS, NamedSecrets, type PlaceOfNamed, rowOfNamed, rowOfNext, secretServicesSettings } from '../index.ts'

const KEYS = readRuntimeKeys([{ id: 'k-2027', key: Buffer.alloc(32, 7).toString('base64') }, { id: 'k-2026', key: Buffer.alloc(32, 6).toString('base64') }])
/** As it was before the Runtime got a newer key, and when somebody has taken the older one out of the settings. */
const [BEFORE, WITHOUT] = [{ current: 'k-2026', keys: KEYS.keys }, readRuntimeKeys([{ id: 'k-2027', key: Buffer.alloc(32, 7).toString('base64') }])]
const ADAM: AreaActor = { kind: 'person', id: 'adam' }
const PIPELINE: AreaActor = { kind: 'access_key', id: 'deploy-1' }
const EFFECT = 'nothing works'
const HOUR = 3_600_000

let t: TestStore
let sql: SQL
let clock: ManualClock
let secrets: AreaSecrets
let named: NamedSecrets
let vault: ReturnType<typeof madeUpVault>
let google: ReturnType<typeof madeUpGoogle>
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
}, 60_000)
afterAll(async () => {
  await sql.close()
  await t.drop()
})
beforeEach(async () => {
  ;[vault, google] = [madeUpVault(), madeUpGoogle()]
  await Promise.all([vault.service.open(), google.service.open()])
  clock = new ManualClock(new Date('2027-03-01T09:00:00Z'))
  make()
  await sql.unsafe('delete from secrets; delete from named_secrets; delete from area_events; delete from troubles')
})
afterEach(() => Promise.all([vault.service.close(), google.service.close()]))

/** Another program with the same database: it has nothing in its memory. */
function make(keys = KEYS): { secrets: AreaSecrets; named: NamedSecrets } {
  const services = keyServices(
    secretServicesSettings.parse({ vault: { address: vault.service.url, access: { token: { env: 'VAULT' } } }, google: { project: 'acme-agents', address: google.service.url, access: { serviceAccount: { env: 'GOOGLE' } } } }),
    { fetch: (input, init) => fetch(input, init), own: localSecrets({ VAULT: 't-root', GOOGLE: google.account() }), now: () => clock.now() },
  )
  secrets = new AreaSecrets({ store: t.store, clock, keys, env: { SHOP_KEY: 'of the variable' }, services, log: { warn: () => {} } })
  named = new NamedSecrets({ store: t.store, clock, keys, secrets, services })
  return { secrets, named }
}
const inFinance = <T>(run: Parameters<typeof t.store.inArea<T>>[1]) => t.store.inArea('finance', run)
const give = (value: string, name = 'shop-key', by = ADAM) => inFinance((tx) => named.putFirst(tx, 'finance', name, value, by))
/** What a place that uses it reads. */
const read = (from = secrets, name = 'shop-key') => from.readPlace('finance', 'shop', { source: 'named', reference: name }, EFFECT)
const both = (from = secrets) => from.readBoth('finance', 'shop', { source: 'named', reference: 'shop-key' }, EFFECT)
const one = async () => (await named.list('finance', 'shop-key')).get('shop-key') ?? null
const events = async () => (await inFinance((tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('secret.')).reverse().map(({ type, actor, details }) => [type, actor, details])
const looks = (of: string, states: Record<string, Looks['places'][number]['state']>): Looks => ({ of, at: clock.now().toISOString(), places: Object.entries(states).map(([id, state]) => ({ id, state, message: null })) })
/** A new value that every place has taken. */
async function wait(value: string, { place = 'stored' as PlaceOfNamed, by = ADAM, keepHours = 24, states = { 'connections.shop': 'works' } as Parameters<typeof looks>[1] } = {}): Promise<string> {
  const put = await named.putNext('finance', 'shop-key', place, value, { keepHours }, by)
  if (put.kind !== 'waits') throw new Error(JSON.stringify(put))
  expect(await named.putLooks('finance', 'shop-key', looks(put.id, states), by)).toBe(true)
  return put.id
}
const take = (id: string, more: { place?: PlaceOfNamed; anyway?: string; uses?: string[]; by?: AreaActor } = {}) =>
  named.take('finance', 'shop-key', more.place ?? 'stored', { id, anyway: more.anyway ?? null, usedNow: async () => more.uses ?? ['connections.shop'] }, more.by ?? ADAM)

describe('a value', () => {
  test('goes in, holds for every place that names it, and never comes out again', async () => {
    expect(await give('first-MARKER\n')).toBeNull()
    expect(await read()).toBe('first-MARKER')
    const shown = await one()
    expect(shown).toEqual({ value: { by: 'adam', at: clock.now(), hasOldKey: false, isOwn: true }, oldUntil: null, next: null, usedAt: clock.now() })
    expect(await events()).toEqual([['secret.value_given', ADAM, { named: 'shop-key' }]])
    // another area has none of this name
    expect(await secrets.readPlace('hr', 'shop', { source: 'named', reference: 'shop-key' }, EFFECT).catch(({ code }) => code)).toBe('not_there')
    expect((await named.list('hr')).size).toBe(0)
  })

  test('that is no secret is refused with the reason, and nothing is kept', async () => {
    for (const [value, words] of [['', 'is empty'], ['\n\n', 'is empty'], ['x'.repeat(MOST_BYTES + 1), 'has more than 64 KB'], ['a\0b', 'a sign in it that nobody can see']] as const) {
      expect(await give(value)).toMatchObject({ kind: 'refused', code: 'not_usable', message: expect.stringContaining(words) })
    }
    expect(await one()).toBeNull()
    expect(await events()).toEqual([])
    // the longest one there is, with lines
    const long = `${'ü'.repeat(MOST_BYTES / 2 - 5)}\nline 2\n`.slice(0, MOST_BYTES / 2)
    expect(await give(long)).toBeNull()
    expect(await read()).toBe(long.replace(/\n$/, ''))
  })

  test('is noted as used once a minute by a program, and not by whoever only looks', async () => {
    await give('first')
    await secrets.lookAtNamedOne('finance', 'shop-key')
    await secrets.lookAtPlace('finance', 'shop', { source: 'named', reference: 'shop-key' })
    expect((await one())!.usedAt).toBeNull()
    await read()
    const at = clock.now()
    await clock.advance(30_000)
    await read()
    expect((await one())!.usedAt).toEqual(at)
    await clock.advance(31_000)
    await read()
    expect((await one())!.usedAt).toEqual(clock.now())
    // a slower copy of the program does not turn the time back
    clock.jump(new Date(clock.now().getTime() - 10_000))
    await read(make().secrets)
    expect((await one())!.usedAt!.getTime()).toBe(clock.now().getTime() + 10_000)
  })

  test('that nobody has given stops only whoever needs it, and the operators hear of it once', async () => {
    expect(await read().catch(({ code }) => code)).toBe('not_there')
    expect(await read().catch(({ code }) => code)).toBe('not_there')
    const [trouble, ...more] = await inFinance((tx) => listTroubles(tx))
    expect(more).toEqual([])
    expect(trouble).toMatchObject({ code: 'secret.unreadable', about: { secret: 'shop' }, message: expect.stringContaining('The area has no secret with the name "shop-key", or nobody has given its value yet.') })
  })
})

describe('a new value', () => {
  test('stands beside the one that holds until somebody takes it, and the one before goes on for the time that was chosen', async () => {
    await give('first')
    const id = await wait('second', { keepHours: 2 })
    expect(await read()).toBe('first')
    expect((await one())!.next).toEqual({ id, by: 'adam', at: clock.now(), keepHours: 2, looks: looks(id, { 'connections.shop': 'works' }) })
    await clock.advance(HOUR)
    expect(await take(id, { by: PIPELINE })).toEqual({ kind: 'renewed', oldUntil: new Date(clock.now().getTime() + 2 * HOUR) })
    // whoever checks a signature takes both, and another program has them at once too
    for (const from of [secrets, make().secrets]) expect(await both(from)).toEqual(['second', 'first'])
    // whoever says that it holds from now on has not given it: the value stays the one of whoever has typed it
    expect(await one()).toMatchObject({ value: { by: 'adam' }, next: null, oldUntil: new Date(clock.now().getTime() + 2 * HOUR) })
    await clock.advance(2 * HOUR)
    expect(await both()).toEqual(['second'])
    expect((await one())!.oldUntil).toBeNull()
    expect(await events()).toEqual([
      ['secret.value_given', ADAM, { named: 'shop-key' }],
      ['secret.new_put', ADAM, { named: 'shop-key', keepHours: 2 }],
      ['secret.new_tested', ADAM, { named: 'shop-key', works: 1, refused: [], noAnswer: [], notTried: [] }],
      ['secret.renewed', PIPELINE, { named: 'shop-key', number: id, oldUntil: '2027-03-01T12:00:00.000Z' }],
    ])
  })

  test('is taken only when every place that uses the secret now has said yes to this very value', async () => {
    await give('first')
    const id = await wait('second', { states: { 'connections.shop': 'works', 'connections.returns': 'refused', 'modelConnections.eu#key': 'no_answer', 'eventAddresses.orders': 'cannot_try' } })
    const uses = ['connections.shop', 'connections.returns', 'modelConnections.eu#key', 'eventAddresses.orders']
    expect(await take(id, { uses })).toEqual({ kind: 'refused', code: 'places_missing', message: '2 places have not taken the new value.', places: ['connections.returns', 'modelConnections.eu#key'] })
    // one that came after the test has not been asked
    expect(await take(id, { uses: ['connections.shop', 'channels.slack#botToken'] })).toMatchObject({ code: 'places_missing', places: ['channels.slack#botToken'] })
    expect(await read()).toBe('first')
    // another value counts as not tested, whatever the one before it did
    const other = await named.putNext('finance', 'shop-key', 'stored', 'third', { replaces: id }, ADAM)
    expect(other).toMatchObject({ kind: 'waits' })
    expect((await one())!.next!.looks).toBeNull()
    expect(await take((other as { id: string }).id)).toMatchObject({ code: 'places_missing' })
    expect(await take(id)).toMatchObject({ code: 'nothing_waits' })
    // with a reason it is taken all the same, and the record says so
    expect(await take((other as { id: string }).id, { uses, anyway: 'The shop is closed today' })).toMatchObject({ kind: 'renewed' })
    expect((await events()).at(-1)).toEqual(['secret.renewed', ADAM, { named: 'shop-key', number: (other as { id: string }).id, oldUntil: '2027-03-02T09:00:00.000Z', without: uses, reason: 'The shop is closed today' }])
    expect(await read()).toBe('third')
  })

  test('twice the same request changes nothing, and two people at once do not write over each other', async () => {
    await give('first')
    expect(await named.putNext('finance', 'shop-key', 'stored', 'first', {}, ADAM)).toMatchObject({ code: 'same' })
    const [one, other] = await Promise.all([named.putNext('finance', 'shop-key', 'stored', 'second', {}, ADAM), named.putNext('finance', 'shop-key', 'stored', 'second', {}, ADAM)])
    expect(one).toEqual(other)
    const { id } = one as { id: string }
    const eve: AreaActor = { kind: 'person', id: 'eve' }
    expect(await named.putNext('finance', 'shop-key', 'stored', 'of Eve', {}, eve)).toMatchObject({ kind: 'refused', code: 'waits_already' })
    expect(await named.putLooks('finance', 'shop-key', looks(id, { 'connections.shop': 'works' }), ADAM)).toBe(true)
    expect(await named.putLooks('finance', 'shop-key', looks('9.1', { 'connections.shop': 'works' }), ADAM)).toBe(false)
    const [first, again] = await Promise.all([take(id), take(id)])
    expect(first).toMatchObject({ kind: 'renewed' })
    expect(again).toEqual(first)
    expect((await events()).filter(([type]) => type === 'secret.renewed' || type === 'secret.new_put')).toHaveLength(2)
    // the one before is the first one, and not the new one a second time
    expect(await both()).toEqual(['second', 'first'])
  })

  test('goes away again, and one more time it is there to be tested', async () => {
    await give('first')
    expect(await named.dropNext('finance', 'shop-key', ADAM)).toBe(false)
    const id = await wait('second')
    expect(await named.toTry('finance', 'shop-key')).toEqual({ id, value: 'second' })
    // somebody who looks at an older one throws nothing away that they have not seen
    expect(await named.dropNext('finance', 'shop-key', ADAM, 'the one before')).toBe('other')
    expect(await named.toTry('finance', 'shop-key')).toEqual({ id, value: 'second' })
    expect(await named.dropNext('finance', 'shop-key', ADAM, id)).toBe(true)
    expect(await named.dropNext('finance', 'shop-key', ADAM, id)).toBe(false)
    expect(await named.toTry('finance', 'shop-key')).toEqual({ id: null, value: 'first' })
    expect(await take(id)).toMatchObject({ code: 'nothing_waits' })
    expect(await read()).toBe('first')
    // one with the same number of its row is another one
    await clock.advance(1000)
    expect(await wait('second')).not.toBe(id)
  })

  test('without a time for the one before ends that one at once, and by hand it ends too', async () => {
    await give('first')
    expect(await take(await wait('second', { keepHours: 0 }))).toEqual({ kind: 'renewed', oldUntil: null })
    expect(await both()).toEqual(['second'])
    expect(await named.endOld('finance', 'shop-key', ADAM)).toBe(false)
    await take(await wait('third'))
    expect(await both()).toEqual(['third', 'second'])
    expect(await named.endOld('finance', 'shop-key', ADAM)).toBe(true)
    expect(await both()).toEqual(['third'])
    await take(await wait('fourth', { keepHours: 1 }))
    await clock.advance(HOUR)
    await new KeptSecrets({ store: t.store, clock, keys: KEYS }).endOldOnes('finance')
    expect((await events()).filter(([type]) => type === 'secret.old_ended')).toEqual([['secret.old_ended', ADAM, { named: 'shop-key' }], ['secret.old_ended', { kind: 'system' }, { named: 'shop-key' }]])
    expect((await inFinance((tx) => getSecret(tx, rowOfNamed('shop-key'))))!.old).toBeNull()
  })

  test('for a secret without one holds at once, and one in a variable is only read', async () => {
    expect(await named.putNext('finance', 'shop-key', 'stored', 'first', {}, ADAM)).toEqual({ kind: 'holds' })
    expect(await read()).toBe('first')
    expect(await named.putNext('finance', 'shop-key', { env: 'SHOP_KEY' }, 'x', {}, ADAM)).toMatchObject({ code: 'only_read' })
    expect(await named.putNext('finance', 'shop-key', { file: '/run/secrets/x' }, 'x', {}, ADAM)).toMatchObject({ code: 'only_read' })
  })

  test('that was encrypted with an older key goes on, the page says so, and a new one has the newest key', async () => {
    make(BEFORE)
    await give('first')
    const waits = await wait('second')
    make()
    expect(await read()).toBe('first')
    expect((await one())!.value).toMatchObject({ hasOldKey: true })
    await take(waits)
    expect(await both()).toEqual(['second', 'first'])
    expect((await one())!.value).toMatchObject({ hasOldKey: false })
  })

  test('takes the place of one that nobody can open any more, because its key is gone', async () => {
    make(BEFORE)
    await give('first')
    make(WITHOUT)
    expect(await read().catch(({ code }) => code)).toBe('away')
    await take(await wait('second'))
    // the one before is as good as ended
    expect(await both()).toEqual(['second'])
  })

  test('is not there any more after an older backup is put back: the one of that day holds, and it is renewed once more', async () => {
    await give('first')
    const backup = await sql`select (select jsonb_agg(to_jsonb(s)) from secrets s) as secrets, (select jsonb_agg(to_jsonb(n)) from named_secrets n) as named`
    await take(await wait('second'))
    await wait('third')
    expect(await read()).toBe('second')
    await sql.unsafe('delete from secrets; delete from named_secrets')
    await sql`insert into secrets select * from jsonb_populate_recordset(null::secrets, ${backup[0].secrets})`
    await sql`insert into named_secrets select * from jsonb_populate_recordset(null::named_secrets, ${backup[0].named ?? []})`
    // the program that ran all the time has nothing of it in its memory
    expect(await both()).toEqual(['first'])
    expect((await one())!.next).toBeNull()
    await take(await wait('second'))
    expect(await both()).toEqual(['second', 'first'])
  })

  test('is tried in one place without the others noticing it, and nobody is told what goes wrong', async () => {
    await give('first')
    const trying = secrets.trying('finance', 'shop-key', 'second\n')
    expect(await both(trying)).toEqual(['second'])
    expect(await read()).toBe('first')
    // only this secret has another value there, and only in this area
    await give('of another', 'other-key')
    expect(await read(trying, 'other-key')).toBe('of another')
    expect(await read(trying, 'no-key').catch(({ code }) => code)).toBe('not_there')
    expect(await trying.readPlace('hr', 'shop', { source: 'named', reference: 'shop-key' }, EFFECT).catch(({ code }) => code)).toBe('not_there')
    expect(await inFinance((tx) => listTroubles(tx))).toEqual([])
  })
})

describe('a secret in a key service', () => {
  const VAULT: PlaceOfNamed = { vault: 'secret/data/finance/ledger#key' }
  const GOOGLE: PlaceOfNamed = { google: 'finance-ledger' }
  const lies = (source: 'vault' | 'google' | 'environment', reference: string) => inFinance((tx) => putSecret(tx, { name: rowOfNamed('shop-key'), source, reference, by: 'settings', at: clock.now() }))

  test('is renewed there, and the one before goes on here beside it', async () => {
    for (const [place, source, reference, first] of [[VAULT, 'vault', 'secret/data/finance/ledger#key', 'vault-value-1'], [GOOGLE, 'google', 'finance-ledger', 'google-value-1']] as const) {
      await sql.unsafe('delete from secrets; delete from named_secrets')
      await lies(source, reference)
      expect(await both()).toEqual([first])
      expect((await one())!.value).toBeNull()
      const id = await wait('second', { place })
      expect(await both()).toEqual([first])
      expect(await take(id, { place })).toMatchObject({ kind: 'renewed' })
      // the program that has asked a moment ago and another one: both have the new one at once
      for (const from of [secrets, make().secrets]) expect(await both(from)).toEqual(['second', first])
      expect((await one())!.value).toMatchObject({ by: 'adam', isOwn: false })
      expect((await inFinance((tx) => getSecret(tx, rowOfNext('shop-key'))))).toBeNull()
      await clock.advance(25 * HOUR)
      expect(await both()).toEqual(['second'])
    }
    expect(google.secrets['finance-ledger']).toBe('second')
    expect(vault.secrets['finance/ledger']).toEqual({ key: 'second', port: 443 })
  })

  test('that lets the Runtime only read, or is away, stays as it is', async () => {
    const place: PlaceOfNamed = { google: 'finance-read-only' }
    await lies('google', 'finance-read-only')
    const id = await wait('second', { place })
    expect(await take(id, { place })).toMatchObject({ kind: 'refused', code: 'place_says_no', message: expect.stringContaining('"Secret Manager Secret Version Adder"') })
    google.service.fault = { status: 503 }
    expect(await take(id, { place })).toMatchObject({ code: 'place_says_no', message: 'Google Secret Manager has a problem (HTTP 503).' })
    google.service.fault = 'none'
    expect(await both(make().secrets)).toEqual(['only to read'])
    expect((await one())!.next!.id).toBe(id)
    expect((await one())!.oldUntil).toBeNull()
    expect((await events()).filter(([type]) => type === 'secret.renewed')).toEqual([])
  })

  test('that ends in the middle is done with the next try, and the first value is not lost', async () => {
    await lies('google', 'finance-ledger')
    const id = await wait('second', { place: GOOGLE })
    // the new one is there, and the program ends before it could write that down
    const inArea = t.store.inArea.bind(t.store)
    const dying = new NamedSecrets({ store: { inArea: (area, run, name) => (name === 'named_secrets.taken' ? Promise.reject(new Error('gone')) : inArea(area, run, name)) }, clock, keys: KEYS, secrets, services: { google: { read: async () => google.secrets['finance-ledger']!, write: async (_, value) => void (google.secrets['finance-ledger'] = value) } } })
    await expect(dying.take('finance', 'shop-key', GOOGLE, { id, usedNow: async () => ['connections.shop'] }, ADAM)).rejects.toThrow('gone')
    expect(google.secrets['finance-ledger']).toBe('second')
    make()
    expect(await both()).toEqual(['second', 'google-value-1'])
    expect(await take(id, { place: GOOGLE })).toMatchObject({ kind: 'renewed' })
    expect(await both()).toEqual(['second', 'google-value-1'])
    expect((await one())!.next).toBeNull()
    expect((await events()).filter(([type]) => type === 'secret.renewed')).toHaveLength(1)
  })

  test('says on its page whether the service answers, and how long the value that was read last goes on', async () => {
    const look = (from = secrets) => from.lookOutside('finance', 'shop-key')
    expect(await look()).toBeNull()
    vault.secrets['finance/ledger'] = { key: 'vault-value-1' }
    await lies('vault', VAULT.vault)
    const readAt = clock.now()
    expect(await look()).toEqual({ state: 'answers' })
    vault.service.fault = { status: 503 }
    await clock.advance(10 * 60_000)
    const held = { state: 'held' as const, readAt, until: new Date(readAt.getTime() + HOLDS_MS) }
    expect(await look()).toEqual(held)
    expect(await read()).toBe('vault-value-1')
    // within the same half minute nobody asks the service again, and the page says the same
    expect(await look()).toEqual(held)
    await clock.advance(5 * 60_000)
    expect(await look()).toEqual({ state: 'away' })
    expect(await read().catch(({ code }) => code)).toBe('away')
    vault.service.fault = 'none'
    expect(await look()).toEqual({ state: 'answers' })
    // it answers, and has no such value any more: that is no reason to wait
    delete vault.secrets['finance/ledger']
    await clock.advance(FRESH_MS)
    expect(await look()).toEqual({ state: 'wrong', message: expect.stringContaining('There is no "secret/data/finance/ledger" in Vault') })
    // whoever looks is no program that uses it
    expect((await one())!.usedAt).toEqual(new Date(readAt.getTime() + 10 * 60_000))
  })

  test('and whose service takes too long does not keep whoever opens the page', async () => {
    let answers = Promise.withResolvers<string>()
    const slow = new AreaSecrets({ store: t.store, clock, keys: KEYS, env: {}, services: { vault: { read: () => answers.promise } } as never, log: { warn: () => {} } })
    await lies('vault', VAULT.vault)
    expect(await slow.lookOutside('finance', 'shop-key')).toEqual({ state: 'away' })
    answers.resolve('vault-value-1')
    expect(await read(slow)).toBe('vault-value-1')
    answers = Promise.withResolvers()
    const readAt = clock.now()
    await clock.advance(FRESH_MS)
    expect(await slow.lookOutside('finance', 'shop-key')).toEqual({ state: 'held', readAt, until: new Date(readAt.getTime() + HOLDS_MS) })
    answers.resolve('vault-value-1')
  })

  test('that the Runtime cannot read is wrong on its page at once', async () => {
    await lies('environment', 'NOT_SET')
    expect(await secrets.lookOutside('finance', 'shop-key')).toEqual({ state: 'wrong', message: 'The variable "NOT_SET" is not set.' })
    await lies('environment', 'SHOP_KEY')
    expect(await secrets.lookOutside('finance', 'shop-key')).toEqual({ state: 'answers' })
    await give('typed here', 'other-key')
    expect(await secrets.lookOutside('finance', 'other-key')).toBeNull()
  })
})

test('no value stands in plain text in any table, and none in the record', async () => {
  const MARKED = Array.from({ length: 50 }, (_, at) => `MARKED-${at}-${'x'.repeat(at)}`)
  await give(MARKED[0]!)
  for (const value of MARKED.slice(1)) await take(await wait(value, { place: 'stored', keepHours: 1 }))
  await wait('MARKED-that-waits')
  const tables = (await sql<{ name: string }[]>`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`).map(({ name }) => name)
  expect(tables).toContain('named_secrets')
  for (const table of tables) {
    const [{ found }] = (await sql.unsafe(`select count(*)::int as found from "${table}" t where to_jsonb(t)::text like '%MARKED-%'`)) as [{ found: number }]
    expect([table, found]).toEqual([table, 0])
  }
})

describe('a key for steps that encrypt and sign', () => {
  const key = (name: string) => madeUpKeyText(name, 'aes-256-gcm')
  const number = async (text: string) => (await aboutKey(text)).id
  const renew = async (value: string, { place = 'stored' as PlaceOfNamed, purposes = ['lock'] as Array<'lock' | 'sign'>, keepHours = 24 } = {}) => {
    const put = await named.putNext('finance', 'shop-key', place, value, { keepHours, purposes }, ADAM)
    if (put.kind !== 'waits') throw new Error(JSON.stringify(put))
    return named.take('finance', 'shop-key', place, { id: put.id, usedNow: async () => [], purposes }, ADAM)
  }
  const kept = async (from = secrets) => (await from.keptOf('finance', 'shop-key')).map(({ value }) => value)

  test('stays after it was renewed, for as long as nobody deletes it, and opens what was locked with it', async () => {
    await give(key('one'))
    for (const next of ['two', 'three']) {
      clock.advance(HOUR)
      expect(await renew(key(next))).toMatchObject({ kind: 'renewed' })
    }
    clock.advance(400 * 24 * HOUR)
    expect(await both()).toEqual([key('three')])
    expect(await kept()).toEqual([key('two'), key('one')])
    expect(await named.keptKeys('finance', 'shop-key')).toEqual([
      { id: await number(key('two')), by: 'adam', at: new Date('2027-03-01T11:00:00Z') }, { id: await number(key('one')), by: 'adam', at: new Date('2027-03-01T10:00:00Z') },
    ])
    // the page of the secrets and the one of the connections know nothing of them
    expect([...(await named.list('finance')).keys()]).toEqual(['shop-key'])
    expect((await new KeptSecrets({ store: t.store, clock, keys: KEYS }).list('finance')).unused).toEqual([])

    expect(await named.dropKept('finance', 'shop-key', await number(key('one')), ADAM)).toBe(true)
    expect(await named.dropKept('finance', 'shop-key', await number(key('one')), ADAM)).toBe(false)
    expect(await kept()).toEqual([key('two')])
    expect((await events()).at(-1)).toEqual(['secret.old_key_deleted', ADAM, { named: 'shop-key', number: await number(key('one')) }])
    // nothing in the record or in the tables is a key
    const all = JSON.stringify(await sql`select (select json_agg(e) from area_events e) as events, (select json_agg(s) from secrets s) as rows`)
    for (const one of ['one', 'two', 'three']) expect(all).not.toContain(key(one))
  })

  test('that only signs ends with the time that was chosen, so nobody signs with one that somebody has found', async () => {
    await give(key('one'))
    await renew(key('two'), { purposes: ['sign'] })
    expect([await both(), await kept()]).toEqual([[key('two'), key('one')], []])
    clock.advance(25 * HOUR)
    expect(await both()).toEqual([key('two')])
  })

  test('of a key service of the company stays here, because the service has only the new one', async () => {
    const place = { vault: 'secret/data/finance/pgp#key' }
    vault.secrets['finance/pgp'] = { key: key('one') }
    await inFinance((tx) => putSecret(tx, { name: rowOfNamed('shop-key'), source: 'vault', reference: place.vault, by: 'settings', at: clock.now() }))
    expect(await renew(key('two'), { place, keepHours: 0 })).toMatchObject({ kind: 'renewed', oldUntil: null })
    make()
    expect([await both(), await kept()]).toEqual([[key('two')], [key('one')]])
  })

  test('has to be a key that can do it, and says how to make one', async () => {
    await give(key('one'))
    const put = (value: string, purposes: Array<'lock' | 'sign'>) => named.putNext('finance', 'shop-key', 'stored', value, { purposes }, ADAM)
    expect(await put('a password', ['lock'])).toMatchObject({ code: 'not_the_key', message: expect.stringContaining('openssl rand -base64 32') })
    expect(await put(madeUpKeyText('a', 'ed25519'), ['lock'])).toMatchObject({ code: 'not_the_key', message: expect.stringContaining('can only sign') })
    expect(await put('-----BEGIN CERTIFICATE-----\nabc', ['sign'])).toMatchObject({ code: 'not_the_key', message: expect.stringContaining('was cut') })
    expect(await put('a password', ['sign'])).toMatchObject({ kind: 'waits' })
  })

  test('of before can be given: one with which another program has locked', async () => {
    await give(key('one'))
    const add = (value: string) => named.addKept('finance', 'shop-key', 'stored', value, ADAM)
    expect(await add(key('older'))).toEqual({ kind: 'kept', id: await number(key('older')) })
    expect(await add(key('older'))).toMatchObject({ kind: 'kept' })
    expect(await add(key('one'))).toMatchObject({ code: 'same' })
    expect(await add('no key')).toMatchObject({ code: 'not_the_key' })
    expect(await add(await madeUpPublicText('a', 'openpgp'))).toMatchObject({ code: 'not_the_key', message: expect.stringContaining('half') })
    expect([await both(), await kept()]).toEqual([[key('one')], [key('older')]])
    expect((await events()).filter(([type]) => type === 'secret.old_key_given')).toHaveLength(1)

    for (let count = 1; count < MOST_KEPT_KEYS; count++) await add(key(`older ${count}`))
    expect(await add(key('one more'))).toMatchObject({ code: 'too_many_kept' })
    expect(await renew(key('two'))).toMatchObject({ code: 'too_many_kept' })
    expect(await both()).toEqual([key('one')])
  }, 30_000)

  test('of before that nobody can open any more leaves the others their work, and all go with the secret', async () => {
    make(BEFORE)
    await give(key('one'))
    await renew(key('two'))
    make()
    await renew(key('three'))
    expect(await kept(make(WITHOUT).secrets)).toEqual([key('two')])
    await inFinance((tx) => forgetNamedSecret(tx, 'shop-key'))
    expect(await sql`select name from secrets`).toHaveLength(0)
  })

  test('that two administrators renew at the same moment is renewed once, and none is lost', async () => {
    await give(key('one'))
    const all = await Promise.all(['two', 'three'].map((next) => renew(key(next)).catch((error: Error) => error.message)))
    const [now] = await both()
    expect(all.filter((one) => typeof one === 'object' && one.kind === 'renewed').length).toBeGreaterThan(0)
    expect(new Set([now, ...(await kept())]).has(key('one'))).toBe(true)
  })
})
