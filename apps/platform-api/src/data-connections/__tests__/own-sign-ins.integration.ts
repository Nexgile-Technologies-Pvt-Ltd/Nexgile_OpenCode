/**
 * ACR-8 (#2463): each person asks Salesforce, ServiceNow and Microsoft Dynamics with a sign-in of their own, on a page of the system, and SAP with a user of their own. The made-up systems have that
 * page (`agreePage`), and here a test presses on it. What a person sees there is decided there: in each system, somebody sees fewer records than another one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { deskToken } from '../../../../../infra/dev/fake-apps/desk.ts'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { FakeDoor } from '../../../../../infra/dev/fake-door.ts'
import { type AppConnection, behindDoors, CONNECTIONS } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { DATA_APPS, type DataApp, type DataConnection, type DataRowsTable } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { sourceSignInHandlers } from '../../modules/source-sign-ins/handlers.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { MAP_FLAG, SECRET_LABEL } from '../env.ts'
import { OWN_ACCOUNT_LABEL, sweepOwnTries } from '../own-accounts.ts'
import { type DataWorld, dataWorld } from './data-world.ts'
import { bodyOf } from './systems-tests.ts'

const AT = 'http://localhost:5180'
let x: DataWorld
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
const worlds = {} as Record<DataApp, { made: AppConnection; doors: FakeDoor[]; stop(): Promise<void>; connection: DataConnection; table: string }>
beforeAll(async () => {
  [x, apps, business] = await Promise.all([
    dataWorld({}, (deps, env) => ({ 'sourceSignIns.callback': sourceSignInHandlers(deps, { data: env })['sourceSignIns.callback'] })),
    startFakeApps({ port: 0, now: () => new Date(x?.w.clock.now ?? Date.now()) }), startFakeBusiness({ port: 0, now: () => new Date(x?.w.clock.now ?? Date.now()) }),
  ])
  x.env.publicUrl = AT
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
  await Promise.all(DATA_APPS.map(async (system) => { worlds[system] = await open(system) }))
}, 120_000)
afterAll(async () => {
  await Promise.all(Object.values(worlds).map(({ stop }) => stop()))
  await x?.close()
  await Promise.all([apps?.stop(), business?.stop()])
}, 60_000)

/** The table of which each person sees other records: the deals, and in ServiceNow the incidents, where its own rules say who sees which. */
const DEALS: Readonly<Record<DataApp, (made: AppConnection) => string>> = { salesforce: () => 'Opportunity', sap: ({ names }) => names.Opportunity!, servicenow: () => 'incident', dynamics: ({ names }) => names.Opportunity! }
async function open(system: DataApp) {
  const made = await CONNECTIONS[system]({ apps, business })
  const { settings, doors, stop } = behindDoors(made)
  const { connection } = await x.call(x.P.admin, 'POST', x.at(), bodyOf({ settings, password: made.password }, `${system} of sales`), 201)
  return { made, doors, stop, connection: connection as DataConnection, table: DEALS[system](made) }
}
/** Checked and confirmed, with everything to be seen, and the deals for each one with their own sign-in. */
async function ready(system: DataApp): Promise<void> {
  const world = worlds[system]
  const { id } = world.connection
  await x.work()
  if ((await x.get(id)).state === 'confirm') {
    await x.change(id, { confirmsReading: true })
    await x.work()
  }
  const { items } = await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)
  const [{ schema }] = items as Array<{ schema: string }>
  await x.change(id, { seen: { schemas: [schema], tables: [] } })
  const rows = (items as Array<{ name: string }>).map(({ name }): DataRowsTable => ({ schema, name, sees: name === world.table ? 'own' : 'all', column: null, is: null, field: null }))
  world.connection = await x.change(id, { rows: { by: 'own_account', tables: rows } })
}

