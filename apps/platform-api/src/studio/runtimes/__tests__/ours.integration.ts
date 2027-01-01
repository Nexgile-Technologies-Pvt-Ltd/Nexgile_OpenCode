/**
 * STU-10 on PostgreSQL: the test Runtime of ours, in which organisations without a Runtime try their drafts (../ours.ts). One made-up program
 * works for two customers here, and an organisation of ours has connected it. Who else could reach a try of another organisation this way is
 * asked in "nobody else". Run by `bun run test:platform studio/runtimes/__tests__/ours` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { StudioLinkAsk } from '@nexgile/agent-spec/studio-link'
import { STUDIO_RUNTIME_LIMITS, STUDIO_TEST_RUNTIME_LIMITS as L, StudioRuntimeList, StudioRuntimeMade, StudioTryLook, type StudioNewTry, type StudioTry } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { runAdmin } from '../../../admin/cli.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { watchRuntimes } from '../jobs.ts'
import { StudioLinkService } from '../link-service.ts'
import { LEASE_MS, STUDIO_ORDERS_CHANNEL } from '../orders.ts'
import { MadeUpRuntime, madeUpResult, REAL_AREA, TEST_AREA } from './made-up-runtime.ts'

setDefaultTimeout(120_000)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const OPERATOR = 'ops@nexgile.test'

interface Customer {
  orgId: string
  slug: string
  projectId: string
  members: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
}
let w: OrgsWorld
let c: TwoOrgContext
let a: Customer
let b: Customer
/** The organisation of ours that has connected the Runtime. */
let home: Customer
let program: MadeUpRuntime
let n = 0

const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.limit ?? null]
const runtimes = ({ orgId }: Customer, rest = '') => `/api/v1/orgs/${orgId}/studio/runtimes${rest}`
const tries = ({ orgId, projectId }: Customer, rest = '') => `/api/v1/orgs/${orgId}/studio/projects/${projectId}/tries${rest}`

async function connect(customer: Customer, areas: object[] = [TEST_AREA]): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await w.call(customer.members.admin, 'POST', runtimes(customer), { name: `Machine ${++n}` })).body)
  const made = new MadeUpRuntime(w, w.clock)
  made.areas = areas
  expect((await made.pair(pairing.code, {}, `10.9.1.${n}`)).status).toBe(200)
  await made.news()
  return made
}
async function admin(...args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await runAdmin(['studio', 'test-runtime', ...args], {}, { io: { out: (line) => void out.push(line), err: (line) => void err.push(line) }, db: w.t.db, config: w.config })
  return { code, out, err: err.filter((line) => !line.startsWith('{')) }
}
const change = (...args: string[]) => admin(...args, '--reason', 'a test', '--operator', OPERATOR)
const lend = async (id: string) => expect(await change('--runtime', id)).toMatchObject({ code: 0, err: [] })

