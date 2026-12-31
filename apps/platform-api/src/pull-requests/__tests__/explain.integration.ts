/** PRQ-4: the explanation of a pull request: who has it written, once, what is kept of it, a new commit, and everything that can go wrong on the way. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { startStackFakeLlm, type StackFakeLlm } from '../../../../../infra/dev/fake-llm.ts'
import type { PullRequestExplanation, PullRequestPageAnswer } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../test/helpers/api-tokens.ts'
import { firstTimes, whileDbAway } from '../../../test/helpers/db-away.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { GitHubError } from '../../modules/git/github/client.ts'
import { BUDGETS_FLAG } from '../../modules/usage/budgets.ts'
import { ModelRefused, type ModelAnswer, type WikiModels } from '../../wiki/model.ts'
import type { FileToRead } from '../../specs/repo-sync/request-to-read.ts'
import { pullRequestsEnv, type PullRequestsEnv } from '../env.ts'
import { explain } from '../explain/run.ts'
import { PullRequestReader } from '../read.ts'
import { added, pullRequestsWorld, type PullRequestsWorld } from './pull-requests-world.ts'

const FILES: FileToRead[] = [
  { path: 'src/orders.ts', previousPath: null, status: 'modified', additions: 1, deletions: 1, without: null, patch: '@@ -3,3 +3,3 @@ export function order() {\n one\n-  return Total\n+  return total\n two' },
  added('src/state.ts', "export type State = 'open' | 'paid'"),
  { path: 'bun.lock', previousPath: null, status: 'modified', additions: 900, deletions: 800, without: 'too_large', patch: null },
]
const ANSWER = {
  what: [{ text: 'An order has a state.', lines: ['src/state.ts:1'] }, { text: 'The total is written small.', lines: ['src/orders.ts:4', 'src/orders.ts:old 4'] }, { text: 'Nobody has this line.', lines: ['src/orders.ts:77'] }],
  order: [{ name: 'The state', why: 'Orders use it.', files: ['src/state.ts'] }, { name: 'Orders', why: '', files: ['src/orders.ts'] }],
  risks: [{ text: 'Old orders have none.', lines: ['src/state.ts:1'] }], untested: [],
}
const of = (text: string): ModelAnswer => ({ text, usd: 0.01, tokensIn: 1_000, tokensOut: 200, isCut: false })

let x: PullRequestsWorld
/** What the organisation's model does, and what it was asked. */
const model = { answer: (_n: number): ModelAnswer | Promise<ModelAnswer> => of(JSON.stringify(ANSWER)), isThere: true, leavesOut: (_path: string): boolean => false, asked: [] as Array<{ message: string; userId: string | null | undefined }> }
const models: WikiModels = {
  names: async () => ['made-up'],
  of: async (_orgId, _wanted, { userId } = {}) => model.isThere ? { name: 'made-up', mostUsd: () => 0.1, leavesOut: (path) => model.leavesOut(path), ask: async ({ message }) => (model.asked.push({ message, userId }), model.answer(model.asked.length)) } : null,
}
let api: PullRequestsWorld['api']
beforeAll(async () => {
  x = await pullRequestsWorld()
  api = x.makeApp({ models })
}, 120_000)
afterAll(() => x?.close(), 60_000)
beforeEach(() => {
  model.answer = () => of(JSON.stringify(ANSWER))
  model.isThere = true
  model.leavesOut = () => false
  model.asked = []
})

const opened = async (files = FILES, over = {}) => {
  const { id, host } = await x.repository()
  const { headSha } = host.open(over, files)
  return { id, host, head: headSha! }
}
const read = async (id: string, head: string, who: Person = x.P.viewer): Promise<PullRequestExplanation> => {
  const res = await api.call(who, 'GET', x.at(id, 1, `/explanation?head=${head}`))
  if (res.status !== 200) throw new Error(`${res.status} ${res.text}`)
  return res.body.explanation
}
const ask = (id: string, head: string, who: Person = x.P.editor, isAgain = false) => api.call(who, 'POST', x.at(id, 1, '/explanation'), { head, isAgain })
const rows = async (id: string) => (await x.w.t.admin<Array<{ head_sha: string; state: string; problem: string | null; tries: number; cost_usd: string; asked_by: string }>>`
  select e.head_sha, e.state, e.problem, e.tries, e.cost_usd, e.asked_by from pull_request_explanations e join pull_requests p on p.id = e.pull_request_id where p.repository_id = ${id} order by e.asked_at`).map((r) => ({ ...r }))
