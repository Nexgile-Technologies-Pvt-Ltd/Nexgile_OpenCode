/**
 * STU-10 on PostgreSQL through platform-api: people start, watch, answer and stop tries of a draft, and a Runtime (made up,
 * ../../runtimes/__tests__/made-up-runtime.ts) works on them. That the real program refuses everything that is not for tests is
 * apps/agent-runtime/src/__tests__/tries.integration.ts. Run by `bun run test:platform studio/tries` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TRY_LIMITS, type TrySaid } from '@nexgile/agent-spec/studio-link'
import { ORG_ROLES, STUDIO_TRIES_ROUTES, STUDIO_TRY_LIMITS as L, StudioRuntimeMade, StudioTry, StudioTryList, StudioTryLook, type StudioNewTry } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, madeUpResult, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { rotateOrg } from '../../../modules/keys/rotation.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { LEASE_MS, OPEN_ORDERS, WAITS_MS } from '../../runtimes/orders.ts'

setDefaultTimeout(120_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let program: MadeUpRuntime
let projectId = ''
let n = 0

const tries = (rest = '', project = projectId, orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}/tries${rest}`
const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.limit ?? null]
const CASE = { invoice: 'R-17', note: 'a secret of the person' }

async function connected(orgId = A, who: Person = c.members.A.admin): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/runtimes`, { name: `Plant ${++n}` })).body)
  const made = new MadeUpRuntime(w, w.clock)
  // the last two answer nobody: one makes vectors, as a program of before names it, and one pictures
  made.areas = [REAL_AREA, { ...TEST_AREA, models: [...['main', 'small', 'large', 'other', 'embedding'].map((role) => ({ role, model: `${role}-1` })), { role: 'picture', model: 'picture-1', writes: false }] }]
  expect((await made.pair(pairing.code, {}, `10.9.0.${n}`)).status).toBe(200)
  await made.news()
  return made
}
async function newProject(orgId = A, who: Person = c.members.A.editor): Promise<string> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title: 'Refunds', files: [{ path: 'agents/reader.yaml', content: 'id: reader\n' }] })
  expect(res.status).toBe(201)
  return res.body.id
}
const body = (over: Partial<StudioNewTry> = {}) => ({ runtimeId: program.id, area: TEST_AREA.id, version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], ...(!over.from && { input: CASE }), ...over })
async function start(over: Partial<StudioNewTry> = {}, who: Person = c.members.A.editor): Promise<StudioTry[]> {
  const res = await w.call(who, 'POST', tries(), body(over))
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(res.body).tries
}
/** A try that the Runtime works on. */
async function running(over: Partial<StudioNewTry> = {}): Promise<string> {
  const [{ id }] = (await start(over)) as [StudioTry]
  expect((await program.news()).orders.map((order) => order.id)).toContain(id)
  return id
}
const look = async (id: string, after = 0, who: Person = c.members.A.viewer) => {
  const res = await w.call(who, 'GET', tries(`/${id}?after=${after}`))
  expect([res.status, res.status === 200 ? '' : res.text]).toEqual([200, ''])
  return StudioTryLook.parse(res.body)
}
const say = (id: string, what: TrySaid | object, who: Person = c.members.A.editor) => w.call(who, 'POST', tries(`/${id}/say`), { what })
const stop = (id: string, who: Person = c.members.A.editor) => w.call(who, 'POST', tries(`/${id}/stop`))
const GO_ON: TrySaid = { do: 'go_on', step: 'wait' }

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu10')
  A = c.orgA.id
  B = c.orgB.id
  program = await connected()
  projectId = await newProject()
}, 120_000)
// a person may start 30 in a minute
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_runtime_orders`
  await program?.news()
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

describe('who may do what', () => {
  type Call = { method: string; rest: (id: string) => string; body?: (id: string) => unknown; ok: number; edits?: true }
  // those of a conversation are in try-chats.integration.ts
  const CALLS: Record<Exclude<keyof typeof STUDIO_TRIES_ROUTES, 'studio.tries.chats' | 'studio.tries.chat'>, Call> = {
    'studio.tries.list': { method: 'GET', rest: () => '', ok: 200 },
    'studio.tries.start': { method: 'POST', rest: () => '', body: () => body(), ok: 201, edits: true },
    'studio.tries.look': { method: 'GET', rest: (id) => `/${id}`, ok: 200 },
    'studio.tries.input': { method: 'GET', rest: (id) => `/${id}/input`, ok: 200 },
    'studio.tries.say': { method: 'POST', rest: (id) => `/${id}/say`, body: () => ({ what: GO_ON }), ok: 201, edits: true },
    'studio.tries.stop': { method: 'POST', rest: (id) => `/${id}/stop`, ok: 200, edits: true },
  }
  for (const [route, call] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Call]>) {
    test(`${route}: each role, another organisation 404, signed out 401`, async () => {
      const theirs = await newProject(B, c.members.B.editor)
      const all = async () => w.t.admin`select o.id, o.state, (select count(*)::int from studio_try_said s where s.try_id = o.id) as said from studio_runtime_orders o order by o.id`
      for (const role of ORG_ROLES) {
        const id = await running()
        const before = await all()
        for (const path of [tries(call.rest(id)), ...(call.rest(id) === '' ? [] : [tries(call.rest(id), theirs, B), tries(call.rest(id), projectId, B)])]) {
          const foreign = await w.call(c.members.B[role], call.method, path, call.body?.(id))
          expect([role, foreign.status]).toEqual([role, call.edits && role === 'viewer' && path.includes(B) ? 403 : 404])
          expect(foreign.text).not.toContain('secret')
        }
        expect((await w.call(null, call.method, tries(call.rest(id)), call.body?.(id))).status).toBe(401)
        // a try of another project of the same organisation
        if (call.rest(id) !== '') expect((await w.call(c.members.A.owner, call.method, tries(call.rest(id), await newProject()), call.body?.(id))).status).toBe(404)
        expect(await all()).toEqual(before)

        const res = await w.call(c.members.A[role], call.method, tries(call.rest(id)), call.body?.(id))
        const mayNot = call.edits === true && role === 'viewer'
        expect([role, res.status]).toEqual([role, mayNot ? 403 : call.ok])
        if (mayNot) expect(await all()).toEqual(before)
        else STUDIO_TRIES_ROUTES[route].response.parse(res.body)
        w.clock.now += 61_000
        await program.news()
      }
    })
  }
})

describe('a try from its start to its end', () => {
  test('what the Runtime tells while the try ends in another request is not kept, and the cost is the one of the end', async () => {
    const id = await running()
    await program.progress(id, { steps: [{ key: 'read' }], costUsd: '0.001' })
    let late: Promise<{ status: number }> | null = null
    await w.t.admin.begin(async (tx) => {
      await tx`update studio_runtime_orders set state = 'done', ended_at = now(), taken_until = null where id = ${id}`
      await tx`update studio_tries set cost_usd = 0.05 where id = ${id}`
      late = program.progress(id, { steps: [{ key: 'late' }], costUsd: '0.002' })
      for (let waits = 0; waits === 0; await Bun.sleep(10)) [{ waits }] = await w.t.admin`select count(*)::int as waits from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'` as [{ waits: number }]
    })
    expect((await late!).status).toBe(200)
    expect(await look(id)).toMatchObject({ try: { costUsd: '0.05' }, steps: [{ step: { key: 'read' } }] })
  })
  test('the files that a step wrote are on the page by name, with the address of the Console while its Runtime tells it and is connected', async () => {
    const other = await connected()
    const [{ id }] = (await start({ runtimeId: other.id })) as [StudioTry]
    await other.news()
    const written = [{ run: Bun.randomUUIDv7(), file: Bun.randomUUIDv7(), name: 'turnover-2026-12.json' }]
    expect((await other.progress(id, { steps: [{ key: 'write', written }], costUsd: '0' })).status).toBe(200)
    expect((await look(id)).steps).toMatchObject([{ step: { key: 'write', written } }])
    const tell = async (console: string | null) => expect((await other.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [], console }))).status).toBeLessThan(300)
    const at = async () => (await look(id)).try.runtime.console
    expect(await at()).toBeNull()
    await tell('https://agents.plant.example.com')
    expect(await at()).toBe('https://agents.plant.example.com')
    // the list of the tries of a project has it too
    const list = await w.call(c.members.A.viewer, 'GET', tries())
    expect(STUDIO_TRIES_ROUTES['studio.tries.list'].response.parse(list.body).tries.find((one) => one.id === id)!.runtime.console).toBe('https://agents.plant.example.com')
    await tell(null)
    expect(await at()).toBeNull()
    await tell('https://agents.plant.example.com')
    expect((await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${A}/studio/runtimes/${other.id}/take-back`)).status).toBeLessThan(300)
    expect(await at()).toBeNull()
  })
  test('the Runtime gets it, each step is on the page with the next look, and the end; in the database nothing of it can be read', async () => {
    const [made] = (await start({ version: 1 })) as [StudioTry]
    expect(made).toEqual({
      id: made.id, group: made.id, version: 1, start: { kind: 'workflow', id: 'refund' }, model: null, runtime: { id: program.id, name: expect.any(String), console: null }, area: 'try-out', from: null,
      startedBy: { id: c.members.A.editor.userId, name: expect.any(String) }, startedAt: new Date(w.clock.now).toISOString(), takenAt: null, endedAt: null, state: 'waiting', costUsd: null, pins: 0,
    })
    expect(await look(made.id)).toEqual({ try: made, together: [made.id], steps: [], at: 0, more: false, isCut: false, said: [], result: null, failure: null, newestVersion: 1 })
    expect((await program.news()).orders).toEqual([{ do: 'try', id: made.id, link: 1, area: 'try-out', start: { workflow: 'refund' }, input: CASE }])
    expect((await look(made.id)).try).toMatchObject({ state: 'running', takenAt: new Date(w.clock.now).toISOString() })

    const read = { key: 'read', input: { value: { id: 'R-17' } } }
    expect((await program.progress(made.id, { steps: [read] })).status).toBe(200)
    const first = await look(made.id)
    expect(first.steps).toEqual([{ place: 0, step: expect.objectContaining({ key: 'read', state: 'running', input: { value: { id: 'R-17' } } }) }])
    expect((await look(made.id, first.at)).steps).toEqual([])
    // the first step again, whole, and two more
    await program.progress(made.id, { steps: [{ ...read, state: 'done', output: { value: 'a secret answer' } }, { key: 'decide' }, { key: 'book for mia@example.test' }], costUsd: '0.004' })
    const second = await look(made.id, first.at)
    expect(second.steps.map(({ place, step }) => [place, step.key, step.state])).toEqual([[0, 'read', 'done'], [1, 'decide', 'running'], [2, 'book for mia@example.test', 'running']])
    expect([second.more, second.at > first.at, second.try.costUsd]).toEqual([false, true, '0.004'])
    await program.progress(made.id, { steps: [{ key: 'decide', state: 'done' }], costUsd: '0.005' })
    expect((await look(made.id, second.at)).steps.map(({ place, step }) => [place, step.key])).toEqual([[1, 'decide']])
    expect((await look(made.id)).steps.map(({ step }) => step.key)).toEqual(['read', 'decide', 'book for mia@example.test'])

    w.clock.now += 5_000
    expect((await program.answer(made.id, { result: madeUpResult() })).status).toBe(200)
    expect(await look(made.id, second.at)).toMatchObject({ try: { state: 'done', endedAt: new Date(w.clock.now).toISOString(), costUsd: '0.0123' }, result: madeUpResult(), failure: null })
    // what comes after the end is not kept
    expect((await program.progress(made.id, { steps: [{ key: 'late' }], costUsd: '9' })).status).toBe(200)
    expect(await look(made.id)).toMatchObject({ try: { costUsd: '0.0123' }, steps: { length: 3 } })

    const kept = JSON.stringify(await w.t.admin`select o.*, t.*, (select json_agg(s) from studio_try_steps s where s.try_id = t.id) as steps from studio_tries t join studio_runtime_orders o on o.id = t.id where t.id = ${made.id}`)
    expect(kept).toContain('step_encrypted')
    const bytes = Buffer.concat((await w.t.admin`select step_encrypted as b from studio_try_steps where try_id = ${made.id}`).map((row: { b: Uint8Array }) => Buffer.from(row.b))).toString('latin1')
    for (const word of ['secret', 'mia@', 'R-17']) expect([word, kept.includes(word), bytes.includes(word)]).toEqual([word, false, false])
  })

  for (const state of ['failed', 'overdue', 'canceled'] as const)
    test(`a run that ended as ${state}`, async () => {
      const id = await running()
      const result = madeUpResult({ state, output: null, problem: { code: 'no_access', message: 'Not for tests.', step: 'book' } })
      await program.answer(id, { result })
      expect(await look(id)).toMatchObject({ try: { state }, result, failure: null })
    })

  test('no run came of it: the words of the Runtime, a Runtime that is away, one that went away, and an answer that we do not understand', async () => {
    const refused = await running()
    await program.answer(refused, { failed: 'package_refused', message: 'The draft has no policy for "refund".' })
    expect(await look(refused)).toMatchObject({ try: { state: 'not_run' }, result: null, failure: { reason: 'package_refused', message: 'The draft has no policy for "refund".' } })

    const [waits] = (await start()) as [StudioTry]
    w.clock.now += WAITS_MS + 1
    await watchRuntimes(w.t.db, w.clock.now)
    expect(await look(waits.id)).toMatchObject({ try: { state: 'not_run' }, failure: { reason: 'not_taken', message: null } })
    await program.news()

    const lost = await running()
    for (let i = 0; i < 3; i++) {
      w.clock.now += LEASE_MS + 1
      await program.news()
    }
    await watchRuntimes(w.t.db, w.clock.now)
    expect(await look(lost)).toMatchObject({ try: { state: 'not_run' }, failure: { reason: 'lost', message: null } })

    const strange = await running()
    await program.answer(strange, { result: { state: 'half done' } })
    expect(await look(strange)).toMatchObject({ try: { state: 'not_run' }, result: null, failure: { reason: 'answer_not_understood' } })
  })

  test('somebody stops it: the Runtime hears so while its question is open, and tells how it ended and what it has cost; a minute later nothing is kept any more', async () => {
    const id = await running()
    await program.progress(id, { steps: [{ key: 'read' }] })
    const open = program.news({ busy: [id], free: 0, wait: true, heard: [] })
    await Bun.sleep(50)
    // not only the one who started it
    const res = await stop(id, c.members.A.admin)
    expect([res.status, StudioTry.parse(res.body).state]).toEqual([200, 'stopped'])
    expect((await open).stopped).toEqual([id])
    const before = await look(id)
    w.clock.now += 59_000
    await program.progress(id, { steps: [{ key: 'read', state: 'canceled' }], costUsd: '0.016935' })
    const after = await look(id, before.at)
    expect([after.try.state, after.try.costUsd, after.steps.map(({ place, step }) => [place, step.key, step.state])]).toEqual(['stopped', '0.016935', [[0, 'read', 'canceled']]])
    w.clock.now += 1_000
    await program.progress(id, { steps: [{ key: 'more' }], costUsd: '9' })
    await program.answer(id, { result: madeUpResult() })
    expect(await look(id)).toMatchObject({ try: { state: 'stopped', costUsd: '0.016935' }, steps: { length: 1 }, result: null, failure: null })
    // a second click, and one before a Runtime took it
    expect((await stop(id)).status).toBe(200)
    const [waits] = (await start()) as [StudioTry]
    expect((await stop(waits.id)).body.state).toBe('stopped')
    expect((await program.news()).orders).toEqual([])
  })

  test('the draft changes while it runs: the try stays with its version, and the page can say that there is a newer one', async () => {
    const own = await newProject()
    const res = await w.call(c.members.A.editor, 'POST', tries('', own), body())
    const [{ id }] = res.body.tries
    await program.news()
    const saved = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${own}/versions`, { base: 1, files: [{ path: 'agents/other.yaml', content: 'id: other\n' }] })
    expect(saved.status).toBe(200)
    const file = await program.package(id)
    expect([file.status, Buffer.from(file.bytes).includes('other')]).toEqual([200, false])
    const seen = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${id}`, own))).body)
    expect([seen.try.version, seen.newestVersion]).toEqual([1, 2])
    // a deleted project has no tries to look at, and its Runtime can still end the run
    expect((await w.call(c.members.A.editor, 'DELETE', `/api/v1/orgs/${A}/studio/projects/${own}`)).status).toBe(204)
    expect(refusal(await w.call(c.members.A.viewer, 'GET', tries(`/${id}`, own)))).toEqual([404, 'not_found', 'project_deleted'])
    expect((await program.answer(id, { result: madeUpResult() })).status).toBe(200)
  })

  test('everything of it is deleted 30 days after its start, also when it was the one before another', async () => {
    const id = await running()
    await program.progress(id, { steps: [{ key: 'read' }] })
    await say(id, GO_ON)
    await program.answer(id, { result: madeUpResult() })
    const [next] = (await start({ from: { tryId: id, step: 'read' } })) as [StudioTry]
    const startedAgo = (ms: number) => w.t.admin`update studio_runtime_orders set created_at = ${new Date(w.clock.now - ms)} where id = ${id}`
    await startedAgo(L.days * DAY - 1_000)
    await watchRuntimes(w.t.db, w.clock.now)
    expect((await look(id)).steps).toHaveLength(1)
    await startedAgo(L.days * DAY + 1_000)
    await watchRuntimes(w.t.db, w.clock.now)
    expect((await w.call(c.members.A.owner, 'GET', tries(`/${id}`))).status).toBe(404)
    for (const table of ['studio_try_steps', 'studio_try_said']) expect(await w.t.admin.unsafe(`select 1 from ${table} where try_id = '${id}'`)).toHaveLength(0)
    expect((await look(next.id)).try.from).toEqual({ tryId: null, step: 'read' })
  })
})

describe('what a person says to a try', () => {
  test('the Runtime hears it at once, says what became of it, and hears what comes later only', async () => {
    const id = await running()
    const open = program.news({ busy: [id], free: 0, wait: true, heard: [] })
    await Bun.sleep(50)
    const asked = performance.now()
    const yes: TrySaid = { do: 'decide', ask: 'a-1', answer: 'yes', reason: null }
    expect([(await say(id, yes)).body, (await open).said]).toEqual([{ number: 1 }, [{ order: id, number: 1, what: yes }]])
    expect(performance.now() - asked).toBeLessThan(1_500)
    const answer: TrySaid = { do: 'answer', ask: 'q-1', answer: { note: 'the secret note' } }
    expect((await say(id, answer, c.members.A.admin)).body).toEqual({ number: 2 })
    expect((await program.news({ busy: [id], heard: [{ order: id, number: 1 }] })).said).toEqual([{ order: id, number: 2, what: answer }])
    expect((await program.news({ busy: [id], heard: [{ order: id, number: 2 }] })).said).toEqual([])

    w.clock.now += 1_000
    await program.progress(id, { said: [{ number: 1, problem: null }, { number: 2, problem: 'The question is over already.' }] })
    const { said } = await look(id)
    expect(said).toMatchObject([
      { number: 1, what: yes, by: { id: c.members.A.editor.userId }, heardAt: new Date(w.clock.now).toISOString(), problem: null },
      { number: 2, what: answer, by: { id: c.members.A.admin.userId }, problem: 'The question is over already.' },
    ])
    // another program that goes on with the try hears everything again, and what it says of an answer that was taken changes nothing
    expect((await program.news({ busy: [id], heard: [] })).said).toHaveLength(2)
    await program.progress(id, { said: [{ number: 1, problem: 'Too late.' }] })
    expect((await look(id)).said).toEqual(said)
    const rows = JSON.stringify(await w.t.admin`select encode(said_encrypted, 'escape') as s, encode(problem_encrypted, 'escape') as p from studio_try_said where try_id = ${id}`)
    expect(rows).not.toMatch(/secret note|q-1|over already/)
  })

  test('the organisation gets a new data key: the question, the steps and what was said are under it, and all of it is there as before', async () => {
    const id = await running()
    await say(id, GO_ON)
    await program.progress(id, { steps: [{ key: 'read', input: { value: { id: 'R-17' } } }, { key: 'decide' }], said: [{ number: 1, problem: 'The question is over already.' }] })
    const before = await look(id)
    expect([before.steps.length, before.said.length]).toEqual([2, 1])
    const { toVersion, others, failures } = await rotateOrg(w.deps.db, w.deps.keys.keyring, A)
    expect(failures).toEqual([])
    expect(others).toBeGreaterThanOrEqual(5)
    const [left] = await w.t.admin`
      select count(*)::int as n from (select order_encrypted as v from studio_runtime_orders where id = ${id} union all select said_encrypted from studio_try_said where try_id = ${id}
        union all select problem_encrypted from studio_try_said where try_id = ${id} union all select step_encrypted from studio_try_steps where try_id = ${id}) x
      where substring(v from 2 for 4) <> int4send(${toVersion}::int)`
    expect(left.n).toBe(0)
    expect(await look(id)).toEqual(before)
  })

  test('a Runtime that does not know it yet is not told, and its question stays open as before', async () => {
    const id = await running()
    await say(id, GO_ON)
    const news = await program.news({ busy: [id], free: 0 })
    expect(news).toEqual({ orders: [], stopped: [], releases: null })
  })

  test('two people answer again and again at the same moment: all of it is kept, each with a number of its own', async () => {
    const id = await running()
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      i % 2 ? say(id, { do: 'decide', ask: 'a-1', answer: 'yes', reason: null }) : say(id, { do: 'decide', ask: 'a-1', answer: 'no', reason: 'Too much.' }, c.members.A.admin)))
    expect(all.map(({ status, body: { number } }) => [status, number]).sort(([, a], [, b]) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => [201, i + 1]))
    expect((await program.news({ busy: [id], heard: [] })).said).toHaveLength(20)
  })

  test('to a try that has not begun or is over, with words of no sense, or a hundred times: refused, and nothing is written', async () => {
    const [waits] = (await start()) as [StudioTry]
    expect(refusal(await say(waits.id, GO_ON))).toEqual([409, 'conflict', 'try_not_running'])
    await program.news()
    for (const what of [{}, { do: 'approve' }, { do: 'decide', ask: 'a', answer: 'maybe', reason: null }, { do: 'go_on', step: '' }, { do: 'answer', ask: 'q' }]) {
      const res = await say(waits.id, what)
      expect([what, res.status]).toEqual([what, 400])
    }
    expect(refusal(await say(waits.id, { do: 'answer', ask: 'q', answer: { text: 'x'.repeat(L.sayBytes) } }))[0]).toBe(413)
    // numbers that are longer when they are written again
    const raw = await w.fetch(`http://api.test${tries(`/${waits.id}/say`)}`, {
      method: 'POST', headers: { ...authHeaders(c.members.A.editor, new URL(w.deps.config.publicUrl).origin), 'content-type': 'application/json' }, body: `{"what":{"do":"answer","ask":"q","answer":{"n":[${Array(200_000).fill('1e20').join(',')}]}}}`,
    })
    expect(refusal({ status: raw.status, body: await raw.json() })).toEqual([422, 'limit_reached', 'studio_try_answer_bytes'])
    expect((await look(waits.id)).said).toEqual([])
    await w.t.admin`insert into studio_try_said (org_id, try_id, number, said_encrypted, said_at) select ${A}, ${waits.id}, i, 'x', now() from generate_series(1, ${TRY_LIMITS.said}) i`
    expect(refusal(await say(waits.id, GO_ON))).toEqual([422, 'limit_reached', 'studio_try_answers'])
    await w.t.admin`delete from studio_try_said where try_id = ${waits.id}`
    await program.answer(waits.id, { result: madeUpResult() })
    expect(refusal(await say(waits.id, GO_ON))).toEqual([409, 'conflict', 'try_over'])
  })
})

