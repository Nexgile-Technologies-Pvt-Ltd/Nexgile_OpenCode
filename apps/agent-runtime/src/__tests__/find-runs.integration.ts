/** Runs by everything, their numbers, kept views and tags (OBS-1), through HTTP with the real store and the real record. `every-route` asks who may. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Actor, RunEvent } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { activateRelease, addStart, getRun, giveRole, putTrigger, type StarterKind } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { findRunRoutes } from '../routes/find-runs.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, refundEvents } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const DAY_MS = 86_400_000

let t: TestInstallation
let program: Program
const who = {} as Record<'builder' | 'approver' | 'operator' | 'auditor' | 'administrator' | 'employee' | 'colleague', TestCaller>
let key: TestCaller
let abroad: TestCaller
/** By the name that each test calls it. */
const run = {} as Record<'slow' | 'failed' | 'old' | 'byKey' | 'ofEmployee' | 'inner' | 'elsewhere', string>
let release: string
const now = new Date()

/** A call of a model and a read, as a run writes them. */
const work = (tool: string, model: string, usd: string): Array<RunEvent | [Actor, RunEvent]> => [
  [{ kind: 'agent', id: 'clerk' }, { type: 'model.called', v: 1, step: 'decide', role: 'main', model: { connection: 'house', model, version: null }, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: usd, failure: null }],
  { type: 'action.asked', v: 1, requestKey: `decide/${tool}`, step: 'decide', tool: { kind: 'read', id: tool }, agentId: 'clerk', forPerson: null, input: {}, undoes: null },
  { type: 'action.done', v: 1, requestKey: `decide/${tool}`, receipt: 'r', output: {}, allowedBy: [], saw: null },
]
/** Something was found in a text of the run. */
const FOUND: RunEvent = { type: 'content.checked', v: 2, step: 'decide', requestKey: null, place: 'to_model', verdict: 'pass', found: [{ kind: 'email', rule: 'hide', count: 1, paths: ['letter'] }], marks: [], gaps: [], raisesApproval: false }
async function made(options: { caseKey: string; found?: boolean; at?: Date; by?: { kind: StarterKind; id: string }; tool?: string; model?: string; usd?: string; tookMs?: number; end?: 'failed'; forPerson?: string; parentRunId?: string; release?: { id: string; package: string }; area?: string }): Promise<string> {
  const { by = { kind: 'person', id: who.operator.id }, usd = '0.10', area = 'finance' } = options
  const events = refundEvents(by, who.approver.id)
  const id = await recordedRun(program, { ...options, startedBy: by, events: [...events.slice(0, 2), ...work(options.tool ?? 'get-invoice', options.model ?? 'large', usd), ...(options.found ? [FOUND] : []), ...events.slice(2)], at: options.at ?? now })
  if (options.forPerson) await program.runtime.store.inArea(area, (tx) => addStart(tx, { runId: id, triggerId: 'form', forPerson: options.forPerson!, accessKey: null, content: null, at: now, waits: false }))
  await t.owner`update run_facts set worked_ms = ${options.tookMs ?? 1_000} where run_id = ${id}`
  return id
}

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: () => [] })
  for (const role of ['builder', 'approver', 'operator', 'auditor', 'administrator', 'employee'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  who.colleague = await addPerson(program, 'colleague', { finance: ['employee'] })
  key = await addKey(program, 'finance', 'auditor')
  abroad = await addPerson(program, 'abroad', { sales: ['operator', 'administrator'] })
  release = await installedRelease(program)
  await program.runtime.store.inArea('finance', (tx) => activateRelease(tx, { releaseId: release, instead: null, by: 'test', reason: 'For a test', at: now }))
  await program.runtime.store.inArea('finance', (tx) => putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at: now }))
  run.old = await made({ caseKey: 'INV-9', at: new Date(now.getTime() - 40 * DAY_MS), model: 'small' })
  run.failed = await made({ caseKey: 'INV-2', found: true, end: 'failed', tookMs: 400, model: 'small', at: new Date(now.getTime() - 3 * DAY_MS) })
  run.byKey = await made({ caseKey: 'LET-1', by: { kind: 'api', id: key.id }, tookMs: 5_000, tool: 'get-order' })
  run.ofEmployee = await made({ caseKey: 'INV-3', by: { kind: 'event', id: 'form' }, forPerson: who.employee.id, tookMs: 2_000, usd: '0.50' })
  run.inner = await made({ caseKey: 'INV-4', by: { kind: 'workflow', id: run.ofEmployee }, parentRunId: run.ofEmployee, tookMs: 3_000 })
  run.slow = await made({ caseKey: 'INV-1', found: true, tookMs: 14_237, release: { id: release, package: 'refund' }, tool: 'get-refund' })
  run.elsewhere = await made({ caseKey: 'INV-1', area: 'sales', by: { kind: 'person', id: 'x' } })
  // a list does not wait longer than a second for the titles, and the first look into a package can take that long on a busy machine
  await program.runtime.releases.inUse('finance')
}, 60_000)
afterAll(() => t?.drop())