const mine = (system: DataApp) => `${x.at(worlds[system].connection.id)}/my-account`
const begin = (who: Person, system: DataApp) => x.api.call(who, 'POST', `${mine(system)}/sign-in`)
/** Somebody presses on the page of the system, and the browser goes where that sends it. `as` null: they do not agree. */
async function agree(url: string, system: DataApp, as: string | null): Promise<string> {
  const page = new URL(url)
  const field = system === 'servicenow' ? 'user' : 'as'
  expect((await fetch(page)).status).toBe(200)
  page.searchParams.set(field, as === null ? '' : as)
  const answer = await fetch(page, { redirect: 'manual' })
  expect(answer.status).toBe(302)
  return answer.headers.get('location')!
}
async function back(who: Person | null, location: string): Promise<Record<string, string>> {
  const { pathname, search, origin } = new URL(location)
  expect(origin).toBe(AT)
  const answer = who ? await x.api.call(who, 'GET', `${pathname}${search}`) : await x.api.request(`${pathname}${search}`, {})
  expect([answer.status, answer.headers.get('cache-control'), answer.headers.get('referrer-policy')]).toEqual([303, 'no-store', 'no-referrer'])
  const to = new URL(answer.headers.get('location')!, AT)
  expect(to.pathname).toBe('/oauth/done')
  return Object.fromEntries(to.searchParams)
}
/** Their name in the system. */
const NAMES: Readonly<Record<string, Partial<Record<DataApp, string>>>> = {
  adam: { salesforce: 'adam', servicenow: 'adam.admin', dynamics: 'adam' }, mia: { salesforce: 'mia', servicenow: 'mia.member', dynamics: 'mia' }, eddie: { salesforce: 'eddie', servicenow: 'eddie.editor', dynamics: 'eddie' },
}
async function signIn(who: Person, system: DataApp, as: keyof typeof NAMES | null): Promise<Record<string, string>> {
  const begun = await begin(who, system)
  expect(begun.status).toBe(200)
  return back(who, await agree(begun.body.url as string, system, as === null ? null : NAMES[as]![system]!))
}
const count = async (system: DataApp, who: Person, table = worlds[system].table): Promise<number | string> => {
  const { state, reason, answer } = await x.ask(worlds[system].connection.id, `select count(*) from ${table}`, who)
  return state === 'ok' ? Number(answer!.rows[0]![0]) : `${state} ${reason}`
}
const kept = async (system: DataApp) => (await x.w.t.admin`select user_id as "userId", account, secret_encrypted is null as "isEnded" from data_person_accounts where connection_id = ${worlds[system].connection.id} order by account`) as Array<{ userId: string; account: string | null; isEnded: boolean }>
const PAGES = DATA_APPS.filter((system) => system !== 'sap')

