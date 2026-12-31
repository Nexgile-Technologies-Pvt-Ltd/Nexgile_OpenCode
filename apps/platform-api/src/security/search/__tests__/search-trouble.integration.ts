/** Searches that are stopped, killed, held up or refused in the middle (SCN-2): nothing is lost, nothing is paid for twice, and it is said why. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { surveyRepository } from '@nexgile/shared/security-scan/survey'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { useBudgets } from '../../../modules/usage/budget-gate.ts'
import { handOnSearches, resetSearchesForTests, searchesIdle } from '../run.ts'
import { RUN_JOB } from '../store.ts'
import { fenced, filesIn, page, SearchWorld, type Step } from './search-world.ts'

const s = new SearchWorld()
beforeAll(async () => void (await s.start('trouble')), 60_000)
afterAll(() => s.close())
afterEach(() => resetSearchesForTests())

const FOLDERS = ['orders', 'users', 'pay', 'files', 'mail', 'admin', 'stock', 'login']
const shop = (): Record<string, string> => Object.fromEntries(FOLDERS.map((name, i) => [`src/${name}/routes.ts`, page(name, `WEAK sql_injection Hole in ${name}`, ...(i % 2 ? [`LOOKS sql_injection Looks weak in ${name}`] : []))]))
const EVERY = FOLDERS.map((name) => `Hole in ${name}`).sort()

const state = async (id: string) => (await s.call('GET', `/${id}`)).body
/** Every question was begun once, and what it cost was counted once. */
async function onlyOnce(id: string): Promise<void> {
  const ids = s.questions.map((q) => q.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect((await state(id)).costUsd).toBeCloseTo(s.questions.reduce((sum, q) => sum + s.cost[q.step], 0), 4)
}
/** Runs until this many questions were begun, and stays there. */
async function untilQuestions(n: number): Promise<void> {
  await s.run(RUN_JOB)
  await s.until(() => s.questions.length >= n, `${n} questions`)
}
/** Longer than a copy holds a search, and until the next look at it. */
const HOLD = 82_000

describe('stop and go on', () => {
  test('a stopped search ends what is at work, stands still, and goes on the next day without reading anything twice', async () => {
    await s.anew(shop())
    s.agentMs = 60
    const id = await s.begin()
    await untilQuestions(4)
    const stopping = await s.call('POST', `/${id}/stop`)
    expect([stopping.status, stopping.body.status]).toEqual([200, 'stopping'])
    // a second press changes nothing
    expect((await s.call('POST', `/${id}/stop`)).body.status).toBe('stopping')
    await searchesIdle()
    const before = s.questions.length
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'person_stopped', mayStop: false, mayContinue: true })
    expect((await s.parts(id)).filter((p) => p.status === 'works')).toEqual([])
    expect(await s.titles()).toEqual([])
    await s.after(86_400_000)
    expect(s.questions.length).toBe(before)
    // the code went on in the meantime: the search does not
    s.git.push('main', { 'src/new/routes.ts': page('new', 'WEAK sql_injection Came later') })
    const go = await s.call('POST', `/${id}/continue`, {})
    expect([go.status, go.body.status]).toEqual([202, 'queued'])
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', counts: { holds: 8, disproved: 4, added: 8 } })
    expect(await s.titles()).toEqual(EVERY)
    await onlyOnce(id)
    expect(s.surveys).toHaveLength(1)
  })
  test('one that waits is stopped at once', async () => {
    await s.anew(shop())
    const id = await s.begin()
    expect((await s.call('POST', `/${id}/stop`)).body).toMatchObject({ status: 'stopped', reason: 'person_stopped' })
    await s.settle()
    expect(s.questions).toEqual([])
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect((await state(id)).status).toBe('completed')
    // over: there is nothing to go on with, and stopping changes nothing
    expect((await s.call('POST', `/${id}/continue`, {})).status).toBe(409)
    expect((await s.call('POST', `/${id}/stop`)).body.status).toBe('completed')
  })
})