describe('several models, and going on from a step', () => {
  test('the same input with four models: four tries of one group, each with its model', async () => {
    const made = await start({ models: [null, 'small', 'large', 'other'] })
    expect(made.map(({ group, model }) => [group, model])).toEqual([null, 'small', 'large', 'other'].map((model) => [made[0]!.id, model]))
    const alone = await start()
    for (const { id } of made) expect((await look(id)).together).toEqual(made.map((one) => one.id))
    expect((await look(alone[0]!.id)).together).toEqual([alone[0]!.id])
    const { orders } = await program.news({ free: 16 })
    expect(orders.slice(0, 4).map((order) => [order.id, 'model' in order ? order.model : null, 'input' in order && order.input])).toEqual(made.map(({ id, model }) => [id, model, CASE]))
    expect((await w.t.admin`select count(*)::int as n from audit_events where action = 'studio.runtime.ordered' and details->>'orderId' = any(${`{${made.map(({ id }) => id).join(',')}}`}::text[])`)[0].n).toBe(4)
  })

  test('five models, one of them twice, or one that the area does not have: nothing is started', async () => {
    for (const models of [['a', 'b', 'c', 'd', 'e'], ['small', 'small'], [null, null], []]) expect([models, (await w.call(c.members.A.editor, 'POST', tries(), body({ models }))).status]).toEqual([models, 400])
    for (const none of ['tiny', 'embedding', 'picture']) expect([none, ...refusal(await w.call(c.members.A.editor, 'POST', tries(), body({ models: ['small', none] })))]).toEqual([none, 409, 'conflict', 'model_unknown'])
    expect((await program.news()).orders).toEqual([])
    // the page offers those that can answer
    const seen = (await w.call(c.members.A.editor, 'GET', `/api/v1/orgs/${A}/studio/runtimes`)).body.runtimes.find(({ id }: { id: string }) => id === program.id)
    expect(seen.areas.map(({ models }: { models: Array<{ role: string }> }) => models.map(({ role }) => role))).toEqual([[], ['main', 'small', 'large', 'other']])
  })

  test('all of them or none: the third would be one order too many for this Runtime', async () => {
    await w.t.admin`
      insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_at, expires_at)
      select gen_random_uuid(), ${A}, ${program.id}, 'try', 1, 'try-out', ${projectId}, 1, 'x', now(), now() from generate_series(1, ${OPEN_ORDERS - 2})`
    expect(refusal(await w.call(c.members.A.editor, 'POST', tries(), body({ models: [null, 'small', 'large'] })))).toEqual([409, 'conflict', 'too_many_orders'])
    expect((await w.t.admin`select count(*)::int as n from studio_tries`)[0].n).toBe(0)
  })

  test('it goes on from a step with another input: the Runtime gets the input of the try before it, and that one is named', async () => {
    const before = await running()
    await program.answer(before, { result: madeUpResult({ state: 'failed' }) })
    const [next] = (await start({ from: { tryId: before, step: 'decide', input: { amount: '12.00' } }, models: ['small'] }, c.members.A.admin)) as [StudioTry]
    expect(next.from).toEqual({ tryId: before, step: 'decide' })
    expect((await program.news()).orders).toEqual([{ do: 'try', id: next.id, link: 1, area: 'try-out', start: { workflow: 'refund' }, input: CASE, model: 'small', from: { order: before, step: 'decide', input: { amount: '12.00' } } }])
    expect((await w.call(c.members.A.viewer, 'GET', tries(`/${next.id}/input`))).body).toEqual({ input: CASE, files: [] })
  })

  test('one step alone (SBX-2): the Runtime hears which one, the list and the page say so, and it is not gone on from with another one', async () => {
    const alone: StudioNewTry['start'] = { kind: 'step', id: 'late-delivery', step: 'days-late' }
    // a Runtime of before would not know what it is asked
    expect(refusal(await w.call(c.members.A.editor, 'POST', tries(), body({ start: alone })))).toEqual([409, 'conflict', 'runtime_too_old'])
    program.link = 4
    await program.news()
    const [one] = (await start({ start: alone, input: { due: '2027-03-01' } })) as [StudioTry]
    expect(one.start).toEqual(alone)
    const [order] = (await program.news()).orders as Array<Record<string, any>>
    expect(order).toMatchObject({ id: one.id, link: 4, start: { step: { workflow: 'late-delivery', step: 'days-late' } }, input: { due: '2027-03-01' } })
    expect((await look(one.id)).try.start).toEqual(alone)
    expect(StudioTryList.parse((await w.call(c.members.A.viewer, 'GET', tries())).body).tries[0]!.start).toEqual(alone)
    expect((await program.answer(one.id, { result: madeUpResult() })).status).toBe(200)
    for (const start of [{ ...alone, step: 'record' }, { kind: 'workflow', id: 'late-delivery' }] as const) {
      expect(refusal(await w.call(c.members.A.editor, 'POST', tries(), body({ start, from: { tryId: one.id, step: 'days-late' } })))).toEqual([409, 'conflict', 'other_start'])
    }
    for (const start of [{ kind: 'step', id: 'late-delivery' }, { kind: 'workflow', id: 'late-delivery', step: 'days-late' }, { ...alone, step: 'Days late' }]) {
      expect((await w.call(c.members.A.editor, 'POST', tries(), { ...body(), start })).status).toBe(400)
    }
  })

  test('nothing to go on from: a try that runs, that did not run, of another project, another workflow, another Runtime, or with an input of its own', async () => {
    const from = (tryId: string, over: object = {}) => w.call(c.members.A.editor, 'POST', tries(), { ...body({ from: { tryId, step: 'decide' } }), ...over })
    const id = await running()
    expect(refusal(await from(id))).toEqual([409, 'conflict', 'try_not_over'])
    await program.answer(id, { result: madeUpResult() })
    expect((await from(id, { input: CASE })).status).toBe(400)
    expect(refusal(await from(id, { start: { kind: 'workflow', id: 'other' } }))).toEqual([409, 'conflict', 'other_start'])
    expect(refusal(await from(id, { start: { kind: 'agent', id: 'refund' } }))).toEqual([409, 'conflict', 'other_start'])
    const another = await connected()
    expect(refusal(await from(id, { runtimeId: another.id }))).toEqual([409, 'conflict', 'other_place'])
    expect(refusal(await from(crypto.randomUUID()))).toEqual([404, 'not_found', null])
    const own = await newProject()
    expect((await w.call(c.members.A.editor, 'POST', tries('', own), body({ from: { tryId: id, step: 'decide' } }))).status).toBe(404)
    const failed = await running()
    await program.answer(failed, { failed: 'input_refused', message: 'No.' })
    expect(refusal(await from(failed))).toEqual([409, 'conflict', 'nothing_to_go_on_from'])
    expect((await program.news()).orders).toEqual([])
    // and one that was stopped is fine
    const stopped = await running()
    await stop(stopped)
    expect((await from(stopped)).status).toBe(201)
  })
})