const body = (over: Partial<StudioNewTry> = {}) => ({ runtimeId: program.id, area: TEST_AREA.id, version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], ...(!over.from && { input: { invoice: 'R-17' } }), ...over })
const ask = (customer: Customer, over: Partial<StudioNewTry> = {}) => w.call(customer.members.editor, 'POST', tries(customer), body(over))
async function start(customer: Customer, over: Partial<StudioNewTry> = {}): Promise<string> {
  const res = await ask(customer, over)
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return (res.body.tries as StudioTry[])[0]!.id
}
/** One that the Runtime works on. */
async function running(customer: Customer): Promise<string> {
  const id = await start(customer)
  expect((await program.news()).orders.map((order) => order.id)).toEqual([id])
  return id
}
/** The file of the draft that says whose it is. */
function textOfReader(bytes: Uint8Array): string {
  const unpacked = unpackPackage(bytes)
  return unpacked.ok ? new TextDecoder().decode(unpacked.files.get('agents/reader.yaml')) : JSON.stringify(unpacked.problems)
}
const look = async (customer: Customer, id: string) => StudioTryLook.parse((await w.call(customer.members.viewer, 'GET', tries(customer, `/${id}`))).body)
const listOf = async (customer: Customer) => StudioRuntimeList.parse((await w.call(customer.members.viewer, 'GET', runtimes(customer))).body)
const states = async (...ids: string[]) => Object.fromEntries(((await w.t.admin`select id, state, failed from studio_runtime_orders`) as Array<{ id: string; state: string; failed: string | null }>).filter(({ id }) => ids.includes(id)).map(({ id, state, failed }) => [id, failed ?? state]))
/** Everything of the tries and Runtimes of an organisation. */
const all = async ({ orgId }: Customer) => JSON.stringify(await w.t.admin`
  select (select json_agg(o order by o.id) from studio_runtime_orders o where o.org_id = ${orgId}) as orders, (select json_agg(s order by s.key_hash) from studio_try_steps s where s.org_id = ${orgId}) as steps,
    (select json_agg(t order by t.id) from studio_tries t where t.org_id = ${orgId}) as tries`)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu10ours')
  const ours = await twoOrgs(w, 'stu10home')
  const customer = async (of: { id: string; slug: string }, members: Customer['members']): Promise<Customer> => {
    const res = await w.call(members.editor, 'POST', `/api/v1/orgs/${of.id}/studio/projects`, { title: 'Refunds', files: [{ path: 'agents/reader.yaml', content: `id: reader\n# of ${of.slug}\n` }] })
    expect(res.status).toBe(201)
    return { orgId: of.id, slug: of.slug, projectId: res.body.id, members }
  }
  a = await customer(c.orgA, c.members.A)
  b = await customer(c.orgB, c.members.B)
  home = await customer(ours.orgA, ours.members.A)
  program = await connect(home)
  await lend(program.id)
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_runtime_orders`
  await program?.news()
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

describe('which one it is', () => {
  test('an operator says it, and only of one that is paired and has areas for tests alone; each change is in the audit log', async () => {
    const waiting = StudioRuntimeMade.parse((await w.call(home.members.admin, 'POST', runtimes(home), { name: 'Nobody came' })).body).runtime
    const mixed = await connect(home, [TEST_AREA, REAL_AREA])
    const none = await connect(home, [])
    const said = async (id: string) => (await change('--runtime', id)).err[0]
    expect(await said(waiting.id)).toBe('admin: no Runtime with this id is paired; nothing was changed')
    expect(await said(crypto.randomUUID())).toBe('admin: no Runtime with this id is paired; nothing was changed')
    for (const { id } of [mixed, none]) expect(await said(id)).toBe('admin: this Runtime has an area for real work, or it has not said yet that all of its areas are for tests; nothing was changed')
    expect(await change('--runtime', program.id)).toEqual({ code: 0, out: [`Runtime ${program.id} is marked already; nothing was changed`], err: [] })

    const { out } = await admin('--org', home.slug)
    expect(out).toHaveLength(4)
    expect(out[0]).toMatch(new RegExp(`^${program.id}\\t${home.slug}\\tMachine \\d+\\theard \\S+\\tfor every organisation$`))
    expect(out.find((line) => line.startsWith(waiting.id))).toBe(`${waiting.id}\t${home.slug}\tNobody came\tnot paired`)
    expect((await admin()).out).toEqual([out[0]!])

    const next = await connect(home)
    await lend(next.id)
    expect((await listOf(a)).ours?.id).toBe(next.id)
    expect((await change('--off')).out[0]).toStartWith('no organisation can try drafts')
    expect((await change('--off')).out).toEqual(['no Runtime is marked; nothing was changed'])
    expect((await listOf(a)).ours).toBeNull()
    expect((await admin()).out).toEqual(['no Runtime is for every organisation'])
    await lend(program.id)
    const rows = (await w.t.admin`select org_id, actor_type, target_id, details from audit_events where action = 'admin.studio_test_runtime_changed' order by occurred_at, id`) as Array<Record<string, unknown>>
    expect(rows).toEqual([
      { org_id: null, actor_type: 'operator', target_id: program.id, details: { lent: true, before: null, reason: 'a test' } },
      { org_id: null, actor_type: 'operator', target_id: next.id, details: { lent: true, before: program.id, reason: 'a test' } },
      { org_id: null, actor_type: 'operator', target_id: next.id, details: { lent: false, before: next.id, reason: 'a test' } },
      { org_id: null, actor_type: 'operator', target_id: program.id, details: { lent: true, before: null, reason: 'a test' } },
    ])
  })

  test('its question is open while the operator says it: it hears of a try that somebody starts then', async () => {
    const next = await connect(home)
    const heard = next.news({ wait: true })
    await Bun.sleep(200)
    await lend(next.id)
    const id = await start(a, { runtimeId: next.id })
    expect((await heard).orders.map((order) => order.id)).toEqual([id])
    // and the other way round: the one before gets nothing more, also with its open question
    const [before, after] = [program.news({ wait: true }), next.news({ wait: true })]
    await Bun.sleep(200)
    await lend(program.id)
    const second = await start(a)
    expect((await before).orders.map((order) => order.id)).toEqual([second])
    const third = await start(a)
    await w.call(home.members.admin, 'POST', runtimes(home, `/${next.id}/take-back`))
    expect(await after.catch((err: Error) => err.message)).toContain('runtime_unknown')
    expect((await program.news({ busy: [second] })).orders.map((order) => order.id)).toEqual([third])
  })

  test('every organisation is told of it, with its areas and models and nothing of what it does; the one that has connected it has it as its own', async () => {
    program.areas = [{ ...TEST_AREA, open: 7, active: [{ package: 'refunds', version: '1.4.0', digest: 'a'.repeat(64) }] }]
    await program.news()
    const { runtimes: own, ours } = await listOf(a)
    expect(own).toEqual([])
    expect(ours).toEqual({ id: program.id, name: expect.any(String), state: 'connected', takes: ['releases', 'try', 'tests'], areas: [{ id: 'try-out', isTest: true, models: [{ role: 'main', model: 'careful-1' }], files: false, chat: false, code: 'not_here', pins: false }] })
    const mine = await listOf(home)
    expect([mine.ours, mine.runtimes.some(({ id }) => id === program.id)]).toEqual([null, true])
    program.areas = [TEST_AREA]
    w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * MINUTE
    expect((await listOf(a)).ours!.state).toBe('silent')
    expect(refusal(await ask(a))).toEqual([409, 'conflict', 'runtime_silent'])
  })

  test('a customer cannot change it, look into it or see the row that holds its place', async () => {
    await start(a)
    const [{ id: standIn }] = (await w.t.admin`select id from studio_runtimes where org_id = ${a.orgId} and stands_for = ${program.id}`) as [{ id: string }]
    for (const id of [program.id, standIn]) {
      for (const [method, rest, sent] of [['GET', '', undefined], ['PATCH', '', { name: 'Mine now' }], ['DELETE', '', undefined], ['POST', '/code', undefined], ['POST', '/take-back', undefined], ['GET', '/numbers', undefined]] as const) {
        expect([method, rest, (await w.call(a.members.owner, method, runtimes(a, `/${id}${rest}`), sent)).status]).toEqual([method, rest, 404])
      }
    }
    expect((await listOf(a)).runtimes).toEqual([])
    expect(refusal(await ask(a, { runtimeId: standIn }))).toEqual([404, 'not_found', null])
    // it is none of the 50 that an organisation can connect
    await w.t.admin`insert into studio_runtimes (id, org_id, name) select gen_random_uuid(), ${a.orgId}, 'Filler ' || i from generate_series(1, ${STUDIO_RUNTIME_LIMITS.runtimes - 1}) i`
    expect((await w.call(a.members.admin, 'POST', runtimes(a), { name: 'The last' })).status).toBe(201)
    await w.t.admin`delete from studio_runtimes where org_id = ${a.orgId} and stands_for is null`
  })
})

describe('a try in it', () => {
  test('two customers at once: the program gets both, and each sees its own from the first step to the end', async () => {
    const [ofA, ofB] = [await start(a, { input: { invoice: 'of A' } }), await start(b, { input: { invoice: 'of B' }, models: ['main'] })]
    const { orders } = await program.news()
    expect(orders).toEqual([
      { do: 'try', id: ofA, link: 1, area: 'try-out', start: { workflow: 'refund' }, input: { invoice: 'of A' } },
      { do: 'try', id: ofB, link: 1, area: 'try-out', start: { workflow: 'refund' }, input: { invoice: 'of B' }, model: 'main' },
    ])
    for (const [customer, id] of [[a, ofA], [b, ofB]] as const) {
      const { status, bytes } = await program.package(id)
      expect(status).toBe(200)
      expect(textOfReader(bytes)).toContain(`# of ${customer.slug}`)
      expect((await program.progress(id, { steps: [{ key: 'read', output: { value: customer.slug } }], costUsd: '0.01' })).status).toBe(200)
    }
    // each says something. The program hears it with one question, and not again what it has heard
    for (const [customer, id] of [[a, ofA], [b, ofB]] as const) expect((await w.call(customer.members.editor, 'POST', tries(customer, `/${id}/say`), { what: { do: 'go_on', step: 'wait' } })).status).toBe(201)
    const busy = [ofA, ofB]
    const heard = await program.news({ busy, heard: [] })
    expect(heard.stopped).toEqual([])
    expect(heard.said!.sort((x, y) => (x.order < y.order ? -1 : 1))).toEqual([ofA, ofB].map((order) => ({ order, number: 1, what: { do: 'go_on', step: 'wait' } })))
    expect((await program.news({ busy, heard: busy.map((order) => ({ order, number: 1 })) })).said).toEqual([])

    expect((await program.answer(ofA, { result: madeUpResult() })).status).toBe(200)
    expect(await look(a, ofA)).toMatchObject({ try: { state: 'done', runtime: { id: program.id, name: expect.stringContaining('Machine') } }, steps: [{ step: { key: 'read', output: { value: a.slug } } }], result: madeUpResult() })
    expect(await look(b, ofB)).toMatchObject({ try: { state: 'running', costUsd: '0.01' }, steps: [{ step: { output: { value: b.slug } } }] })
    expect((await w.call(b.members.owner, 'GET', tries(b, `/${ofA}`))).status).toBe(404)
    // a second answer changes nothing, also when it says something else
    expect((await program.answer(ofA, { failed: 'package_refused', message: 'No.' })).status).toBe(200)
    expect((await look(a, ofA)).try.state).toBe('done')
    // it goes on from there, in the same place
    const next = await start(a, { from: { tryId: ofA, step: 'read' } })
    expect((await program.news({ busy: [ofB] })).orders).toMatchObject([{ id: next, input: { invoice: 'of A' }, from: { order: ofA, step: 'read' } }])
  })

  test('its question is open: it hears of a new try, of an answer and of a stop within a second', async () => {
    const quick = async <T>(waits: Promise<T>, then: () => Promise<unknown>): Promise<T> => {
      await Bun.sleep(300)
      const began = performance.now()
      await then()
      const said = await waits
      expect(performance.now() - began).toBeLessThan(1_000)
      return said
    }
    let id = ''
    expect((await quick(program.news({ wait: true }), async () => (id = await start(a)))).orders.map((order) => order.id)).toEqual([id])
    expect((await quick(program.news({ wait: true, busy: [id], heard: [] }), () => w.call(a.members.editor, 'POST', tries(a, `/${id}/say`), { what: { do: 'go_on', step: 'wait' } }))).said).toHaveLength(1)
    expect((await quick(program.news({ wait: true, busy: [id], heard: [{ order: id, number: 1 }] }), () => w.call(a.members.editor, 'POST', tries(a, `/${id}/stop`)))).stopped).toEqual([id])
    expect((await program.answer(id, { result: madeUpResult() })).status).toBe(200)
    expect((await look(a, id)).try.state).toBe('stopped')
  })

  test('an answer has room for four; the others come with the next question, the oldest first, and the own ones before them', async () => {
    const ids = [await start(a), await start(b), await start(a), await start(b), await start(a)]
    const own = await start(home)
    const first = (await program.news({ free: 16 })).orders.map((order) => order.id)
    expect(first).toEqual([own, ...ids.slice(0, 3)])
    expect((await program.news({ free: 12, busy: first })).orders.map((order) => order.id)).toEqual(ids.slice(3))
    expect((await program.news({ free: 0, busy: [own, ...ids] })).stopped).toEqual([])
  })

  test('a program that says nothing of it any more: the next one gets it, and while it is named nobody else does', async () => {
    const id = await running(a)
    w.clock.now += LEASE_MS - 1_000
    await program.news({ busy: [id] })
    w.clock.now += LEASE_MS - 1_000
    expect((await program.news()).orders).toEqual([])
    w.clock.now += 2_000
    expect((await program.news()).orders.map((order) => order.id)).toEqual([id])
  })

  test('one that cannot be read keeps nobody else waiting', async () => {
    const [broken, whole] = [await start(a), await start(b)]
    await w.t.admin`update studio_runtime_orders set order_encrypted = '\\x00ff' where id = ${broken}`
    expect((await program.news()).orders.map((order) => order.id)).toEqual([whole])
  })
})