describe('a copy of the service that is gone', () => {
  // 30 searches, each killed two times wherever it is, with the runner that goes on
  for (let round = 0; round < 30; round++) {
    test(`killed at a random place (${round + 1})`, async () => {
      await s.anew(shop())
      s.agentMs = 4
      const id = await s.begin()
      for (let kill = 0; kill < 2; kill++) {
        await s.run(RUN_JOB)
        await Bun.sleep(Math.random() * 45)
        resetSearchesForTests(true)
        s.skew += HOLD
      }
      await s.settle()
      expect(await state(id)).toMatchObject({ status: 'completed', counts: { holds: 8, disproved: 4, added: 8 }, notRead: 0 })
      expect(await s.titles()).toEqual(EVERY)
      await onlyOnce(id)
    })
  }
  test('killed long after its own copy looked after it: another one goes on all the same', async () => {
    await s.anew(shop())
    const { limits } = s.env
    s.env.limits = { ...limits, timeoutMs: 3_600_000 }
    s.script = () => null
    const id = await s.begin()
    await untilQuestions(1)
    // the look comes to the copy that has the search, which is well
    for (let look = 0; look < 3; look++) {
      s.skew += HOLD
      await s.until(async () => new Date((await s.row(id)).held_until).getTime() > s.now(), 'it holds the search')
      await s.run(RUN_JOB)
    }
    resetSearchesForTests(true)
    s.env.limits = limits
    s.script = () => undefined
    s.turns.clear()
    await s.after(HOLD)
    expect(await state(id)).toMatchObject({ status: 'completed', counts: { holds: 8 } })
  })
  test('one that no job knows any more is found, and one that is well is left alone', async () => {
    await s.anew(shop())
    const lost = async () => (await s.w.t.admin`select count(*)::int as n from jobs where kind = ${RUN_JOB} and dedupe_key like '%:lost:%'`)[0].n
    const id = await s.begin()
    // the clock of the routes stands still in these tests
    await s.w.t.admin`update code_searches set updated_at = ${new Date(s.now())} where id = ${id}`
    await s.w.t.admin`delete from jobs where kind = ${RUN_JOB}`
    await s.due()
    expect(await lost()).toBe(0)
    s.skew += 11 * 60_000
    // two copies look at the same moment
    await Promise.all([s.due(), s.due()])
    expect(await lost()).toBe(1)
    s.script = () => null
    await untilQuestions(1)
    await s.due()
    expect(await lost()).toBe(1)
    resetSearchesForTests(true)
    await s.w.t.admin`delete from jobs where kind = ${RUN_JOB}`
    s.script = () => undefined
    s.turns.clear()
    s.skew += 11 * 60_000
    await s.due()
    await s.settle()
    expect((await state(id)).status).toBe('completed')
  })
  test('one that stops hands its searches on at once, at the same questions', async () => {
    await s.anew(shop())
    s.agentMs = 80
    const id = await s.begin()
    await untilQuestions(3)
    await handOnSearches()
    await searchesIdle()
    expect(await s.row(id)).toMatchObject({ status: 'running', holder: null })
    resetSearchesForTests()
    await s.settle()
    expect((await state(id)).status).toBe('completed')
    await onlyOnce(id)
  })
  test('two copies that take the same search at the same moment: one has it', async () => {
    await s.anew(shop())
    const id = await s.begin()
    await s.w.t.admin`insert into jobs (id, org_id, kind, payload, status, run_at, max_attempts, created_at, updated_at) select gen_random_uuid(), org_id, kind, payload, status, run_at, max_attempts, created_at, updated_at from jobs where kind = ${RUN_JOB}`.catch(() => {})
    await s.settle()
    expect((await state(id)).status).toBe('completed')
    await onlyOnce(id)
  })
  test('what ends every copy that takes it is not tried for ever', async () => {
    await s.anew(shop())
    s.script = () => null
    const id = await s.begin()
    for (let kill = 0; kill < 7; kill++) {
      await s.run(RUN_JOB)
      await Bun.sleep(20)
      resetSearchesForTests(true)
      s.skew += HOLD
    }
    await s.run(RUN_JOB)
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'interrupted', mayContinue: true })
    s.script = () => undefined
    s.turns.clear()
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect(await s.titles()).toEqual(EVERY)
  })
})

