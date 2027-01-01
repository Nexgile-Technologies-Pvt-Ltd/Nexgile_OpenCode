/**
 * The secrets of an area with a name of their own over HTTP (TOL-1, #2150), through the routes of the real program: one serves several connections, is tested with
 * each of them before it is renewed, says who uses it, and is never in an answer. docs/agents/named-secrets.md is the page.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpVault } from '@nexgile/agent-runtime/testing'
import type { Program, PartsBase } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type KeyedSystem, order, startKeyedSystem } from './keyed-system.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)

const PARTS = ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions]
let shop: KeyedSystem
let other: KeyedSystem
let vault: ReturnType<typeof madeUpVault>
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let ben: TestCaller
let olga: TestCaller
let rita: TestCaller
let emma: TestCaller
let sam: TestCaller

/** `finance`: with a secret of the file. `lines`: more of the area. */
const settingsWith = (lines = '', features: Parameters<typeof withFeatures> = ['connections', 'settings']) =>
  t.settings((text) => withFeatures(...features)(text)
    .replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1, localhost]\n${lines}`)
    .replace(/^areas:\n/m, `secrets:\n  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }\nareas:\n`))
const OF_THE_FILE = `    secretPlaces: { vault: ['kv/finance/*'] }
    secrets:
      of-the-file: { about: Fixed by the operator, place: stored }
      in-a-variable: { place: { env: CLIENT_SECRET } }