describe.each(PAGES.map((system) => [system] as const))('%s', (system) => {
  const ok = () => ({ kind: 'system', result: 'ok', system: worlds[system].connection.id })
  beforeAll(async () => {
    await ready(system)
    // in ServiceNow the rules for incidents do that already
    if (system === 'salesforce') await worlds[system].made.command!('private', { kind: 'Opportunity' })
    if (system === 'dynamics') await worlds[system].made.command!('role', { person: 'mia', table: worlds[system].table, reads: 'none' })
  }, 60_000)

  test('whoever has not signed in is told where, and what is the same for everybody is asked in the name of the program', async () => {
    const { state, reason, message } = await x.ask(worlds[system].connection.id, `select count(*) from ${worlds[system].table}`, x.P.editor)
    expect([state, reason, message]).toEqual(['refused', 'rows_own_account', expect.stringContaining('you have not signed in there yet')])
    if (system !== 'servicenow') expect(await count(system, x.P.editor, worlds[system].made.names.Account ?? 'Account')).toBe(40)
    const { myAccount, accountWay } = await x.get(worlds[system].connection.id, x.P.editor)
    expect([myAccount, accountWay]).toEqual([null, 'oauth'])
  })
  test('the address leads to the page of the system, asks for reading over its interface, and has no secret in it', async () => {
    const { body: { url } } = await begin(x.P.editor, system)
    const { searchParams: said, origin } = new URL(url)
    expect(origin).toBe(worlds[system].doors.at(-1)!.url)
    expect(said.get('redirect_uri')).toBe(`${AT}/api/v1/oauth/source-callback`)
    expect([said.get('response_type'), said.get('code_challenge_method'), said.get('code_challenge')?.length, said.get('state')]).toEqual(['code', 'S256', 43, expect.stringMatching(/^ds\.[0-9a-f-]{36}\.[\w-]{43}$/)])
    expect(said.get('scope')).toBe({ salesforce: 'api refresh_token id', servicenow: null, dynamics: `https://${worlds[system].doors[0]!.host}/user_impersonation offline_access` }[system as 'salesforce'])
    expect(url).not.toContain(encodeURIComponent(worlds[system].made.password))
    // the state is kept only as its hash, and the one before is gone
    const tries = (await x.w.t.admin`select state_hash as hash from data_person_tries where connection_id = ${worlds[system].connection.id}`) as Array<{ hash: Uint8Array }>
    expect(tries.map(({ hash }) => Buffer.from(hash).toString('hex'))).toEqual([new Bun.CryptoHasher('sha256').update(said.get('state')!).digest('hex')])
  })
  test('each one gets what they may see there, with the name of their sign-in, and nobody else sees that name', async () => {
    expect(await signIn(x.P.owner, system, 'adam')).toEqual(ok())
    expect(await signIn(x.P.editor, system, 'mia')).toEqual(ok())
    const [all, hers] = [await count(system, x.P.owner), await count(system, x.P.editor)]
    expect(all).toBeGreaterThan(3)
    expect(system === 'dynamics' ? hers : Number(hers) < Number(all)).toBe(system === 'dynamics' ? 'failed no_right' : true)
    expect(all).toBe(system === 'servicenow' ? 12 : 320)
    const { myAccount } = await x.get(worlds[system].connection.id, x.P.editor)
    expect(myAccount).toEqual({ account: expect.stringMatching(/mia|member/), setAt: expect.any(String), isEnded: false })
    expect((await x.get(worlds[system].connection.id)).myAccount).toBeNull()
    const answer = await x.ask(worlds[system].connection.id, `select count(*) from ${worlds[system].table}`, x.P.owner)
    expect(answer.answer!.notes).toContain('Only the rows that you may see: it was asked with your own sign-in to this system.')
  })
  test('it stands in the audit log without a name of the system, and no answer, log or row has a token', async () => {
    const written = (await x.audits(worlds[system].connection.id)).filter(({ action }) => action === 'data.person_account_set')
    expect(written.map(({ details }) => details)).toEqual([{ connection: worlds[system].connection.name }, { connection: worlds[system].connection.name }])
    const sealed = (await x.w.t.admin`select secret_encrypted as value from data_person_accounts where connection_id = ${worlds[system].connection.id}`) as Array<{ value: Uint8Array }>
    for (const { value } of sealed) expect(Buffer.from(value).toString('latin1')).not.toMatch(/made-up|access|refresh/)
  })
  test('an access that ran out is renewed once, also when several questions find it at the same moment in two copies of the service', async () => {
    const other = x.makeApp({ publicUrl: AT })
    const token = (one: string) => /^POST .*token/.test(one)
    const before = worlds[system].doors.flatMap(({ seen }) => seen).filter(token).length
    x.w.clock.now += 3 * 3_600_000
    if (system === 'salesforce') await worlds[system].made.command!('expire_tokens', {})
    const asked = await Promise.all([x.api, other.app, other.app].map((app) => app.call(x.P.owner, 'POST', `${x.at(worlds[system].connection.id)}/questions`, { title: 'At once', statement: `select count(*) from ${worlds[system].table}` })))
    expect(asked.map(({ status, body }) => [status, body.question?.state])).toEqual(Array(3).fill([200, 'ok']))
    const renewals = worlds[system].doors.flatMap(({ seen }) => seen).filter(token).length - before
    expect(renewals).toBeLessThanOrEqual(system === 'salesforce' ? 2 : 1)
  })
})

