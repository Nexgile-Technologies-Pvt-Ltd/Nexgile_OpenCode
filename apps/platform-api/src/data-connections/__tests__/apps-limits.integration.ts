/**
 * ACR-8 (#2463): what holds for a system that is no database and for no other one: the calls of a day for all who ask it, also when two copies of platform-api ask at the same moment or one is
 * stopped in the middle; an account of which nobody can say that it only reads; and each person's own account.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import { behindDoors, CONNECTIONS } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { inWordsOf } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/random-questions.ts'
import { DbUnavailableError, type OrgTx } from '@nexgile/db'
import type { DataApp, DataConnection, DataConnectionBody } from '@nexgile/platform-client'
import { ask } from '../ask.ts'
import { MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'
import { bodyOf } from './systems-tests.ts'

let x: DataWorld
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
const ends: Array<() => Promise<unknown>> = []
beforeAll(async () => {
  [x, apps, business] = await Promise.all([dataWorld(), startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await x.w.deps.flags.refresh()
}, 120_000)
afterEach(async () => { for (const end of ends.splice(0)) await end() })
afterAll(async () => {
  await x?.close()
  await Promise.all([apps?.stop(), business?.stop()])
}, 60_000)

let count = 0
async function open(system: DataApp) {
  const made = await CONNECTIONS[system]({ apps, business })
  const { settings, doors, stop } = behindDoors(made)
  ends.push(stop)
  const body: DataConnectionBody = bodyOf({ settings, password: made.password }, `${system} ${++count}`)
  return { made, doors, body, said: (sql: string) => inWordsOf(sql, made.names) }
}
const create = async (body: DataConnectionBody): Promise<DataConnection> => { const { connection } = await x.call(x.P.admin, 'POST', x.at(), body, 201); await x.work(); return x.get(connection.id) }
async function everythingOf({ id }: DataConnection, more: Parameters<DataWorld['change']>[1] = {}): Promise<DataConnection> {
  const [{ schema }] = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=1`, undefined, 200)).items
  return x.change(id, { seen: { schemas: [schema], tables: [] }, ...more })
}
const patch = async (who: DataWorld['P']['admin'], id: string, body: object) => x.api.call(who, 'PATCH', x.at(id), { expectedVersion: (await x.get(id)).version, ...body })

describe('the calls of a day', () => {
  test('are not taken twice when the line to our own database breaks as they are taken: the question ends with a sentence, and takes no place of its person', async () => {
    const { body, said } = await open('salesforce')
    const { id } = await everythingOf(await create(body))
    const used = async () => (await x.get(id)).calls!.today!
    const statement = said('select count(*) from Opportunity where Amount > 1')
    const asked = async (env = x.env) => { const questionId = Bun.randomUUIDv7(); return { ...(await ask(env, { orgId: x.A, connectionId: id, questionId, userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'Calls', statement }, new AbortController().signal)), questionId } }
    const before = await used()
    expect((await asked()).question.state).toBe('ok')
    const ofOne = (await used()) - before
    // it is written, and nobody hears it
    const db: typeof x.env.db = {
      ...x.env.db,
      withOrg: async <T>(orgId: string, work: (tx: OrgTx) => Promise<T>, options?: Parameters<typeof x.env.db.withOrg>[2]): Promise<T> => {
        const done = await x.env.db.withOrg(orgId, work, options)
        if (options?.name === 'data.reserve') throw Object.assign(new DbUnavailableError('connection', 'The line broke.'), { maybeDone: true })
        return done
      },
    }
    const lost = await asked({ ...x.env, db })
    expect([lost.question.state, lost.question.reason, lost.answer]).toEqual(['failed', 'database', null])
    expect(lost.question.message).toBe('The question was not asked, because the line to our own database broke at that moment. Ask again.')
    expect(await x.w.t.admin`select id from data_questions where connection_id = ${id} and state = 'running'`).toHaveLength(0)
    // what was taken for it perhaps stays taken, once
    const [{ question: most }] = (await x.w.t.admin`select max_calls as question from data_connections where id = ${id}`) as unknown as [{ question: number }]
    expect((await used()) - before - ofOne).toBeLessThanOrEqual(most + ofOne)
    expect((await asked()).question.state).toBe('ok')
  }, 60_000)

  test('are for all who ask, and a question that does not fit any more is not asked and says why', async () => {
    const { body, said, doors } = await open('salesforce')
    const { id } = await everythingOf(await create(body))
    await x.ask(id, 'select 1')
    const used = (await x.get(id)).calls!.today!
    await x.change(id, { calls: { question: 20, day: used + 6 } })
    // another limit opens the connection anew
    await x.ask(id, 'select 1', x.P.owner)
    const states: string[] = []
    for (const who of [x.P.editor, x.P.owner, x.P.admin, x.P.editor, x.P.owner, x.P.admin]) {
      const { state, reason, message } = await x.ask(id, said(`select count(*) from Opportunity where Amount > ${states.length + 1}`), who)
      states.push(state === 'ok' ? 'ok' : `${state} ${reason}`)
      if (state !== 'ok') expect(message).toMatch(/^This question(?: needs \d+ calls?\. It)? does not fit into what this connection may call in a day: \d+ calls, of which \d+ are used by all who ask it\. It was not asked\. The next day begins at midnight \(UTC\)\./)
    }
    expect([states[0], states.at(-1)]).toEqual(['ok', 'over_limit day'])
    const { today, day } = (await x.get(id)).calls!
    expect(today!).toBeLessThanOrEqual(day)
    // the estimate says it too, and with the calls used up nobody is called for it
    const seen = doors[0]!.seen.length
    await x.w.t.admin`update data_connections set calls_used = day_calls where id = ${id}`
    expect((await x.call(x.P.editor, 'POST', `${x.at(id)}/estimates`, { statement: said('select Name from Opportunity') }, 200)).estimate).toMatchObject({ reason: 'day', calls: null })
    expect((await x.ask(id, said('select Name from Opportunity'))).calls).toBe(0)
    expect(doors[0]!.seen.length).toBe(seen)
    // a new day
    x.w.clock.now += 86_400_000
    expect((await x.get(id)).calls!.today).toBe(0)
    expect((await x.ask(id, said('select count(*) from Opportunity'))).state).toBe('ok')
    expect((await x.get(id)).calls!.today).toBeGreaterThan(0)
  }, 30_000)

  test('two copies of platform-api at the same moment never give out more than there are', async () => {
    const { body, said } = await open('servicenow')
    const { id } = await everythingOf(await create(body))
    const other = x.makeApp()
    const of = (app: typeof x.api, who: DataWorld['P']['admin'], at: number) => app.call(who, 'POST', `${x.at(id)}/questions`, { title: 'x', statement: said(`select Name, Amount from Opportunity where Amount > ${at}`) })
    await Promise.all([of(x.api, x.P.editor, 0), of(other.app, x.P.editor, 0)])
    const { today } = (await x.get(id)).calls!
    await x.w.t.admin`update data_connections set day_calls = ${today! + 9} where id = ${id}`
    const answers = await Promise.all(Array.from({ length: 9 }, (_, at) => of(at % 2 === 0 ? x.api : other.app, [x.P.editor, x.P.owner, x.P.admin][at % 3]!, at + 1)))
    const questions = answers.map(({ body: { question } }) => question as { state: string; reason: string | null; calls: number })
    const ok = questions.filter(({ state }) => state === 'ok')
    expect(ok.length).toBeGreaterThan(0)
    expect(new Set(questions.filter(({ state }) => state !== 'ok').map(({ state, reason }) => `${state} ${reason}`))).toEqual(new Set(['over_limit day']))
    // the records of one question were asked only when all its calls fitted; to count them is a call that was made before
    expect(ok.reduce((sum, { calls }) => sum + calls, 0)).toBeLessThanOrEqual(9)
    expect((await x.get(id)).calls!.today).toBe(today! + questions.reduce((sum, { calls }) => sum + calls, 0))
  }, 30_000)

  test('those of a question whose program was stopped stay counted', async () => {
    const { body, said } = await open('servicenow')
    const { id } = await everythingOf(await create(body))
    await x.ask(id, 'select 1')
    const before = (await x.get(id)).calls!.today!
    const other = x.makeApp({ seenEveryMs: 60_000 })
    // the other copy of the service dies when the rows are to come: nothing of it is written down any more
    other.env.sessions.read = () => new Promise(() => undefined)
    void other.app.call(x.P.editor, 'POST', `${x.at(id)}/questions`, { title: 'lost', statement: said('select Name from Opportunity') }).catch(() => undefined)
    let running: Array<{ id: string; calls: number }> = []
    // while it waits for its turn it stands there too, and has taken none yet
    for (let tries = 0; tries < 100 && running.length === 0; tries++) {
      await Bun.sleep(50)
      running = await x.w.t.admin`select id, calls from data_questions where connection_id = ${id} and state = 'running' and calls > 0`
    }
    expect(running[0]!.calls).toBeGreaterThan(1)
    expect((await x.get(id)).calls!.today).toBe(before + running[0]!.calls)
    x.w.clock.now += 120_000
    await x.due()
    const { question } = await x.call(x.P.editor, 'GET', `${x.at(id)}/questions/${running[0]!.id}`, undefined, 200)
    expect([question.state, question.reason, question.calls]).toEqual(['stopped', 'connection_lost', running[0]!.calls])
    expect((await x.get(id)).calls!.today).toBe(before + running[0]!.calls)
  }, 30_000)

  test('a database has none of them', async () => {
    const shop = await openShop()
    try {
      const sales = await x.connected(shop.body())
      expect([sales.calls, sales.confirmed]).toEqual([null, null])
      expect((await x.ask(sales.id, 'select 1')).calls).toBeNull()
      for (const [body, path] of [[{ calls: { question: 1, day: 1 } }, 'body.calls'], [{ confirmsReading: true }, 'body.confirmsReading']] as const) {
        const { status, body: said } = await patch(x.P.admin, sales.id, body)
        expect([status, said.error.details[0].path]).toEqual([400, path])
      }
      for (const calls of [{ question: 0, day: 1 }, { question: 21, day: 1 }, { question: 1, day: 0 }, { question: 1, day: 1_000_001 }, { question: 1.5, day: 1 }]) expect((await patch(x.P.admin, sales.id, { calls })).status).toBe(400)
    } finally {
      await shop.close()
    }
  }, 30_000)
})

describe('an account of which the system does not say what it may change', () => {
  test('is asked only after somebody has looked there and said that it can only read, and never again after another place or account', async () => {
    const { body, said } = await open('sap')
    const sap = await create(body)
    expect([sap.state, sap.proof!.onlyReads, sap.confirmed, sap.catalogue, sap.proof!.steps.at(-1)]).toEqual(['confirm', false, null, null, { name: 'no_write', state: 'not_tested', code: null, message: expect.stringContaining('SAP does not say whether the account may change something.') }])
    const closed = await x.ask(sap.id, 'select 1', x.P.owner)
    expect([closed.reason, closed.message]).toEqual(['not_ready', expect.stringContaining('This system does not tell whether the account of the connection may change something.')])
    // who only asks sees that it is not ready, and cannot say it
    expect((await patch(x.P.editor, sap.id, { confirmsReading: true })).status).toBe(403)
    expect((await patch(x.P.viewer, sap.id, { confirmsReading: true })).status).toBe(403)
    expect((await patch(x.outsider, sap.id, { confirmsReading: true })).status).toBe(404)
    expect((await patch(x.P.admin, sap.id, { confirmsReading: false })).status).toBe(400)
    const { status, body: { connection } } = await patch(x.P.admin, sap.id, { confirmsReading: true })
    expect([status, connection.state, connection.confirmed]).toEqual([200, 'checking', { by: { id: x.P.admin.userId, name: expect.any(String) }, at: new Date(x.w.clock.now).toISOString() }])
    await x.work()
    const open_ = await everythingOf(sap)
    expect([open_.state, open_.proof!.onlyReads, open_.catalogue!.tables > 2]).toEqual(['ready', false, true])
    expect((await x.ask(sap.id, said('select count(*) from Opportunity'))).state).toBe('ok')
    // said twice, it is said once
    const again = await patch(x.P.owner, sap.id, { confirmsReading: true })
    expect([again.status, again.body.connection.confirmed.by.id]).toEqual([200, x.P.admin.userId])
    expect((await x.audits(sap.id)).filter(({ details }) => JSON.stringify(details).includes('only_reads"')).map(({ action, details }) => [action, details.fields])).toContainEqual(['data.connection_updated', ['only_reads']])
    // a check finds the same and asks nobody again
    await x.call(x.P.admin, 'POST', `${x.at(sap.id)}/check`, undefined, 202)
    await x.work()
    expect((await x.get(sap.id)).state).toBe('ready')
    // another account
    const { settings, way } = body
    const both = await patch(x.P.admin, sap.id, { confirmsReading: true, place: { way, settings, relaySystemId: null, secret: body.secret } })
    expect([both.status, both.body.error.details[0].path]).toEqual([400, 'body.confirmsReading'])
    const moved = await x.change(sap.id, { place: { way, settings, relaySystemId: null, secret: body.secret } })
    expect([moved.state, moved.confirmed]).toEqual(['checking', null])
    await x.work()
    expect((await x.get(sap.id)).state).toBe('confirm')
    expect((await x.ask(sap.id, said('select count(*) from Opportunity'))).reason).toBe('not_ready')
  }, 30_000)

  test('whose sign-in is refused is not asked for that word', async () => {
    const { body } = await open('sap')
    const { id, state } = await create({ ...body, secret: { password: 'not-the-one' } })
    expect(state).toBe('failing')
    const { status, body: said } = await patch(x.P.admin, id, { confirmsReading: true })
    expect([status, said.error.details.reason]).toEqual([409, 'nothing_to_confirm'])
  })
})
