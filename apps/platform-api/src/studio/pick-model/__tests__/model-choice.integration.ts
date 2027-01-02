/**
 * The model that Studio proposes for an agent (BLD-2), on PostgreSQL through platform-api, with a made-up Runtime that speaks the real messages. With the real program:
 * `runtimes/__tests__/real-runtime.integration.ts`. Run by `bun run test:platform studio/pick-model`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { StudioLinkModelFacts, StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_MODEL_CHOICE_LIMITS, STUDIO_RELEASE_LIMITS, StudioModelChoice, StudioModelHint, StudioSaved, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { type PackageFiles, releasesWorld, type ReleasesWorld, reportOf } from '../../releases/__tests__/releases-world.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { WAITS_MS } from '../../runtimes/orders.ts'

setDefaultTimeout(60_000)

const AGENT = 'letter-reader'
const factsOf = (input: string, output: string, more: Partial<StudioLinkModelFacts> = {}): StudioLinkModelFacts => ({ price: { input, output }, reads: 200_000, answers: 16_000, tools: true, pictures: true, labels: ['eu'], line: 0, ...more })
const MODELS = [
  { role: 'embedding', model: 'made-up-vectors', writes: false, facts: factsOf('0.02', '0') },
  { role: 'small', model: 'made-up-small', facts: factsOf('0.2', '0.8', { firstWordMs: 400 }) },
  { role: 'main', model: 'made-up-middle', facts: factsOf('1', '4', { firstWordMs: 900 }) },
  { role: 'large', model: 'made-up-large', facts: factsOf('5', '20', { firstWordMs: 2_600, line: 1 }) },
  { role: 'plain', model: 'made-up-plain', facts: factsOf('0.1', '0.4', { tools: false }) },
]

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
let area: string
beforeAll(async () => {
  r = await releasesWorld('modelchoice')
  ;({ A } = r.m.c.members)
})
beforeEach(async () => {
  // a person may start 20 things in a minute, and a Runtime that says nothing for five minutes is silent
  r.m.w.clock.now += 61_000
  await runtime?.news()
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.deps.studioLink.close()
  await r?.m.w.close()
})

/** The one Runtime of these tests, with this list of models in its area for tests. */
async function says(models: readonly object[] = MODELS, takes = ['releases', 'tests']): Promise<void> {
  if (!runtime) {
    const made = await r.m.w.call(A.owner, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/runtimes`, { name: 'Test machine' })
    runtime = new MadeUpRuntime(r.m.w, r.m.w.clock)
    runtime.link = 14
    expect((await runtime.pair(made.body.pairing.code)).status).toBe(200)
  }
  area = TEST_AREA.id
  runtime.takes = takes
  runtime.areas = [REAL_AREA, { ...TEST_AREA, models }]
  await runtime.news()
}

const at = (path = '') => `/agents/${AGENT}/model${path}`
const read = async (id: string, who = A.viewer, query = '') => {
  const answer = await r.call(who, 'GET', id, `${at()}${query}`)
  expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
  return StudioModelChoice.parse(answer.body)
}
const PLACE = () => ({ runtimeId: runtime.id, area })
const post = async (id: string, what: string, body: object = {}, who = A.editor): Promise<Answer> => r.call(who, 'POST', id, at(what), { version: (await r.files(id)).version, ...PLACE(), ...body })
async function page(asked: Promise<Answer>): Promise<StudioModelChoice> {
  const answer = await asked
  expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
  return StudioModelChoice.parse(answer.body)
}
const refused = async (asked: Promise<Answer>) => {
  const { status, code, details } = await r.refused(asked)
  return [status, code, details?.reason]
}
const said = (one: Pick<StudioModelChoice, 'picked'>) => one.picked.map(({ as, role }) => `${as} ${role}`)
const hints = async (id: string, who = A.viewer) => ((await r.call(who, 'GET', id, '/model-hints')).body.hints as unknown[]).map((one) => StudioModelHint.parse(one))
const taken = async (): Promise<StudioLinkOrder[]> => (await runtime.news()).orders
const filesOfOrder = async (order: StudioLinkOrder): Promise<PackageFiles> => {
  const sent = await runtime.package(order.id)
  expect(sent.status).toBe(200)
  const unpacked = unpackPackage(sent.bytes)
  if (!unpacked.ok) throw new Error('nobody can unpack it')
  return unpacked.files
}
/** The Runtime runs the tests of an order with the model that has the role of the agent there. */
async function answered(order: StudioLinkOrder, { failed = [], costUsd }: { failed?: string[]; costUsd: string }): Promise<string> {
  const files = await filesOfOrder(order)
  const read = readPackage(files)
  if (!read.ok) throw new Error('nobody can read it')
  const role = read.package.model.agents[AGENT]!.model
  const models = Object.fromEntries(MODELS.map((one) => [one.role, one.model]))
  const report = await reportOf(files, { at: new Date(r.m.w.clock.now), failed, costUsd, models: { [role]: models[role]! } })
  expect((await runtime.answer(order.id, { result: { report: new TextDecoder().decode(report) } })).status).toBe(200)
  return role
}
const auditOf = (id: string) => r.m.w.t.admin`select action, details from audit_events where org_id = ${r.m.c.orgA.id} and target_id = ${id} and action like 'studio.model.%' order by id`

describe('the proposal', () => {
  test('without any Runtime it says how hard the work is, and that there is nothing to choose from', async () => {
    const id = await r.approved()
    const none = await read(id)
    expect(none).toMatchObject({ agent: { id: AGENT, role: 'main' }, places: [], place: null, models: 0, picked: [], by: null, reserve: null, tests: 2, lastTry: null, asked: null })
    expect(none.level.byRules).toBe(none.level.level)
    expect(none.needs).toMatchObject({ tools: 1, actions: 0, pictures: 'no', language: 'en' })
  })

  test('comes at once from what the area says, and asks nobody', async () => {
    await says()
    const id = await r.approved()
    const started = performance.now()
    const found = await read(id)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(found.places).toEqual([{ runtimeId: runtime.id, name: 'Test machine', area: 'try-out', isThere: true, tellsFacts: true, takesTests: true, takesQuestions: true }])
    expect(found).toMatchObject({ place: PLACE(), models: 5, by: 'level', asked: null, lastTry: null })
    // the one for vectors writes nothing, and one cannot call a tool
    expect(found.steps).toEqual([{ condition: 'writes', left: 4 }, { condition: 'tools', left: 3 }, { condition: 'reads', left: 3 }, { condition: 'answers', left: 3 }, { condition: 'still_there', left: 3 }])
    expect(found.picked).toHaveLength(found.level.level === 'middle' ? 3 : 2)
    for (const one of found.picked) expect(one).toMatchObject({ priceFrom: 'runtime', costOf1000: { from: 'prices' }, result: null, unsaid: [], labels: ['eu'] })
    expect(found.reserve).not.toBeNull()
    expect(await taken()).toEqual([])
    expect(await auditOf(id)).toEqual([])
  })

  test('an area that says only the names: the conditions that nobody knows are named, and the price is the one of the list', async () => {
    const listed = getPiCatalogModels('anthropic').find(({ cost }) => cost?.input)!.id
    await says([{ role: 'main', model: listed }, { role: 'own', model: 'nobody-knows-it' }])
    const id = await r.approved()
    const found = await read(id)
    expect(found.places[0]!.tellsFacts).toBe(false)
    const main = found.picked.find(({ role }) => role === 'main')!
    expect(main.priceFrom).toBe('list')
    expect(main.unsaid).toEqual(['tools', 'reads', 'answers'])
    expect(found.picked.find(({ role }) => role === 'own')).toMatchObject({ as: 'other', costOf1000: null, priceFrom: null })
    await says()
  })

  test('none is left, exactly one is there, and all end soon', async () => {
    const id = await r.approved()
    await says([MODELS[4]!])
    expect(await read(id)).toMatchObject({ models: 1, picked: [], by: null, reserve: null, steps: [{ condition: 'writes', left: 1 }, { condition: 'tools', left: 0 }, {}, {}, {}] })
    await says([MODELS[2]!])
    expect(await read(id)).toMatchObject({ picked: [{ as: 'proposal', role: 'main' }], reserve: null })
    const ends = new Date(r.m.w.clock.now + 20 * 86_400_000).toISOString().slice(0, 10)
    await says(MODELS.map((one) => ({ ...one, facts: { ...one.facts, ends } })))
    const soon = await read(id)
    expect(soon.picked.map((one) => [one.endsSoon, one.ends])).toEqual(soon.picked.map(() => [true, ends]))
    await says()
  })

  test('an agent that nobody knows is 404, and one with a broken file says what to do', async () => {
    const id = await r.approved()
    expect((await r.call(A.viewer, 'GET', id, '/agents/nobody/model')).status).toBe(404)
    const text = REFUND.find(({ path }) => path === `agents/${AGENT}.yaml`)!.content
    await r.m.save(id, [{ path: `agents/${AGENT}.yaml`, content: `${text}\nnobody_knows: this\n` }], [], A.editor)
    expect(await refused(r.call(A.viewer, 'GET', id, at()))).toEqual([409, 'conflict', 'unreadable'])
  })
})

describe('the rules of the organisation', () => {
  const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
  let number = 0
  const rules = async (set: Partial<StudioUnitRuleSet>) => {
    const answer = await r.m.w.call(A.owner, 'PUT', `/api/v1/orgs/${r.m.c.orgA.id}/studio/units/company/rules`, { rules: { ...NOTHING, ...set }, was: number })
    expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
    number = answer.body.sets.find(({ layer }: { layer: string }) => layer === 'own').number
  }
  test('a model that is not allowed is not proposed, not tried and not taken', async () => {
    const id = await r.approved()
    await rules({ models: ['made-up-small', 'made-up-large'] })
    try {
      const found = await read(id)
      expect(found.steps[1]).toEqual({ condition: 'allowed', left: 2 })
      expect(found.picked.map(({ role }) => role).sort()).toEqual(['large', 'small'])
      expect(await refused(post(id, '/tries', { roles: ['small', 'main'] }))).toEqual([409, 'conflict', 'does_not_fit'])
      expect(await refused(post(id, '/take', { role: 'main', reserve: null }))).toEqual([409, 'conflict', 'does_not_fit'])
      expect(await refused(post(id, '/take', { role: 'small', reserve: 'main' }))).toEqual([409, 'conflict', 'does_not_fit'])
      // the question goes to one that is allowed
      await page(post(id, '/ask'))
      const [order] = await taken()
      expect((order as Extract<StudioLinkOrder, { do: 'judge' }>).judge.model).toBe('small')
      await runtime.answer(order!.id, { failed: 'stopped', message: 'It was stopped.' })
      expect(await taken()).toEqual([])
    } finally {
      await rules({})
    }
  })
})

describe('a model says how hard the work is', () => {
  const judged = (result: number | null, reason = 'It looks one thing up and fills in two fields.') => ({ result: { model: 'made-up-middle', cost_usd: '0.0004', answers: [{ id: 'work', said: [{ result, reason }] }] } })

  test('it reads the words of the draft and what a program counted, and its answer counts for one step at most', async () => {
    const id = await r.approved()
    const before = await read(id)
    const asked = await page(post(id, '/ask'))
    expect(asked.asked).toMatchObject({ state: 'waiting', model: 'made-up-middle', level: null })
    const [order] = (await taken()) as Array<Extract<StudioLinkOrder, { do: 'judge' }>>
    expect(order).toMatchObject({ do: 'judge', area: 'try-out', times: 1, judge: { model: 'main', own_model: 'allowed' }, answers: [{ id: 'work' }] })
    expect(order!.answers[0]!.answer).toContain('Read the letter of the customer.')
    expect((await read(id)).asked!.state).toBe('running')
    // the second one finds the first
    expect(await refused(post(id, '/ask'))).toEqual([409, 'conflict', 'asking'])
    expect((await runtime.answer(order!.id, judged(3))).status).toBe(200)
    const after = await read(id)
    expect(after.asked).toEqual({ state: 'done', model: 'made-up-middle', level: 'hard', reason: 'It looks one thing up and fills in two fields.', message: null })
    const levels = ['easy', 'middle', 'hard']
    expect(levels.indexOf(after.level.level) - levels.indexOf(before.level.byRules)).toBe(1)
    expect(after.level.byRules).toBe(before.level.byRules)
    expect((await auditOf(id)).map(({ action, details }: Record<string, any>) => [action, details.role])).toEqual([['studio.model.asked', 'main']])
    // the words of the model stand in no column that can be read
    const [row] = await r.m.w.t.admin`select to_jsonb(t)::text as text from studio_model_tries t where id = ${order!.id}`
    expect(row!.text).not.toContain('It looks one thing up')
  })

  test('it is away, answers something else or names no level: the rules count, and the page says why', async () => {
    const id = await r.approved()
    const before = await read(id)
    for (const [answer, message] of [
      [{ failed: 'could_not_run', message: 'The model answers 429.' }, 'The model answers 429.'],
      [{ result: { nothing: true } }, 'sent no answer that Studio can read'],
      // what it said instead can hold words of the draft, and is not kept
      [judged(null, 'The words of the letter'), 'The model gave no answer that names one of the three levels.'],
    ] as const) {
      await page(post(id, '/ask'))
      const [order] = await taken()
      expect((await runtime.answer(order!.id, answer)).status).toBe(200)
      const after = await read(id)
      expect(after.asked).toMatchObject({ state: 'failed', level: null })
      expect(after.asked!.message).toContain(message)
      expect([after.level, said(after)]).toEqual([before.level, said(before)])
    }
    // nobody takes it
    await page(post(id, '/ask'))
    r.m.w.clock.now += WAITS_MS + 1_000
    await runtime.news({ free: 0 })
    await watchRuntimes(r.m.w.t.db, r.m.w.clock.now)
    expect((await read(id)).asked).toMatchObject({ state: 'failed', message: expect.stringContaining('did not take it within 15 minutes') })
  })
})

describe('Try all three', () => {
  test('only the tests of the agent run, each time with one of the models, and then the tests decide', async () => {
    const id = await r.approved()
    const roles = ['main', 'small', 'large']
    const started = await page(post(id, '/tries', { roles }))
    expect(started.lastTry).toMatchObject({ isOpen: true, isOld: false, models: roles.map((role) => ({ role, state: 'waiting', result: null })) })
    // twice at the same moment, and once more after it
    expect(await refused(post(id, '/tries', { roles }))).toEqual([409, 'conflict', 'trying'])

    const orders = (await taken()) as Array<Extract<StudioLinkOrder, { do: 'tests' }>>
    expect(orders.map(({ do: kind, tests, times, alone, locked, before }) => ({ kind, tests, times, alone, locked, before }))).toEqual(roles.map(() => ({ kind: 'tests', tests: null, times: 3, alone: true, locked: undefined, before: undefined })))
    const files = await filesOfOrder(orders[1]!)
    const { model } = (readPackage(files) as Extract<ReturnType<typeof readPackage>, { ok: true }>).package
    expect(model.agents[AGENT]!.model).toBe('small')
    expect(Object.values(model.models!.models).some((one) => 'reserve' in one)).toBe(false)
    // of 1,000 usual runs: 0.60, 4 and 18 US dollars
    expect(await answered(orders[0]!, { costUsd: '0.004' })).toBe('main')
    expect((await read(id)).lastTry).toMatchObject({ isOpen: true, models: [{ state: 'done', result: { tests: 2, right: 2, runs: 6, costUsd: 0.004 } }, { state: 'running' }, { state: 'running' }] })
    await answered(orders[1]!, { costUsd: '0.0006', failed: ['small-refund'] })
    await answered(orders[2]!, { costUsd: '0.018' })

    const done = await read(id)
    expect([done.by, said(done)]).toEqual(['tests', ['proposal main', 'cheaper small', 'stronger large']])
    expect(done.picked.map(({ costOf1000, result, fewer }) => [costOf1000?.from, Number(costOf1000?.usd.toFixed(2)), result?.right, fewer])).toEqual([['tests', 4, 2, 0], ['tests', 0.6, 1, 1], ['tests', 18, 2, 0]])
    expect(done.lastTry!.isOpen).toBe(false)

    // none of it says anything about a release
    const release = await r.page(id)
    expect([release.tests.last, release.report]).toEqual([null, null])
    expect(await r.missing(id)).toContain('tests')
    // and nothing of it is in the project
    expect((await r.files(id)).version).toBe(done.version)
    expect((await auditOf(id)).map(({ action, details }: Record<string, any>) => [action, details.roles, details.tests, details.times])).toEqual([['studio.model.tried', roles, 2, 3]])
    expect(await hints(id)).toEqual([])

    // the results count until the agent is another one, and a new role is no other agent
    const text = new TextDecoder().decode((await r.files(id)).files.get(`agents/${AGENT}.yaml`))
    await r.m.save(id, [{ path: `agents/${AGENT}.yaml`, content: text.replace('Do not promise anything', 'Never promise anything') }], [], A.editor)
    const later = await read(id)
    expect([later.by, later.lastTry!.isOld, later.picked.map(({ result }) => result)]).toEqual(['level', true, later.picked.map(() => null)])
  })

  test('a cheaper one did as well: the tests propose it, and a hint says so until it is taken', async () => {
    const id = await r.approved()
    await page(post(id, '/tries', { roles: ['main', 'small'] }))
    const [first, second] = await taken()
    await answered(first!, { costUsd: '0.01' })
    await answered(second!, { costUsd: '0.0026' })
    expect(said(await read(id))[0]).toBe('proposal small')
    expect(await hints(id)).toEqual([{ agent: { id: AGENT, title: 'Reads the letter of the customer' }, role: 'small', model: 'made-up-small', now: 'made-up-middle', savesPercent: 74, right: 2, rightNow: 2, tests: 2 }])
    const saved = await post(id, '/take', { role: 'small', reserve: 'main' })
    expect([saved.status, StudioSaved.parse(saved.body).saved]).toEqual([200, true])
    expect(await hints(id)).toEqual([])
    // the results stay: only the model of the agent is another one
    expect(await read(id)).toMatchObject({ by: 'tests', agent: { role: 'small' }, picked: [{ role: 'small', result: { right: 2 } }, { role: 'main', result: { right: 2 } }] })
  })

  test('somebody stops them, one fails and one sends no report: each says so', async () => {
    const id = await r.approved()
    const { lastTry } = await page(post(id, '/tries', { roles: ['main', 'small', 'large'] }))
    const [first, second, third] = await taken()
    await runtime.answer(first!.id, { failed: 'could_not_run', message: 'The model is away.' })
    await runtime.answer(second!.id, { result: { report: '{"half":' } })
    const stop = () => r.call(A.editor, 'POST', id, at(`/tries/${lastTry!.id}/stop`))
    expect((await stop()).status).toBe(204)
    expect((await stop()).status).toBe(204)
    // what comes after it is not kept
    await runtime.answer(third!.id, { failed: 'could_not_run', message: 'too late' })
    const after = await read(id)
    expect(after.lastTry!.models.map(({ state, message }) => [state, message])).toEqual([['failed', 'The model is away.'], ['failed', 'The Runtime ran the tests and sent a report that Studio cannot read.'], ['stopped', null]])
    expect([after.by, after.lastTry!.isOpen]).toEqual(['level', false])
    // and it can be started again
    await page(post(id, '/tries', { roles: ['small'] }))
    const [again] = await taken()
    await runtime.answer(again!.id, { failed: 'could_not_run', message: 'once more' })
  })

  test('no test in which the agent works, and an area that takes no tests', async () => {
    const id = await r.approved()
    const paths = [...(await r.files(id)).files.keys()].filter((path) => path.startsWith('tests/') && path.endsWith('.yaml'))
    await r.m.save(id, [], paths, A.editor)
    expect(await refused(post(id, '/tries', { roles: ['main'] }))).toEqual([409, 'conflict', 'no_tests'])
    const other = await r.approved()
    await says(MODELS, ['releases'])
    expect((await read(other)).places[0]).toMatchObject({ takesTests: false, takesQuestions: false })
    expect(await refused(post(other, '/tries', { roles: ['main'] }))).toEqual([409, 'conflict', 'order_not_taken'])
    expect(await refused(post(other, '/ask'))).toEqual([409, 'conflict', 'order_not_taken'])
    await says()
  })

  test('only the Runtimes of its unit, and of more areas than a page shows the one that was chosen is there', async () => {
    const admin = r.m.w.t.admin
    const orgId = r.m.c.orgA.id
    const id = await r.approved()
    const { version } = await r.files(id)
    const press = (what: string, body: object) => refused(r.call(A.owner, 'POST', id, at(what), { version, area, ...body }))
    const [north, south] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const [unit, name] of [[north, 'North'], [south, 'South']] as const) await admin`insert into org_units (id, org_id, name, path) values (${unit}, ${orgId}, ${name}, ${`{${unit}}`})`
    const said = { takes: ['tests'], areas: [{ ...TEST_AREA, models: MODELS }] }
    const made = async (name: string, unit: string | null) => {
      const runtimeId = Bun.randomUUIDv7()
      await admin`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, link, last_seen_at, said, unit_id) values (${runtimeId}, ${orgId}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', 14, now(), ${said}, ${unit})`
      return runtimeId
    }
    const others: string[] = []
    const most = STUDIO_RELEASE_LIMITS.testPlaces
    for (let n = 0; n < most + 10; n++) others.push(await made(`A machine ${String(n).padStart(3, '0')}`, south))
    const last = others.at(-1)!
    try {
      await admin`update studio_projects set unit_id = ${north} where id = ${id}`
      // nothing of the south is told to a project of the north, and nothing can be ordered there
      expect((await read(id, A.owner)).places.map(({ name }) => name)).toEqual(['Test machine'])
      for (const what of ['/ask', '/tries', '/take']) {
        const body = { runtimeId: others[0], ...(what === '/tries' && { roles: ['main'] }), ...(what === '/take' && { role: 'main', reserve: null }) }
        expect([what, ...(await press(what, body))]).toEqual([what, 404, 'not_found', undefined])
      }
      await admin`update studio_projects set unit_id = ${south} where id = ${id}`
      const first = await read(id, A.owner)
      expect([first.places.length, first.places.some(({ runtimeId }) => runtimeId === last)]).toEqual([most, false])
      const chosen = await read(id, A.owner, `?runtimeId=${last}&area=${area}`)
      expect([chosen.places.length, chosen.place]).toEqual([most, { runtimeId: last, area }])
      expect(await press('/tries', { runtimeId: last, roles: ['nobody'] })).toEqual([409, 'conflict', 'no_model'])
    } finally {
      await admin`delete from studio_runtimes where id = any(${`{${others.join(',')}}`}::uuid[])`
      await admin`update studio_projects set unit_id = null where id = ${id}`
      await admin`delete from org_units where id in (${north}, ${south})`
    }
  })

  test(`the newest ${STUDIO_MODEL_CHOICE_LIMITS.sets} of an agent are kept`, async () => {
    const id = await r.approved()
    for (let n = 0; n <= STUDIO_MODEL_CHOICE_LIMITS.sets; n++) {
      r.m.w.clock.now += 10_000
      await runtime.news()
      await page(post(id, '/tries', { roles: ['main'] }))
      const [order] = await taken()
      await runtime.answer(order!.id, { failed: 'could_not_run', message: `number ${n}` })
    }
    const [count] = await r.m.w.t.admin`select count(*)::int as n, min(message) filter (where message = 'number 0') as first from studio_model_tries where project_id = ${id}`
    expect(count).toMatchObject({ n: STUDIO_MODEL_CHOICE_LIMITS.sets, first: null })
  })
})

