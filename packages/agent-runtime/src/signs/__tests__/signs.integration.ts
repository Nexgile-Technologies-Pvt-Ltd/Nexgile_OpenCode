/** Whether an agent answers (LIB-1): what is asked, how often, what it may cost, and what is written down, with a database and a made-up model. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Agent, AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentAnswer, ModelAnswer, ModelClient, ModelRequest, Stop, StopQuestion } from '../../contracts/index.ts'
import { type AgentSign, listAgentSigns, listUntoldAgentDays, listUntoldDays } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { MOST_FOR_A_DAY, requestOf, SignsOfLife, type SignsDeps, whenAffordable, whenNext } from '../index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

let t: TestStore
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
})
afterAll(() => t?.drop())

const digest = 'd'.repeat(64)
const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/everything')
const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))] as const)))
if (!read.ok) throw new Error('The fixture cannot be read.')
const base = read.package.model
const agentOf = (id: string, change: Partial<Agent> = {}): Agent => ({ ...base.agents.helper!, id, title: `The ${id}`, description: `Does what a ${id} does.`, sign_of_life: { question: `What does a ${id} do?` }, ...change })
const packageOf = (agents: Agent[], name = 'refunds'): AgentPackage => ({ ...base, manifest: { ...base.manifest, name }, agents: Object.fromEntries(agents.map((agent) => [agent.id, agent])) })

type Said = { text?: string; cut?: true; fails?: Extract<ModelAnswer, { kind: 'failed' }>['code']; costUsd?: string | null } | 'waits' | 'breaks'
class MadeUpModel implements ModelClient {
  highest: string | null = '0.0001'
  says: (request: ModelRequest) => Said = () => ({ text: 'I look after refunds.' })
  readonly requests: ModelRequest[] = []
  async highestCost(): ReturnType<ModelClient['highestCost']> {
    return this.highest === null ? { kind: 'price_unknown', model: NAME } : { kind: 'cost', usd: this.highest }
  }
  async call(request: ModelRequest, signal?: AbortSignal): Promise<ModelAnswer> {
    this.requests.push(request)
    const said = this.says(request)
    if (said === 'breaks') throw new TypeError('a defect')
    if (said === 'waits') return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)))
    const { text = '', cut, fails, costUsd = '0.00005' } = said
    if (fails) return { kind: 'failed', code: fails, message: 'Made up.', retryAfterMs: null, model: NAME, usage: null, costUsd: said.costUsd === undefined ? '0' : costUsd, tries: [] }
    return { kind: 'answer', message: { role: 'assistant', text, toolCalls: [], vendor: null }, ended: cut ? 'length' : 'finished', model: NAME, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, tries: [] }
  }
}
const NAME = { connection: 'made-up', model: 'model-a', version: null }

let clock: ManualClock
let model: MadeUpModel
let packages: AgentPackage[]
let stops: (question: StopQuestion) => Partial<Stop> | null
let checks: (value: unknown) => Partial<ContentAnswer>
let checked: unknown[]
let logged: unknown[]
const signsWith = (change: Partial<SignsDeps> = {}) =>
  new SignsOfLife({
    store: t.store, clock, models: model, stops: { covering: async (question) => stops(question) as Stop | null },
    content: { check: async ({ value, ...about }) => (checked.push(about), { verdict: 'pass', value, found: [], marks: [], raisesApproval: false, gaps: [], ...checks(value) }) as never },
    releasesOf: async () => packages.map((pkg) => ({ digest, pkg })),
    log: { info: (event, details) => logged.push([event, details]), warn: (event, details) => logged.push([event, details]) }, ...change,
  })
let signs: SignsOfLife
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  model = new MadeUpModel()
  packages = [packageOf([agentOf('reader')])]
  stops = () => null
  checks = () => ({})
  checked = []
  logged = []
  signs = signsWith()
  await t.store.inArea('finance', async () => {})
  const { SQL } = await import('bun')
  const sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`delete from studio_agents`
  await sql`delete from studio_agent_days`
  await sql`delete from studio_days`
  await sql.close()
})

const rows = () => t.store.inArea('finance', listAgentSigns)
const row = async (agent = 'reader'): Promise<AgentSign> => (await rows()).find((one) => one.agent === agent)!
const jump = (ms: number) => clock.advance(ms)
const time = (sign: Date | null) => sign?.toISOString().slice(5, 16)

describe('what is asked', () => {
  test('the question goes to the model of the agent with its title and description, without a tool, without thinking, and with few words to say', async () => {
    expect(await signs.round('finance')).toEqual({ asked: 1 })
    expect(model.requests).toEqual([{
      areaId: 'finance', releaseDigest: digest, role: 'main', thinks: false, maxOutputTokens: 32, tools: [], messages: [{ role: 'user', text: 'What does a reader do?' }], textsOf: [],
      instructions: 'You are "The reader".\nDoes what a reader does.\nThis is a check whether you can answer. Nobody waits for it and nothing comes of it. Answer the question in one short sentence.',
    }])
    expect(await row()).toEqual({ package: 'refunds', agent: 'reader', lastUsedAt: null, askedAt: clock.now(), answers: true, since: clock.now(), tookMs: expect.any(Number), problem: null, nextAt: new Date(clock.now().getTime() + HOUR) })
    // an agent that everybody can call and that may do everything: nothing of that is in the request
    expect(JSON.stringify(model.requests)).not.toMatch(/action:|Help\.|role:/)
  })
  test('an agent without a question is never asked, and an area without one is not even looked at', async () => {
    packages = [packageOf([agentOf('reader', { sign_of_life: undefined })])]
    expect(await signs.round('finance')).toEqual({ asked: 0 })
    expect([model.requests, await rows()]).toEqual([[], []])
  })
  test('the same agent in two packages is two agents, and one of another area is a third', async () => {
    packages = [packageOf([agentOf('reader')]), packageOf([agentOf('reader')], 'returns')]
    expect([await signs.round('finance'), await signs.round('sales')]).toEqual([{ asked: 2 }, { asked: 2 }])
    expect((await rows()).map(({ package: name }) => name)).toEqual(['refunds', 'returns'])
  })
  test('the content checks of the area see it first, once for a release, and what they change or hold back is not sent', async () => {
    checks = () => ({ value: { instructions: 'Hidden.', question: 'What about [email 1]?' } })
    await signs.round('finance')
    await jump(HOUR)
    await signs.round('finance')
    expect(checked).toEqual([{ areaId: 'finance', caseId: 'sign-of-life:refunds:reader', release: expect.any(String), place: 'to_model', notForHarm: ['instructions'] }])
    expect(model.requests.map(({ instructions, messages }) => [instructions, messages])).toEqual(Array(2).fill(['Hidden.', [{ role: 'user', text: 'What about [email 1]?' }]]))
    for (const verdict of ['ask', 'refuse'] as const) {
      checks = () => ({ verdict })
      packages = [packageOf([agentOf(verdict)])]
      expect(await signs.round('finance')).toEqual({ asked: 0 })
      expect(await row(verdict)).toMatchObject({ askedAt: null, answers: null, problem: 'content_held' })
    }
    expect(model.requests).toHaveLength(2)
    expect(logged).toEqual(['ask', 'refuse'].map((agent) => ['agent_not_asked', { area: 'finance', package: 'refunds', agent, code: 'content_held' }]))
  })
  test('an agent that a person has stopped is not asked and is no agent that does not answer; the others are', async () => {
    packages = [packageOf([agentOf('reader'), agentOf('writer')])]
    await signs.round('finance')
    stops = ({ agentId }) => (agentId === 'reader' ? { stopId: 's' } : null)
    await jump(HOUR)
    expect(await signs.round('finance')).toEqual({ asked: 1 })
    expect([(await row()).answers, time((await row()).askedAt)]).toEqual([true, '01-04T08:00'])
    // the next look after the stop is over asks it at once
    stops = () => null
    await jump(MINUTE)
    expect(await signs.round('finance')).toEqual({ asked: 1 })
    expect(time((await row()).askedAt)).toBe('01-04T09:01')
  })
  test('when nobody can say what is stopped, nothing is asked, and the other agents of the area still are', async () => {
    packages = [packageOf([agentOf('reader'), agentOf('writer')])]
    stops = ({ agentId }) => {
      if (agentId === 'reader') throw new Error('no database')
      return null
    }
    expect(await signs.round('finance').catch((error: Error) => error.message)).toBe('no database')
    expect(model.requests.map(({ messages }) => (messages[0] as { text: string }).text)).toEqual(['What does a writer do?'])
  })
})

describe('what comes of it', () => {
  test('since when it answers stays with each answer, and changes when it stops and when it is back; that is said once each', async () => {
    const seen: unknown[] = []
    const look = async (ms: number) => {
      await jump(ms)
      await signs.round('finance')
      const { answers, since, problem, askedAt } = await row()
      seen.push([time(askedAt), answers, time(since), problem])
    }
    await look(0)
    await look(HOUR)
    model.says = () => ({ fails: 'not_allowed' })
    await look(HOUR)
    // it is asked again sooner now, so that it is seen when it is back
    await look(14 * MINUTE)
    await look(MINUTE)
    model.says = () => ({ text: 'Refunds.' })
    await look(15 * MINUTE)
    expect(seen).toEqual([
      ['01-04T08:00', true, '01-04T08:00', null],
      ['01-04T09:00', true, '01-04T08:00', null],
      ['01-04T10:00', false, '01-04T10:00', 'not_allowed'],
      ['01-04T10:00', false, '01-04T10:00', 'not_allowed'],
      ['01-04T10:15', false, '01-04T10:00', 'not_allowed'],
      ['01-04T10:30', true, '01-04T10:30', null],
    ])
    const about = { area: 'finance', package: 'refunds', agent: 'reader' }
    expect(logged).toEqual([['agent_does_not_answer', { ...about, code: 'not_allowed' }], ['agent_answers_again', about]])
  })
  test('an answer that is cut off is one, and one without a word is none', async () => {
    const cases: [Said, boolean, string | null][] = [[{ text: 'I look aft', cut: true }, true, null], [{ text: '', cut: true }, true, null], [{ text: ' \n' }, false, 'broken_answer'], [{ fails: 'model_gone' }, false, 'model_gone'], [{ fails: 'not_set_up' }, false, 'not_set_up']]
    for (const [index, [said, answers, problem]] of cases.entries()) {
      model.says = () => said
      packages = [packageOf([agentOf(`agent-${index}`)])]
      await signs.round('finance')
      expect(await row(`agent-${index}`)).toMatchObject({ answers, problem })
    }
  })
  test('a model that says nothing for a minute does not answer, and holds up no other agent', async () => {
    signs = signsWith({ answerWithinMs: 30 })
    packages = [packageOf(['slow', 'a', 'b', 'c', 'd', 'e'].map((id) => agentOf(id)))]
    model.says = ({ messages }) => (JSON.stringify(messages).includes('slow') ? 'waits' : { text: 'Yes.' })
    expect(await signs.round('finance')).toEqual({ asked: 6 })
    expect((await rows()).map(({ agent, answers, problem }) => [agent, answers, problem])).toEqual([['a', true, null], ['b', true, null], ['c', true, null], ['d', true, null], ['e', true, null], ['slow', false, 'too_late']])
  })
  test('a model that a person has stopped is no news either', async () => {
    await signs.round('finance')
    model.says = () => ({ fails: 'stopped' })
    await jump(HOUR)
    expect(await signs.round('finance')).toEqual({ asked: 0 })
    expect(await row()).toMatchObject({ answers: true, problem: null })
    model.says = () => ({ text: 'Yes.' })
    await jump(15 * MINUTE)
    expect(await signs.round('finance')).toEqual({ asked: 1 })
  })
  test('an agent whose model has no price cannot work, because it cannot hold its budget: it does not answer, and nothing is sent', async () => {
    model.highest = null
    expect(await signs.round('finance')).toEqual({ asked: 1 })
    expect(await signs.round('finance')).toEqual({ asked: 0 })
    expect(model.requests).toEqual([])
    expect(await row()).toMatchObject({ answers: false, problem: 'price_unknown', tookMs: 0 })
  })
  test('nothing of the question and the answer is written down or said', async () => {
    model.says = () => ({ text: 'The secret answer.' })
    await signs.round('finance')
    expect(JSON.stringify([await rows(), logged, await t.store.asAdministrator((tx) => listUntoldAgentDays(tx, 10))])).not.toMatch(/secret|What does/)
  })
})

describe('what it costs', () => {
  test('it stands in the numbers of the agent and of its package, and is no run', async () => {
    model.says = () => ({ text: 'Yes.', costUsd: '0.0000512' })
    await signs.round('finance')
    await jump(HOUR)
    await signs.round('finance')
    const [agent] = await t.store.asAdministrator((tx) => listUntoldAgentDays(tx, 10))
    const [day] = await t.store.asAdministrator((tx) => listUntoldDays(tx, 10))
    expect(agent).toMatchObject({ area: 'finance', day: '2027-01-04', package: 'refunds', agent: 'reader', runs: 0, failed: 0, costUsd: '0.000102' })
    expect(day).toMatchObject({ package: 'refunds', started: 0, done: 0, failed: 0, costUsd: '0.000102' })
  })
  test('a question that can cost more than a cent is never sent, also not the first one', async () => {
    model.highest = '0.010000001'
    for (let hour = 0; hour < 30; hour++) {
      expect(await signs.round('finance')).toEqual({ asked: 0 })
      await jump(HOUR)
    }
    expect([model.requests, await row()]).toMatchObject([[], { answers: null, problem: 'too_dear' }])
    expect(logged).toHaveLength(1)
    // a cheaper model comes in its place
    model.highest = '0.01'
    expect(await signs.round('finance')).toEqual({ asked: 1 })
    expect(await row()).toMatchObject({ answers: true, problem: null })
  })
  test('whatever the prices are and however often it fails, no 24 hours cost more than a cent, and a cheap model is asked each hour', async () => {
    const random = (seed => () => ((seed = (seed * 48271) % 2147483647) / 2147483647))(4711)
    const perDay: number[] = []
    for (const highest of [0.00004, 0.0004, 0.002, 0.005, 0.0088, 0.01]) {
      const agent = `agent-${highest * 1e5}`
      packages = [packageOf([agentOf(agent)])]
      const paid: Array<[number, number]> = []
      model.highest = highest.toFixed(9)
      model.says = () => {
        // sometimes nobody says what it cost: then it has cost the most
        const cost = random() < 0.1 ? highest : highest * random() * 0.6
        paid.push([clock.now().getTime(), cost])
        return random() < 0.2 ? { fails: 'server_error', costUsd: cost === highest ? null : cost.toFixed(9) } : { text: 'Yes.', costUsd: cost === highest ? null : cost.toFixed(9) }
      }
      const end = clock.now().getTime() + 6 * DAY
      while (clock.now().getTime() < end) {
        await signs.round('finance')
        const { nextAt } = await row(agent)
        await clock.jump(new Date(Math.max(nextAt!.getTime(), clock.now().getTime() + MINUTE)))
      }
      for (const [from] of paid) expect(paid.filter(([at]) => at >= from && at < from + DAY).reduce((sum, [, cost]) => sum + cost, 0)).toBeLessThanOrEqual(0.010000001)
      perDay.push(Math.round(paid.length / 6))
    }
    expect(perDay[0]).toBeGreaterThanOrEqual(24)
    // a dear one is still asked, and not only once
    expect(perDay.every((times) => times >= 1)).toBe(true)
  }, 60_000)
  test('two programs ask once, and a program that is killed in the middle has paid the most that it could', async () => {
    const [one, two] = [signsWith(), signsWith()]
    expect((await Promise.all([one.round('finance'), two.round('finance')])).map(({ asked }) => asked).sort()).toEqual([0, 1])
    await jump(HOUR)
    model.highest = '0.006'
    model.says = () => 'waits'
    const leaving = new AbortController()
    const round = signs.round('finance', leaving.signal)
    while (model.requests.length < 2) await Bun.sleep(5)
    leaving.abort(new Error('the program ends'))
    await round
    // nothing was heard, so nothing is said about the agent
    expect(await row()).toMatchObject({ answers: true, problem: null })
    model.says = () => ({ text: 'Yes.', costUsd: '0.0001' })
    const asked: string[] = []
    for (let hour = 0; hour < 25; hour++) {
      await jump(HOUR)
      if ((await signs.round('finance')).asked > 0) asked.push(time(clock.now())!)
    }
    // the money of the lost question is free again a day after it
    expect(asked).toEqual(['01-05T09:00', '01-05T10:00'])
  })
  test('a defect in between is told, and the question is not asked again and again', async () => {
    model.says = () => 'breaks'
    expect(await signs.round('finance').catch((error: Error) => error.message)).toBe('a defect')
    await jump(MINUTE)
    expect(await signs.round('finance')).toEqual({ asked: 0 })
    expect(model.requests).toHaveLength(1)
  })
})

test('when the next question comes', () => {
  const now = new Date('2027-01-04T08:00:00Z')
  const at = now.getTime()
  const M = MOST_FOR_A_DAY
  expect(whenAffordable([], M, now)).toBeNull()
  expect(whenAffordable([[at - HOUR, 1]], M, now)).toEqual(new Date(at - HOUR + DAY))
  expect(whenAffordable([[at - HOUR, M / 2], [at - 2 * HOUR, M / 2]], M / 2, now)).toEqual(new Date(at - 2 * HOUR + DAY))
  expect(whenAffordable([[at - HOUR, M / 2]], M / 2, now)).toBeNull()
  const next = (did: number, most: number) => (whenNext(did, most, now, HOUR).getTime() - at) / HOUR
  expect([next(0, 1), next(M / 100, M / 2), next(M / 10, M / 5), next(M / 2, M / 2), next(M, M)]).toEqual([1, 1, 3, 24, 24])
  expect(requestOf('finance', digest, agentOf('x', { description: undefined })).instructions).not.toContain('undefined')
  // it is asked as in a run: with its own values, and never a model that it may not use
  expect(requestOf('finance', digest, agentOf('x', { model_labels: ['eu'], temperature: '0.2', top_p: '0.90' }))).toMatchObject({ labels: ['eu'], temperature: 0.2, topP: 0.9 })
  for (const name of ['labels', 'temperature', 'topP']) expect(requestOf('finance', digest, agentOf('x'))).not.toHaveProperty(name)
})