`

beforeAll(async () => {
  shop = startKeyedSystem()
  other = startKeyedSystem()
  vault = madeUpVault()
  await vault.service.open()
  t = await createInstallation()
  program = await t.start({ parts: PARTS, fetch: undefined, env: { ...t.env, VAULT_TOKEN: 't-root' } }, settingsWith(OF_THE_FILE))
  const person = (name: string, roles: Record<string, string[]>) => addPerson(program, name, roles)
  ada = await person('Ada', { finance: ['administrator'] })
  max = await person('Max', { finance: ['administrator'] })
  ben = await person('Ben', { finance: ['builder'] })
  olga = await person('Olga', { finance: ['operator'] })
  rita = await person('Rita', { finance: ['auditor'] })
  emma = await person('Emma', { finance: ['employee'] })
  sam = await person('Sam', { sales: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([shop?.stop(), other?.stop(), vault?.service.close()])
})

const api = async (method: string, path: string, body?: unknown, who = ada, by = program) => {
  const { status, body: said } = await call(by, who, method, `/api/v1/areas/finance${path}`, body)
  return { status, ...said }
}
const why = { reason: 'For the shop' }
const make = (name: string, value?: string, more: object = {}, who = ada) => api('POST', '/secrets', { name, title: `The ${name}`, ...(value !== undefined && { value }), ...why, ...more }, who)
const get = (name: string, who = ada) => api('GET', `/secrets/${name}`, undefined, who)
const connect = async (name: string, more: object, { url = shop.url, who = ada }: { url?: string; who?: TestCaller } = {}) =>
  api('PUT', `/connections/${name}`, { kind: 'http', settings: { url, sign_in: 'bearer' }, secret: null, test: false, replaces: (await api('GET', `/connections/${name}`)).change ?? null, reason: 'We need the orders', ...more }, who)
const gone = async (connection: string) => api('POST', `/settings/connections.${connection}/back`, { to: 0, replaces: (await api('GET', `/connections/${connection}`)).change, reason: 'Only a try' })
const use = (place: string, secret: string, who = ada) => api('POST', `/secrets/${secret}/use`, { place, reason: 'One for all' }, who)
const put = (name: string, value: string, more: object = {}, who = ada) => api('POST', `/secrets/${name}/value`, { value, ...more }, who)
const history = async (name: string): Promise<string[]> => (await api('GET', `/secrets/${name}/history`)).events.map(({ what }: { what: string }) => what)
/** `connections.shop: works`. */
const looks = ({ places }: { places: Array<{ id: string; state: string }> }): string[] => places.map(({ id, state }) => `${id}: ${state}`)
async function agree(setting: string, who = max) {
  const { proposals } = await api('GET', '/settings/proposals', undefined, who)
  const asked = proposals.find((one: { name: string }) => one.name === setting)
  return api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, who)
}

describe('One secret for three connections', () => {
  const names = ['shop-orders', 'shop-stock', 'shop-returns']
  test('is made with its value and used by each of them', async () => {
    shop.accepts.add('first-key')
    expect(await api('POST', '/secrets', { title: 'Supplier key', about: 'Orders of the web shop', owner: 'operator', renewBy: '2027-06-03', value: 'first-key', ...why })).toEqual({ status: 201, name: 'supplier-key', proposal: null })
    for (const name of names) expect(await connect(name, { named: { '': 'supplier-key' } })).toMatchObject({ status: 200, state: 'changed', secret: 'kept' })
    for (const name of names) expect(await order(program, 'finance', name)).toBe('A-7')
    const { status, name, title, about, owner, renewBy, place, uses, value, hasValue, next, mayChange } = await get('supplier-key')
    expect({ status, name, title, about, owner, renewBy, place, hasValue, next, mayChange }).toEqual({ status: 200, name: 'supplier-key', title: 'Supplier key', about: 'Orders of the web shop', owner: 'operator', renewBy: '2027-06-03', place: { kind: 'stored', reference: null }, hasValue: true, next: null, mayChange: true })
    expect(value).toMatchObject({ by: { kind: 'person', name: 'Ada' }, hasOldKey: false })
    expect(uses).toEqual(names.toSorted().map((one) => ({ id: `connections.${one}`, of: 'connection', title: one, page: one, part: null, from: 'page', takesOld: true })))
    expect(await api('GET', '/connections/shop-orders')).toMatchObject({ secret: 'kept', missing: [], named: { '': 'supplier-key' } })
  })
  test('goes on when other settings of a connection change, and gives way to a secret that somebody types there', async () => {
    expect(await connect('shop-stock', { settings: { url: shop.url, sign_in: 'bearer', at_once: 5 } })).toMatchObject({ status: 200, state: 'changed' })
    expect(await api('GET', '/connections/shop-stock')).toMatchObject({ named: { '': 'supplier-key' }, settings: { at_once: 5 } })
    expect(await connect('shop-stock', { secret: { token: 'first-key' } })).toMatchObject({ status: 200, secret: 'kept' })
    expect(await api('GET', '/connections/shop-stock')).toMatchObject({ named: {}, secret: 'kept' })
    expect((await get('supplier-key')).uses).toHaveLength(2)
    expect(await use('connections.shop-stock', 'supplier-key')).toMatchObject({ status: 200, proposal: null })
    expect((await get('supplier-key')).uses).toHaveLength(3)
  })
  test('is not renewed while a place refuses the new value, and the place has its name', async () => {
    const wrong = await put('supplier-key', 'wrong-key')
    expect(wrong).toMatchObject({ status: 200, state: 'waits' })
    expect(await api('POST', '/secrets/supplier-key/take', { id: wrong.id })).toMatchObject({ status: 409, error: { reason: 'places_missing' } })
    const tested = await api('POST', '/secrets/supplier-key/test')
    expect(tested).toMatchObject({ status: 200, isNew: true, isGood: false, id: wrong.id })
    expect(looks(tested)).toEqual(names.toSorted().map((one) => `connections.${one}: refused`))
    // the system says the key back, whole and its last signs, and nobody reads it here
    for (const { message } of tested.places) expect(message).toContain('The key [secret] is not known here ([secret]).')
    const refused = await api('POST', '/secrets/supplier-key/take', { id: wrong.id })
    expect(refused).toMatchObject({ status: 409, error: { reason: 'places_missing' } })
    expect(refused.error.fields.map(({ field }: { field: string }) => field)).toEqual(names.toSorted().map((one) => `connections.${one}`))
    // the calls go on with the one that holds
    for (const name of names) expect(await order(program, 'finance', name)).toBe('A-7')
    expect((await get('supplier-key')).next).toMatchObject({ id: wrong.id, keepHours: 24, by: { name: 'Ada' }, tested: { places: expect.any(Array) } })
  })
  test('is renewed once for all of them, with the next day, and the one before goes on for the time that was chosen', async () => {
    shop.accepts.add('second-key')
    const { next } = await get('supplier-key')
    // whoever has not seen the one that waits does not write over it
    expect(await put('supplier-key', 'second-key')).toMatchObject({ status: 409, error: { reason: 'waits_already' } })
    const right = await put('supplier-key', 'second-key', { replaces: next.id, keepHours: 2 })
    expect(right).toMatchObject({ status: 200, state: 'waits' })
    expect(await api('POST', '/secrets/supplier-key/take', { id: next.id })).toMatchObject({ status: 409 })
    const tested = await api('POST', '/secrets/supplier-key/test')
    expect(looks(tested)).toEqual(names.toSorted().map((one) => `connections.${one}: works`))
    // long enough from now that it is not among those to renew soon, whenever the test runs
    const inHalfAYear = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10)
    const taken = await api('POST', '/secrets/supplier-key/take', { id: right.id, renewBy: inHalfAYear })
    expect(taken).toMatchObject({ status: 200, renewBy: 'changed' })
    expect(Date.parse(taken.oldUntil) - Date.now()).toBeWithin(1.9 * 3_600_000, 2.1 * 3_600_000)
    // the answer to the first request may have been lost
    expect(await api('POST', '/secrets/supplier-key/take', { id: right.id })).toMatchObject({ status: 200, oldUntil: taken.oldUntil })
    const from = shop.calls.length
    for (const name of names) expect(await order(program, 'finance', name)).toBe('A-7')
    expect(new Set(shop.calls.slice(from).map(({ key }) => key))).toEqual(new Set(['second-key']))
    expect(await get('supplier-key')).toMatchObject({ renewBy: inHalfAYear, next: null, oldUntil: taken.oldUntil })
  })
  test('lets a system that does not know the new one yet go on with the one before, until that is ended', async () => {
    shop.accepts.delete('second-key')
    expect(await order(program, 'finance', 'shop-orders')).toBe('A-7')
    expect(await api('POST', '/secrets/supplier-key/end-old')).toMatchObject({ status: 200 })
    expect(await order(program, 'finance', 'shop-orders')).not.toBe('A-7')
    shop.accepts.add('second-key')
    expect(await api('POST', '/secrets/supplier-key/end-old')).toMatchObject({ status: 409, error: { reason: 'nothing_waits' } })
  })
  test('says of an account that it takes only the new password, because too many wrong ones lock it', async () => {
    expect(await make('erp-user', 'first of the ERP')).toMatchObject({ status: 201 })
    expect(await connect('erp', { settings: { url: shop.url, sign_in: { basic: { user: 'books' } } }, named: { '': 'erp-user' } })).toMatchObject({ status: 200 })
    expect(await get('erp-user')).toMatchObject({ uses: [{ id: 'connections.erp', takesOld: false }], fields: null })
    expect(await gone('erp')).toMatchObject({ status: 200 })
    expect(await api('DELETE', '/secrets/erp-user', why)).toMatchObject({ status: 200 })
  })
  test('has a field for each part where a place signs in with several, and puts them together itself', async () => {
    expect(await make('cloud-key', '{"access_key_id":"AKIDEXAMPLE","secret_access_key":"first of the cloud"}')).toMatchObject({ status: 201 })
    expect(await connect('cloud', { settings: { url: shop.url, sign_in: { aws: { service: 'execute-api', region: 'eu-central-1' } } }, named: { '': 'cloud-key' } })).toMatchObject({ status: 200 })
    const { fields } = await get('cloud-key')
    expect(fields.filter(({ isRequired }: { isRequired: boolean }) => isRequired).map(({ name }: { name: string }) => name)).toEqual(['access_key_id', 'secret_access_key'])
    const given = (all: Record<string, string>) => api('POST', '/secrets/cloud-key/value', { fields: all })
    expect(await given({ access_key_id: 'AKIDEXAMPLE' })).toMatchObject({ status: 400, error: { fields: [{ field: 'fields.secret_access_key' }] } })
    expect(await given({ access_key_id: 'AKIDEXAMPLE', secret_access_key: 'x', more: 'y' })).toMatchObject({ status: 400, error: { fields: [{ field: 'fields.more' }] } })
    expect(await given({ access_key_id: 'AKIDEXAMPLE', secret_access_key: 'second of the cloud' })).toMatchObject({ status: 200, state: 'waits' })
    // the same as one text is the same value
    expect(await put('cloud-key', '{"access_key_id":"AKIDEXAMPLE","secret_access_key":"second of the cloud"}')).toMatchObject({ status: 200, state: 'waits' })
    expect(await gone('cloud')).toMatchObject({ status: 200 })
    // nothing needs parts now
    expect(await given({ access_key_id: 'a', secret_access_key: 'b' })).toMatchObject({ status: 400, error: { fields: [{ field: 'value' }] } })
    expect(await api('DELETE', '/secrets/cloud-key', why)).toMatchObject({ status: 200 })
  })
  test('has a history without a value', async () => {
    expect((await history('supplier-key')).toReversed()).toEqual(['made', 'value_given', 'new_put', 'new_tested', 'new_put', 'new_tested', 'renewed', 'changed', 'old_ended'])
    const text = JSON.stringify(await api('GET', '/secrets/supplier-key/history'))
    for (const value of ['first-key', 'second-key', 'wrong-key']) expect(text).not.toContain(value)
  })
  test('is not deleted while something uses it, and the answer says what does', async () => {
    const refused = await api('DELETE', '/secrets/supplier-key', why)
    expect(refused.status).toBe(409)
    for (const name of names) expect(refused.error.message).toContain(`"${name}"`)
    expect((await get('supplier-key')).status).toBe(200)
  })
})

describe('A secret goes to another system', () => {
  test('at once when whoever gave its value leads it there, and else when a second administrator has agreed', async () => {
    shop.accepts.add('both-key')
    other.accepts.add('both-key')
    await make('both', 'both-key')
    expect(await connect('both-here', { named: { '': 'both' } })).toMatchObject({ state: 'changed' })
    const before = other.calls.length
    const asked = await connect('both-there', { named: { '': 'both' } }, { url: other.url, who: max })
    expect(asked).toMatchObject({ status: 200, state: 'waits', number: null })
    // the other system has heard nothing of it, and does not from a test either
    expect(other.calls).toHaveLength(before)
    expect((await get('both')).uses).toHaveLength(1)
    expect(await agree('connections.both-there', ada)).toMatchObject({ status: 200 })
    expect(await order(program, 'finance', 'both-there')).toBe('A-7')
    // where it goes already, nobody has to agree
    expect(await connect('both-again', { named: { '': 'both' } }, { url: other.url, who: max })).toMatchObject({ state: 'changed' })
  })
  test('and so it is when the place is changed on the page of the secret, or an existing connection leads elsewhere', async () => {
    const third = startKeyedSystem()
    try {
      expect(await connect('third', { secret: { token: 'something' } }, { url: third.url, who: max })).toMatchObject({ state: 'changed' })
      expect(await use('connections.third', 'both', max)).toMatchObject({ status: 200, proposal: expect.any(String) })
      expect(third.calls).toEqual([])
      expect(await connect('both-again', {}, { url: third.url, who: max })).toMatchObject({ state: 'waits' })
      expect(third.calls).toEqual([])
    } finally {
      await third.stop()
    }
  })
})

describe('The secret that a connection has for itself', () => {
  test('gets a name without that anybody types it again, and the connection goes on', async () => {
    shop.accepts.add('own-key')
    await connect('own', { secret: { token: 'own-key' } })
    const moved = await api('POST', '/secrets/move', { from: 'connections.own', title: 'Own key', about: 'Was the own one', ...why })
    expect(moved).toEqual({ status: 201, name: 'own-key', proposal: null })
    expect(await order(program, 'finance', 'own')).toBe('A-7')
    expect(await get('own-key')).toMatchObject({ value: { by: { name: 'Ada' } }, uses: [{ id: 'connections.own' }] })
    expect((await api('GET', '/secrets/own-key/history')).events.findLast(({ what }: { what: string }) => what === 'moved')).toMatchObject({ from: 'connections.own', by: { name: 'Ada' } })
    expect(JSON.stringify(moved)).not.toContain('own-key-')
    // #2231: whoever asks once more because no answer came hears that it is done. Somebody else, another reason and another name for people are another request
    const again = { from: 'connections.own', title: 'Own key', about: 'Was the own one', ...why }
    expect(await api('POST', '/secrets/move', again)).toEqual(moved)
    for (const [other, who] of [[again, max], [{ ...again, reason: 'Another one' }, undefined], [{ ...again, about: 'Something else' }, undefined]] as const) expect(await api('POST', '/secrets/move', other, who)).toMatchObject({ status: 409, error: { reason: 'exists' } })
    expect((await api('GET', '/secrets/own-key/history')).events.filter(({ what }: { what: string }) => what === 'moved')).toHaveLength(1)
    // a second time there is none of its own any more
    expect(await api('POST', '/secrets/move', { from: 'connections.own', name: 'again', ...why })).toMatchObject({ status: 409, error: { reason: 'own' } })
    // and nobody makes one out of what is not there
    for (const from of ['connections.nobody', 'budgets.day', 'secrets.own-key', 'connections.own#more']) expect(await api('POST', '/secrets/move', { from, name: 'again', ...why })).toMatchObject({ status: 404 })
  })
  test('moves by the hand of somebody who does not know it, and does not lead elsewhere by that', async () => {
    await connect('secret-of-ada', { secret: { token: 'own-key' } })
    expect(await api('POST', '/secrets/move', { from: 'connections.secret-of-ada', name: 'ada-gave-it', ...why }, max)).toMatchObject({ status: 201 })
    expect((await get('ada-gave-it')).value).toMatchObject({ by: { name: 'Ada' } })
    expect(await connect('elsewhere', { named: { '': 'ada-gave-it' } }, { url: other.url, who: max })).toMatchObject({ state: 'waits' })
    expect(await connect('same-place', { named: { '': 'ada-gave-it' } }, { who: max })).toMatchObject({ state: 'changed' })
    // it still belongs there when nothing goes there any more
    for (const one of ['same-place', 'secret-of-ada']) expect((await gone(one)).status).toBe(200)
    expect((await get('ada-gave-it')).uses).toEqual([])
    expect(await connect('same-place-again', { named: { '': 'ada-gave-it' } }, { who: max })).toMatchObject({ state: 'changed' })
  })
})

describe('Making one', () => {
  test('refuses what cannot be right, and names the field', async () => {
    expect(await make('both', 'x-y-z')).toMatchObject({ status: 409, error: { reason: 'exists', fields: [{ field: 'name' }] } })
    expect(await api('POST', '/secrets', { value: 'x', ...why })).toMatchObject({ status: 400, error: { fields: [{ field: 'title' }] } })
    expect(await api('POST', '/secrets', { title: '★ ★', ...why })).toMatchObject({ status: 400, error: { fields: [{ field: 'name' }] } })
    expect(await make('Not-Good')).toMatchObject({ status: 400 })
    expect(await make('of-the-file', 'x-y-z')).toMatchObject({ status: 409, error: { reason: 'exists', message: 'The settings file has a secret "of-the-file" already.' } })
    expect(await make('odd', 'x-y-z', { place: { vault: 'kv/finance/odd#key' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'value' }] } })
    for (const value of ['with a zero \0 sign', ' ', '\n']) expect(await make('odd', value)).toMatchObject({ status: 400, error: { fields: [{ field: 'value' }] } })
    expect(await make('odd', 'v'.repeat(70_000))).toMatchObject({ status: 400, error: { fields: [{ field: 'value' }] } })
    expect(await make('odd', undefined, { renewBy: '2027-02-30' })).toMatchObject({ status: 400, error: { fields: [{ field: 'renewBy' }] } })
    expect((await get('odd')).status).toBe(404)
  })
  test('keeps a value of many lines, of 64 KB and with every sign as it is', async () => {
    const lines = '-----BEGIN KEY-----\nÄ 漢 🔑\n-----END KEY-----'
    expect(await make('lines', lines)).toMatchObject({ status: 201 })
    expect(await make('long', 'k'.repeat(65_000))).toMatchObject({ status: 201 })
    const read = (name: string) => program.runtime.secrets.lookAtNamedOne('finance', name).then(({ value }) => value)
    expect(await read('lines')).toBe(lines)
    expect(await read('long')).toHaveLength(65_000)
  })
  test('is done once when the same request comes twice, and says so of two with the same value', async () => {
    expect((await Promise.all([make('twice', 'v-1'), make('twice', 'v-1')])).map(({ status }) => status)).toEqual([201, 201])
    // the answer to the first one was lost, and somebody sends it again
    expect(await make('twice', 'v-1')).toMatchObject({ status: 201 })
    expect(await make('twice', 'v-2')).toMatchObject({ status: 409 })
    expect(await make('twice', 'v-1', {}, max)).toMatchObject({ status: 409 })
    expect(await make('twin', 'v-1')).toMatchObject({ status: 201 })
    expect(await history('twice')).toEqual(['value_given', 'made'])
  })
  test('without a value waits for one, and no place takes it until then', async () => {
    expect(await make('later')).toMatchObject({ status: 201 })
    expect(await get('later')).toMatchObject({ hasValue: false, value: null })
    expect(await connect('later', { named: { '': 'later' } })).toMatchObject({ status: 400, error: { fields: [{ field: 'named' }] } })
    expect(await put('later', 'own-key')).toMatchObject({ status: 200, state: 'holds', id: null })
    expect(await connect('later', { named: { '': 'later' } })).toMatchObject({ status: 200, secret: 'kept' })
  })
  test('has a title of any signs, and nothing in it is taken for code', async () => {
    for (const [title, name] of [['Schlüssel für Bestellungen', 'schlussel-fur-bestellungen'], ['<b>bold</b> key', 'b-bold-b-key'], ['A'.repeat(200), 'a'.repeat(63)], ['مفتاح key', 'key']] as const) {
      expect(await api('POST', '/secrets', { title, ...why })).toMatchObject({ status: 201, name })
      expect((await get(name)).title).toBe(title)
    }
  })
})

describe('The list', () => {
  test('finds by name, sentence, role and user, and has a filter for each thing to do', async () => {
    const list = async (query: string, who = ada) => (await api('GET', `/secrets?${query}`, undefined, who)).secrets.map(({ name }: { name: string }) => name)
    await make('soon', 'v', { renewBy: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10) })
    await make('over', 'v', { renewBy: '2026-01-01' })
    await t.owner.unsafe(`update secrets set changed_at = now() - interval '400 days' where name = 'named:soon'`)
    expect(await list('only=soon')).toEqual(['over', 'soon'])
    expect(await list('only=old')).toEqual(['soon'])
    expect(await list('only=unused')).toContain('of-the-file')
    expect(await list('only=unused')).not.toContain('both')
    expect(await list('search=web%20shop')).toEqual(['supplier-key'])
    expect(await list('search=both-again')).toEqual(['both'])
    const all = await list('limit=200')
    expect(all).toEqual(all.toSorted())
    const { secrets, next, counts } = await api('GET', '/secrets?limit=2')
    expect([secrets.length, next]).toEqual([2, all[1]])
    expect(counts).toEqual({ all: all.length, soon: 2, unused: (await list('only=unused&limit=200')).length, old: 1 })
    expect(await list(`limit=2&after=${next}`)).toEqual(all.slice(2, 4))
  })
})

describe('Who may do what', () => {
  test('a builder and an operator see names and what uses them, and no place; an auditor sees the place and the history; an employee and another area see nothing', async () => {
    const { change: _, ...asAdministrator } = await get('supplier-key')
    for (const who of [ben, olga]) {
      expect(await get('supplier-key', who)).toMatchObject({ status: 200, place: null, next: null, mayChange: false, seesHistory: false, uses: asAdministrator.uses })
      expect(await api('GET', '/secrets', undefined, who)).toMatchObject({ status: 200, mayChange: false, leftBehind: [] })
      expect((await api('GET', '/secrets/supplier-key/history', undefined, who)).status).toBe(403)
    }
    expect(await get('supplier-key', rita)).toMatchObject({ status: 200, place: { kind: 'stored' }, mayChange: false, seesHistory: true })
    expect((await api('GET', '/secrets/supplier-key/history', undefined, rita)).status).toBe(200)
    expect((await get('supplier-key', emma)).status).toBe(403)
    expect((await get('supplier-key', sam)).status).toBe(404)
  })
  test('only an administrator changes anything', async () => {
    const steps: Array<[string, string, object]> = [
      ['POST', '/secrets', { name: 'mine', ...why }], ['PUT', '/secrets/soon', { title: 'Mine', replaces: null, ...why }], ['DELETE', '/secrets/soon', why], ['POST', '/secrets/soon/value', { value: 'mine' }], ['POST', '/secrets/soon/test', {}],
      ['POST', '/secrets/soon/take', { id: '1.1' }], ['POST', '/secrets/soon/drop', {}], ['POST', '/secrets/soon/end-old', {}], ['POST', '/secrets/soon/use', { place: 'connections.own', ...why }], ['POST', '/secrets/move', { from: 'connections.own', name: 'mine', ...why }],
      ['GET', '/secret-choices', {}],
    ]
    for (const [method, path, body] of steps) {
      for (const who of [ben, olga, rita, emma]) expect([path, (await api(method, path, method === 'GET' ? undefined : body, who)).status]).toEqual([path, 403])
      expect([path, (await api(method, path, method === 'GET' ? undefined : body, sam)).status]).toEqual([path, 404])
    }
    expect((await history('soon'))).toEqual(['value_given', 'made'])
  })
  test('a pipeline renews one with an access key, and the history has the name of that key', async () => {
    const pipeline = await addKey(program, 'finance', 'administrator', { name: 'deploy' })
    shop.accepts.add('from-the-pipeline')
    const made = await make('of-the-pipeline', 'own-key', {}, pipeline)
    expect(made).toMatchObject({ status: 201 })
    // its value is known to the program alone, so a second person looks at where it goes
    expect(await connect('pipeline', { named: { '': 'of-the-pipeline' } })).toMatchObject({ state: 'waits' })
    expect(await agree('connections.pipeline')).toMatchObject({ status: 200 })
    const { id } = await put('of-the-pipeline', 'from-the-pipeline', {}, pipeline)
    expect(await api('POST', '/secrets/of-the-pipeline/test', undefined, pipeline)).toMatchObject({ isGood: true })
    expect((await api('POST', '/secrets/of-the-pipeline/take', { id }, pipeline)).status).toBe(200)
    expect(await order(program, 'finance', 'pipeline')).toBe('A-7')
    const [newest] = (await api('GET', '/secrets/of-the-pipeline/history')).events
    expect(newest).toMatchObject({ what: 'renewed', by: { kind: 'key', name: 'deploy' } })
    // moving a secret and choosing one for a place belong to people: they agree to what a second one sees
    expect((await api('POST', '/secrets/of-the-pipeline/use', { place: 'connections.own', ...why }, pipeline)).status).toBe(403)
    expect((await api('GET', '/secrets', undefined, await addKey(program, 'finance', 'costs'))).status).toBe(403)
  })
})

describe('Two at once', () => {
  test('one of two new values waits, and the other person hears that one does', async () => {
    await make('race', 'v-0')
    const answers = await Promise.all([put('race', 'v-1'), put('race', 'v-2', {}, max)])
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
    const { id } = answers.find(({ status }) => status === 200)!
    const taken = await Promise.all([1, 2, 3].map(() => api('POST', '/secrets/race/take', { id })))
    expect(taken.map(({ status }) => status)).toEqual([200, 200, 200])
    expect((await history('race')).filter((what) => what === 'renewed')).toHaveLength(1)
  })
  test('a new value that waits goes only with whoever has seen that one (#2215)', async () => {
    await make('thrown', 'v-0')
    const first = await put('thrown', 'v-1')
    expect(await api('POST', `/secrets/thrown/drop?id=${first.id}`)).toMatchObject({ status: 200 })
    const second = await put('thrown', 'v-2', {}, max)
    expect(await api('POST', `/secrets/thrown/drop?id=${first.id}`)).toMatchObject({ status: 409, error: { reason: 'waits_already' } })
    expect((await get('thrown')).next).toMatchObject({ id: second.id })
    expect(await api('POST', `/secrets/thrown/drop?id=${second.id}`)).toMatchObject({ status: 200 })
    expect(await api('POST', `/secrets/thrown/drop?id=${second.id}`)).toMatchObject({ status: 409, error: { reason: 'nothing_waits' } })
    // a program that names none throws away whichever waits
    await put('thrown', 'v-3')
    expect(await api('POST', '/secrets/thrown/drop')).toMatchObject({ status: 200 })
  })
  test('two who change what it is for: the second one has not seen the newest', async () => {
    const { change } = await get('race')
    const answers = await Promise.all([ada, max].map((who, at) => api('PUT', '/secrets/race', { about: `Text ${at}`, replaces: change, ...why }, who)))
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
  })
})

describe('Outside', () => {
  test('one can lie where the settings file has opened a place, and its new value is written there', async () => {
    vault.secrets['finance/shop'] = { key: 'in-vault-1' }
    shop.accepts.add('in-vault-1')
    expect(await make('in-vault', undefined, { place: { vault: 'kv/finance/shop#key' } })).toMatchObject({ status: 201 })
    // nobody here has seen its value, so a second person looks at where it goes
    expect(await connect('vaulted', { named: { '': 'in-vault' } })).toMatchObject({ state: 'waits' })
    expect(await agree('connections.vaulted')).toMatchObject({ status: 200 })
    expect(await order(program, 'finance', 'vaulted')).toBe('A-7')
    shop.accepts.add('in-vault-2')
    const { id } = await put('in-vault', 'in-vault-2')
    expect(vault.secrets['finance/shop']).toEqual({ key: 'in-vault-1' })
    expect(await api('POST', '/secrets/in-vault/test')).toMatchObject({ isGood: true })
    expect((await api('POST', '/secrets/in-vault/take', { id })).status).toBe(200)
    expect(vault.secrets['finance/shop']).toMatchObject({ key: 'in-vault-2' })
    const from = shop.calls.length
    expect(await order(program, 'finance', 'vaulted')).toBe('A-7')
    expect(shop.calls.at(from)?.key).toBe('in-vault-2')
  })
  test('and its page says how its key service does, to whoever sees where it lies', async () => {
    vault.secrets['finance/labels'] = { key: 'in-vault-3' }
    expect(await make('labels', undefined, { place: { vault: 'kv/finance/labels#key' } })).toMatchObject({ status: 201 })
    const nothing = { readAt: null, until: null, message: null }
    expect(await get('labels')).toMatchObject({ outside: { ...nothing, state: 'answers' } })
    // what was read is not asked for again within a minute, except when somebody has changed the row
    const isNotKept = () => t.owner.unsafe(`update secrets set version = version + 1 where name = 'named:labels'`)
    delete vault.secrets['finance/labels']
    await isNotKept()
    expect(await get('labels')).toMatchObject({ outside: { ...nothing, state: 'wrong', message: expect.stringContaining('kv/finance/labels') } })
    vault.service.fault = { status: 503 }
    await isNotKept()
    expect(await get('labels')).toMatchObject({ outside: { ...nothing, state: 'away' } })
    expect(await get('labels', rita)).toMatchObject({ outside: { state: 'away' } })
    for (const who of [ben, olga]) expect(await get('labels', who)).toMatchObject({ status: 200, place: null, outside: null })
    vault.service.fault = 'none'
    expect((await api('DELETE', '/secrets/labels', why)).status).toBe(200)
    await make('typed', 'v')
    expect(await get('typed')).toMatchObject({ outside: null })
    await api('DELETE', '/secrets/typed', why)
  })
  test('and nowhere else', async () => {
    for (const place of [{ vault: 'kv/hr/payroll#key' }, { env: 'CLIENT_SECRET' }, { file: '/etc/hostname' }, { aws: 'finance/ledger' }]) expect(await make('stolen', undefined, { place })).toMatchObject({ status: 400, error: { fields: [{ field: expect.stringMatching(/^place/) }] } })
    expect(await api('GET', '/secret-choices')).toMatchObject({ places: [{ kind: 'vault', names: ['kv/finance/*'] }], roles: expect.arrayContaining(['administrator', 'finance-lead']) })
  })
  test('one of the settings file is fixed: a page gives its value, and does not change or delete it', async () => {
    expect(await get('of-the-file')).toMatchObject({ from: 'file', about: 'Fixed by the operator', isWritable: true, hasValue: false })
    expect(await put('of-the-file', 'own-key')).toMatchObject({ state: 'holds' })
    expect(await get('in-a-variable')).toMatchObject({ from: 'file', isWritable: false, hasValue: true, place: { kind: 'env', reference: 'CLIENT_SECRET' } })
    expect(await put('in-a-variable', 'other')).toMatchObject({ status: 409, error: { reason: 'only_read' } })
    for (const name of ['of-the-file', 'in-a-variable']) {
      expect((await api('PUT', `/secrets/${name}`, { title: 'Mine', replaces: null, ...why })).status).toBe(403)
      expect((await api('DELETE', `/secrets/${name}`, why)).status).toBe(403)
    }
  })
})

describe('While the area is stopped', () => {
  test('a new value is tested and holds all the same, and the calls go on with it when the stop is taken away', async () => {
    shop.accepts.add('stop-key-1').add('stop-key-2')
    await make('for-the-stop', 'stop-key-1')
    expect(await connect('shop-stop', { named: { '': 'for-the-stop' } })).toMatchObject({ status: 200, state: 'changed' })
    const { stop } = await api('POST', '/stops', { covers: 'area', form: 'pause', reason: 'We look at something' }, olga)
    const next = await put('for-the-stop', 'stop-key-2')
    expect(next).toMatchObject({ status: 200, state: 'waits' })
    expect(looks(await api('POST', '/secrets/for-the-stop/test'))).toEqual(['connections.shop-stop: works'])
    expect(await api('POST', '/secrets/for-the-stop/take', { id: next.id })).toMatchObject({ status: 200 })
    expect((await api('DELETE', `/stops/${stop.stopId}`, { reason: 'It is good' }, olga)).status).toBe(204)
    expect(await order(program, 'finance', 'shop-stop')).toBe('A-7')
    await gone('shop-stop')
  })
})

describe('Deleting', () => {
  test('one that nobody uses goes with its value, and its history stays', async () => {
    await make('short-lived', 'v')
    expect(await api('DELETE', '/secrets/short-lived', why)).toEqual({ status: 200, proposal: null })
    expect((await get('short-lived')).status).toBe(404)
    const [row] = await t.owner.unsafe(`select count(*)::int as kept from secrets where name like '%short-lived'`)
    expect(row.kept).toBe(0)
    expect(await history('short-lived')).toEqual(['deleted', 'value_given', 'made'])
    // a new one with the name begins without a value
    await make('short-lived')
    expect(await get('short-lived')).toMatchObject({ hasValue: false })
  })
})