const audited = async (id: string) => (await x.w.t.admin<Array<{ details: object }>>`select details from audit_events where action = 'review.explanation_requested' and target_id = ${id} order by occurred_at, id`).map((r) => r.details)

describe('the first one who opens the page', () => {
  test('has it written once; everybody reads it, with only the sentences whose lines are there', async () => {
    const { id, head } = await opened()
    expect(await read(id, head)).toEqual({ state: 'none', problem: null, head: null, what: [], order: [], risks: [], untested: [], leftOut: 0, model: null, writtenAt: null })
    const first = await ask(id, head)
    expect([first.status, first.body.explanation.state]).toEqual([202, 'writing'])
    expect((await ask(id, head, x.P.owner)).body.explanation.state).toBe('writing')
    expect(await x.explains()).toBe(1)
    expect(await read(id, head)).toEqual({
      state: 'written', problem: null, head, leftOut: 0, model: 'made-up', writtenAt: new Date(x.w.clock.now).toISOString(), untested: [], order: [{ name: 'The state', why: 'Orders use it.', paths: ['src/state.ts'] }, { name: 'Orders', why: '', paths: ['src/orders.ts'] }],
      what: [
        { text: 'An order has a state.', places: [{ path: 'src/state.ts', side: 'new', from: 1, to: 1 }] },
        { text: 'The total is written small.', places: [{ path: 'src/orders.ts', side: 'new', from: 4, to: 4 }, { path: 'src/orders.ts', side: 'old', from: 4, to: 4 }] },
      ],
      risks: [{ text: 'Old orders have none.', places: [{ path: 'src/state.ts', side: 'new', from: 1, to: 1 }] }],
    })
    // the next one who opens the page has nothing written
    expect((await ask(id, head, x.P.admin)).body.explanation.state).toBe('written')
    expect(await x.explains()).toBe(0)
    expect(model.asked.map((a) => a.userId)).toEqual([x.P.editor.userId])
    expect(await audited(id)).toEqual([{ pr_number: 1, again: false }])
    expect(await rows(id)).toMatchObject([{ state: 'written', tries: 1, cost_usd: '0.010000', asked_by: x.P.editor.userId }])
    // no line of the code is in the database or in a log
    expect(JSON.stringify(await x.w.t.admin`select content from pull_request_explanations`)).not.toContain('return total')
    expect(x.logs().some((l) => l.includes('return total') || l.includes('An order has a state'))).toBe(false)
  })

  test('two at the same moment, at two copies of the service: one question, one line in the audit log', async () => {
    const { id, head } = await opened()
    const other = x.makeApp({ models })
    const body = { head }
    const answers = await Promise.all([api, other, api, other].map((app, i) => app.call([x.P.editor, x.P.admin, x.P.owner, x.P.editor][i]!, 'POST', x.at(id, 1, '/explanation'), body)))
    expect(answers.map((a) => a.status)).toEqual([202, 202, 202, 202])
    const env = x.env()
    const [{ id: explanation }] = (await x.w.t.admin`select e.id from pull_request_explanations e join pull_requests p on p.id = e.pull_request_id where p.repository_id = ${id}`) as [{ id: string }]
    await Promise.all([1, 2, 3].map(() => explain(env, new PullRequestReader(env), x.A, explanation, new AbortController().signal)))
    expect(await x.explains()).toBe(1)
    expect(model.asked).toHaveLength(1)
    expect(await audited(id)).toHaveLength(1)
  })
})

test('a file that a rule for messages names goes to no model; with nothing else in the change there is nothing to explain (CTL-13)', async () => {
  const one = await opened()
  model.leavesOut = (path) => path === 'src/state.ts'
  await ask(one.id, one.head)
  await x.explains()
  expect(model.asked[0]!.message).toContain('src/state.ts')
  expect(model.asked[0]!.message).not.toContain('export type State')
  const none = await opened()
  model.leavesOut = () => true
  await ask(none.id, none.head)
  await x.explains()
  expect(await read(none.id, none.head)).toMatchObject({ state: 'failed', problem: 'nothing' })
  expect(model.asked).toHaveLength(1)
})