describe('taking it', () => {
  test('a role with its reserve goes into the draft as a new version, and nothing else', async () => {
    const id = await r.approved()
    const before = await r.files(id)
    const saved = StudioSaved.parse((await post(id, '/take', { role: 'small', reserve: 'large' })).body)
    expect(saved).toMatchObject({ saved: true, version: { version: before.version + 1, message: 'The model of “Reads the letter of the customer” is “small”', author: { id: A.editor.userId } } })
    const after = await r.files(id)
    const changed = [...after.files].filter(([path, bytes]) => !Buffer.from(before.files.get(path) ?? []).equals(Buffer.from(bytes))).map(([path]) => path)
    expect(changed.sort()).toEqual([`agents/${AGENT}.yaml`, 'models.yaml'])
    const text = (path: string) => new TextDecoder().decode(after.files.get(path))
    expect(text(`agents/${AGENT}.yaml`)).toContain('\nmodel: small\n')
    expect(text('models.yaml')).toContain('small:')
    // never the exact name
    for (const path of changed) expect(text(path)).not.toContain('made-up')
    expect((await auditOf(id)).map(({ action, details }: Record<string, any>) => [action, details])).toEqual([['studio.model.taken', { agent: AGENT, before: 'main', role: 'small', reserve: 'large', version: before.version + 1 }]])
    // it needs its release as every change does
    expect(await r.missing(id)).toContain('tests')
    // the same once more changes nothing
    expect(StudioSaved.parse((await post(id, '/take', { role: 'small', reserve: 'large' })).body).saved).toBe(false)
    expect(await auditOf(id)).toHaveLength(1)
  })

  test('somebody saved meanwhile, a role that is gone, the same role twice, and one that calls no tools', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    await r.number(id, '9.0.0')
    for (const [what, body] of [['/take', { role: 'small', reserve: null }], ['/tries', { roles: ['main'] }], ['/ask', {}]] as const) {
      expect(await refused(r.call(A.editor, 'POST', id, at(what), { version, ...PLACE(), ...body }))).toEqual([409, 'conflict', 'newer_version'])
    }
    expect(await refused(post(id, '/take', { role: 'gone', reserve: null }))).toEqual([409, 'conflict', 'no_model'])
    expect(await refused(post(id, '/take', { role: 'plain', reserve: null }))).toEqual([409, 'conflict', 'does_not_fit'])
    expect(await refused(post(id, '/take', { role: 'embedding', reserve: null }))).toEqual([409, 'conflict', 'does_not_fit'])
    expect((await post(id, '/take', { role: 'main', reserve: 'main' })).status).toBe(400)
  })

  test('two people at the same moment: one version, and the other one is told', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    const take = (who: Person, role: string) => r.call(who, 'POST', id, at('/take'), { version, ...PLACE(), role, reserve: null })
    const both = await Promise.all([take(A.editor, 'small'), take(A.admin, 'large')])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await r.files(id)).version).toBe(version + 1)
  })

  test('a reserve that somebody has written stays, also when the area has no model for it', async () => {
    const id = await r.approved()
    const spare = 'models:\n  main: {}\n  small: { reserve: by-hand } # ours\n  by-hand: {}\n'
    const version = await r.m.save(id, [{ path: 'models.yaml', content: spare }], [], A.editor)
    expect(StudioSaved.parse((await post(id, '/take', { role: 'small', reserve: null })).body)).toMatchObject({ saved: true, version: { version: version + 1 } })
    expect(new TextDecoder().decode((await r.files(id)).files.get('models.yaml'))).toBe(spare)
  })

  test('the same request twice, as a browser sends it after a lost answer: it is done once', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    const twice = async (what: string, body: object) => {
      const [headers, path] = [{ 'Idempotency-Key': crypto.randomUUID() }, `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}${at(what)}`]
      const send = () => r.m.w.call(A.editor, 'POST', path, { version, ...PLACE(), ...body }, headers)
      const [first, second] = [await send(), await send()]
      expect([what, first.status, second.status, second.headers.get('idempotent-replayed')]).toEqual([what, 200, 200, 'true'])
      expect(second.body).toEqual(first.body)
    }
    await twice('/ask', {})
    await twice('/tries', { roles: ['main', 'small'] })
    await twice('/take', { role: 'small', reserve: null })
    expect((await taken()).map(({ do: kind }) => kind)).toEqual(['judge', 'tests', 'tests'])
    expect((await r.files(id)).version).toBe(version + 1)
    expect((await auditOf(id)).map(({ action }: Record<string, any>) => action)).toEqual(['studio.model.asked', 'studio.model.tried', 'studio.model.taken'])
  })
})