describe('its limits', () => {
  test('four tries of an organisation at a time, also when several are started at the same moment; another organisation has its own four', async () => {
    const all = await Promise.all(Array.from({ length: 7 }, () => ask(a)))
    expect(all.map(({ status }) => status).sort()).toEqual([201, 201, 201, 201, 422, 422, 422])
    expect(refusal(all.find(({ status }) => status === 422)!)).toEqual([422, 'limit_reached', 'studio_test_runtime_open'])
    expect(all.find(({ status }) => status === 422)!.body.error.details.max).toBe(L.open)
    expect((await ask(b, { models: ['main'] })).status).toBe(201)
    // one of them ends, and there is room for one
    const [{ id }] = all.find(({ status }) => status === 201)!.body.tries as [StudioTry]
    await w.call(a.members.editor, 'POST', tries(a, `/${id}/stop`))
    expect([(await ask(a)).status, (await ask(a)).status]).toEqual([201, 422])
  })

  test('forty in 24 hours, those of the own Runtimes not counted', async () => {
    const [{ id: standIn }] = (await w.t.admin`select id from studio_runtimes where org_id = ${a.orgId} and stands_for = ${program.id}`) as [{ id: string }]
    const first = await start(a)
    await w.t.admin`
      insert into studio_runtime_orders select (json_populate_record(o, json_build_object('id', gen_random_uuid(), 'state', 'done', 'ended_at', now()))).* from studio_runtime_orders o, generate_series(1, ${L.perDay - 2}) where o.id = ${first} and o.runtime_id = ${standIn}`
    expect((await ask(a)).status).toBe(201)
    expect(refusal(await ask(a))).toEqual([422, 'limit_reached', 'studio_test_runtime_day'])
    const own = await connect(a)
    expect((await ask(a, { runtimeId: own.id })).status).toBe(201)
    expect((await ask(b)).status).toBe(201)
    w.clock.now += 24 * HOUR
    await program.news()
    // those that are open still count as open
    expect((await ask(a)).status).toBe(201)
    await w.t.admin`delete from studio_runtimes where org_id = ${a.orgId} and stands_for is null`
  })

  test('after an hour it is stopped: the page says so and the program hears it; one in the own Runtime goes on', async () => {
    const [id, own] = [await start(a), await start(home)]
    expect((await program.news()).orders).toHaveLength(2)
    w.clock.now += L.minutes * MINUTE - 1_000
    await program.news({ busy: [id, own] })
    await watchRuntimes(w.t.db, w.clock.now)
    expect(await states(id, own)).toEqual({ [id]: 'taken', [own]: 'taken' })
    w.clock.now += 2_000
    await program.news({ busy: [id, own] })
    await watchRuntimes(w.t.db, w.clock.now)
    expect(await states(id, own)).toEqual({ [id]: 'stopped', [own]: 'taken' })
    expect((await look(a, id)).try.state).toBe('stopped')
    expect((await program.news({ busy: [id, own] })).stopped).toEqual([id])
  })
})

