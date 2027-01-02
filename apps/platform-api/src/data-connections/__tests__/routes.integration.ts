/** WIS-4 (#2366): who sees and changes the databases that a chat can ask, and what a page gets of them. Against a real PostgreSQL. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { type ApiTokenScope, API_TOKEN_SCOPE_NAMES, DATA_DEFAULTS, type DataConnection, type OrgRole } from '@nexgile/platform-client'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  sales = await x.connected(shop.body({ name: 'sales', about: 'Orders since 2019' }))
}, 120_000)
afterEach(() => x.flag(true))
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

const detailsOf = (res: { body: { error?: { details?: unknown } } }) => res.body.error?.details
const make = async (over: Parameters<typeof shop.body>[0] = {}, who = x.P.admin) => x.api.call(who, 'POST', x.at(), shop.body(over))
const gone = (id: string) => x.call(x.P.owner, 'DELETE', x.at(id), undefined, 200)

describe('who may what', () => {
  test('owners and admins connect, editors ask, viewers and other organisations see nothing', async () => {
    const routes = (id: string): Array<[string, string, unknown, 'manage' | 'ask']> => [
      ['GET', x.at(), undefined, 'ask'], ['GET', x.at(id), undefined, 'ask'], ['GET', `${x.at(id)}/tables`, undefined, 'ask'], ['GET', `${x.at(id)}/table?schema=sales&name=orders`, undefined, 'ask'],
      ['GET', `${x.at(id)}/questions`, undefined, 'ask'], ['POST', `${x.at(id)}/questions`, { title: 'One', statement: 'select 1 as one' }, 'ask'], ['POST', `${x.at(id)}/estimates`, { statement: 'select 1 as one' }, 'ask'],
      ['PATCH', x.at(id), { expectedVersion: 99, about: 'x' }, 'manage'], ['POST', `${x.at(id)}/check`, undefined, 'manage'], ['DELETE', x.at('0190a0a0-0000-7000-8000-000000000001'), undefined, 'manage'], ['POST', x.at(), { ...shop.body(), way: 'key' }, 'manage'],
    ]
    const expected: Record<OrgRole, Record<'manage' | 'ask', boolean>> = { owner: { manage: true, ask: true }, admin: { manage: true, ask: true }, editor: { manage: false, ask: true }, viewer: { manage: false, ask: false } }
    for (const [role, may] of Object.entries(expected) as Array<[OrgRole, (typeof expected)[OrgRole]]>) {
      for (const [method, path, body, right] of routes(sales.id)) {
        const { status, text } = await x.api.call(x.P[role], method, path, body)
        if (may[right]) expect([role, method, path, [200, 202, 400, 404, 409].includes(status)], text.slice(0, 300)).toEqual([role, method, path, true])
        else expect([role, method, path, status]).toEqual([role, method, path, 403])
      }
    }
    for (const [method, path, body] of routes(sales.id)) {
      expect([method, path, (await x.api.call(x.outsider, method, path, body)).status]).toEqual([method, path, 404])
      expect([method, path, (await x.api.call(null, method, path, body)).status]).toEqual([method, path, 401])
    }
    await x.work()
  }, 60_000)

  test('while the flag is off every route says so', async () => {
    await x.flag(false)
    for (const [method, path, body] of [['GET', x.at(), undefined], ['POST', `${x.at(sales.id)}/questions`, { title: 'One', statement: 'select 1' }], ['DELETE', x.at(sales.id), undefined]] as const) {
      const res = await x.api.call(x.P.owner, method, path, body)
      expect([res.status, res.body.error?.code]).toEqual([403, 'feature_disabled'])
    }
  })

  test('a program of the organisation reads with its scope, and never asks', async () => {
    const at = new Date(x.w.clock.now)
    const token = async (scopes: readonly ApiTokenScope[], serviceRole: 'viewer' | 'editor' | 'admin') =>
      (await x.w.t.db.withOrg(x.A, (tx) => insertToken(tx, { kind: 'service', userId: null, name: 'a program', scopes, serviceRole, createdBy: x.P.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))).token
    const as = async (bearer: string, method: string, path: string, body?: unknown) => x.api.call(null, method, path, body, { authorization: `Bearer ${bearer}` })
    const editor = await token(['data:read'], 'editor')
    const { status, body, text } = await as(editor, 'GET', x.at())
    expect(status, text).toBe(200)
    const mine = (body.items as DataConnection[]).find(({ id }) => id === sales.id)!
    expect({ settings: mine.settings, account: mine.account, may: mine.may }).toEqual({ settings: null, account: null, may: { manage: false, ask: false } })
    expect((await as(editor, 'GET', `${x.at(sales.id)}/questions`)).body.items).toEqual([])
    expect((await as(editor, 'POST', `${x.at(sales.id)}/questions`, { title: 'One', statement: 'select 1' })).status).toBe(401)
    expect((await as(await token(API_TOKEN_SCOPE_NAMES.filter((name) => name !== 'data:read'), 'admin'), 'GET', x.at())).status).toBe(403)
    // a token of a person sees what they see, and asks as little; one without the scope is told which it lacks
    const personal = async (scopes: readonly ApiTokenScope[], who = x.P.admin) =>
      (await x.w.t.db.withOrg(x.A, (tx) => insertToken(tx, { kind: 'personal', userId: who.userId, name: 'mine', scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))).token
    const ofAdmin = await personal(['data:read'])
    const seen = await as(ofAdmin, 'GET', x.at(sales.id))
    expect([seen.status, (seen.body.connection as DataConnection).account]).toEqual([200, shop.reader])
    for (const [method, path, body] of [['POST', `${x.at(sales.id)}/questions`, { title: 'One', statement: 'select 1' }], ['PATCH', x.at(sales.id), { expectedVersion: 1, about: 'x' }], ['DELETE', x.at(sales.id), undefined]] as const) {
      const { status: no, text: why } = await as(ofAdmin, method, path, body)
      expect([method, no === 401 || no === 403], why).toEqual([method, true])
    }
    const without = await as(await personal(['workspaces:read']), 'GET', x.at())
    expect([without.status, without.text], without.text).toEqual([403, expect.stringContaining('data:read') as unknown as string])
    expect((await as(await personal(['data:read'], x.P.viewer), 'GET', x.at())).status).toBe(403)
    // one that is open for some people only is not open for a program
    const closed = await x.connected(shop.body(), { audience: { of: 'people', people: [x.P.editor.userId] } })
    expect((await as(editor, 'GET', x.at(closed.id))).status).toBe(404)
    await gone(closed.id)
  }, 30_000)
})

describe('a new connection', () => {
  test('is checked, says that it can only read, and waits for what may be seen', async () => {
    const res = await make({ name: 'fresh', about: 'For a try' })
    expect(res.status, res.text).toBe(201)
    const made = res.body.connection as DataConnection
    expect(made).toMatchObject({ name: 'fresh', about: 'For a try', system: 'postgresql', state: 'checking', isChecking: true, proof: null, catalogue: null, seen: { schemas: [], tables: [] }, hidden: [], limits: { ...DATA_DEFAULTS, asksWithoutEstimate: false }, audience: 'everyone', account: shop.reader, version: 1, createdBy: { id: x.P.admin.userId } })
    expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'not_ready', message: expect.stringContaining('is being checked') as unknown as string })
    expect(await x.work()).toBe(1)
    const checked = await x.get(made.id)
    expect({ state: checked.state, isChecking: checked.isChecking, onlyReads: checked.proof?.onlyReads, tables: checked.catalogue?.tables }).toEqual({ state: 'choose', isChecking: false, onlyReads: true, tables: 6 })
    expect(checked.proof!.steps.map(({ name, state }) => [name, state])).toEqual([['reached', 'yes'], ['certificate', 'not_tested'], ['sign_in', 'yes'], ['can_read', 'yes'], ['no_write', 'yes']])
    // nothing was chosen, so nothing is there to ask
    expect(await x.ask(made.id, 'select id from sales.orders')).toMatchObject({ state: 'refused', reason: 'no_table' })
    expect((await x.audits(made.id)).map(({ action, actor, outcome }) => [action, actor, outcome])).toEqual([['data.connection_created', 'user', 'success'], ['data.asked', 'user', 'denied'], ['data.connection_checked', 'system', 'success'], ['data.asked', 'user', 'denied']])
    await gone(made.id)
  }, 30_000)

  test('with an account that can change something is not proven, and nobody can ask it', async () => {
    const { connection } = await x.call(x.P.admin, 'POST', x.at(), shop.body({ settings: shop.settings(shop.writer) }), 201)
    await x.work()
    const checked = await x.change(connection.id, { seen: { schemas: ['sales'], tables: [] } })
    expect({ state: checked.state, onlyReads: checked.proof?.onlyReads, tables: checked.catalogue }).toEqual({ state: 'failing', onlyReads: false, tables: null })
    expect(checked.proof!.steps.at(-1)).toMatchObject({ name: 'no_write', state: 'no', message: expect.stringContaining('sales.orders') as unknown as string })
    expect(await x.ask(connection.id, 'select id from sales.orders')).toMatchObject({ state: 'refused', reason: 'not_ready', answer: null })
    // who only asks learns that it does not work, and no word of the server
    expect((await x.get(connection.id, x.P.editor)).proof!.steps.at(-1)).toEqual({ name: 'no_write', state: 'no', code: expect.anything() as unknown as string, message: '' })
    await gone(connection.id)
  }, 30_000)

  test('with an account, a database or a machine that is not there says which step failed', async () => {
    const [url, closed] = [shop.settings(), Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } })]
    const nobody = closed.port
    closed.stop(true)
    for (const [over, step] of [[{ settings: { ...url, user: 'nobody_here' }, secret: { password: 'not the one' } }, 'sign_in'], [{ settings: { ...url, database: 'not_there' } }, 'sign_in'], [{ settings: { ...url, port: nobody } }, 'reached']] as const) {
      const { connection } = await x.call(x.P.admin, 'POST', x.at(), shop.body(over), 201)
      await x.work()
      const { state, proof } = await x.get(connection.id)
      expect([state, proof!.steps.find((one) => one.state === 'no')?.name]).toEqual(['failing', step])
      expect(JSON.stringify(proof)).not.toContain('not the one')
      await gone(connection.id)
    }
  }, 60_000)

  test('says no secret, also when the server says it back', async () => {
    const word = `word-${Bun.randomUUIDv7().slice(-12)}`
    await shop.withPassword(word, async () => {
      const { connection } = await x.call(x.P.admin, 'POST', x.at(), shop.body({ settings: { ...shop.settings(), database: word }, secret: { password: word } }), 201)
      await x.work()
      const { message } = (await x.get(connection.id)).proof!.steps.find(({ state }) => state === 'no')!
      expect(message).toContain('database')
      expect(message).not.toContain(word)
      await gone(connection.id)
    })
  }, 30_000)

  test('is refused with the field that is wrong, before anything is kept', async () => {
    const place = shop.settings()
    const wrong: Array<[Parameters<typeof shop.body>[0], string]> = [
      [{ way: 'key' }, 'body.way'], [{ settings: { ...place, host: '' } }, 'body.settings.host'], [{ settings: { ...place, port: 70_000 } }, 'body.settings.port'], [{ settings: { ...place, sign_in: 'machine' } }, 'body.settings.sign_in'],
      [{ settings: { ...place, ca: 'no certificate' } }, 'body.settings.ca'], [{ settings: { ...place, most_seconds: 9_999 } }, 'body.settings.most_seconds'], [{ secret: {} }, 'body.secret.password'], [{ secret: { password: 'a', key: 'b' } }, 'body.secret.key'],
      [{ system: 'sqlserver', way: 'password', settings: { ...place, sign_in: 'kerberos' } }, 'body.settings.sign_in'],
      [{ system: 'bigquery', way: 'key', settings: { project: 'acme-dev-1', location: 'EU' }, secret: { key: 'no JSON' } }, 'body.secret.key'],
    ]
    const before = (await x.call(x.P.admin, 'GET', x.at())).items.length
    // a system behind a relay, while that part of the product is turned off here; relayed.integration.ts has the rest
    expect(await make({ relaySystemId: '0190a0a0-0000-7000-8000-000000000001' })).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled', details: { flag: 'cloud.private_network' } } } })
    for (const [over, path] of wrong) {
      const res = await make(over)
      expect([path, res.status, (detailsOf(res) as Array<{ path: string }> | undefined)?.[0]?.path], res.text).toEqual([path, 400, path])
      expect(res.text).not.toContain(PASSWORD)
    }
    for (const body of [{ ...shop.body(), name: '' }, { ...shop.body(), name: 'two\nlines' }, { ...shop.body(), system: 'oracle' }, { ...shop.body(), sql: 'select 1' }, {}]) expect((await x.api.call(x.P.admin, 'POST', x.at(), body)).status).toBe(400)
    expect((await x.call(x.P.admin, 'GET', x.at())).items.length).toBe(before)
  }, 30_000)

  test('takes a name once, also when two press at the same moment', async () => {
    const both = await Promise.all([make({ name: 'Twice' }), make({ name: 'twice' })])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(detailsOf(both.find(({ status }) => status === 409)!)).toEqual({ reason: 'name_taken' })
    const { id } = both.find(({ status }) => status === 201)!.body.connection
    const res = await x.api.call(x.P.admin, 'PATCH', x.at(sales.id), { expectedVersion: (await x.get(sales.id)).version, name: 'TWICE' })
    expect([res.status, detailsOf(res)]).toEqual([409, { reason: 'name_taken' }])
    // its own name in other letters is no other one's
    expect((await x.change(id, { name: 'TWICE' })).name).toBe('TWICE')
    await gone(id)
  }, 30_000)

  test('is one of 50', async () => {
    const there = (await x.call(x.P.admin, 'GET', x.at())).items.length as number
    await x.w.t.admin`
      insert into data_connections (org_id, id, name, system, way, settings, secret_encrypted, secret_set_at, max_seconds, max_rows, max_bytes, person_day_bytes, created_at, updated_at)
      select org_id, gen_random_uuid(), 'filler ' || n, system, way, settings, secret_encrypted, secret_set_at, max_seconds, max_rows, max_bytes, person_day_bytes, created_at, updated_at from data_connections, generate_series(1, ${50 - there}) n where id = ${sales.id}`
    const [res, list] = [await make(), await x.call(x.P.admin, 'GET', x.at(), undefined, 200)]
    await x.w.t.admin`delete from data_connections where name like 'filler %'`
    expect([res.status, res.body.error.code, detailsOf(res)]).toEqual([422, 'limit_reached', { limit: 'data_connections', max: 50 }])
    expect(list.items).toHaveLength(50)
  }, 30_000)

  test('keeps its secret where nobody reads it', async () => {
    const [row] = (await x.w.t.admin`select data_connections::text as text, secret_encrypted as secret from data_connections where id = ${sales.id}`) as Array<{ text: string; secret: Uint8Array }>
    expect(row!.text).not.toContain(PASSWORD)
    expect(Buffer.from(row!.secret).includes(PASSWORD)).toBe(false)
    const all = await x.w.t.admin`select (select string_agg(details::text, ' ') from audit_events) as audits, (select string_agg(payload::text, ' ') from jobs) as jobs`
    expect(JSON.stringify(all)).not.toContain(PASSWORD)
    for (const path of ['', `/${sales.id}`]) expect((await x.api.call(x.P.owner, 'GET', `${x.at()}${path}`)).text).not.toContain(PASSWORD)
  })
})

describe('a change', () => {
  test('is made once: a page that is behind gets what stands there now', async () => {
    const { version } = await x.get(sales.id)
    const both = await Promise.all(['one', 'two'].map((about) => x.api.call(x.P.admin, 'PATCH', x.at(sales.id), { expectedVersion: version, about })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(detailsOf(both.find(({ status }) => status === 409)!)).toEqual({ reason: 'version_conflict', currentVersion: version + 1 })
  })

  test('that changes nothing is none, and what is changed stands in the audit log by its fields', async () => {
    const made = await x.connected(shop.body({ name: 'fields' }))
    const before = await x.get(made.id)
    const same = await x.change(made.id, { name: before.name, about: before.about, seen: before.seen, hidden: before.hidden, limits: before.limits, price: before.price, isPaused: false, audience: { of: 'everyone', people: [] } })
    expect(same.version).toBe(before.version)
    const hidden = [{ schema: null, table: null, column: 'email', shown: 'nothing' as const }]
    const changed = await x.change(made.id, {
      about: 'New', hidden: [...hidden, ...hidden], limits: { ...before.limits, rows: 5 }, price: { perTerabyte: 5, perHour: 0.25 }, audience: { of: 'people', people: [x.P.editor.userId, x.P.editor.userId] },
    })
    expect(changed).toMatchObject({ about: 'New', hidden, limits: { rows: 5 }, price: { perTerabyte: 5, perHour: 0.25 }, audience: 'people', people: [{ id: x.P.editor.userId }], version: before.version + 1 })
    expect((await x.audits(made.id)).at(-1)!.details).toEqual({ connection: 'fields', fields: ['about', 'hidden', 'limits', 'price', 'people'] })
    // the same people in another order are the same people
    await x.change(made.id, { audience: { of: 'people', people: [x.P.owner.userId, x.P.editor.userId] } })
    expect((await x.change(made.id, { audience: { of: 'people', people: [x.P.editor.userId, x.P.owner.userId] } })).version).toBe(before.version + 2)
    await gone(made.id)
  }, 30_000)

  test('of the place asks for the secret again when it goes elsewhere, and is checked anew', async () => {
    const made = await x.connected(shop.body({ name: 'moved' }))
    const settings = shop.settings()
    const patch = async (place: object) => x.api.call(x.P.admin, 'PATCH', x.at(made.id), { expectedVersion: (await x.get(made.id)).version, place: { way: 'password', relaySystemId: null, ...place } })
    for (const other of [{ ...settings, host: 'localhost' }, { ...settings, port: 5999 }, { host: settings.host, port: settings.port, database: settings.database, user: settings.user }]) {
      const res = await patch({ settings: other })
      expect([res.status, detailsOf(res)], res.text).toEqual([400, [{ path: 'body.place.secret', message: 'is needed again, because the address, the certificate or the way to sign in is not the same as before' }]])
    }
    expect((await x.get(made.id)).state).toBe('ready')
    // the same machine: the secret stays, and what was known of the other database does not
    const moved = await patch({ settings: { ...settings, database: 'postgres' } })
    expect([moved.status, moved.body.connection.state, moved.body.connection.catalogue], moved.text).toEqual([200, 'checking', null])
    expect(await x.ask(made.id, 'select id from sales.orders')).toMatchObject({ state: 'refused', reason: 'not_ready' })
    expect(await x.work()).toBe(1)
    const back = await patch({ settings, secret: { password: PASSWORD } })
    expect(back.status, back.text).toBe(200)
    await x.work()
    expect((await x.ask(made.id, 'select count(*) as n from sales.orders')).answer?.rows).toEqual([['5000']])
    expect((await x.audits(made.id)).filter(({ action }) => action === 'data.connection_updated').map(({ details }) => details.fields)).toEqual([['seen'], ['place'], ['place', 'secret']])
    // the same machine with an account that it does not take: the open connections of before are not used any more
    await x.change(made.id, { place: { way: 'password', relaySystemId: null, settings: { ...settings, user: 'nobody_here' } } })
    await x.work()
    expect((await x.get(made.id)).state).toBe('failing')
    expect(await x.ask(made.id, 'select count(*) as n from sales.orders')).toMatchObject({ state: 'refused', reason: 'not_ready' })
    await gone(made.id)
  }, 60_000)

  test('names only people who can ask', async () => {
    for (const people of [[x.P.viewer.userId], [x.outsider.userId], ['0190a0a0-0000-7000-8000-000000000001']]) {
      const res = await x.api.call(x.P.admin, 'PATCH', x.at(sales.id), { expectedVersion: (await x.get(sales.id)).version, audience: { of: 'people', people } })
      expect([res.status, (detailsOf(res) as Array<{ path: string }>)[0]?.path]).toEqual([400, 'body.audience.people'])
    }
  })
})

describe('what somebody who asks sees', () => {
  test('of a connection: that it only reads, and nothing about its server', async () => {
    await x.change(sales.id, { hidden: [{ schema: null, table: null, column: 'email', shown: 'behind_at' }] })
    const mine = await x.get(sales.id, x.P.editor)
    expect(mine).toMatchObject({ name: 'sales', state: 'ready', account: null, settings: null, secretSetAt: null, people: [], trustedViews: [], proof: { onlyReads: true, version: null, warnings: [] }, may: { manage: false, ask: true }, hidden: [{ column: 'email', shown: 'behind_at' }] })
    expect(mine.proof!.steps.every(({ message }) => message === '')).toBe(true)
    const { text } = await x.api.call(x.P.editor, 'GET', x.at(sales.id))
    for (const word of [shop.reader, shop.name, '127.0.0.1']) expect(text).not.toContain(word)
    // whether this installation calls some addresses without encryption is for whoever connects one
    expect([(await x.call(x.P.editor, 'GET', x.at())).mayBePlain, (await x.call(x.P.admin, 'GET', x.at())).mayBePlain]).toEqual([false, true])
    expect(await x.get(sales.id)).toMatchObject({ account: shop.reader, settings: { host: '127.0.0.1', database: shop.name, sign_in: 'password' }, may: { manage: true, ask: true } })
  })

  test('one that is for other people is not there, in no route', async () => {
    const closed = await x.connected(shop.body({ name: 'closed' }), { seen: { schemas: ['sales'], tables: [] }, audience: { of: 'people', people: [x.P.owner.userId] } })
    const asked = await x.ask(closed.id, 'select id from sales.orders limit 1', x.P.owner)
    expect(asked.state).toBe('ok')
    expect((await x.call(x.P.editor, 'GET', x.at(), undefined, 200)).items.map(({ name }: DataConnection) => name)).not.toContain('closed')
    for (const [method, path, body] of [['GET', '', undefined], ['GET', '/tables', undefined], ['GET', '/table?schema=sales&name=orders', undefined], ['GET', '/questions', undefined], ['GET', `/questions/${asked.id}`, undefined], ['POST', '/questions', { title: 'x', statement: 'select 1' }], ['POST', '/estimates', { statement: 'select 1' }]] as const) {
      expect([path, (await x.api.call(x.P.editor, method, `${x.at(closed.id)}${path}`, body)).status]).toEqual([path, 404])
    }
    // an admin looks after all of them
    expect((await x.get(closed.id, x.P.admin)).people.map(({ id }) => id)).toEqual([x.P.owner.userId])
    await gone(closed.id)
  }, 30_000)

  test('of tables: those that may be seen, with search and pages', async () => {
    await x.change(sales.id, { hidden: [{ schema: 'sales', table: 'customers', column: 'EMAIL', shown: 'nothing' }] })
    const list = async (who: keyof typeof x.P, query = '') => (await x.call(x.P[who], 'GET', `${x.at(sales.id)}/tables${query}`, undefined, 200)) as { items: Array<{ schema: string; name: string; state: string; hidden: number }>; nextCursor: string | null; schemas: unknown[] }
    const names = ({ items }: Awaited<ReturnType<typeof list>>) => items.map(({ schema, name, state, hidden }) => `${schema}.${name} ${state} ${hidden}`)
    expect(names(await list('editor'))).toEqual(['sales.big seen 0', 'sales.customers seen 2', 'sales.orders seen 0', 'sales.totals seen 0'])
    expect((await list('editor')).schemas).toEqual([{ name: 'sales', tables: 4 }])
    expect(names(await list('admin'))).toEqual(['hr.people not_chosen 0', 'sales.big seen 0', 'sales.contact_list look_at_view 0', 'sales.customers seen 2', 'sales.orders seen 0', 'sales.totals seen 0'])
    expect(names(await list('admin', '?state=to_look_at'))).toEqual(['sales.contact_list look_at_view 0'])
    expect(names(await list('admin', '?schema=hr'))).toEqual(['hr.people not_chosen 0'])
    expect(names(await list('editor', '?schema=hr'))).toEqual([])
    expect(names(await list('editor', '?query=ORDER'))).toEqual(['sales.orders seen 0'])
    // a sign of the search language is a letter
    for (const query of ['%25', '_', '%5C']) expect(names(await list('admin', `?query=${query}`)).filter((name) => query !== '_' || !name.includes('_'))).toEqual([])
    const first = await list('admin', '?limit=2')
    const second = await list('admin', `?limit=2&cursor=${first.nextCursor}`)
    const third = await list('admin', `?limit=2&cursor=${second.nextCursor}`)
    expect([...names(first), ...names(second), ...names(third)]).toEqual(names(await list('admin')))
    expect(third.nextCursor).toBeNull()
    expect((await x.api.call(x.P.admin, 'GET', `${x.at(sales.id)}/tables?cursor=nonsense`)).status).toBe(400)

    const table = async (who: keyof typeof x.P, name: string, schema = 'sales') => x.api.call(x.P[who], 'GET', `${x.at(sales.id)}/table?schema=${schema}&name=${name}`)
    expect((await table('editor', 'customers')).body.table).toMatchObject({ state: 'seen', view: null, columns: [{ name: 'id', shown: 'all' }, { name: 'name' }, { name: 'email', type: 'text', shown: 'nothing' }, { name: 'phone' }, { name: 'city' }, { name: 'email_host', shown: 'nothing' }] })
    expect((await table('editor', 'orders')).body.table).toMatchObject({ about: 'One row for each order. Paid ones have a date.', rows: 5000 })
    expect([(await table('editor', 'people', 'hr')).status, (await table('editor', 'contact_list')).status, (await table('editor', 'nowhere')).status]).toEqual([404, 404, 404])
    const view = (await table('admin', 'contact_list')).body.table
    expect(view.view).toMatchObject({ definition: expect.stringContaining('email'), uses: [{ schema: 'sales', name: 'customers' }], mark: expect.stringMatching(/^[\w-]{43}$/) })
  }, 30_000)

  test('of questions: their own. Who looks after the connection sees all, and finds them', async () => {
    const mine = await x.ask(sales.id, 'select id from sales.orders limit 1', x.P.editor, { title: 'Mine' })
    const theirs = await x.ask(sales.id, 'select id from sales.orders limit 2', x.P.owner, { title: 'Of the owner 100%' })
    const list = async (who: keyof typeof x.P, query = '') => ((await x.call(x.P[who], 'GET', `${x.at(sales.id)}/questions${query}`, undefined, 200)).items as Array<{ id: string }>).map(({ id }) => id)
    expect(await list('editor')).toContain(mine.id)
    expect(await list('editor')).not.toContain(theirs.id)
    // asking for another one's by their id gives nothing more
    expect(await list('editor', `?person=${x.P.owner.userId}`)).not.toContain(theirs.id)
    expect((await list('admin')).slice(0, 2)).toEqual([theirs.id, mine.id])
    expect(await list('admin', `?person=${x.P.editor.userId}`)).not.toContain(theirs.id)
    expect(await list('admin', '?query=100%25')).toEqual([theirs.id])
    expect(await list('admin', '?state=over_limit')).toEqual([])
    expect([(await x.api.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions/${theirs.id}`)).status, (await x.api.call(x.P.admin, 'GET', `${x.at(sales.id)}/questions/${mine.id}`)).status]).toEqual([404, 200])
    const first = await x.call(x.P.admin, 'GET', `${x.at(sales.id)}/questions?limit=1`)
    const second = await x.call(x.P.admin, 'GET', `${x.at(sales.id)}/questions?limit=1&cursor=${first.nextCursor}`)
    expect([first.items[0].id, second.items[0].id]).toEqual([theirs.id, mine.id])
    // at another connection there is no such question
    const other = await x.connected(shop.body({ name: 'other' }))
    expect((await x.api.call(x.P.admin, 'GET', `${x.at(other.id)}/questions/${mine.id}`)).status).toBe(404)
    await gone(other.id)
  }, 30_000)

  test('of a workspace: whoever may be in it and may ask, and nobody else', async () => {
    const list = async (who: keyof typeof x.P, of: string) => (await x.api.call(x.P[who], 'GET', `/api/v1/orgs/${x.A}/workspaces/${of}/data-questions`)).status
    const [ofEditor, ofViewer] = [await x.workspace(), await x.workspace(x.P.viewer)]
    expect([await list('editor', ofEditor), await list('viewer', ofViewer), (await x.api.call(x.outsider, 'GET', `/api/v1/orgs/${x.A}/workspaces/${ofEditor}/data-questions`)).status]).toEqual([200, 403, 404])
  })
})

test('a check that is ordered twice is one, and a paused connection has none', async () => {
  const made = await x.connected(shop.body({ name: 'twice' }))
  const check = () => x.api.call(x.P.admin, 'POST', `${x.at(made.id)}/check`)
  expect((await Promise.all([check(), check(), check()])).map(({ status }) => status)).toEqual([202, 202, 202])
  expect(await x.work()).toBe(1)
  await x.change(made.id, { isPaused: true })
  const { status, body } = await check()
  expect([status, body.error.details]).toEqual([409, { reason: 'paused' }])
  const ofADay = async () => {
    x.w.clock.now += 25 * 3600_000
    await x.due()
    return Number((await x.w.t.admin`select count(*) as n from jobs where kind = 'data.check' and status = 'queued' and payload->>'connectionId' = ${made.id}`)[0].n)
  }
  try {
    expect(await ofADay()).toBe(0)
    await x.change(made.id, { isPaused: false })
    await x.work()
    expect(await ofADay()).toBe(1)
  } finally {
    x.w.clock.now -= 50 * 3600_000
    await x.work()
  }
  await gone(made.id)
}, 30_000)

test('a connection that is gone takes what it knew along, and its questions stay in the record', async () => {
  const made = await x.connected(shop.body({ name: 'short' }))
  const asked = await x.ask(made.id, 'select id from sales.orders limit 1')
  await gone(made.id)
  expect((await x.api.call(x.P.admin, 'GET', x.at(made.id))).status).toBe(404)
  const [left] = (await x.w.t.admin`select (select count(*)::int from data_tables where connection_id = ${made.id}) as tables, (select connection_name from data_questions where id = ${asked.id}) as name`) as Array<{ tables: number; name: string }>
  expect({ ...left }).toEqual({ tables: 0, name: 'short' })
  expect((await x.audits(made.id)).at(-1)).toMatchObject({ action: 'data.connection_deleted', details: { connection: 'short', system: 'postgresql' } })
})