describe('where a draft runs', () => {
  test('only in an area for tests of a Runtime that is there and takes it: each refusal says what to do', async () => {
    const answer = async (over: Partial<StudioNewTry> = {}) => refusal(await w.call(c.members.A.editor, 'POST', tries(), body(over)))
    expect(await answer({ area: 'finance' })).toEqual([409, 'conflict', 'area_not_for_tests'])
    expect(await answer({ area: 'nowhere' })).toEqual([409, 'conflict', 'area_unknown'])
    expect(await answer({ runtimeId: crypto.randomUUID() })).toEqual([404, 'not_found', null])
    expect(await answer({ version: 9 })).toEqual([404, 'not_found', null])
    program.takes = ['releases']
    await program.news()
    expect(await answer()).toEqual([409, 'conflict', 'order_not_taken'])
    program.takes = ['releases', 'try', 'tests']
    await program.news()
    w.clock.now += 6 * 60_000
    expect(await answer()).toEqual([409, 'conflict', 'runtime_silent'])
    await program.news()
    // an older program, which names no models: the models of the package work, and no others can be chosen
    const { areas } = program
    program.areas = [{ id: 'try-out', isTest: true, open: 0, active: [] }]
    await program.news()
    expect(await answer({ models: ['main'] })).toEqual([409, 'conflict', 'model_unknown'])
    expect((await start()).length).toBe(1)
    program.areas = areas
    // its key was taken back
    const gone = await connected()
    await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${A}/studio/runtimes/${gone.id}/take-back`)
    expect(await answer({ runtimeId: gone.id })).toEqual([409, 'conflict', 'runtime_not_connected'])
  })

  test('an input is needed, also when it is null; one of 5 MB goes through whole, and one of more than 8 MB is refused with the limit', async () => {
    const { input: _, ...without } = body() as { input?: unknown }
    expect((await w.call(c.members.A.editor, 'POST', tries(), without)).status).toBe(400)
    const text = 'ä€😀'.repeat((5 * 1024 * 1024) / 9)
    const [large] = (await start({ input: { text } })) as [StudioTry]
    const { orders } = await program.news()
    expect((orders[0] as { input: { text: string } }).input.text === text).toBe(true)
    expect((await w.call(c.members.A.viewer, 'GET', tries(`/${large.id}/input`))).body.input.text === text).toBe(true)
    // a look does not carry it
    expect((await w.call(c.members.A.viewer, 'GET', tries(`/${large.id}`))).text.length).toBeLessThan(2_000)
    expect(refusal(await w.call(c.members.A.editor, 'POST', tries(), body({ input: { text: 'x'.repeat(8 * 1024 * 1024) } })))).toEqual([422, 'limit_reached', 'studio_order_bytes'])
    expect((await w.call(c.members.A.editor, 'POST', tries(), body({ input: { text: 'x'.repeat(10 * 1024 * 1024) } }))).status).toBe(413)
  })

  test('two people try the same draft at the same moment: each has a try of their own, and both see both', async () => {
    const both = await Promise.all([start(), start({}, c.members.A.admin)])
    expect(new Set(both.flat().map(({ id }) => id)).size).toBe(2)
    const list = StudioTryList.parse((await w.call(c.members.A.viewer, 'GET', tries())).body)
    expect(list.tries.map(({ startedBy }) => startedBy!.id).sort()).toEqual([c.members.A.editor.userId, c.members.A.admin.userId].sort())
    expect(list.more).toBe(false)
  })

  test('the list has the newest ones and says that there are more, and leads to every older one (#1663), without anything that was typed in', async () => {
    for (let i = 0; i < 13; i++) {
      await start({ models: [null, 'small', 'large', 'other'] })
      if (i % 10 === 9) {
        await w.t.admin`update studio_runtime_orders set state = 'stopped', ended_at = now()`
        w.clock.now += 61_000
        await program.news()
      }
    }
    const res = await w.call(c.members.A.viewer, 'GET', tries())
    const list = StudioTryList.parse(res.body)
    // 13 times four that were started together: the 13th four does not fit into 50, so none of it is there
    expect([list.tries.length, list.more, res.text.includes('secret')]).toEqual([48, true, false])
    const all = (await w.t.admin<{ id: string }[]>`select id from studio_tries where org_id = ${A} and project_id = ${projectId} order by id desc`).map(({ id }) => id)
    expect(all).toHaveLength(52)
    const older = StudioTryList.parse((await w.call(c.members.A.viewer, 'GET', tries(`?before=${list.tries.at(-1)!.id}`))).body)
    expect([older.tries.length, older.more]).toEqual([4, false])
    expect([...list.tries, ...older.tries].map(({ id }) => id)).toEqual(all)
    expect(new Set(older.tries.map(({ group }) => group)).size).toBe(1)
    // 51 are older than the newest one: again the last four of them do not fit
    expect(StudioTryList.parse((await w.call(c.members.A.viewer, 'GET', tries(`?before=${all[0]}`))).body).tries.map(({ id }) => id)).toEqual(all.slice(1, 48))
    // The last one of the part before was deleted meanwhile; nothing is older than the oldest; no try at all
    await w.t.admin`delete from studio_runtime_orders where id = ${list.tries.at(-1)!.id}`
    expect((await w.call(c.members.A.viewer, 'GET', tries(`?before=${list.tries.at(-1)!.id}`))).body.tries).toHaveLength(4)
    expect((await w.call(c.members.A.viewer, 'GET', tries(`?before=${all.at(-1)}`))).body).toEqual({ tries: [], more: false })
    expect((await w.call(c.members.A.viewer, 'GET', tries('?before=1'))).status).toBe(400)
    // An older try of another project is none of this one
    expect((await w.call(c.members.A.viewer, 'GET', tries(`?before=${all[0]}`, await newProject()))).body).toEqual({ tries: [], more: false })
  }, 30_000)

  test('two that start four models each at the same moment lose none of them at the edge of a part', async () => {
    // As if the rows of both had been written in turn: the ids stand in the order in which they were made
    await start({ models: [null, 'small', 'large', 'other'] })
    await start({ models: [null, 'small', 'large', 'other'] }, c.members.A.admin)
    const rows = await w.t.admin`select id, group_id as "group" from studio_tries where org_id = ${A} and project_id = ${projectId} order by id`
    const [one, other] = [rows[0]!.group, rows[4]!.group]
    for (const [index, { id }] of rows.entries()) await w.t.admin`update studio_tries set group_id = ${index % 2 === 0 ? one : other} where id = ${id}`
    // 47 single ones after them, so that the edge of the first part is in the middle of the eight
    for (let i = 0; i < 47; i++) {
      await start()
      if (i % 10 === 9) {
        await w.t.admin`update studio_runtime_orders set state = 'stopped', ended_at = now()`
        w.clock.now += 61_000
        await program.news()
      }
    }
    const all = (await w.t.admin<{ id: string }[]>`select id from studio_tries where org_id = ${A} and project_id = ${projectId} order by id desc`).map(({ id }) => id)
    const seen: string[] = []
    for (let more = true; more;) {
      const part = StudioTryList.parse((await w.call(c.members.A.viewer, 'GET', tries(seen.length === 0 ? '' : `?before=${seen.at(-1)}`))).body)
      seen.push(...part.tries.map(({ id }) => id))
      more = part.more
      expect(part.tries.length).toBeGreaterThan(0)
    }
    expect(seen).toEqual(all)
  }, 30_000)
})

describe('what a Runtime tells', () => {
  test('only of its own orders: another Runtime of the organisation changes nothing, and neither does one of another organisation', async () => {
    const id = await running()
    await say(id, GO_ON)
    for (const other of [await connected(), await connected(B, c.members.B.admin)]) {
      expect((await other.progress(id, { steps: [{ key: 'mine' }], said: [{ number: 1, problem: null }], costUsd: '5' })).status).toBe(200)
      expect((await other.news({ busy: [id], heard: [] })).said).toEqual([])
    }
    expect(await look(id)).toMatchObject({ steps: [], try: { costUsd: null }, said: [{ heardAt: null }] })
  })

  test('a body that is none: 400, and nothing of it in the answer', async () => {
    const id = await running()
    for (const text of ['{', '{}', JSON.stringify({ steps: [{ key: 'the secret' }], said: [], costUsd: '0' }), JSON.stringify({ steps: [], said: [], costUsd: 'secret' })]) {
      const sent = await program.send('POST', `/orders/${id}/progress`, text)
      expect([text, sent.status, JSON.stringify(sent.body).includes('secret')]).toEqual([text, 400, false])
    }
    expect((await program.send('POST', `/orders/${id}/progress`, 'x'.repeat(9 * 1024 * 1024 + 1))).status).toBe(413)
  })

  test('steps of many megabytes come in parts, in the order of their writing, and none is missing', async () => {
    const id = await running()
    const value = 'x'.repeat(90 * 1024)
    for (let part = 0; part < 2; part++)
      expect((await program.progress(id, { steps: Array.from({ length: 40 }, (_, i) => ({ key: `each/${part * 40 + i}`, input: { value }, output: { value } })) })).status).toBe(200)
    const seen: string[] = []
    let after = 0
    let looks = 0
    for (;;) {
      const { steps, at, more } = await look(id, after)
      seen.push(...steps.map(({ step }) => step.key as string))
      after = at
      looks += 1
      if (!more) break
    }
    expect([seen, looks]).toEqual([Array.from({ length: 80 }, (_, i) => `each/${i}`), 4])
  })

  test('more steps than are kept, and more bytes: the page hears that something is missing, and a question to a person is still there', async () => {
    const id = await running()
    await w.t.admin`
      insert into studio_try_steps (org_id, try_id, key_hash, place, change, step_encrypted) select ${A}, ${id}, sha256(i::text::bytea), i, 1, 'x' from generate_series(0, ${L.steps - 2}) i`
    await program.progress(id, { steps: [{ key: 'last' }, { key: 'one too many' }] })
    const keys = async () => (await w.t.admin`select place from studio_try_steps where try_id = ${id} order by place desc limit 2`).map((row: { place: number }) => row.place)
    expect([await keys(), (await w.t.admin`select is_cut as cut from studio_tries where id = ${id}`)[0].cut]).toEqual([[L.steps - 1, L.steps - 2], true])
    // a step that is there is written again
    await program.progress(id, { steps: [{ key: 'last', state: 'done' }] })
    expect((await look(id, 1)).steps.map(({ step }) => [step.key, step.state])).toEqual([['last', 'done']])

    const other = await running()
    await w.t.admin`update studio_tries set stored_bytes = ${L.storedBytes - 100} where id = ${other}`
    const ask = { id: 'a-1', role: 'finance-lead', title: 'Pay?', until: '2026-12-26T10:00:00.000Z', state: 'open' as const, about: { kind: 'question' as const, text: 'Is it true?', form: {}, details: {} } }
    await program.progress(other, { steps: [{ key: 'ask', input: { value: 'x'.repeat(500) }, models: [{ role: 'main', model: null, inputTokens: 1, outputTokens: 1, costUsd: null, failure: null }], asks: [ask], state: 'waiting' }] })
    expect(await look(other)).toMatchObject({ isCut: true, steps: [{ step: { key: 'ask', state: 'waiting', input: null, models: [], asks: [ask], leftOut: 1 } }] })
  })
})