describe('nobody else', () => {
  const secrets = (id: string) => [
    ['package', (who: MadeUpRuntime) => who.package(id)], ['answer', (who: MadeUpRuntime) => who.answer(id, { result: madeUpResult() })],
    ['progress', (who: MadeUpRuntime) => who.progress(id, { steps: [{ key: 'planted' }], costUsd: '9' })],
  ] as const
  async function reachesNothing(who: MadeUpRuntime, id: string): Promise<void> {
    const before = await all(a)
    const news = await who.news({ busy: [id], heard: [] })
    expect(news).toMatchObject({ orders: [], stopped: [id], said: [] })
    for (const [what, send] of secrets(id)) {
      const sent = await send(who)
      // what is told of a try that is not its own is thrown away without a word, as for any other Runtime
      expect([what, sent.status]).toEqual([what, what === 'progress' ? 200 : 404])
    }
    expect(await all(a)).toBe(before)
  }

  test('gets, reads or changes a try there: not the Runtime of another customer, nor another one of ours, nor one that is ours no longer', async () => {
    const id = await start(a)
    const theirs = await connect(b)
    const second = await connect(home)
    expect([(await theirs.news()).orders, (await second.news()).orders]).toEqual([[], []])
    expect((await program.news()).orders).toHaveLength(1)
    await w.call(a.members.editor, 'POST', tries(a, `/${id}/say`), { what: { do: 'go_on', step: 'wait' } })
    await reachesNothing(theirs, id)
    await reachesNothing(second, id)

    await lend(second.id)
    await reachesNothing(program, id)
    // the one that is ours now does not take over what the other one worked on
    await reachesNothing(second, id)
    await lend(program.id)
    expect((await program.answer(id, { result: madeUpResult() })).status).toBe(200)
    expect((await look(a, id)).try.state).toBe('done')
    await w.t.admin`delete from studio_runtimes where id = any(${`{${theirs.id},${second.id}}`}::uuid[])`
  })

  test('nor with a request that was let in just before the operator took the mark off', async () => {
    const [runs, waits] = [await running(a), await start(a)]
    await change('--off')
    const before = await all(a)
    const letIn = () => ({ orgId: home.orgId, runtimeId: program.id, publicKey: program.publicKey, digest: '', isOurs: true })
    const { studioLink } = w.deps
    expect(await studioLink.ask(letIn(), StudioLinkAsk.parse(JSON.parse(program.askBody({ busy: [runs], heard: [] }))), new AbortController().signal)).toMatchObject({ orders: [], stopped: [runs], said: [] })
    for (const send of [() => studioLink.package(letIn(), runs), () => studioLink.answer(letIn(), runs, { result: madeUpResult() })]) expect(await send().catch((err: { status?: number }) => err.status)).toBe(404)
    await studioLink.progress(letIn(), runs, { steps: [], said: [], costUsd: '9' })
    expect(await all(a)).toBe(before)
    expect(await states(runs, waits)).toEqual({ [runs]: 'taken', [waits]: 'waiting' })
    await lend(program.id)
  })

  test('nor an order for an own Runtime of a customer: ours reaches only what was tried in it', async () => {
    const own = await connect(a)
    const id = await start(a, { runtimeId: own.id })
    expect((await program.news()).orders).toEqual([])
    expect((await own.news()).orders).toHaveLength(1)
    await reachesNothing(program, id)
    await w.t.admin`delete from studio_runtimes where id = ${own.id}`
  })

  test('the database gives a customer the row of ours only through the function, and only what a page needs', async () => {
    await w.t.db.withOrg(a.orgId, async (tx) => {
      expect(await tx.named('t.direct')`select 1 from studio_runtimes where id = ${program.id}`).toEqual([])
      const [row] = await tx.named('t.function')`select * from public.studio_test_runtime()`
      expect(Object.keys(row as object).sort()).toEqual(['clock_behind_ms', 'clock_wrong_at', 'created_at', 'id', 'last_seen_at', 'link', 'name', 'paired_at', 'public_key', 'said', 'taken_back_at', 'version'])
      expect(await tx.named('t.change')`update studio_runtimes set is_ours = false where id = ${program.id} returning 1`).toEqual([])
    })
  })
})

