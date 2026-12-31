/**
 * SAF-2 on PostgreSQL: a text that somebody tries in the network of the company, with a made-up Runtime that locks and opens as the real one does. What a real
 * one makes of it is `apps/agent-runtime/src/__tests__/studio-text.integration.ts`, and both together are in `../../runtimes/__tests__/real-runtime.integration.ts`.
 * Run by `bun run test:platform studio/content-rules/__tests__/tries-in-a-runtime`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Comparison, TriedText } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkOrder, type TextKeys, TextToTry } from '@nexgile/agent-spec/studio-link'
import { StudioRuleCompared, StudioRuleTried, StudioRuntimeList, StudioRuntimeMade } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { releaseEnvOf } from '../../releases/routes.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { type AskedOfRuntime, type RuntimeTryEnv, tryInRuntime } from '../in-a-runtime.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

type TextOrder = Extract<StudioLinkOrder, { do: 'text' }>
const WORD = 'Quetzalcoatl'
const TEXT = `Send the plans of ${WORD} to DE89 3704 0044 0532 0130 00.`
const FOUND: TriedText = {
  verdict: 'ask', raises: false, reads: [`Send the plans of ${WORD} to `, { kind: 'iban', number: '1' }, ' on ', { kind: 'date', number: '1', shown: '3 June' }, '.'], more: 0, gaps: [], tookMs: 812.4,
  found: [{ what: 'server', name: 'export-control', says: 'ask', reason: 'It names a plan.', isAway: false, places: ['input'] }],
}

let s: RulesWorld
let A: RulesWorld['A']
let keys: TextKeys
let project = ''
let n = 0
beforeAll(async () => {
  s = await rulesWorld('rules-runtime-tries')
  A = s.A
  keys = await newTextKeys()
  await s.r.haveKey()
  project = await s.r.m.project([{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: "1.0.0"\ncontent_rules:\n  data:\n    - kinds: [name]\n      then: hide\n' }])
})
beforeEach(async () => {
  s.r.m.w.clock.now += 130_000
  await s.empty()
})
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.close()
})

const db = () => s.r.m.w.t.admin
const orgA = () => s.r.m.c.orgA.id
async function runtime({ takes = ['releases', 'tests'], link = 6, textKey = keys.publicKey }: { takes?: string[] | undefined; link?: number; textKey?: string } = {}): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await s.r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${orgA()}/studio/runtimes`, { name: `Plant ${++n}` })).body)
  const made = new MadeUpRuntime(s.r.m.w, s.r.m.w.clock)
  Object.assign(made, { takes, link, textKey, areas: [REAL_AREA, TEST_AREA] })
  expect((await made.pair(pairing.code, {}, `10.9.0.${n}`)).status).toBe(200)
  await made.news()
  return made
}
const body = (program: MadeUpRuntime, over: object = {}) => ({ rules: 'newest', place: 'input', projectId: project, runtimeId: program.id, area: TEST_AREA.id, text: TEXT, ...over })
const send = (program: MadeUpRuntime, over: object = {}, who: Person = A.editor) => s.call(who, 'POST', '/try/runtime', body(program, over))
async function taken(program: MadeUpRuntime): Promise<{ order: TextOrder; asked: TextToTry }> {
  for (let turn = 0; turn < 200; turn++) {
    const [order] = (await program.news()).orders
    if (order?.do === 'text') return { order, asked: TextToTry.parse(await openText({ mine: keys, other: order.key, way: 'to-runtime', order: order.id }, order.text)) }
    await Bun.sleep(25)
  }
  throw new Error('no text came')
}
const answered = async (program: MadeUpRuntime, { id, key }: TextOrder, tried: unknown = FOUND, order = id) => program.answer(id, { result: { locked: await lockText({ mine: keys, other: key, way: 'to-studio', order }, tried) } })
const rows = async (): Promise<Array<{ state: string }>> => db()`select state from studio_runtime_orders where kind = 'text' and org_id = ${orgA()}`

describe('a text goes to a Runtime and comes back', () => {
  test('locked on both ways, with the rules that somebody chose and those of the project, and its order is gone afterwards', async () => {
    await s.signed({ checks: { 'export-control': { places: ['input'] } } })
    const program = await runtime()
    const page = send(program)
    const { order, asked } = await taken(program)
    expect(order).toEqual({ do: 'text', id: expect.any(String), link: 6, area: TEST_AREA.id, key: expect.any(String), text: expect.any(String) })
    expect(asked).toMatchObject({ text: TEXT, place: 'input', organization: { checks: { 'export-control': { places: ['input'] } } }, ofPackage: { data: [{ kinds: ['name'], then: 'hide' }] } })
    // what lies in the database meanwhile can be opened by nobody but this Runtime, also with the key of the organisation
    expect(await openText({ mine: await newTextKeys(), other: order.key, way: 'to-runtime', order: order.id }, order.text)).toBeNull()
    expect(await openText({ mine: keys, other: order.key, way: 'to-runtime', order: crypto.randomUUID() }, order.text)).toBeNull()
    expect(await rows()).toEqual([{ state: 'taken' }])
    expect((await answered(program, order)).status).toBe(200)
    const { status, body: said, text } = await page
    expect([status, status === 200 ? '' : text]).toEqual([200, ''])
    expect(StudioRuleTried.parse(said)).toEqual({ rules: { number: 1, state: 'signed' }, tried: FOUND })
    expect(await rows()).toEqual([])
  })

  test('the draft that somebody writes is tried, and without a version none is sent', async () => {
    const program = await runtime()
    const first = send(program)
    const one = await taken(program)
    expect(one.asked.organization).toBeNull()
    await answered(program, one.order)
    expect((await first).body.rules).toBeNull()
    await s.save({ content: { places: { input: { iban: 'refuse' } } } })
    const second = send(program, { rules: 'draft', place: 'to_model' })
    const two = await taken(program)
    expect(two.asked).toMatchObject({ place: 'to_model', organization: { content: { places: { input: { iban: 'refuse' } } } } })
    await answered(program, two.order)
    expect((await second).body.rules).toEqual({ number: 1, state: 'draft' })
  })

  test('with what the agent has read, and back with the sentences; an older Runtime leaves them out', async () => {
    const program = await runtime()
    const first = send(program, { read: 'What it has read.' })
    const one = await taken(program)
    expect(one.asked.read).toBe('What it has read.')
    const sentences: TriedText['sentences'] = {
      claims: 1, held: 1, unknown: 0, percent: 100, least: '0.8', below: 'person', without: null, pieces: [{ text: TEXT, is: 'held', missing: [], says: '', by: [0] }], passages: [{ title: 'Rules', place: 'Page 3', quote: 'It says so.' }],
    }
    await answered(program, one.order, { ...FOUND, sentences })
    expect((await first).body.tried.sentences).toEqual(sentences)
    const second = send(program, { read: 'What it has read.' })
    await answered(program, (await taken(program)).order)
    const { status, body: said } = await second
    expect([status, 'sentences' in said.tried]).toEqual([200, false])
    const third = send(program)
    const three = await taken(program)
    expect('read' in three.asked).toBe(false)
    await answered(program, three.order)
    expect((await third).status).toBe(200)
  })

  test('nothing of the text is in the record, in the log or in a table, also when it could not be looked at', async () => {
    const program = await runtime()
    const page = send(program, { read: `${WORD} was read.` })
    const { order } = await taken(program)
    await program.answer(order.id, { failed: 'could_not_run', message: 'The model of this area does not answer.' })
    const answer = await page
    expect([answer.status, answer.body.error.details.reason, answer.body.error.message]).toEqual([409, 'not_answered', 'The model of this area does not answer.'])
    const [{ said }] = await db()`select coalesce(jsonb_agg(details), '[]')::text as said from audit_events where org_id = ${orgA()}`
    expect(said).toContain(order.id)
    expect(said).not.toContain(WORD)
    const tables: Array<{ name: string }> = await db()`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'studio%'`
    for (const { name } of tables) expect([name, (await db().unsafe(`select 1 from "${name}" t where t::text like '%${WORD}%' limit 1`)).length]).toEqual([name, 0])
  })
})

describe('what the services of clouds find beside our own check (GRD-7)', () => {
  const compare = (program: MadeUpRuntime, over: object = {}, who: Person = A.editor) => s.call(who, 'POST', '/compare', { rules: 'newest', projectId: project, runtimeId: program.id, area: TEST_AREA.id, language: 'de', ...over })
  const NOTHING: TriedText = { verdict: 'pass', raises: false, reads: [], found: [], more: 0, gaps: [], tookMs: 0 }
  const services: Comparison[] = [
    {
      isAnswered: true,
      compared: {
        name: 'Azure for people', service: 'azure-ai-language', region: 'westeurope', hasNoKey: true, least: 0.6, text: 'Kim Berg wohnt in Essen.', tookMs: 81,
        rows: [{ kind: 'name', as: 'Person', words: 'Kim Berg', ours: 0.91, theirs: { sure: 0.97, counts: true }, then: 'hide' }, { kind: 'own', as: 'Something', words: 'Essen', ours: null, theirs: { sure: null, counts: false }, then: 'let_through' }],
      },
    },
    { isAnswered: false, name: 'Armor', service: 'model-armor', why: 'It did not answer in time.' },
  ]

  test('no text of a person goes there, only the rules and the language; what each service found comes back, and the order is gone', async () => {
    await s.signed({ content: { places: { to_model: { name: 'hide' } } } })
    const program = await runtime()
    const page = compare(program)
    const { order, asked } = await taken(program)
    expect(asked).toEqual({ text: '', place: 'input', organization: { content: { places: { to_model: { name: 'hide' } } } }, ofPackage: null, compare: { language: 'de' } })
    await answered(program, order, { ...NOTHING, compared: services })
    const { status, body: said, text } = await page
    expect([status, status === 200 ? '' : text]).toEqual([200, ''])
    expect(StudioRuleCompared.parse(said)).toEqual({ rules: { number: 1, state: 'signed' }, services })
    expect(await rows()).toEqual([])
  })

  test('a Runtime of before says nothing about it, and the page hears that it needs a newer one; one without a service answers with none', async () => {
    const program = await runtime()
    const first = compare(program)
    await answered(program, (await taken(program)).order, NOTHING)
    expect((await first).body.error).toMatchObject({ code: 'conflict', details: { reason: 'runtime_too_old' } })
    const second = compare(program)
    await answered(program, (await taken(program)).order, { ...NOTHING, compared: [] })
    expect((await second).body).toEqual({ rules: null, services: [] })
  })

  test('nobody asks an area with real work, whoever only reads the project asks none, and no other language goes there', async () => {
    const program = await runtime()
    const { status, body: said } = await compare(program, { area: REAL_AREA.id })
    expect([status, said.error.code]).toEqual([409, 'conflict'])
    expect((await compare(program, {}, A.viewer)).status).toBe(403)
    expect((await compare(program, { language: 'fr' })).status).toBe(400)
    expect(await rows()).toEqual([])
  })
})

describe('when no answer comes, or one that nobody can read', () => {
  test('an answer for another text, of another key or of another shape is refused', async () => {
    const program = await runtime()
    const others: Array<(order: TextOrder) => Promise<unknown>> = [
      (order) => answered(program, order, FOUND, crypto.randomUUID()),
      (order) => answered(program, order, { ...FOUND, verdict: 'maybe' }),
      async (order) => program.answer(order.id, { result: { locked: await lockText({ mine: await newTextKeys(), other: order.key, way: 'to-studio', order: order.id }, FOUND) } }),
    ]
    for (const answers of others) {
      const page = send(program)
      await answers((await taken(program)).order)
      expect((await page).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_answered' } })
    }
    expect(await rows()).toEqual([])
  })

  /** The same without HTTP, so that nobody waits 45 seconds for a test. */
  function directly(program: MadeUpRuntime, waitMs: number, signal = new AbortController().signal) {
    const { deps } = s.r.m.w
    const env: RuntimeTryEnv = { ...releaseEnvOf(deps), db: deps.db, places: deps.packagePlaces, waitMs, lookMs: [20, 50] }
    const actor = { userId: A.editor.userId, role: 'editor', isAtPage: true, mayWrite: false, mayApprove: false, audit: { type: 'user', id: A.editor.userId }, meta: {} } as unknown as Parameters<typeof tryInRuntime>[2]
    return tryInRuntime(env, orgA(), actor, body(program) as AskedOfRuntime, signal)
  }

  test('nobody takes it in time, or takes it and says nothing: it says so, and the order is gone', async () => {
    const program = await runtime()
    await expect(directly(program, 300)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'too_slow' } })
    expect(await rows()).toEqual([])
    const asked = directly(program, 1_500).catch((error: unknown) => error)
    const { order } = await taken(program)
    expect(await asked).toMatchObject({ details: { reason: 'too_slow' } })
    // the Runtime hears that nobody waits any more, and what it answers now is not kept
    expect((await program.news({ busy: [order.id] })).stopped).toEqual([order.id])
    // and the record says that it was stopped, and by whom
    const stopped: Array<{ by: string }> = await db()`select actor_id::text as by from audit_events where org_id = ${orgA()} and action = 'studio.runtime.order_stopped' and details::text like ${`%${order.id}%`}`
    expect(stopped.map(({ by }) => by)).toEqual([A.editor.userId])
    expect((await answered(program, order)).status).toBeLessThan(500)
    expect(await rows()).toEqual([])
  })

  test('the project is deleted meanwhile: whoever waits hears it at once', async () => {
    const program = await runtime()
    const from = performance.now()
    const asked = directly(program, 20_000).catch((error: unknown) => error)
    await taken(program)
    await db()`delete from studio_runtime_orders where org_id = ${orgA()} and kind = 'text'`
    expect(await asked).toMatchObject({ code: 'conflict', details: { reason: 'not_answered' } })
    expect(performance.now() - from).toBeLessThan(5_000)
  })

  test('somebody closes the page: nothing goes on for them', async () => {
    const program = await runtime()
    const page = new AbortController()
    const asked = directly(program, 20_000, page.signal).catch((error: unknown) => error)
    await taken(program)
    const from = performance.now()
    page.abort()
    await asked
    expect(performance.now() - from).toBeLessThan(1_000)
    expect(await rows()).toEqual([])
  })

  test('the Runtime is disconnected meanwhile', async () => {
    const program = await runtime()
    const page = send(program)
    await taken(program)
    expect((await s.r.m.w.call(await s.r.fresh(A.owner), 'POST', `/api/v1/orgs/${orgA()}/studio/runtimes/${program.id}/take-back`, {})).status).toBeLessThan(300)
    expect((await page).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_answered' } })
    expect(await rows()).toEqual([])
  })

  test('Studio stopped while a text was on its way: what is left of it is deleted after a quarter of an hour', async () => {
    const program = await runtime()
    const page = send(program)
    const { order } = await taken(program)
    await answered(program, order)
    await page
    await db()`insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at)
      select ${order.id}, ${orgA()}, ${program.id}, 'text', 6, 'try-out', ${project}, 1, '\\x00', ${A.editor.userId}, ${new Date(s.r.m.w.clock.now)}, ${new Date(s.r.m.w.clock.now + 60_000)}`
    const watch = () => watchRuntimes(s.r.m.w.t.db, s.r.m.w.clock.now)
    await watch()
    expect(await rows()).toHaveLength(1)
    s.r.m.w.clock.now += 16 * 60_000
    await watch()
    expect(await rows()).toEqual([])
  })
})