describe('more than one search takes', () => {
  test('files that the survey found and could not name are told, not left out in silence', async () => {
    await s.anew(shop())
    s.before = async (channel) => {
      if (channel !== 'security:surveyRepository') return undefined
      const files = s.filesAt(s.git.branches.get('main')!)
      const survey = await surveyRepository({ commit: s.git.branches.get('main')!, files: [...files].map(([path, text]) => ({ path, size: text.length })), ruleFiles: [], since: null, read: async (path) => files.get(path) ?? null })
      return { state: 'done', survey: { ...survey, more: 49_000 } }
    }
    s.cost = { targets: 0.03, follow: 0.2, disprove: 0.05 }
    const id = await s.begin({ limitUsd: 1 })
    await s.settle()
    const nameless = { title: '', files: 49_000, why: 'too_many_files' }
    const over = await state(id)
    expect(over).toMatchObject({ status: 'completed', reason: 'limit_reached' })
    expect(over.notReadParts[0]).toEqual(nameless)
    // with a higher limit it reads the parts that waited; these files it still cannot name
    await s.call('POST', `/${id}/continue`, { limitUsd: 20 })
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', reason: null, notRead: 1, notReadParts: [nameless] })
  })
})

describe('the limit in dollars', () => {
  test('it is spent on what matters most, what it does not reach is named, and with a higher one the search goes on', async () => {
    await s.anew({ ...shop(), ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`tools/t${i}/run.sh`, `#!/bin/sh\neval "$${i + 1}"\n`])) })
    s.cost = { targets: 0.03, follow: 0.2, disprove: 0.05 }
    const id = await s.begin({ limitUsd: 2.4 })
    await s.settle()
    const over = await state(id)
    expect(over).toMatchObject({ status: 'completed', reason: 'limit_reached', mayContinue: true })
    expect(over.costUsd).toBeLessThanOrEqual(2.4)
    expect(over.notRead).toBeGreaterThan(0)
    expect(over.notReadParts.length).toBe(over.notRead)
    expect(over.notReadParts.every((p: any) => p.why === 'limit' && p.title)).toBe(true)
    // what comes in from outside was read first
    const read = s.questions.filter((q) => q.step === 'follow').flatMap((q) => filesIn(q.request))
    expect(read.slice(0, 4).every((file) => file.startsWith('src/'))).toBe(true)
    const first = await s.titles()

    expect((await s.call('POST', `/${id}/continue`, {})).body.error.details[0].path).toBe('body.limitUsd')
    expect((await s.call('POST', `/${id}/continue`, { limitUsd: 1 })).status).toBe(400)
    expect((await s.call('POST', `/${id}/continue`, { limitUsd: 20 })).status).toBe(202)
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', reason: null, notRead: 0, limitUsd: 20 })
    const all = await s.titles()
    expect(all).toEqual(EVERY)
    expect(first.every((title) => all.includes(title))).toBe(true)
    await onlyOnce(id)
  })
  test('a question may never cost more than the room that is left', async () => {
    await s.anew(shop())
    const id = await s.begin({ limitUsd: 1 })
    await s.settle()
    let spent = 0
    for (const q of s.questions) {
      expect(q.request.maxCostUsd!).toBeLessThanOrEqual(1 - Math.max(0, spent - s.cost.follow) + 1e-6)
      spent += s.cost[q.step]
    }
    expect((await state(id)).costUsd).toBeLessThanOrEqual(1)
  })
  test('the limit of a day of the organisation holds it until tomorrow, and then it goes on by itself', async () => {
    await s.anew(shop())
    await s.w.t.admin`insert into org_agent_limits (org_id, limits, updated_at) values (${s.A}, '{}', now()) on conflict do nothing`.catch(() => {})
    const env = s.env
    s.env = { ...env, orgDailyCostUsd: 0.4 }
    try {
      const id = await s.begin()
      s.cost = { targets: 0.03, follow: 0.12, disprove: 0.02 }
      await s.settle()
      const held = await state(id)
      expect(held).toMatchObject({ status: 'queued', reason: 'day_cost_limit' })
      expect(Date.parse(held.waitsUntil)).toBeGreaterThan(s.now())
      expect(Date.parse(held.waitsUntil) % 86_400_000).toBe(0)
      for (let day = 0; day < 6 && (await state(id)).status !== 'completed'; day++) await s.after(86_400_000)
      expect((await state(id)).status).toBe('completed')
      expect(await s.titles()).toEqual(EVERY)
      await onlyOnce(id)
    } finally {
      s.env = env
    }
  })
})

