/**
 * CWK-7 on PostgreSQL: Recommended, Strong and Quick in place of the names of models.
 *
 * Covers: what the settings offer, who may change them, two people at once, wrong input and another organisation; the word at a work
 * item (chosen, taken back, in its history, refused); which model each agent of a run is started with, by the word of the item, of the
 * dialog and of the items of a story, and with a setting and without; a model that is no longer offered, one that reaches only other
 * workspaces, a single model, no connection; which model did which step and what it cost, as the workspace says it, and who sees
 * that; another round after the settings changed; a run that only reads; a cloud task; the kill switch.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CloudRunStep, ModelBehindWord, ModelsBehindWords, OrgModelWords, ProjectModelWords } from '@nexgile/platform-client'
import type { RunModels } from '@nexgile/shared/threads/run-models'
import { DISPATCH_JOB } from '../src/handoff/service.ts'
import { startCloudTaskWith } from '../src/handoff/start-cloud-task.ts'
import type { RunRow } from '../src/handoff/store.ts'
import { shareAiConnection } from './helpers/ai-connection.ts'
import { handoffWorld, type HandoffWorld, type StepsEvent } from './helpers/handoff-world.ts'
import type { Answer, Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const BIG = 'claude-opus-5-5'
const MIDDLE = 'claude-sonnet-5-5'
const SMALL = 'claude-haiku-4-5'
const at = (model: string, connection = 'main'): ModelBehindWord => ({ connection, model })
const WORDS: ModelsBehindWords = { recommended: at(MIDDLE), strong: at(BIG), quick: at(SMALL) }

let h: HandoffWorld
const org = (id = h.A) => `/api/v1/orgs/${id}`
const words = (who: Person | null, id?: string) => h.app().call(who, 'GET', `${org(id)}/ai-model-words`)
const choose = (who: Person | null, models: unknown, expectedVersion?: number, id?: string): Promise<Answer> => h.app().call(who, 'PUT', `${org(id)}/ai-model-words`, { models, ...(expectedVersion === undefined ? {} : { expectedVersion }) })
const now = async (): Promise<OrgModelWords> => (await words(h.P.admin)).body
const setWords = async (models: ModelsBehindWords | null) => {
  const res = await choose(h.P.admin, models, (await now()).version)
  expect(res.status, res.text).toBe(200)
}
const offers = (slug: string, models: string[]) => h.w.t.admin`update org_ai_connections set models = ${{ m: models }}::jsonb -> 'm', default_model = ${models[0] ?? null} where org_id = ${h.A} and slug = ${slug}`
const share = async (slug: string, models: string[], o: { asDefault?: boolean } = {}) => {
  await shareAiConnection(h.app(), h.P.owner, h.A, { slug, asDefault: o.asDefault ?? false })
  await offers(slug, models)
}
const projectWords = (who: Person | null, id = h.A, project = h.projectId) => h.app().call(who, 'GET', `${org(id)}/spec-projects/${project}/model-words`)
const item = async (key: string) => (await h.app().call(h.P.dana, 'GET', `${org()}/work-items/${key}`)).body as { version: number; model?: string }
const patch = async (key: string, body: Record<string, unknown>, who: Person | null = h.P.dana) => h.app().call(who, 'PATCH', `${org()}/work-items/${key}`, { version: (await item(key)).version, ...body })
const setItem = async (key: string, model: string) => {
  const res = await patch(key, { model })
  expect(res.status, res.text).toBe(200)
}
/** The models that the workspace was given with its last start: the agent, its model without the name of the connection. */
const given = (request = h.starts.at(-1)!): Record<string, string> => Object.fromEntries(Object.entries(request.models ?? {}).map(([role, one]) => [role, one.model]))
const MIX = { builder: BIG, checker: BIG, readers: MIDDLE, tester: MIDDLE, summary: SMALL }
const all = (model: string) => ({ builder: model, checker: model, readers: model, tester: model, summary: model })
const runOf = async (key: string, body: Record<string, unknown> = {}) => h.running(h.P.dana, key, body)
const shown = async (id: string, who = h.P.dana) => (await h.get(who, id)).body.run