describe('who may do it, and what a request can say', () => {
  const steps = (setId = Bun.randomUUIDv7()) => [['GET', at()], ['GET', '/model-hints'], ['POST', at('/ask')], ['POST', at('/tries')], ['POST', at('/take')], ['POST', at(`/tries/${setId}/stop`)]] as const
  const bodies: Record<string, object | undefined> = { [at('/ask')]: {}, [at('/tries')]: { roles: ['main'] }, [at('/take')]: { role: 'main', reserve: null } }
  const send = async (id: string, who: Person, method: string, path: string) => r.call(who, method, id, path, bodies[path] && { version: 1, ...PLACE(), ...bodies[path] })

  test('a viewer reads it and changes nothing, and another organisation finds nothing', async () => {
    const id = await r.approved()
    const of = async (who: Person) => Promise.all(steps().map(async ([method, path]) => (await send(id, who, method, path)).status))
    expect(await of(A.viewer)).toEqual([200, 200, 403, 403, 403, 403])
    const { owner } = r.m.c.members.B
    expect(await Promise.all(steps().map(async ([method, path]) => (await r.m.w.call(owner, method, `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects/${id}${path}`, bodies[path] && { version: 1, ...PLACE(), ...bodies[path] })).status))).toEqual([404, 404, 404, 404, 404, 404])
    expect(await of(owner)).toEqual([404, 404, 404, 404, 404, 404])
  })

  test('a try of another agent or project is not found, and neither is a Runtime of another organisation', async () => {
    const [id, other] = [await r.approved(), await r.approved()]
    const { lastTry } = await page(post(id, '/tries', { roles: ['main'] }))
    expect((await r.call(A.editor, 'POST', other, at(`/tries/${lastTry!.id}/stop`))).status).toBe(404)
    expect((await r.call(A.editor, 'POST', id, `/agents/nobody/model/tries/${lastTry!.id}/stop`)).status).toBe(404)
    expect((await post(id, '/ask', { runtimeId: Bun.randomUUIDv7() })).status).toBe(404)
    expect((await post(id, '/ask', { area: REAL_AREA.id })).status).toBe(404)
    // an address that is old shows the first area
    expect((await read(id, A.viewer, `?runtimeId=${Bun.randomUUIDv7()}`)).place).toEqual(PLACE())
    await r.call(A.editor, 'POST', id, at(`/tries/${lastTry!.id}/stop`))
  })

  test('each wrong body says which field it is', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    const good = { version, ...PLACE() }
    for (const [path, body, field] of [
      ['/ask', {}, 'version'], ['/ask', { ...good, more: 1 }, 'more'], ['/ask', { ...good, area: 'Not An Area' }, 'area'], ['/ask', { ...good, version: '1' }, 'version'],
      ['/tries', good, 'roles'], ['/tries', { ...good, roles: [] }, 'roles'], ['/tries', { ...good, roles: ['main', 'main'] }, 'roles'], ['/tries', { ...good, roles: ['a', 'b', 'c', 'd', 'e'] }, 'roles'], ['/tries', { ...good, roles: ['<b>'] }, 'roles'],
      ['/take', { ...good, role: 'main' }, 'reserve'], ['/take', { ...good, reserve: null }, 'role'],
    ] as const) {
      const answer = await r.call(A.editor, 'POST', id, at(path), body)
      expect([path, answer.status, answer.text.includes(field)]).toEqual([path, 400, true])
    }
  })

  test('while the part is off, no route answers, and what stands there comes back with it', async () => {
    const id = await r.approved()
    await page(post(id, '/tries', { roles: ['main'] }))
    const [order] = await taken()
    const { admin } = r.m.w.t
    await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.mdl', ${{ enabled: false }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await r.m.w.deps.flags.refresh()
    try {
      for (const [method, path] of steps()) {
        const answer = await send(id, A.editor, method, path)
        expect([path, answer.status, answer.body.error.code]).toEqual([path, 403, 'feature_disabled'])
      }
      // what runs already ends as it began
      await answered(order!, { costUsd: '0.004' })
    } finally {
      await admin`delete from feature_flags where key = 'studio.gaps.mdl'`
      await r.m.w.deps.flags.refresh()
    }
    expect((await read(id)).lastTry!.models).toMatchObject([{ state: 'done', result: { tests: 2 } }])
  })
})