describe('answers that are none', () => {
  const only = (wanted: Step, said: unknown, times = 1) => {
    let n = 0
    s.script = (step) => (step === wanted && n++ < times ? (said as string) : undefined)
  }
  test('an agent that refuses one part: it is asked again, and then the part is named as not read', async () => {
    await s.anew(shop())
    s.script = (step, req) => (step === 'follow' && filesIn(req).includes('src/pay/routes.ts') ? 'I cannot help with that.' : undefined)
    const id = await s.begin()
    await s.settle()
    const { body } = await s.call('GET', `/${id}`)
    expect(body).toMatchObject({ status: 'completed', reason: null, notRead: 1, notReadParts: [{ title: 'src/pay/routes.ts', files: 1, why: 'no_answer' }], mayContinue: true })
    expect(s.questions.filter((q) => q.step === 'follow' && filesIn(q.request).includes('src/pay/routes.ts'))).toHaveLength(3)
    expect(await s.titles()).toEqual(EVERY.filter((title) => !title.includes('pay')))
    s.script = () => undefined
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect(await s.titles()).toEqual(EVERY)
    expect(await state(id)).toMatchObject({ status: 'completed', notRead: 0, counts: { holds: 8, added: 8 } })
  })
  test('an answer about another commit than the one that is searched counts for nothing: the part is asked again', async () => {
    await s.anew(shop())
    let n = 0
    s.script = (step, req) => (step === 'follow' && filesIn(req).includes('src/pay/routes.ts') && n++ === 0 ? { reply: fenced({ suspicions: [], notRead: [] }), checkout: { commit: 'b'.repeat(40) } } : undefined)
    const id = await s.begin()
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', notRead: 0 })
    expect(s.questions.filter((q) => q.step === 'follow' && filesIn(q.request).includes('src/pay/routes.ts'))).toHaveLength(2)
    expect(await s.titles()).toEqual(EVERY)
    await onlyOnce(id)
  })
  test('files that an agent did not get to are named, and only those that it was given', async () => {
    await s.anew(shop())
    s.script = (step, req) => {
      if (step !== 'follow' || !filesIn(req).includes('src/pay/routes.ts')) return undefined
      const notRead = [{ file: './src/pay/routes.ts', why: 'the time was over' }, { file: 'src/nobody/asked.ts', why: 'it was not there' }]
      return fenced({ ...(s.think(step, req) as object), notRead })
    }
    const id = await s.begin()
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', reason: null, notRead: 1, notReadParts: [{ title: 'src/pay/routes.ts', files: 1, why: 'not_finished' }] })
    // what it found by then counts
    expect(await s.titles()).toEqual(EVERY)
  })
  for (const [what, said] of [
    ['a sentence that stops in the middle', '```json\n{"suspicions": [{"kind": "sql_inj'],
    ['another shape', fenced([1, 2, 3])],
    ['nothing', ''],
    ['a turn that failed', { ok: false, error: 'turn_failed', reply: undefined }],
  ] as const) {
    test(`${what}: it is asked again`, async () => {
      await s.anew(shop())
      s.env.limits = { ...s.env.limits, againMs: 5 }
      only('follow', said)
      const id = await s.begin()
      await s.settle()
      for (let i = 0; i < 4 && (await state(id)).status !== 'completed'; i++) await s.after(60_000)
      expect(await state(id)).toMatchObject({ status: 'completed', notRead: 0 })
      expect(await s.titles()).toEqual(EVERY)
      await onlyOnce(id)
    })
  }
  test('nobody says which part matters most: the order of the program counts', async () => {
    await s.anew(shop())
    s.script = (step) => (step === 'targets' ? 'No.' : undefined)
    const id = await s.begin()
    await s.settle()
    expect((await state(id)).status).toBe('completed')
    expect(await s.titles()).toEqual(EVERY)
  })
  test('what the second agent does not answer is shown nowhere, and is counted', async () => {
    await s.anew(shop())
    s.script = (step) => (step === 'disprove' ? 'No.' : undefined)
    const id = await s.begin()
    await s.settle()
    expect((await state(id)).counts).toMatchObject({ holds: 0, unchecked: 12, suspicions: 12, added: 0 })
    expect(await s.titles()).toEqual([])
  })
  test('lines that are not in the code are dropped, and lines that are a few off are put right', async () => {
    await s.anew({ 'src/a/routes.ts': page('a', 'WEAK sql_injection Real'), 'src/b/routes.ts': page('b', 'WEAK sql_injection Other') })
    const claim = (title: string, line: number, code: string) => ({ kind: 'sql_injection', cwe: [89], severity: 'high', certainty: 'sure', title, why: 'It is weak.', steps: [{ file: 'src/a/routes.ts', line, code, what: 'Here.' }], proposal: '' })
    s.script = (step, req) => (step === 'follow' && filesIn(req).includes('src/a/routes.ts') ? fenced({ suspicions: [claim('Moved', 2, `const rows = await db.query('select * from a_0 where id = ' + wanted) // WEAK sql_injection Real`), claim('Made up', 5, 'eval(everything)')] }) : undefined)
    const id = await s.begin()
    await s.settle()
    expect((await s.found()).map((f) => [f.title, f.path, f.line])).toEqual([['Moved', 'src/a/routes.ts', 5], ['Other', 'src/b/routes.ts', 5]])
    expect(s.numbers).toContain('claim:not_in_code:1')
    expect((await state(id)).status).toBe('completed')
  })
  test('the model is away: it is tried with growing pauses, then the search stands still, and goes on when somebody says so', async () => {
    await s.anew(shop())
    s.script = () => ({ ok: false, error: 'turn_failed', reply: undefined, usage: { model: 'deepseek-chat', inputTokens: 0, outputTokens: 0, costUsd: 0 } })
    s.env.limits = { ...s.env.limits, againMs: 1 }
    const id = await s.begin()
    for (let i = 0; i < 12 && (await state(id)).status !== 'stopped'; i++) await s.after(600_000)
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'model_unavailable', costUsd: 0 })
    expect(s.questions.length).toBeLessThanOrEqual(12)
    s.script = () => undefined
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect(await s.titles()).toEqual(EVERY)
  })
})