beforeAll(async () => {
  h = await handoffWorld('mdl')
}, 120_000)
afterAll(async () => {
  await h?.close()
}, 60_000)

describe('before anybody shares a model or chooses one', () => {
  test('there is nothing to choose, and a run is started as before: it names no model, whatever its word is', async () => {
    expect(await now()).toEqual({ chosen: null, suggested: null, gone: [], standIns: {}, models: [], mayChange: true, version: 0, updatedAt: null })
    expect((await projectWords(h.P.dana)).body).toEqual({ canChoose: false, isSet: false, words: null })
    const { key } = await h.newItem()
    const run = await runOf(key, { model: 'strong' })
    expect(h.starts.at(-1)!.models).toEqual({})
    expect(await shown(run.id)).toMatchObject({ model: 'strong', replacedModels: [] })
  })

  test('with models and no choice: Recommended names none, Strong and Quick take what fits', async () => {
    await share('main', [MIDDLE, BIG, SMALL], { asDefault: true })
    const got = await now()
    expect([got.chosen, got.suggested, got.models.map((m) => m.model)]).toEqual([null, WORDS, [MIDDLE, BIG, SMALL]])
    expect((await projectWords(h.P.viewer)).body as ProjectModelWords).toMatchObject({ canChoose: true, isSet: false, words: { strong: { model: BIG, insteadOf: null }, quick: { model: SMALL }, recommended: { model: MIDDLE } } })
    const { key } = await h.newItem()
    await runOf(key)
    expect(h.starts.at(-1)!.models).toEqual({})
    const { key: hard } = await h.newItem()
    await setItem(hard, 'strong')
    await runOf(hard)
    expect(given()).toEqual(all(BIG))
  })
})

describe('what stands behind the words', () => {
  test('an admin chooses it, everybody of the organisation reads it, and it is in the audit log', async () => {
    const res = await choose(h.P.admin, WORDS, 0)
    expect(res.status, res.text).toBe(200)
    expect(res.body).toMatchObject({ chosen: WORDS, version: 1, mayChange: true, gone: [] })
    expect((await words(h.P.viewer)).body).toMatchObject({ chosen: WORDS, mayChange: false })
    const [row] = await h.w.t.admin`select details from audit_events where action = 'ai_model_words.updated' and org_id = ${h.A} order by occurred_at desc limit 1`
    expect(row!.details).toEqual({ changed: ['recommended', 'strong', 'quick'], recommended: `main/${MIDDLE}`, strong: `main/${BIG}`, quick: `main/${SMALL}` })
  })
  test('nobody else may: an editor, a viewer, somebody of another organisation, nobody at all', async () => {
    expect((await choose(h.P.dana, WORDS, 1)).status).toBe(403)
    expect((await choose(h.P.viewer, WORDS, 1)).status).toBe(403)
    const strange = [await choose(h.P.outsider, WORDS, 1), await words(h.P.outsider), await projectWords(h.P.outsider)]
    expect(strange.map((r) => [r.status, r.body.error.code])).toEqual([[404, 'not_found'], [404, 'not_found'], [404, 'not_found']])
    for (const r of strange) expect(r.text).not.toContain('claude')
    expect([(await choose(null, WORDS, 1)).status, (await words(null)).status, (await projectWords(null)).status]).toEqual([401, 401, 401])
    expect((await now()).version).toBe(1)
  })
  test('the second of two people at once is told, and the same choice twice is one', async () => {
    const other = { ...WORDS, quick: at(MIDDLE) }
    const answers = await Promise.all([choose(h.P.admin, other, 1), choose(h.P.owner, { ...WORDS, strong: at(MIDDLE) }, 1)])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    const { version } = await now()
    await setWords(WORDS)
    const twice = await choose(h.P.admin, WORDS, version + 1)
    expect([twice.status, twice.body.version]).toEqual([200, version + 1])
  })
  test('empty, wrong and too large input is refused with a sentence, and nothing is stored', async () => {
    const { version } = await now()
    const wrong: Array<[unknown, number]> = [
      [{ strong: at(BIG) }, 400],
      [{ ...WORDS, strong: { connection: 'main', model: '' } }, 400],
      [{ ...WORDS, strong: { connection: 'Not A Slug', model: BIG } }, 400],
      [{ ...WORDS, strong: at('gpt-nobody-has-this') }, 400],
      [{ ...WORDS, strong: at(BIG, 'no-such-connection') }, 400],
      [{ ...WORDS, extra: at(BIG) }, 400],
      [{ ...WORDS, strong: at('x'.repeat(5000)) }, 413],
    ]
    for (const [models, status] of wrong) {
      const res = await choose(h.P.admin, models, version)
      expect([res.status, typeof res.body.error?.message], JSON.stringify(models).slice(0, 100)).toEqual([status, 'string'])
    }
    expect((await choose(h.P.admin, WORDS)).status).toBe(400)
    expect(await now()).toMatchObject({ version, chosen: WORDS })
    const [named] = (await choose(h.P.admin, { ...WORDS, quick: at('gpt-nobody-has-this') }, version)).body.error.details
    expect(named).toMatchObject({ path: 'body.models.quick' })
  })
})