describe('it goes away', () => {
  const heardEnd = async (id: string, work: () => Promise<unknown>): Promise<boolean> => {
    let heard = false
    const listening = await w.t.db.listen(STUDIO_ORDERS_CHANNEL, (payload) => void (heard ||= payload === id))
    await work()
    for (let i = 0; i < 40 && !heard; i++) await Bun.sleep(25)
    await listening.unlisten()
    return heard
  }

  test('its key is taken back: nothing new can be started, and what runs there ends within minutes', async () => {
    const [waits, runs] = [await start(a), await start(b)]
    await w.t.admin`update studio_runtime_orders set state = 'taken', taken_until = ${new Date(w.clock.now + LEASE_MS)}, tries = 1 where id = ${runs}`
    expect((await w.call(home.members.admin, 'POST', runtimes(home, `/${program.id}/take-back`))).status).toBe(200)
    expect(refusal(await ask(a))).toEqual([409, 'conflict', 'runtime_not_connected'])
    expect(refusal(await program.ask())).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    expect((await listOf(a)).ours!.state).toBe('taken_back')
    expect(await heardEnd(waits, () => watchRuntimes(w.t.db, w.clock.now))).toBe(true)
    expect(await states(waits, runs)).toEqual({ [waits]: 'key_taken_back', [runs]: 'key_taken_back' })
    expect(await look(b, runs)).toMatchObject({ try: { state: 'not_run' }, failure: { reason: 'key_taken_back' } })

    // another program comes in its place, and is ours at once: the row is
    const { code } = (await w.call(home.members.admin, 'POST', runtimes(home, `/${program.id}/code`))).body
    const next = new MadeUpRuntime(w, w.clock)
    next.areas = [TEST_AREA]
    expect((await next.pair(code, {}, '10.9.2.1')).status).toBe(200)
    await next.news()
    program = next
    await running(a)
  })

  test('another program takes its place while one is worked on: it is lost at once', async () => {
    const id = await running(a)
    const { code } = (await w.call(home.members.admin, 'POST', runtimes(home, `/${program.id}/code`))).body
    const next = new MadeUpRuntime(w, w.clock)
    next.areas = [TEST_AREA]
    expect(await heardEnd(id, () => next.pair(code, {}, '10.9.2.2'))).toBe(true)
    expect(await states(id)).toEqual({ [id]: 'lost' })
    await next.news()
    program = next
  })

  test('nobody may use it any more, or its row is deleted: the same, and the tries of before can still be read', async () => {
    const id = await running(a)
    await change('--off')
    expect(refusal(await ask(a))).toEqual([404, 'not_found', null])
    await watchRuntimes(w.t.db, w.clock.now)
    expect(await states(id)).toEqual({ [id]: 'key_taken_back' })
    expect((await look(a, id)).try.runtime).toEqual({ id: program.id, name: expect.stringContaining('Machine'), console: null })
    expect((await w.call(home.members.admin, 'DELETE', runtimes(home, `/${program.id}`))).status).toBe(204)
    expect((await look(a, id)).try.runtime.name).toContain('Machine')
    program = await connect(home)
    await lend(program.id)
    expect(await running(a)).toBeString()
  })
})