describe.each(PAGES.map((system) => [system] as const))('%s: when it does not go on', (system) => {
  const id = () => worlds[system].connection.id
  const done = (result: string) => ({ kind: 'system', result, system: id() })
  const asksThere = () => worlds[system].doors.flatMap(({ seen }) => seen)

  test('whoever does not agree, comes back twice, or is somebody else, is not signed in', async () => {
    await x.call(x.P.editor, 'DELETE', mine(system), undefined, 200)
    expect(await signIn(x.P.editor, system, null)).toEqual(done('denied'))
    const { body: { url } } = await begin(x.P.editor, system)
    const location = await agree(url, system, NAMES.mia![system]!)
    expect(await back(x.P.owner, location)).toEqual({ kind: 'system', result: 'wrong_account' })
    // the code is not for the first one any more either, because somebody else had it
    expect(await back(x.P.editor, location)).toEqual({ kind: 'system', result: 'expired' })
    expect(await back(null, await agree((await begin(x.P.editor, system)).body.url, system, NAMES.mia![system]!))).toEqual({ kind: 'system', result: 'signed_out' })
    expect((await kept(system)).map(({ userId }) => userId)).toEqual([x.P.owner.userId])
  })
  test('a state that is made up, one of another organisation, and a code that is none, give nothing', async () => {
    for (const state of ['ds.x', `ds.${x.A}.${'a'.repeat(43)}`, `ds.${x.c.orgB.id}.${'a'.repeat(43)}`]) expect((await back(x.P.editor, `${AT}/api/v1/oauth/source-callback?code=c&state=${state}`)).result).toBe('expired')
    const state = new URL((await begin(x.P.editor, system)).body.url).searchParams.get('state')!
    expect(await back(x.P.editor, `${AT}/api/v1/oauth/source-callback?code=made-up&state=${state}`)).toEqual(done('error'))
    const other = new URL((await begin(x.P.editor, system)).body.url).searchParams.get('state')!
    expect(await back(x.P.editor, `${AT}/api/v1/oauth/source-callback?state=${other}`)).toEqual(done('error'))
    expect(await kept(system)).toHaveLength(1)
  })
  test('after ten minutes it is too late, and what nobody came back for is deleted', async () => {
    const location = await agree((await begin(x.P.editor, system)).body.url, system, NAMES.mia![system]!)
    expect((await begin(x.P.admin, system)).status).toBe(200)
    // who may not ask has nothing to sign in to
    expect((await begin(x.P.viewer, system)).status).toBe(403)
    x.w.clock.now += 10 * 60_000 + 1
    expect(await back(x.P.editor, location)).toEqual({ kind: 'system', result: 'expired' })
    await x.w.t.db.system('source_sign_ins.sweep', (tx) => sweepOwnTries(tx, new Date(x.w.clock.now)), { name: 'test.sweep' })
    expect((await x.w.t.admin`select 1 from data_person_tries where connection_id = ${id()}`).length).toBe(0)
  })
  test('what changes while somebody is on the page counts: the place, a pause, and who may ask', async () => {
    const while_ = async (change: () => Promise<unknown>, undo: () => Promise<unknown>) => {
      const location = await agree((await begin(x.P.editor, system)).body.url, system, NAMES.mia![system]!)
      await change()
      const end = await back(x.P.editor, location)
      await undo()
      return end
    }
    expect(await while_(() => x.change(id(), { isPaused: true }), () => x.change(id(), { isPaused: false }).then(() => x.work()))).toEqual(done('forbidden'))
    expect(await while_(() => x.change(id(), { audience: { of: 'people', people: [x.P.owner.userId] } }), () => x.change(id(), { audience: { of: 'everyone', people: [] } }))).toEqual(done('forbidden'))
    expect(await while_(() => x.w.t.admin`update data_connections set place_version = place_version + 1 where id = ${id()}`, () => x.w.t.admin`update data_connections set place_version = place_version - 1 where id = ${id()}`)).toEqual(done('forbidden'))
    expect(await while_(() => x.flag(false), () => x.flag(true))).toEqual(done('forbidden'))
    expect(await kept(system)).toHaveLength(1)
  })
  test('the system ends a sign-in: the person reads it, nothing more is asked, and they sign in again', async () => {
    expect(await signIn(x.P.editor, system, 'eddie')).toEqual(done('ok'))
    expect(typeof (await count(system, x.P.editor))).toBe('number')
    // what the system has of it is gone, as after "Revoke" in its settings
    await x.w.t.admin`update data_person_accounts set renewing_until = null where connection_id = ${id()}`
    await endThere(system)
    const ended = await x.ask(id(), `select count(*) from ${worlds[system].table}`, x.P.editor)
    expect([ended.state, ended.reason, ended.message]).toEqual(['failed', 'rows_own_account', expect.stringMatching(/^Your sign-in to .* is over, so nothing was asked\. Sign in again under Settings, Databases\.$/)])
    expect((await x.get(id(), x.P.editor)).myAccount).toMatchObject({ isEnded: true })
    expect(await kept(system)).toContainEqual(expect.objectContaining({ userId: x.P.editor.userId, isEnded: true }))
    const before = asksThere().length
    expect(await count(system, x.P.editor)).toBe('refused rows_own_account')
    expect(asksThere()).toHaveLength(before)
    expect(await signIn(x.P.editor, system, 'eddie')).toEqual(done('ok'))
    expect((await x.get(id(), x.P.editor)).myAccount).toMatchObject({ isEnded: false })
    expect(typeof (await count(system, x.P.editor))).toBe('number')
  })
  test('a program that the system does not know any more is for whoever looks after the connection, and ends nobody', async () => {
    const withSecret = (secret: string) => x.env.db.withOrg(x.A, async (tx) => {
      const sealed = packEncrypted(await x.env.encryptForOrg(tx, { label: SECRET_LABEL, id: id() }, secret))
      await tx.named('test.other_secret')`update data_connections set secret_encrypted = ${sealed} where org_id = ${x.A} and id = ${id()}`
    }, { name: 'test.other_secret' })
    await withSecret('made-up-and-not-known')
    await expireAll(system)
    const { state, reason, message } = await x.ask(id(), `select count(*) from ${worlds[system].table}`, x.P.editor)
    expect([state, reason, message]).toEqual(['failed', 'sign_in', expect.stringMatching(/ does not take the client of this connection\.$/)])
    expect((await kept(system)).filter(({ isEnded }) => isEnded)).toEqual([])
    await withSecret(worlds[system].made.password)
    expect(typeof (await count(system, x.P.editor))).toBe('number')
  })
  test('whoever signs out is out at once, here and in the system where it takes that', async () => {
    const before = asksThere().length
    expect((await x.call(x.P.editor, 'DELETE', mine(system), undefined, 200)).connection.myAccount).toBeNull()
    expect(asksThere().slice(before).filter((one) => /revoke/.test(one))).toHaveLength(system === 'salesforce' ? 1 : 0)
    expect(await count(system, x.P.editor)).toBe('refused rows_own_account')
    expect((await kept(system)).map(({ userId }) => userId)).toEqual([x.P.owner.userId])
  })
  test('nobody types a secret there, and while the company map is off there is nothing to sign in to', async () => {
    expect((await x.api.call(x.P.editor, 'PUT', mine(system), { secret: { user: 'mia', password: 'x' } })).body.error.details.reason).toBe('not_own_account')
    await mapIsOn(false)
    expect((await begin(x.P.editor, system)).status).toBe(404)
    await mapIsOn(true)
    expect((await begin(x.outsider, system)).status).toBe(404)
  })
  test('another place takes what everybody has with it', async () => {
    expect(await kept(system)).toHaveLength(1)
    await x.change(id(), { rows: { by: 'everyone', tables: [] } })
    expect(await kept(system)).toEqual([])
    expect((await begin(x.P.editor, system)).body.error.details.reason).toBe('not_own_account')
  })
})
async function mapIsOn(isOn: boolean): Promise<void> {
  await x.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: 100 }}::jsonb, updated_at = now() where key = ${MAP_FLAG}`
  await x.w.deps.flags.refresh()
}
/** Every access token is over, as after its time. */
async function expireAll(system: DataApp): Promise<void> {
  x.w.clock.now += 3 * 3_600_000
  if (system === 'salesforce') await worlds[system].made.command!('expire_tokens', {})
}
/** The refresh token of everybody is over too. */
async function endThere(system: DataApp): Promise<void> {
  await expireAll(system)
  const { id } = worlds[system].connection
  const rows = (await x.w.t.admin`select id, secret_encrypted as value from data_person_accounts where connection_id = ${id}`) as Array<{ id: string; value: Uint8Array }>
  for (const row of rows) await x.env.db.withOrg(x.A, async (tx) => {
    const text = new TextDecoder().decode(await x.env.decryptForOrg(tx, { label: OWN_ACCOUNT_LABEL, id: row.id }, unpackEncrypted(new Uint8Array(row.value))))
    const sealed = packEncrypted(await x.env.encryptForOrg(tx, { label: OWN_ACCOUNT_LABEL, id: row.id }, JSON.stringify({ ...JSON.parse(text), refresh: 'made-up-and-not-known' })))
    await tx.named('test.other_refresh')`update data_person_accounts set secret_encrypted = ${sealed} where org_id = ${x.A} and id = ${row.id}`
  }, { name: 'test.other_refresh' })
}

describe('SAP, and ServiceNow without an app', () => {
  test('a person enters a user of their own, and gets what SAP gives that user', async () => {
    await ready('sap')
    const { connection: { id }, made, table } = worlds.sap
    await made.command!('see', { user: 'MIA', set: table, field: made.names.StageName, values: ['Won'] })
    const enter = (who: Person, user: string, password = deskToken('sap', user.toLowerCase())) => x.api.call(who, 'PUT', mine('sap'), { secret: { user, password } })
    expect((await begin(x.P.editor, 'sap')).body.error.details.reason).toBe('not_own_account')
    const wrong = await enter(x.P.editor, 'MIA', 'not-the-password')
    expect([wrong.status, wrong.body.error.details.reason]).toEqual([409, 'not_accepted'])
    const entered = await enter(x.P.editor, 'MIA')
    expect([entered.status, entered.body.connection?.myAccount]).toEqual([200, { account: 'MIA', setAt: expect.any(String), isEnded: false }])
    expect((await enter(x.P.owner, 'VICTOR')).status).toBe(200)
    const [hers, all] = [await count('sap', x.P.editor), await count('sap', x.P.owner)]
    expect(all).toBe(320)
    expect(hers).toBeGreaterThan(0)
    expect(hers).toBeLessThan(320)
    expect(await count('sap', x.P.admin)).toBe('refused rows_own_account')
    expect((await x.get(id)).state).toBe('ready')
  })
})