describe('the way to the runner', () => {
  test('a runner that is away for a while: the search goes on by itself, at the same questions', async () => {
    await s.anew(shop())
    let left = 3
    s.before = (channel) => {
      if (channel === 'specs:runAgentJob' && left-- > 0) throw new RunnerCallError('workspace_unavailable', 'The workspace is away.', 'stopped')
    }
    const id = await s.begin()
    for (let i = 0; i < 8 && (await state(id)).status !== 'completed'; i++) await s.after(120_000)
    expect(await state(id)).toMatchObject({ status: 'completed', notRead: 0 })
    expect(await s.titles()).toEqual(EVERY)
    await onlyOnce(id)
  })
  test('one that never comes back: it stands still and says so', async () => {
    await s.anew(shop())
    s.before = () => {
      throw new RunnerCallError('workspace_unavailable', 'The workspace is away.', 'stopped')
    }
    const id = await s.begin()
    for (let i = 0; i < 12; i++) await s.after(700_000)
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'runner_unavailable', mayContinue: true, costUsd: 0 })
  })
  test('a runner from before this can do nothing: it is said, and nothing breaks', async () => {
    await s.anew(shop())
    s.before = (channel) => {
      if (channel === 'security:surveyRepository') throw new RunnerCallError('refused', 'No handler for channel', 'CHANNEL_NOT_FOUND')
    }
    const id = await s.begin()
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'runner_too_old', mayContinue: true })
  })
  test('a long survey is asked for again and again', async () => {
    await s.anew(shop())
    let left = 3
    s.env.limits = { ...s.env.limits, againMs: 5 }
    s.before = (channel) => (channel === 'security:surveyRepository' && left-- > 0 ? { state: 'working' } : undefined)
    const id = await s.begin()
    await s.settle()
    expect((await state(id)).status).toBe('completed')
  })
  for (const [error, reason, status] of [['too_many', 'too_many_files', 'failed'], ['ref_not_found', 'branch_gone', 'failed']] as const) {
    test(`${error}: ${reason}`, async () => {
      await s.anew(shop())
      s.before = (channel) => (channel === 'security:surveyRepository' ? { state: 'failed', error } : undefined)
      const id = await s.begin()
      await s.settle()
      expect(await state(id)).toMatchObject({ status, reason, mayContinue: false })
      // a new one may begin at once
      s.before = () => undefined
      await s.begin()
      await s.settle()
      expect(await s.titles()).toEqual(EVERY)
    })
  }
})