describe('the organisation of the person', () => {
  test('is suspended: its try is not given out, and one that runs is stopped in the Runtime', async () => {
    const [runs, waits] = [await running(a), await start(a)]
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'ops@nexgile.test' where id = ${a.orgId}`
    expect(await program.news({ busy: [runs] })).toMatchObject({ orders: [], stopped: [runs] })
    expect((await program.answer(runs, { result: madeUpResult() })).status).toBe(404)
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${a.orgId}`
    expect((await program.news({ busy: [runs] })).orders.map((order) => order.id)).toEqual([waits])
  })

  test('has Studio turned off: the same, and the others go on', async () => {
    const [runs, waits, other] = [await running(a), await start(a), await start(b)]
    const off = new StudioLinkService({
      db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => w.clock.now, keepers: {}, enabled: (orgId) => orgId !== a.orgId,
      encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
    })
    const me = { orgId: home.orgId, runtimeId: program.id, publicKey: program.publicKey, digest: '', isOurs: true }
    const news = await off.ask(me, StudioLinkAsk.parse(JSON.parse(program.askBody({ busy: [runs] }))), new AbortController().signal)
    await off.close()
    expect([news.orders.map((order) => (order as { id: string }).id), news.stopped]).toEqual([[other], [runs]])
    expect(await states(waits)).toEqual({ [waits]: 'taken' })
  })

  test('is deleted: its row and its tries go with it, and nobody else has lost anything', async () => {
    const [ofA, ofB] = [await start(a), await start(b)]
    const before = await all(b)
    await w.t.db.system('studio.runtimes', (tx) => tx.named('t.gone')`delete from studio_runtimes where org_id = ${a.orgId}`)
    expect(await states(ofA, ofB)).toEqual({ [ofB]: 'waiting' })
    expect(await all(b)).toBe(before)
  })
})