describe('the word at a work item', () => {
  test('it is chosen, changed and taken back, and the history says so', async () => {
    const { key, id } = await h.newItem()
    expect('model' in (await item(key))).toBe(false)
    await setItem(key, 'strong')
    expect((await item(key)).model).toBe('strong')
    await setItem(key, 'quick')
    await setItem(key, 'recommended')
    expect('model' in (await item(key))).toBe(false)
    const { version } = await item(key)
    await setItem(key, 'recommended')
    expect((await item(key)).version).toBe(version)
    const rows = await h.w.t.admin`select old, new from work_item_events where item_id = ${id} and field = 'model' order by at, id`
    expect(rows.map((r: Record<string, unknown>) => [r.old, r.new])).toEqual([[null, 'strong'], ['strong', 'quick'], ['quick', null]])
  })
  test('a new item can have one; a word that is none, a viewer and a second change of the same version are refused', async () => {
    const made = await h.app().call(h.P.dana, 'POST', `${org()}/spec-projects/${h.projectId}/work-items`, { title: 'Payment change', model: 'strong' })
    expect([made.status, made.body.model], made.text).toEqual([201, 'strong'])
    const { key } = await h.newItem()
    for (const model of ['fast', '', null, 7, BIG]) expect((await patch(key, { model })).status, String(model)).toBe(400)
    expect((await patch(key, { model: 'strong' }, h.P.viewer)).status).toBe(403)
    expect((await patch(key, { model: 'strong' }, h.P.outsider)).status).toBe(404)
    const { version } = await item(key)
    const both = await Promise.all(['strong', 'quick'].map((model) => h.app().call(h.P.dana, 'PATCH', `${org()}/work-items/${key}`, { version, model })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
  })
})

describe('the models of a run', () => {
  test('Recommended is a mix: the builder and the checker strong, the readers and the tester in the middle, the summary quick', async () => {
    const { key } = await h.newItem()
    const run = await runOf(key)
    expect(given()).toEqual(MIX)
    const { builder } = h.starts.at(-1)!.models as Required<RunModels>
    // as the workspace knows the connection, with the one to ask when it does not answer
    expect(builder).toEqual({ kind: 'strong', connection: 'org-main', model: BIG, next: { connection: 'org-main', model: MIDDLE } })
    expect((await h.row(run.id)).models).toMatchObject({ builder: { connection: 'main', model: BIG }, summary: { model: SMALL } })
  })
  test('Quick at one item and Strong at another: each run takes the one of its item, and the dialog wins over it', async () => {
    const [one, two, three] = [await h.newItem(), await h.newItem(), await h.newItem()]
    await setItem(one.key, 'quick')
    await setItem(two.key, 'strong')
    await setItem(three.key, 'strong')
    const quick = await runOf(one.key)
    expect([quick.model, given()]).toEqual(['quick', all(SMALL)])
    const strong = await runOf(two.key)
    expect([strong.model, given()]).toEqual(['strong', all(BIG)])
    const asked = await runOf(three.key, { model: 'recommended' })
    expect([asked.model, given()]).toEqual(['recommended', MIX])
    // it was for that run only
    expect((await item(three.key)).model).toBe('strong')
    expect((await h.audit(quick.id))[0]!.details).toMatchObject({ model: 'quick' })
    expect((await h.audit(asked.id))[0]!.details).not.toHaveProperty('model')
  })
  test('a word that is none is refused, and no run is made', async () => {
    const { key, id } = await h.newItem()
    for (const model of ['fast', BIG, null]) expect((await h.create(h.P.dana, key, { model })).status, String(model)).toBe(400)
    expect(await h.w.t.admin`select 1 from work_item_runs where work_item_id = ${id}`).toHaveLength(0)
  })
  test('a run that only reads takes the one in the middle, and its word where it has one', async () => {
    const { key } = await h.newItem()
    await runOf(key, { mode: 'chat', openPullRequest: false })
    expect(given()).toEqual({ builder: MIDDLE })
    const { key: hard } = await h.newItem()
    await runOf(hard, { mode: 'chat', openPullRequest: false, model: 'strong' })
    expect(given()).toEqual({ builder: BIG })
  })
  test('an automation says it for its task, and for the item that it builds', async () => {
    const task = await startCloudTaskWith(h.env, { orgId: h.A, projectId: h.projectId, prompt: 'Update the packages.', budgetUsd: 2, runAs: h.P.dana.userId, model: 'quick' })
    await h.jobs(DISPATCH_JOB, task.runId)
    expect([(await h.row(task.runId)).model, given()]).toEqual(['quick', all(SMALL)])
    const { key, id } = await h.newItem()
    await setItem(key, 'strong')
    const plain = await startCloudTaskWith(h.env, { orgId: h.A, projectId: h.projectId, workItemId: id, budgetUsd: 2, runAs: h.P.dana.userId })
    await h.jobs(DISPATCH_JOB, plain.runId)
    expect([(await h.row(plain.runId)).model, given()]).toEqual(['strong', all(BIG)])
  })
})

describe('a model that is not there', () => {
  test('one that is no longer offered: the next that fits does its work, and the run and the settings say so', async () => {
    await offers('main', [MIDDLE, SMALL, 'claude-opus-4-1'])
    try {
      expect(await now()).toMatchObject({ gone: ['strong'], standIns: { strong: at('claude-opus-4-1') }, chosen: WORDS })
      expect((await projectWords(h.P.dana)).body.words.strong).toMatchObject({ model: 'claude-opus-4-1', insteadOf: BIG })
      const { key } = await h.newItem()
      const run = await runOf(key)
      expect(given()).toEqual({ ...MIX, builder: 'claude-opus-4-1', checker: 'claude-opus-4-1' })
      expect(h.starts.at(-1)!.models!.builder).toMatchObject({ insteadOf: { model: BIG, why: 'not_offered' } })
      expect((await shown(run.id)).replacedModels).toEqual([{ model: 'claude-opus-4-1', insteadOf: BIG }])
      // the settings can still be saved with it: only what is new has to be on offer
      const { version } = await now()
      expect((await choose(h.P.admin, { ...WORDS, quick: at(MIDDLE) }, version)).status).toBe(200)
    } finally {
      await offers('main', [MIDDLE, BIG, SMALL])
      await setWords(WORDS)
    }
  })
  test('one model does all of it, and there is nothing to choose', async () => {
    await offers('main', [MIDDLE])
    try {
      expect((await projectWords(h.P.dana)).body).toMatchObject({ canChoose: false, isSet: true })
      const { key } = await h.newItem()
      await runOf(key, { model: 'quick' })
      expect(given()).toEqual(all(MIDDLE))
      expect(h.starts.at(-1)!.models!.builder).not.toHaveProperty('next')
    } finally {
      await offers('main', [MIDDLE, BIG, SMALL])
    }
  })
  test('a connection for other workspaces does not count for this one; the chat of the builder does not change its kind of connection', async () => {
    await share('second', ['gpt-5.5', 'gpt-5.5-mini'])
    const [second] = await h.w.t.admin`update org_ai_connections set workspace_scope = 'selected' where org_id = ${h.A} and slug = 'second' returning id`
    try {
      await setWords({ ...WORDS, quick: at('gpt-5.5-mini', 'second') })
      const { key } = await h.newItem()
      const run = await runOf(key)
      expect([given().summary, (await shown(run.id)).replacedModels]).toEqual([SMALL, [{ model: SMALL, insteadOf: 'gpt-5.5-mini' }]])
      await h.w.t.admin`insert into org_ai_connection_workspaces (org_id, connection_id, workspace_id) values (${h.A}, ${second!.id}, ${h.WS.dana})`
      const { key: next } = await h.newItem()
      await runOf(next)
      expect(h.starts.at(-1)!.models!.summary).toMatchObject({ connection: 'org-second', model: 'gpt-5.5-mini' })
      await h.w.t.admin`update org_ai_connections set provider_type = 'anthropic', preset_id = 'anthropic' where org_id = ${h.A} and slug = 'main'`
      await h.w.t.admin`update org_ai_connections set provider_type = 'pi', preset_id = 'openai' where org_id = ${h.A} and slug = 'second'`
      await offers('main', [BIG])
      const { key: third } = await h.newItem()
      await runOf(third, { model: 'strong' })
      const { builder, checker } = h.starts.at(-1)!.models as Required<RunModels>
      expect([builder.next, checker.next]).toEqual([undefined, { connection: 'org-second', model: 'gpt-5.5' }])
    } finally {
      await offers('main', [MIDDLE, BIG, SMALL])
      await setWords(WORDS)
      await h.w.t.admin`delete from org_ai_connections where org_id = ${h.A} and slug = 'second'`
    }
  })
})

describe('which model did which step', () => {
  type Told = StepsEvent['steps'][number]
  const did = (step: Told['step'], models: Told['models'], costUsd = 0, o: Partial<Told> = {}): Told => ({ step, state: 'done', seconds: 60, costUsd, ...(models ? { models } : {}), ...o })
  const REPORT: Told[] = [
    did('plan', [{ role: 'readers', kind: 'middle', model: MIDDLE, costUsd: 0.3 }, { role: 'builder', kind: 'strong', model: BIG, costUsd: 0.1 }], 0.4, { numbers: { readers: 2 } }),
    did('build', [{ role: 'builder', kind: 'strong', model: BIG, costUsd: 1.5 }], 1.5, { numbers: { files: 3 } }),
    did('check', [{ role: 'checker', kind: 'strong', model: BIG, costUsd: 0.25 }], 0.25, { numbers: { rounds: 1 } }),
    did('tests', [{ role: 'builder', kind: 'strong', model: BIG, costUsd: 0.2 }], 0.2, { numbers: { passed: 4, total: 4 } }),
    did('try', [{ role: 'tester', kind: 'middle', model: MIDDLE, costUsd: 0.12 }], 0.12, { numbers: { lines: 1, held: 1 } }),
    did('pull_request', [{ role: 'summary', kind: 'quick', model: SMALL, costUsd: 0.0123 }], 0.0123),
  ]
  const tell = (run: RunRow, steps: Told[], o: Partial<StepsEvent> = {}) => h.steps(run, { steps, spentUsd: 3, ...o })
  const RIGHT = { plan: 'readers', build: 'builder', check: 'checker', tests: 'builder', try: 'tester', pull_request: 'summary' } as const
  let run: RunRow

  test('six of six steps are stored with the model that the run was given for them, and what each cost', async () => {
    const { key } = await h.newItem()
    run = await runOf(key)
    const asked = given()
    await h.event(run, { state: 'finished', pr: h.pr(701), spentUsd: 2 })
    await tell(run, REPORT)
    const steps = (await shown(run.id)).steps as CloudRunStep[]
    const right = steps.filter((s) => s.models.some((m) => m.role === RIGHT[s.step] && m.model === asked[RIGHT[s.step]]))
    expect(right.map((s) => s.step)).toEqual(['plan', 'build', 'check', 'tests', 'try', 'pull_request'])
    expect(steps[0]!.models).toEqual([
      { role: 'readers', kind: 'middle', model: MIDDLE, costUsd: 0.3, insteadOf: null },
      { role: 'builder', kind: 'strong', model: BIG, costUsd: 0.1, insteadOf: null },
    ])
    const [row] = await h.w.t.admin`select models from work_item_run_steps where run_id = ${run.id} and step = 'build'`
    expect(row!.models).toEqual([{ role: 'builder', kind: 'strong', model: BIG, costUsd: 1.5, insteadOf: null }])
  })
  test('who only reads the project sees the models and not what they cost', async () => {
    const steps = (await shown(run.id, h.P.viewer)).steps as CloudRunStep[]
    expect(steps[1]!.models).toEqual([{ role: 'builder', kind: 'strong', model: BIG, costUsd: null, insteadOf: null }])
    // no field of any step holds money (the times of the steps have digits of their own)
    expect(JSON.stringify(steps).match(/"costUsd":[^n]/g)).toBeNull()
    expect((await h.get(h.P.outsider, run.id)).status).toBe(404)
  })
  test('one that did not answer is named with the one that did; a report without models keeps what was told', async () => {
    const { key } = await h.newItem()
    const other = await runOf(key)
    const took: Told['models'] = [
      { role: 'builder', kind: 'strong', model: BIG, costUsd: 0 },
      { role: 'builder', kind: 'strong', model: MIDDLE, costUsd: 0.7, insteadOf: { model: BIG, why: 'no_answer' } },
    ]
    await tell(other, [did('build', took, 0.7, { state: 'running' })])
    await tell(other, [did('build', undefined, 0.8, { state: 'running' })])
    const build = ((await shown(other.id)).steps as CloudRunStep[]).find((s) => s.step === 'build')!
    expect([build.costUsd, build.models]).toEqual([0.8, took.map((m) => ({ ...m, insteadOf: m.insteadOf ?? null })) as CloudRunStep['models']])
  })
  test('another round takes what the words stand for now', async () => {
    const { key } = await h.newItem()
    const first = await runOf(key)
    await h.event(first, { state: 'finished', pr: h.pr(702), spentUsd: 1 })
    await tell(first, REPORT)
    await setWords({ ...WORDS, strong: at(MIDDLE) })
    try {
      expect((await h.change(h.P.dana, first.id, 'Shorter texts, please.')).status).toBe(202)
      await h.jobs(DISPATCH_JOB, first.id)
      expect([h.starts.at(-1)!.change?.round, given()]).toEqual([2, { ...MIX, builder: MIDDLE, checker: MIDDLE }])
    } finally {
      await setWords(WORDS)
    }
  })
  test('what a workspace cannot say is refused as a whole, and the steps stay', async () => {
    const { key } = await h.newItem()
    const other = await runOf(key)
    const bad = [{ role: 'boss', model: BIG, costUsd: 1 }] as unknown as Told['models']
    await expect(tell(other, [did('build', bad)])).rejects.toThrow()
    expect(((await shown(other.id)).steps as CloudRunStep[]).every((s) => s.models.length === 0)).toBe(true)
  })
})

describe('the kill switch', () => {
  test('off: no run names a model and none is asked which did what; back on, the word of the item counts again', async () => {
    const { key } = await h.newItem()
    await setItem(key, 'strong')
    h.flags['specs.model_words'] = false
    try {
      const run = await runOf(key)
      expect('models' in h.starts.at(-1)!).toBe(false)
      expect((await shown(run.id)).replacedModels).toEqual([])
    } finally {
      h.flags['specs.model_words'] = true
    }
    const { key: next } = await h.newItem()
    await setItem(next, 'strong')
    await runOf(next)
    expect(given()).toEqual(all(BIG))
  })
  test('the choice taken back: Recommended names no model again', async () => {
    await setWords(null)
    const { key } = await h.newItem()
    await runOf(key)
    expect(h.starts.at(-1)!.models).toEqual({})
    const [row] = await h.w.t.admin`select details from audit_events where action = 'ai_model_words.updated' and org_id = ${h.A} order by occurred_at desc limit 1`
    expect(row!.details).toMatchObject({ cleared: true })
  })
})