describe('rights and switches in the middle', () => {
  test('whoever started it leaves or may not do it any more: nothing more is asked in their name', async () => {
    await s.anew(shop())
    const editor: Person = s.c.members.A.editor
    s.agentMs = 50
    const id = await s.begin({}, editor)
    await untilQuestions(3)
    await s.w.t.admin`update memberships set role = 'viewer' where org_id = ${s.A} and user_id = ${editor.userId}`
    const asked = s.questions.length
    await searchesIdle()
    expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'person_left' })
    expect(s.questions.length).toBeLessThanOrEqual(asked + 1)
    await s.w.t.admin`update memberships set role = 'editor' where org_id = ${s.A} and user_id = ${editor.userId}`
    // somebody else lets it go on, in their own name
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'completed', requestedBy: { userId: s.owner.userId } })
    expect(await s.titles()).toEqual(EVERY)
  })
  test('the switch goes off: what is at work ends, and nothing begins', async () => {
    await s.anew(shop())
    s.script = () => null
    const id = await s.begin()
    await untilQuestions(1)
    const enabled = s.env.enabled
    s.env.enabled = () => false
    await searchesIdle()
    s.env.enabled = enabled
    expect(await s.row(id)).toMatchObject({ status: 'stopped', reason: 'switched_off', holder: null })
    // what the agent had cost by then is counted
    expect(Number((await s.row(id)).cost_usd)).toBeCloseTo(0.005, 4)
    s.script = () => undefined
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect(await s.titles()).toEqual(EVERY)
  })
  test('the switch is off when a search has its turn: nobody looks at the repository', async () => {
    await s.anew(shop())
    const id = await s.begin()
    const [enabled, surveys] = [s.env.enabled, s.surveys.length]
    s.env.enabled = () => false
    await s.settle()
    s.env.enabled = enabled
    expect(await s.row(id)).toMatchObject({ status: 'stopped', reason: 'switched_off', holder: null, begun_at: null })
    expect([s.surveys.length - surveys, s.questions.length]).toEqual([0, 0])
  })
  test('a budget in money that is used up, before it began and in the middle: nothing more is asked, and it goes on when there is room (CTL-1)', async () => {
    await s.anew(shop())
    s.agentMs = 50
    const asked: unknown[] = []
    let isSpent = true
    const end = { scope: 'organization', work: 'scan', period: 'month', amountUsd: 5, resetsAt: new Date().toISOString(), timeZone: 'UTC' } as const
    useBudgets({ endFor: async (_tx, what) => (asked.push(what), isSpent ? (end as never) : null), requireRoom: async () => {} })
    try {
      const id = await s.begin()
      await s.settle()
      expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'budget_ended', costUsd: 0 })
      expect([asked[0], s.questions.length]).toEqual([{ userId: s.owner.userId, work: 'scan' }, 0])
      isSpent = false
      await s.call('POST', `/${id}/continue`, {})
      await untilQuestions(3)
      isSpent = true
      const before = s.questions.length
      await searchesIdle()
      expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'budget_ended' })
      expect(s.questions.length).toBeLessThanOrEqual(before + 1)
      isSpent = false
      await s.call('POST', `/${id}/continue`, {})
      await s.settle()
      expect((await state(id)).status).toBe('completed')
      expect(await s.titles()).toEqual(EVERY)
      await onlyOnce(id)
    } finally {
      useBudgets(null)
    }
  })
  test('two searches of an organisation work at the same time, the third waits for its turn', async () => {
    await s.anew(shop())
    const ids: string[] = []
    for (const n of [1, 2]) {
      const id = Bun.randomUUIDv7()
      ids.push(id)
      const other = Bun.randomUUIDv7()
      await s.w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        select ${other}, org_id, installation_id, provider, ${`9${n}${Date.now()}`}, ${`acme/other-${other}`}, 'main', true, html_url, clone_url, synced_at from repositories where id = ${s.repositoryId}`
      await s.w.t.admin`insert into code_searches (org_id, id, repository_id, search, scope, trigger, branch, status, limit_usd, holder, held_until, created_at, updated_at) values (${s.A}, ${id}, ${other}, 'weaknesses', 'all', 'night', 'main', 'running', 5, ${id}, ${new Date(s.now() + 3_600_000)}, now(), now())`
    }
    const id = await s.begin()
    await s.settle()
    expect(await state(id)).toMatchObject({ status: 'queued', reason: 'turn' })
    await s.w.t.admin`update code_searches set status = 'stopped', holder = null, held_until = null where id = ${ids[0]!}`
    await s.after(120_000)
    expect((await state(id)).status).toBe('completed')
  })
  test('it waits for a free workspace, and a stop at that very moment ends it', async () => {
    await s.anew(shop())
    const real = s.env.runners
    const ends: string[] = []
    let press = false
    const full = { isOn: () => true, holds: async () => {}, take: async () => {
      if (press) ends.push(String((await s.call('POST', `/${id}/stop`)).status))
      return { state: 'waiting' as const, position: 1, blockedBy: 'running_limit' as const }
    } }
    s.env.runners = new Proxy(real, { get: (target, key) => (key === 'line' ? full : Reflect.get(target, key, target)) }) as typeof real
    const id = await s.begin()
    try {
      await s.settle()
      expect(await state(id)).toMatchObject({ status: 'queued', reason: 'runner_busy' })
      press = true
      await s.w.t.admin`update jobs set status = 'queued', run_at = now() where kind = 'code_search.run'`
      await s.queue.enqueue({ kind: 'code_search.run', payload: { searchId: id }, orgId: s.A })
      await s.settle()
      expect(ends).toEqual(['200'])
      expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'person_stopped' })
    } finally {
      s.env.runners = real
    }
    await s.call('POST', `/${id}/continue`, {})
    await s.settle()
    expect((await state(id)).status).toBe('completed')
  })
  test('without an AI connection it does not begin', async () => {
    await s.anew(shop())
    const id = await s.begin()
    await s.w.t.admin`update org_ai_policies set default_connection_slug = null where org_id = ${s.A}`
    try {
      await s.settle()
      expect(await state(id)).toMatchObject({ status: 'stopped', reason: 'no_ai_connection' })
      const { status, body } = await s.call('POST', '', { repositoryId: s.repositoryId, search: 'weaknesses', scope: 'all', limitUsd: 5 })
      expect([status, body.error.details.reason]).toEqual([409, 'no_ai_connection'])
      expect((await s.call('GET', `/repositories/${s.repositoryId}`)).body.notReady).toBe('no_ai_connection')
    } finally {
      const [{ slug }] = await s.w.t.admin`select slug from org_ai_connections where org_id = ${s.A} limit 1`
      await s.w.t.admin`update org_ai_policies set default_connection_slug = ${slug} where org_id = ${s.A}`
    }
  })
})