describe('who may', () => {
  test('a Viewer and a token read it and have none written; another organisation gets 404', async () => {
    const { id, head } = await opened()
    const refused = await ask(id, head, x.P.viewer)
    expect([refused.status, refused.body.error.code]).toEqual([403, 'forbidden'])
    const token = await mintToken(x.w, x.A, x.P.editor, ['pull_requests:read'])
    const path = x.at(id, 1, '/explanation')
    expect((await callWith(api, token, 'GET', `${path}?head=${head}`)).status).toBe(200)
    expect((await callWith(api, token, 'POST', path, { head })).status).toBe(401)
    const less = await mintToken(x.w, x.A, x.P.editor, ['repos:read'])
    const lacks = await callWith(api, less, 'GET', `${path}?head=${head}`)
    expect([lacks.status, JSON.stringify(lacks.body)]).toEqual([403, expect.stringContaining('pull_requests:read')])
    for (const [method, body] of [['GET', undefined], ['POST', { head }]] as const) expect((await api.call(x.outsider, method, `${path}${method === 'GET' ? `?head=${head}` : ''}`, body)).status).toBe(404)
    expect([model.asked, await rows(id)]).toEqual([[], []])
    const may = async (who: Person) => ((await api.call(who, 'GET', x.at(id, 1))).body as PullRequestPageAnswer).may
    expect([await may(x.P.owner), await may(x.P.admin), await may(x.P.editor), await may(x.P.viewer)]).toEqual([{ explain: true }, { explain: true }, { explain: true }, { explain: false }])
  })

  test('wrong questions are refused with the field', async () => {
    const { id, head } = await opened()
    for (const [body, field] of [[{}, 'head'], [{ head: 'abc' }, 'head'], [{ head, more: 1 }, 'more'], [{ head, isAgain: 'yes' }, 'isAgain'], [[], '']] as const) {
      const res = await api.call(x.P.editor, 'POST', x.at(id, 1, '/explanation'), body)
      expect([body, res.status, res.text.includes(field)]).toEqual([body, 400, true])
    }
    const moved = await ask(id, 'b'.repeat(40))
    expect([moved.status, moved.body.error.details]).toEqual([409, { reason: 'head_moved', head }])
  })
})

describe('again, and after a new commit', () => {
  test('asked for again it is written anew, and the words of before stay until then', async () => {
    const { id, head } = await opened()
    await ask(id, head)
    await x.explains()
    model.answer = () => of(JSON.stringify({ what: [{ text: 'Other words.', lines: ['src/state.ts:1'] }] }))
    const again = (await ask(id, head, x.P.owner, true)).body.explanation
    expect([again.state, again.head, again.what.length]).toEqual(['writing', head, 2])
    // pressed twice
    await ask(id, head, x.P.owner, true)
    expect(await x.explains()).toBe(1)
    expect((await read(id, head)).what.map((s) => s.text)).toEqual(['Other words.'])
    expect(await audited(id)).toEqual([{ pr_number: 1, again: false }, { pr_number: 1, again: true }])
    // it cannot be written: the words stay, with the reason
    model.answer = () => {
      throw new ModelRefused('credentials', false, 0)
    }
    await ask(id, head, x.P.owner, true)
    await x.explains()
    expect(await read(id, head)).toMatchObject({ state: 'failed', problem: 'credentials', what: [{ text: 'Other words.' }] })
  })

  test('after a new commit: what its lines still show, at their new numbers, until somebody asks for a new one', async () => {
    const { id, host, head } = await opened()
    await ask(id, head)
    await x.explains()
    const next = host.push(1, [{ ...FILES[0]!, patch: '@@ -3,3 +3,5 @@ export function order() {\n one\n+  // now\n+  // small\n-  return Total\n+  return total\n two', additions: 3 }, added('src/state.ts', "export type State = 'open'")])
    x.w.clock.now += 60_000
    expect(await read(id, next)).toMatchObject({
      state: 'none', head, what: [{ text: 'The total is written small.', places: [{ path: 'src/orders.ts', side: 'new', from: 6, to: 6 }, { path: 'src/orders.ts', side: 'old', from: 4, to: 4 }] }], risks: [],
      order: [{ name: 'The state', paths: ['src/state.ts'] }, { name: 'Orders', paths: ['src/orders.ts'] }],
    })
    await ask(id, next)
    expect(await read(id, next)).toMatchObject({ state: 'writing', head })
    await x.explains()
    expect(await read(id, next)).toMatchObject({ state: 'written', head: next })
    expect((await rows(id)).map((r) => r.head_sha)).toEqual([next])
  })

  test('a commit that came before the model was asked: nothing is asked, and nothing is kept', async () => {
    const { id, host, head } = await opened()
    await ask(id, head)
    host.push(1, FILES)
    x.w.clock.now += 60_000
    await x.explains()
    expect([model.asked, await rows(id)]).toEqual([[], []])
  })
})