const get = (path: string, caller = who.auditor, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}${path}`)
const nameOf = (id: string) => Object.entries(run).find(([, one]) => one === id)?.[0] ?? id
const found = async (query: string, caller = who.auditor) => {
  const { status, body } = await get(`/runs?${query}`, caller)
  expect([query, status]).toEqual([query, 200])
  return body.runs.map(({ id }: { id: string }) => nameOf(id)).sort()
}

describe('a filter', () => {
  test.each<[string, string[]]>([
    ['last=7d', ['byKey', 'failed', 'inner', 'ofEmployee', 'slow']],
    ['last=90d', ['byKey', 'failed', 'inner', 'ofEmployee', 'old', 'slow']],
    [`from=${new Date(now.getTime() - 4 * DAY_MS).toISOString().slice(0, 10)}&to=${new Date(now.getTime() - 2 * DAY_MS).toISOString().slice(0, 10)}`, ['failed']],
    ['longerThanMs=10000', ['slow']],
    ['dearerThanUsd=0.4', ['ofEmployee']],
    ['model=house/small', ['failed', 'old']],
    ['model=*&last=90d', ['byKey', 'failed', 'inner', 'ofEmployee', 'old', 'slow']],
    // no run of an area without cost centres has one
    ['costCentre=-&last=7d', ['byKey', 'failed', 'inner', 'ofEmployee', 'slow']],
    ['costCentre=4711', []],
    ['proof=texts', ['failed', 'slow']],
    ['proof=texts&last=24h', ['slow']],
    ['proof=decisions&last=7d', ['byKey', 'failed', 'inner', 'ofEmployee', 'slow']],
    ['proof=stops', []],
    ['tool=get-order', ['byKey']],
    ['agent=clerk&last=7d', ['byKey', 'failed', 'inner', 'ofEmployee', 'slow']],
    ['agent=nobody', []],
    ['error=step_failed', ['failed']],
    ['startedBy=api', ['byKey']],
    ['startedBy=workflow', ['inner']],
    ['package=refund&last=7d', ['slow']],
    ['last=7d&search=INV-1', ['slow']],
    ['last=7d&endedWithinHours=1&state=done&package=refunds', ['byKey', 'inner', 'ofEmployee']],
    ['last=90d&endedWithinHours=1', ['byKey', 'inner', 'ofEmployee', 'slow']],
  ])('%s', async (query, names) => {
    expect(await found(query)).toEqual(names)
    // the numbers above are those of the list
    const { status, body } = await get(`/runs/numbers?${query}`)
    expect([status, body.runs, body.bars.reduce((sum: number, bar: { runs: number }) => sum + bar.runs, 0)]).toEqual([200, names.length, names.length])
  })

  test('for a release, a person and a key, as the choices name them', async () => {
    const { body } = await get('/runs/choices?last=90d')
    expect(body.packages.map(({ id, title, workflows }: { id: string; title: string | null; workflows: unknown }) => ({ id, title, workflows }))).toEqual([
      { id: 'refund', title: 'Refund a customer', workflows: [{ id: 'refund', title: 'Refund a customer' }] },
      { id: 'refunds', title: null, workflows: [{ id: 'refund', title: null }] },
    ])
    expect(body.packages[0].tools).toEqual([{ id: 'book-refund', title: 'Book a refund' }, { id: 'get-refund', title: 'Read the refund of an invoice' }])
    expect(await found(`release=${body.packages[0].releases[0].id}`)).toEqual(['slow'])
    expect(body.who).toEqual(expect.arrayContaining([{ id: `person:${who.operator.id}`, kind: 'person', name: 'operator' }, { id: `person:${who.employee.id}`, kind: 'person', name: 'employee' }, { id: `api:${key.id}`, kind: 'api', name: 'auditor of finance' }]))
    expect(await found(`who=api:${key.id}`)).toEqual(['byKey'])
    // in whose name it works counts, with what it has started
    expect(await found(`who=person:${who.employee.id}`)).toEqual(['inner', 'ofEmployee'])
    expect(await found(`who=person:${who.operator.id}`)).toEqual(['failed', 'old', 'slow'])
    expect([body.startedBy, body.models, body.errors, body.tags]).toEqual([['person', 'api', 'event', 'workflow'], ['house/large', 'house/small'], ['step_failed'], []])
  })

  test('that is not right is refused by the name of its field', async () => {
    for (const [query, field] of [['last=8d', 'last'], ['from=yesterday', 'from'], ['last=7d&to=2026-12-01', 'last'], ['from=2026-12-02&to=2026-12-01', 'to'], ['who=ada', 'who'], ['longerThanMs=many', 'longerThanMs'], ['dearerThanUsd=1,5', 'dearerThanUsd'], ['tag=', 'tag']] as const) {
      for (const path of ['/runs', '/runs/numbers', '/runs/uses']) {
        const { status, body } = await get(`${path}?${query}`)
        expect([query, path, status, body.error.fields?.[0].field]).toEqual([query, path, 400, field])
      }
    }
    const many = await get('/runs/numbers?per=hour&from=2020-01-01')
    expect([many.status, many.body.error.fields[0].field]).toEqual([400, 'per'])
  })

  test('the next page goes on where the first one ended', async () => {
    const first = await get('/runs?last=90d&limit=4')
    const second = await get(`/runs?last=90d&limit=4&before=${encodeURIComponent(first.body.next)}`)
    expect(second.body.next).toBeNull()
    expect([...first.body.runs, ...second.body.runs].map(({ id }: { id: string }) => nameOf(id)).sort()).toEqual(await found('last=90d'))
  })
})

describe('the numbers', () => {
  test('say how long, how dear and how good the runs were, by day', async () => {
    const { body } = await get('/runs/numbers?last=7d')
    expect(body).toMatchObject({ timeZone: 'Europe/Berlin', per: 'day', of: 5, runs: 5, errors: 1, costUsd: '0.9', half: 3_000, p95: 14_300, p99: 14_300, isComplete: true, completeFrom: null })
    expect(body.bars).toHaveLength(7)
    // a time without a run is not an area without one
    const long = (await get('/runs/numbers?from=2020-01-01T00:00:00Z&to=2020-01-03T00:00:00Z')).body
    expect([long.of, long.runs, long.hasRuns]).toEqual([0, 0, true])
    expect([body.bars[0].from, body.bars[6].to]).toEqual([body.from, body.to])
    expect(body.bars[3]).toMatchObject({ runs: 1, errors: 1, costUsd: '0.1', half: 400 })
    expect(body.bars[1]).toMatchObject({ runs: 0, errors: 0, costUsd: '0', half: null, p95: null, p99: null })
    // without a time they begin with the day of the oldest run
    const all = await get('/runs/numbers')
    expect([all.body.runs, all.body.bars.length, all.body.bars[0].runs]).toEqual([6, 41, 1])
  })

  test('of one bar are the runs that its times find', async () => {
    const { body } = await get('/runs/numbers?last=7d&state=failed')
    const bar = body.bars.find(({ runs }: { runs: number }) => runs > 0)
    expect(await found(`state=failed&from=${bar.from}&to=${bar.to}`)).toEqual(['failed'])
  })

  test('of tools and models name them as the package does', async () => {
    const { body } = await get('/runs/uses?last=7d')
    expect(body.uses.find(({ name }: { name: string }) => name === 'house/large')).toMatchObject({ kind: 'model', title: null, runs: 3, times: 3, errors: 0, costUsd: '0.7' })
    expect(body.uses.find(({ package: pkg, name }: { package: string; name: string }) => pkg === 'refund' && name === 'get-refund')).toMatchObject({ kind: 'read', title: 'Read the refund of an invoice', runs: 1, times: 1 })
    expect(body.uses.find(({ name }: { name: string }) => name === 'get-order')).toMatchObject({ kind: 'read', title: null, runs: 1, times: 1, errors: 0, refused: 0 })
  })

  test('that miss runs from before an update say so', async () => {
    const before = new Date(now.getTime() - 20 * DAY_MS)
    await t.owner`insert into run_facts_left (area_id, before_at, before_id) values ('finance', ${before}, 'x')`
    const part = (body: { isComplete: boolean; completeFrom: string | null }) => [body.isComplete, body.completeFrom]
    expect(part((await get('/runs/numbers?last=7d')).body)).toEqual([true, null])
    expect(part((await get('/runs/numbers?last=30d')).body)).toEqual([false, before.toISOString()])
    expect(part((await get('/runs/uses')).body)).toEqual([false, before.toISOString()])
    await t.owner`update run_facts_left set before_at = 'infinity'`
    expect(part((await get('/runs/numbers?last=7d')).body)).toEqual([false, null])
    await t.owner`delete from run_facts_left`
  })
})

describe('whoever has only a role that a package names', () => {
  test('finds, counts and chooses among their own runs, whatever they ask', async () => {
    expect(await found('last=90d', who.employee)).toEqual(['inner', 'ofEmployee'])
    expect(await found('last=90d', who.colleague)).toEqual([])
    const mine = (await get('/runs/numbers?last=90d', who.employee)).body
    expect([mine.of, mine.runs, mine.costUsd]).toEqual([2, 2, '0.6'])
    for (const query of ['last=90d', '', 'error=step_failed', `who=person:${who.operator.id}`, 'model=house/small', 'search=INV-1', `release=${release}`, 'longerThanMs=10000', 'state=failed']) {
      const { body } = await get(`/runs/numbers?${query}`, who.colleague)
      expect([query, body.of, body.runs, body.costUsd, body.half, body.hasRuns]).toEqual([query, 0, 0, '0', null, false])
      expect((await get(`/runs/uses?${query}`, who.colleague)).body.uses).toEqual([])
    }
    expect((await get('/runs/choices?last=90d', who.colleague)).body).toEqual({ packages: [], who: [], startedBy: [], models: [], errors: [], costCentres: [], channels: [], languages: [], tags: [], rules: [], choices: [] })
    const choices = (await get('/runs/choices?last=90d', who.employee)).body
    expect([choices.who.map(({ name }: { name: string }) => name), choices.startedBy, choices.errors]).toEqual([['employee'], ['event', 'workflow'], []])
  })

  test('hears nothing of tags', async () => {
    const tagged = await call(program, who.builder, 'POST', `/api/v1/areas/finance/runs/${run.ofEmployee}/tags`, { add: ['suspicious'] })
    expect([tagged.status, tagged.body]).toEqual([200, { tags: ['suspicious'] }])
    expect(await found('tag=suspicious')).toEqual(['ofEmployee'])
    expect(await found('tag=suspicious', who.employee)).toEqual([])
    expect((await get('/runs/numbers?tag=suspicious', who.employee)).body.runs).toBe(0)
    expect((await get('/runs/choices', who.employee)).body.tags).toEqual([])
    expect((await get('/runs/choices', who.approver)).body.tags).toEqual(['suspicious'])
    const facts = async (caller: TestCaller) => (await get('/runs?search=INV-3&with=facts', caller)).body.runs[0].facts.tags
    expect([await facts(who.auditor), await facts(who.employee)]).toEqual([['suspicious'], []])
    await call(program, who.builder, 'POST', `/api/v1/areas/finance/runs/${run.ofEmployee}/tags`, { remove: ['suspicious'] })
  })
})

test('every new address belongs to the part, so none is there in an area without it', () => {
  expect(findRunRoutes.filter(({ feature }) => feature !== 'runs').map(({ id }) => id)).toEqual([])
})

test('nobody of another area finds anything here', async () => {
  for (const path of ['/runs?last=7d', '/runs/numbers', '/runs/uses', '/runs/choices', '/run-views']) expect((await get(path, abroad)).status).toBe(404)
  expect((await get(`/runs/numbers?who=person:${who.operator.id}&last=90d`, abroad, 'sales')).body).toMatchObject({ of: 1, runs: 0 })
  expect((await get(`/runs?release=${release}`, abroad, 'sales')).body.runs).toEqual([])
  const answer = await call(program, abroad, 'POST', `/api/v1/areas/sales/runs/${run.slow}/tags`, { add: ['x'] })
  expect([answer.status, answer.body.error.message]).toEqual([404, 'There is no such run in this area.'])
})

test('the list says of each run what it did only to who asks for it', async () => {
  const [plain] = (await get('/runs?search=INV-1')).body.runs
  expect(Object.keys(plain)).not.toContain('facts')
  const [more] = (await get('/runs?search=INV-1&with=facts')).body.runs
  expect(more.facts).toMatchObject({ version: expect.stringMatching(/^1\.0\.\d+$/), tookMs: 14_237, isWorking: false, tags: [] })
  expect(more.facts.tools.map(({ id, title, times, errors }: { id: string; title: string; times: number; errors: number }) => ({ id, title, times, errors })).sort((a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1))).toEqual([{ id: 'book-refund', title: 'Book a refund', times: 1, errors: 0 }, { id: 'get-refund', title: 'Read the refund of an invoice', times: 1, errors: 0 }])
  const { facts, ...rest } = more
  expect(rest).toEqual(plain)
  expect((await get('/runs?search=INV-1&with=facts')).body.timeZone).toBe('Europe/Berlin')
  expect((await get('/runs?search=INV-1')).body).not.toHaveProperty('timeZone')
  // one run has them too
  expect((await get(`/runs/${run.slow}`)).body.facts).toEqual(facts)
})

describe('tags', () => {
  const tag = (body: unknown, caller = who.operator, id = run.failed) => call(program, caller, 'POST', `/api/v1/areas/finance/runs/${id}/tags`, body)

  test('are put on a run and taken off, each once, by everybody with a role of the Runtime', async () => {
    expect((await tag({ add: ['  look again ', 'Müller & Söhne 🧾'] })).body.tags).toEqual(['Müller & Söhne 🧾', 'look again'])
    expect((await tag({ add: ['look again'] }, who.approver)).body.tags).toHaveLength(2)
    expect((await tag({ add: ['look again'], remove: ['look again', 'Müller & Söhne 🧾'] })).body.tags).toEqual(['look again'])
    expect((await tag({ add: ['mine'] }, who.employee)).status).toBe(403)
    expect((await tag({ add: ['mine'] }, key)).status).toBe(403)
  })

  test('are at most twenty, of one line and fifty letters', async () => {
    for (const [body, field] of [[{}, 'add'], [{ add: 'x' }, 'add'], [{ add: [''] }, 'add.0'], [{ add: ['a\nb'] }, 'add.0'], [{ add: ['x'.repeat(51)] }, 'add.0'], [{ add: ['ok'], more: 1 }, 'more']] as const) {
      const answer = await tag(body)
      expect([JSON.stringify(body).slice(0, 40), answer.status, answer.body.error.fields?.[0].field ?? '']).toEqual([JSON.stringify(body).slice(0, 40), 400, expect.stringContaining(field === 'more' ? '' : field)])
    }
    expect((await tag({ add: Array.from({ length: 19 }, (_, n) => `t${n}`) })).status).toBe(200)
    const [one, two] = await Promise.all([tag({ add: ['one more'] }), tag({ add: ['and another'] }, who.builder)])
    const answers = [one!, two!]
    expect(answers.map(({ status }) => status)).toEqual([409, 409])
    expect(answers[0]!.body.error).toMatchObject({ reason: 'too_many_tags' })
    await tag({ remove: Array.from({ length: 19 }, (_, n) => `t${n}`) })
  })

  test('go with the personal data of the case', async () => {
    const id = await made({ caseKey: 'INV-77' })
    await tag({ add: ['call Ada Example'] }, who.operator, id)
    const caseId = (await program.runtime.store.inArea('finance', (tx) => getRun(tx, id)))!.caseId
    await deletePersonalData({ store: program.runtime.store, clock: program.runtime.clock, keys: program.runtime.settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'She asked for it' })
    expect((await get('/runs/choices')).body.tags).not.toContain('call Ada Example')
    expect(await found('last=7d&longerThanMs=999&endedWithinHours=1')).toContain(id)
  })
})

describe('views', () => {
  const views = (caller: TestCaller, method: string, path = '', body?: unknown) => call(program, caller, method, `/api/v1/areas/finance/run-views${path}`, body)
  const names = async (caller: TestCaller) => (await views(caller, 'GET')).body.views.map(({ name }: { name: string }) => name)
  const filter = { last: '7d', longerThanMs: '1500' }

  test('are kept by a person, and shown to others when they are shared', async () => {
    const mine = await views(who.operator, 'POST', '', { name: '  Slow refunds ', filter })
    expect([mine.status, mine.body]).toEqual([201, { id: expect.any(String), name: 'Slow refunds', isShared: false, owner: { id: who.operator.id, name: 'operator', isMe: true }, filter, version: 1, changedAt: expect.any(String), look: null, mayChange: true }])
    expect([await names(who.operator), await names(who.employee)]).toEqual([['Slow refunds'], []])
    const again = await views(who.operator, 'POST', '', { name: 'slow REFUNDS', filter: {} })
    expect([again.status, again.body.error.reason]).toEqual([409, 'name_taken'])
    const wide = await views(who.operator, 'POST', '', { name: 'Große Beträge', filter: {} })
    // the same letters, as a Mac or a PDF writes them
    const wideAgain = await views(who.operator, 'POST', '', { name: 'Große Betra\u0308ge', filter: {} })
    expect([wide.status, wideAgain.status, wideAgain.body.error.reason]).toEqual([201, 409, 'name_taken'])
    expect((await views(who.operator, 'DELETE', `/${wide.body.id}?version=1`)).status).toBe(204)
    // somebody else may call theirs so
    expect((await views(who.auditor, 'POST', '', { name: 'Slow refunds', filter: {} })).status).toBe(201)

    const shared = await views(who.operator, 'PUT', `/${mine.body.id}`, { version: 1, name: 'Slow refunds', isShared: true, filter })
    expect(shared.body).toMatchObject({ isShared: true, version: 2 })
    const seen = (await views(who.employee, 'GET')).body.views
    expect(seen).toEqual([expect.objectContaining({ id: mine.body.id, filter, owner: { id: who.operator.id, name: 'operator', isMe: false }, mayChange: false })])
  })

  test('that is shared shows whoever has fewer rights their own runs and numbers', async () => {
    const query = new URLSearchParams((await views(who.employee, 'GET')).body.views[0].filter).toString()
    expect([await found(query), await found(query, who.employee), await found(query, who.colleague)]).toEqual([expect.arrayContaining(['byKey', 'inner', 'ofEmployee', 'slow']), ['inner', 'ofEmployee'], []])
    const numbers = async (caller: TestCaller) => (await get(`/runs/numbers?${query}`, caller)).body
    expect((await numbers(who.employee)).runs).toBe(2)
    expect((await numbers(who.colleague)).of).toBe(0)
  })

  test('are changed by one of two people at a time, and only by their owner or an administrator', async () => {
    const { id, version } = (await views(who.operator, 'GET')).body.views.find(({ isShared }: { isShared: boolean }) => isShared)
    const change = (caller: TestCaller, name: string) => views(caller, 'PUT', `/${id}`, { version, name, isShared: true, filter: { last: '30d' } })
    expect((await change(who.employee, 'Mine now')).status).toBe(403)
    expect((await change(who.auditor, 'Mine now')).body.error.message).toContain('belongs to operator')
    const answers = await Promise.all([change(who.operator, 'By its owner'), change(who.administrator, 'By an administrator')])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error.reason).toBe('changed')
    expect((await views(who.operator, 'DELETE', `/${id}?version=${version}`)).status).toBe(409)
    // nobody else sees it after that, also not the administrator who did it
    const end = await views(who.administrator, 'PUT', `/${id}`, { version: version + 1, name: 'Slow refunds', isShared: false, filter })
    expect(end.body).toMatchObject({ isShared: false, owner: { isMe: false } })
    expect((await views(who.administrator, 'DELETE', `/${id}?version=${version + 2}`)).status).toBe(404)
    expect((await views(who.operator, 'DELETE', `/${id}?version=${version + 2}`)).status).toBe(204)
    expect(await names(who.operator)).toEqual([])
  })

  test('hold no search, no unknown field and no wrong value', async () => {
    const add = (body: unknown) => views(who.builder, 'POST', '', body)
    for (const [body, field] of [
      [{ filter: {} }, 'name'], [{ name: ' ', filter: {} }, 'name'], [{ name: 'x'.repeat(101), filter: {} }, 'name'], [{ name: 'a' }, 'filter'], [{ name: 'a', filter: { search: 'ada@example.test' } }, 'filter'], [{ name: 'a', filter: { last: '8d' } }, 'filter.last'],
      [{ name: 'a', filter: { longerThanMs: 5 } }, 'filter.longerThanMs'], [{ name: 'a', filter: {}, isShared: 'yes' }, 'isShared'],
    ] as const) {
      const answer = await add(body)
      expect([body, answer.status, answer.body.error.fields[0].field]).toEqual([body, 400, field])
    }
    const long = `${'ü'.repeat(60)}<b>x</b> שלום 🧾`
    const taken = await add({ name: long, filter: {} })
    expect([taken.status, taken.body.name]).toEqual([201, long])
  })

  test('of a person end with their hundredth', async () => {
    await t.owner`insert into run_views (area_id, id, person_id, name, query, created_at, changed_at) select 'finance', 'v' || i, ${who.approver.id}, 'View ' || i, '{}', now(), now() from generate_series(1, 100) i`
    const answer = await views(who.approver, 'POST', '', { name: 'One more', filter: {} })
    expect([answer.status, answer.body.error.reason]).toEqual([409, 'too_many_views'])
    expect(await names(who.approver)).toHaveLength(100)
  })

  test('are not for programs', async () => {
    expect((await views(key, 'GET')).status).toBe(403)
  })
})

test('a role that is given later shows more of the same view', async () => {
  const query = 'last=90d'
  const { id } = who.colleague
  expect((await get(`/runs/numbers?${query}`, who.colleague)).body.of).toBe(0)
  await program.runtime.store.inArea('finance', (tx) => giveRole(tx, { personId: id, role: 'auditor', by: 'test', at: new Date() }))
  expect((await get(`/runs/numbers?${query}`, who.colleague)).body.of).toBeGreaterThan(5)
})