describe('who may, and with which Runtime', () => {
  test('whoever changes the project of the rules; a viewer may not, and another organisation finds nothing', async () => {
    const program = await runtime()
    expect(await s.refused(send(program, {}, A.viewer))).toEqual([403, 'forbidden', null])
    expect((await send(program, {}, s.r.m.c.members.B.owner)).status).toBe(404)
    expect((await send(program, { projectId: crypto.randomUUID() })).status).toBe(404)
    expect((await send(program, { runtimeId: crypto.randomUUID() })).status).toBe(404)
    // whoever may only look at this project asks no Runtime with its rules, although the role would do
    const access = (method: string, rest: string, sent: object) => s.r.m.w.call(A.editor, method, `/api/v1/orgs/${orgA()}/studio/projects/${project}/access${rest}`, sent)
    expect((await access('PUT', '', { access: 'people', was: 'everyone' })).status).toBe(200)
    try {
      expect((await send(program, {}, A.bea)).status).toBe(404)
      expect((await access('POST', '/people', { kind: 'person', id: A.bea.userId, may: 'look' })).status).toBeLessThan(300)
      expect(await s.refused(send(program, {}, A.bea))).toEqual([403, 'forbidden', 'project_right'])
    } finally {
      expect((await access('PUT', '', { access: 'everyone', was: 'people' })).status).toBe(200)
    }
    expect(await rows()).toEqual([])
  })

  test('an area for real work, one that is not there, and a Runtime that is old, does not take it, has no key, or is silent', async () => {
    const reason = async (program: MadeUpRuntime, over?: object) => (await s.refused(send(program, over)))[2]
    /** What the page is told, so that it offers only what works. */
    const offered = async ({ id }: MadeUpRuntime) =>
      StudioRuntimeList.parse((await s.r.m.w.call(A.editor, 'GET', `/api/v1/orgs/${orgA()}/studio/runtimes`)).body).runtimes.find((one) => one.id === id)!.areas.flatMap((area) => (area.texts ? [area.id] : []))
    const program = await runtime()
    expect(await offered(program)).toEqual([TEST_AREA.id])
    expect(await reason(program, { area: REAL_AREA.id })).toBe('area_not_for_tests')
    expect(await reason(program, { area: 'moon' })).toBe('area_unknown')
    for (const [over, why] of [[{ link: 5 }, 'runtime_too_old'], [{ takes: ['releases'] }, 'order_not_taken'], [{ textKey: '' }, 'runtime_silent']] as const) {
      const other = await runtime({ ...over, takes: 'takes' in over ? [...over.takes] : undefined })
      expect([why, await reason(other), await offered(other)]).toEqual([why, why, []])
    }
    s.r.m.w.clock.now += 20 * 60_000
    expect(await reason(program)).toBe('runtime_silent')
    expect(await rows()).toEqual([])
  })
})