describe('when something fails', () => {
  const problemOf = async (over: { files?: FileToRead[]; env?: Partial<PullRequestsEnv> } = {}) => {
    const { id, head } = await opened(over.files)
    await ask(id, head)
    let jobs = 0
    for (let n = await x.explains(x.A, over.env); n > 0; n = await x.explains(x.A, over.env)) jobs += n
    const { state, problem } = await read(id, head)
    return { state, problem, jobs, asked: model.asked.length, id, head }
  }

  test('without a model the page is told so, and nothing is kept: with one it is written the next time', async () => {
    model.isThere = false
    const { id, head } = await opened()
    expect((await ask(id, head)).body.explanation).toMatchObject({ state: 'failed', problem: 'no_model', what: [] })
    expect([await rows(id), await x.explains(), await audited(id)]).toEqual([[], 0, []])
    expect((await read(id, head)).state).toBe('none')
    model.isThere = true
    expect((await ask(id, head)).body.explanation.state).toBe('writing')
    model.isThere = false
    await x.explains()
    expect(await read(id, head)).toMatchObject({ state: 'failed', problem: 'no_model' })
  })

  test('a provider that does not answer is asked three times, one that refuses once, a used-up budget once', async () => {
    model.answer = () => {
      throw new ModelRefused('busy', true, 0.002)
    }
    const busy = await problemOf()
    expect(busy).toMatchObject({ state: 'failed', problem: 'busy', jobs: 3, asked: 3 })
    expect((await rows(busy.id))[0]).toMatchObject({ tries: 3, cost_usd: '0.006000' })
    // "Try again"
    model.answer = () => of(JSON.stringify(ANSWER))
    await ask(busy.id, busy.head, x.P.editor, true)
    await x.explains()
    expect((await read(busy.id, busy.head)).state).toBe('written')
    for (const problem of ['balance', 'budget', 'model'] as const) {
      model.asked = []
      model.answer = () => {
        throw new ModelRefused(problem, false, 0)
      }
      expect(await problemOf()).toMatchObject({ state: 'failed', problem, jobs: 1, asked: 1 })
    }
  })

  test('an answer that cannot be used is asked for once more, not more often', async () => {
    model.answer = (n) => of(n === 1 ? 'I am sorry.' : JSON.stringify(ANSWER))
    expect(await problemOf()).toMatchObject({ state: 'written', jobs: 2, asked: 2 })
    model.asked = []
    model.answer = () => of('{"what":[{"text":"Nothing shows it.","lines":["none.ts:1"]}]}')
    expect(await problemOf()).toMatchObject({ state: 'failed', problem: 'answer', jobs: 2, asked: 2 })
  })

  test('nothing to read, a host that is away, a mistake of ours', async () => {
    expect(await problemOf({ files: [FILES[2]!] })).toMatchObject({ state: 'failed', problem: 'nothing', jobs: 1, asked: 0 })
    const { id, host, head } = await opened()
    await ask(id, head)
    host.before = (question) => {
      if (question.startsWith('files')) throw new GitHubError('GET', 502, 'Bad gateway')
    }
    await x.explains()
    expect(await rows(id)).toMatchObject([{ state: 'waiting', tries: 1 }])
    host.before = null
    x.w.clock.now += 60_000
    await x.explains()
    expect((await read(id, head)).state).toBe('written')
    model.answer = () => {
      throw new TypeError('ours')
    }
    const ours = await opened()
    await ask(ours.id, ours.head)
    await x.explains()
    await x.explains()
    await expect(x.explains()).rejects.toThrow('ours')
    expect(await read(ours.id, ours.head)).toMatchObject({ state: 'failed', problem: 'busy' })
  })

  test('the program that wrote it is gone: whoever looks has another one go on, once', async () => {
    const { id, head } = await opened()
    await ask(id, head)
    await x.w.t.admin`delete from jobs where kind = 'pull_requests.explain'`
    await x.w.t.admin`update pull_request_explanations set state = 'writing', tries = 1, held_until = ${new Date(x.w.clock.now + 60_000)} where head_sha = ${head}`
    expect((await read(id, head)).state).toBe('writing')
    expect(await x.explains()).toBe(0)
    x.w.clock.now += 61_000
    await Promise.all([read(id, head), read(id, head), read(id, head, x.P.owner)])
    expect(await x.explains()).toBe(1)
    expect((await read(id, head)).state).toBe('written')
    // a job that never came
    const lost = await opened()
    await ask(lost.id, lost.head)
    await x.w.t.admin`delete from jobs where kind = 'pull_requests.explain'`
    await read(lost.id, lost.head)
    expect(await x.explains()).toBe(0)
    x.w.clock.now += 200_000
    await read(lost.id, lost.head)
    expect(await x.explains()).toBe(1)
  })

  test('the database is away while the answer comes: what was paid for is kept', async () => {
    const { id, head } = await opened()
    await ask(id, head)
    const refused = await whileDbAway(x.w.t.db, firstTimes(2, 'pull_requests.explanation_save'), async () => {
      await x.explains()
    })
    expect([refused.length, (await read(id, head)).state, model.asked.length]).toEqual([2, 'written', 1])
  })
})

describe('switched off', () => {
  test('an organisation that uses no AI: the page says that nobody can have it written, the route refuses, a job asks nothing', async () => {
    const { id, head } = await opened()
    await ask(id, head)
    const off = x.makeApp({ models, isAiOn: () => false })
    expect((await off.call(x.P.owner, 'GET', x.at(id, 1))).body.may).toEqual({ explain: false })
    const refused = await off.call(x.P.owner, 'POST', x.at(id, 1, '/explanation'), { head, isAgain: true })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'cloud.ai' }])
    await x.explains(x.A, { isAiOn: () => false })
    expect([model.asked, await read(id, head)]).toMatchObject([[], { state: 'failed', problem: 'no_model' }])
    api = x.makeApp({ models })
  })

  test('the switch of the page takes the explanation with it', async () => {
    const { id, head } = await opened()
    await x.flag(false)
    for (const res of [await ask(id, head), await api.call(x.P.viewer, 'GET', x.at(id, 1, `/explanation?head=${head}`))]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    await x.flag(true)
  })
})

describe('the model of the organisation', () => {
  let fake: StackFakeLlm
  beforeAll(async () => {
    fake = await startStackFakeLlm({ port: 0 })
    await x.w.t.admin`
      insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4)
      values (${Bun.randomUUIDv7()}, ${x.A}, 'own', 'Our key', 'pi', 'deepseek', '["deepseek-v4-flash"]'::jsonb, 'deepseek-v4-flash', '{}'::jsonb, ${Buffer.from('x')}, 'abcd')`
    await x.w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values (${BUDGETS_FLAG}, '{"enabled":true,"percent":100}'::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
  })
  afterAll(() => fake?.close())

  test('is asked over HTTP with the changed lines, and counted as a review of the person who asked', async () => {
    const { deps } = x.w.app({ config: { directModelFakeUrl: fake.baseUrl }, deps: { flags: x.w.deps.flags } })
    const own = { models: pullRequestsEnv(deps).models }
    api = x.makeApp(own)
    const { id, head } = await opened(FILES, { title: 'Orders have a state' })
    await ask(id, head)
    await x.explains()
    const said = await read(id, head)
    expect(said).toMatchObject({ state: 'written', model: 'deepseek-v4-flash' })
    expect(said.what.map((s) => s.text)).toEqual(['The change is called "Orders have a state": `orders.ts` now says "return total".', '`state.ts` now defines `State`.'])
    expect(said.untested.map((s) => s.places[0]!.path)).toEqual(['src/orders.ts', 'src/state.ts'])
    const plain = (rows: ReadonlyArray<object>) => rows.map((r) => ({ ...r }))
    expect(plain(await x.w.t.admin`select distinct user_id, source from usage_events where org_id = ${x.A}`)).toEqual([{ user_id: x.P.editor.userId, source: 'pull_request_explanation' }])
    expect(plain(await x.w.t.admin`select user_id, work, microusd > 0 as costs from spend_entries where org_id = ${x.A}`)).toEqual([{ user_id: x.P.editor.userId, work: 'review', costs: true }])
    api = x.makeApp({ models })
  })
})
