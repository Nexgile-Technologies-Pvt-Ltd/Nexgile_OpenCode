/**
 * A talk with the agent (EVR-4, docs/cloud/talk-with-the-agent.md) over HTTP and against PostgreSQL. The model and the voice are a server of this test: the model
 * says what the test tells it to, the voice is the strict made-up one of the stack.
 *
 * Who may, the minutes of a day, what the model is told and what not, what it may propose, what is done after a yes, what it costs, and that nothing of it is kept.
 * Run by `bun run test:platform cowork/talk` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type AllWorkEntry, OrgTalk, TalkCall, TalkDone, type TalkLine, type TalkProposal, TALK_ROUTES } from '@nexgile/platform-client'
import { MeaningsAway } from '@nexgile/agent-runtime/content-checks/alone'
import { hearTones } from '../../../../../../infra/dev/made-up-speech.ts'
import { madeUpVoice } from '../../../../../../infra/dev/made-up-voices.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { BUDGETS_FLAG } from '../../../modules/usage/budgets.ts'
import { takeWork } from '../../all-work/store.ts'
import { refOf } from '../desk.ts'
import { sweepTalkDays, TALK_DAYS_KEPT } from '../minutes.ts'

setDefaultTimeout(60_000)

const SECRET = 'the falcon sleeps at noon'
const MODEL = 'direct/scripted-0000ab4c'
const MINUTE = 60_000
const DAY = 86_400_000

type Asked = { messages: Array<{ role: string; content: unknown; tool_call_id?: string }>; tools?: Array<{ function: { name: string } }>; tool_choice?: unknown }
type Says = { text?: string; calls?: Array<[string, object]>; status?: number; waits?: Promise<void> }

let T: ThreadsWorld
let on: WorldApp
let off: WorldApp
let server: ReturnType<typeof Bun.serve>
let asked: Asked[] = []
let voiced: string[] = []
let says: (asked: Asked, round: number) => Says | Promise<Says> = () => ({ text: 'Nothing waits for you.' })
const { rows, ...source } = staticFlagSource()
let flags: FlagService
const everybody = { enabled: true, percent: 100 }

const textOf = (content: unknown): string => (typeof content === 'string' ? content : (content as Array<{ text?: string }>).map((part) => part.text ?? '').join(''))
const system = (one: Asked): string => textOf(one.messages[0]!.content)
const results = (one: Asked): string[] => one.messages.filter(({ role }) => role === 'tool').map(({ content }) => textOf(content))

beforeAll(async () => {
  T = await threadsWorld('talk')
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const { pathname } = new URL(req.url)
      const body = (await req.json()) as Record<string, unknown>
      if (pathname.startsWith('/voices/')) {
        voiced.push(JSON.stringify(body))
        const voice = madeUpVoice(req.method, pathname, Object.fromEntries(req.headers), body)!
        return new Response(new ReadableStream({ async start(controller) { for (const chunk of voice.chunks) { controller.enqueue(chunk); await Bun.sleep(1) } controller.close() } }), { status: voice.status, headers: { 'content-type': voice.contentType } })
      }
      asked.push(body as unknown as Asked)
      const { text = '', calls = [], status = 200, waits } = await says(body as unknown as Asked, asked.length)
      await waits
      if (status !== 200) return Response.json({ error: { message: `no: ${SECRET}` } }, { status })
      const chunk = (value: object) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'scripted', ...value })}\n\n`
      const parts = [
        ...(text.match(/.{1,12}/gs) ?? []).map((content) => chunk({ choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })),
        ...calls.map(([name, args], index) => chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call-${asked.length}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: null }] })),
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: calls.length > 0 ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1_000, completion_tokens: 100, total_tokens: 1_100 } }),
        'data: [DONE]\n\n',
      ]
      return new Response(parts.join(''), { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  flags = new FlagService({ env: 'test', source, logger: T.w.deps.logger })
  await flags.refresh()
  const none = new FlagService({ env: 'test', source: staticFlagSource(new Map()), logger: T.w.deps.logger, refreshMs: 3_600_000 })
  await none.refresh()
  const config = { directModelFakeUrl: `http://127.0.0.1:${server.port}/v1` }
  off = T.w.app({ config, deps: { flags: none } })
  // the last one made says for the whole process which rules count
  on = T.w.app({ config, deps: { flags, runnerCalls: { ...T.w.deps.runnerCalls, ...T.runner.deps } } })
  const { id, version } = await shareAiConnection(on, T.P.owner, T.A, { slug: 'chat', name: 'Acme chat' })
  // The budgets and the rules for messages ask the switches of the database
  for (const key of [BUDGETS_FLAG, 'cloud.message_rules', 'cloud.rule_sets']) {
    await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${everybody}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  }
  await T.w.deps.flags.refresh()
  await T.w.deps.flags.refresh()
  const res = await on.call(T.P.owner, 'PATCH', `/api/v1/orgs/${T.A}/ai-connections/${id}`, { expectedVersion: version, models: [MODEL], defaultModel: MODEL })
  if (res.status !== 200) throw new Error(res.text)
}, 120_000)
afterAll(async () => {
  expect([...T.w.lines, ...on.lines].join('\n')).not.toContain(SECRET)
  server?.stop(true)
  await T?.close()
}, 60_000)

const ALL = ['cloud.voice_talk', 'cloud.handoff', 'cloud.start_outside', 'cloud.workspace.create', BUDGETS_FLAG, 'cloud.message_rules', 'cloud.rule_sets']
async function turn(...keys: string[]) {
  rows.clear()
  for (const key of keys) rows.set(key, everybody)
  await flags.refresh()
}
let known: Array<{ workspaceId: string; entry: AllWorkEntry }> = []
beforeEach(async () => {
  ;[asked, voiced, known] = [[], [], []]
  says = () => ({ text: 'Nothing waits for you.' })
  await turn(...ALL)
  // each test has the calls of a new minute, and no day ends in the middle of a test that does not want it
  T.w.clock.now += MINUTE
  const left = DAY - (T.w.clock.now % DAY)
  if (left < 30 * MINUTE) T.w.clock.now += left + MINUTE
  await T.w.t.admin`delete from work_entries where org_id = ${T.A}`
  await T.w.t.admin`delete from work_lists where org_id = ${T.A}`
  await T.w.t.admin`delete from talk_days where org_id = ${T.A}`
  T.runner.calls.length = 0
  T.runner.onCall('allWork:answer', () => ({ result: 'taken' }))
  T.runner.onCall('allWork:tell', () => ({ result: 'taken' }))
})

const path = (rest = '', org = T.A) => `/api/v1/orgs/${org}/talk${rest}`
const minutesAgo = (minutes: number) => new Date(T.w.clock.now - minutes * MINUTE).toISOString()
function entry(id: string, more: Partial<AllWorkEntry> = {}): AllWorkEntry {
  return {
    kind: 'thread', id, project: { id: 'p1', name: 'Shop' }, title: `Export ${id}`, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: 'The export is ready.',
    repository: T.repos.app.name, folder: null, branch: 'fix/export', costUsd: 0.25, pullRequest: null, isClosed: false, startedAt: minutesAgo(60), changedAt: minutesAgo(5), ...more,
  }
}
const runs = (id: string, text = 'bun test', more: Partial<AllWorkEntry> = {}) => entry(id, { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: `ask-${id}`, kind: 'approve', does: 'run', text, reason: null }, ...more })
const wants = (id: string, more: Partial<AllWorkEntry> = {}) => entry(id, { state: 'waits', isWaiting: true, ask: { id: `words:${id}`, kind: 'question', text: 'Which format?', choices: ['CSV', 'JSON'] }, ...more })
/** What the runner of a workspace says of its chats. */
async function work(workspaceId: string, ...entries: AllWorkEntry[]) {
  const [now] = [new Date(T.w.clock.now)]
  let [instance] = (await T.w.t.admin`select id from runner_instances where workspace_id = ${workspaceId} and stopped_at is null`) as Array<{ id: string }>
  if (!instance) {
    instance = { id: Bun.randomUUIDv7() }
    await T.w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${instance.id}, ${T.A}, ${workspaceId}, 'small', 'test', ${now}, ${now})`
  }
  await T.w.t.db.withOrg(T.A, (tx) => takeWork(tx, { workspaceId, runnerInstanceId: instance.id }, { list: crypto.randomUUID(), n: 1, after: 0, isFirst: true, isLast: true, entries, gone: [] }))
  known.push(...entries.map((one) => ({ workspaceId, entry: one })))
}
const ref = (id: string): string => {
  const { workspaceId, entry } = known.find((one) => one.entry.id === id)!
  return refOf({ workspaceId, kind: entry.kind, id })
}

async function begin(who: Person): Promise<string> {
  const id = crypto.randomUUID()
  const got = await on.call(who, 'POST', path('/calls'), { id })
  expect([got.status, TalkCall.parse(got.body).state]).toEqual([200, 'on'])
  return id
}
const beat = async (who: Person, talkId: string, isOver = false) => TalkCall.parse((await on.call(who, 'POST', path(`/calls/${talkId}/beat`), { isOver })).body)
async function say(who: Person, message: string, more: Record<string, unknown> = {}, talkId?: string): Promise<{ lines: TalkLine[]; text: string; proposals: TalkProposal[]; error?: string }> {
  const got = await on.call(who, 'POST', path(`/calls/${talkId ?? (await begin(who))}/turn`), { message, turns: [], language: 'en', ...more })
  expect([got.status, got.text.slice(0, got.status === 200 ? 0 : 300)]).toEqual([200, ''])
  const lines = got.text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as TalkLine)
  return {
    lines, text: lines.map((line) => ('text' in line ? line.text : '')).join(''), proposals: lines.flatMap((line) => ('proposal' in line ? [line.proposal] : [])),
    ...(lines.find((line) => 'error' in line) as { error: string } | undefined),
  }
}
const deed = async (who: Person, body: Record<string, unknown>, status = 200) => {
  const got = await on.call(who, 'POST', path(`/calls/${crypto.randomUUID()}/deeds`), { id: crypto.randomUUID(), yes: 'voice', ...body })
  expect([got.status, got.text.slice(0, got.status === status ? 0 : 400)]).toEqual([status, ''])
  return status === 200 ? TalkDone.parse(got.body) : got.body.error
}
const audited = async (action: string) => ((await T.w.t.admin`select details, actor_id from audit_events where org_id = ${T.A} and action = ${action} order by occurred_at, seq`) as Array<{ details: object; actor_id: string }>)

describe('who speaks, and for how long', () => {
  const read = async (who: Person) => OrgTalk.parse((await on.call(who, 'GET', path())).body)
  const choose = async (who: Person, body: object) => on.call(who, 'PUT', path(), { expectedVersion: (await read(who)).version, place: { kind: 'any' }, minutesPerDay: 60, ...body })

  test('everybody reads it, an Owner or Admin chooses; two at once are kept apart; the audit log says it', async () => {
    const { owner, admin, dana, viewer } = T.P
    expect(await read(dana)).toEqual({ place: { kind: 'any' }, isGone: false, voices: [], minutesPerDay: 60, usedSeconds: 0, mayTalk: true, mayChange: false, version: 0, updatedAt: null })
    expect(await read(viewer)).toMatchObject({ mayTalk: false, mayChange: false })
    const made = await on.call(owner, 'POST', `/api/v1/orgs/${T.A}/ai-connections`, { slug: 'voice', name: 'Acme voice', presetId: 'mistral', providerType: 'pi', apiKey: 'made-up-voice-key-0001', workspaceScope: 'all' })
    expect(made.status).toBe(201)
    expect((await read(owner)).voices).toEqual([{ connection: 'voice', name: 'Acme voice', model: 'voxtral-mini-tts-3-0' }])

    for (const who of [dana, viewer]) expect((await choose(who, { minutesPerDay: 5 })).status).toBe(403)
    expect((await choose(admin, { place: { kind: 'connection', connection: 'voice' }, minutesPerDay: 90 })).body).toMatchObject({ place: { kind: 'connection', connection: 'voice' }, minutesPerDay: 90, version: 1 })
    expect((await on.call(owner, 'PUT', path(), { expectedVersion: 0, place: { kind: 'browser' }, minutesPerDay: 1 })).body.error.details).toMatchObject({ reason: 'version_conflict', currentVersion: 1 })
    for (const connection of ['chat', 'missing']) {
      const refused = await choose(owner, { place: { kind: 'connection', connection } })
      expect([refused.status, refused.text.includes('body.place.connection')]).toEqual([400, true])
    }
    for (const body of [{ minutesPerDay: 0 }, { minutesPerDay: 1441 }, { minutesPerDay: 1.5 }, { place: { kind: 'elsewhere' } }, { more: true }]) expect([400, 422]).toContain((await choose(owner, body)).status)
    expect((await choose(owner, { place: { kind: 'connection', connection: 'voice' }, minutesPerDay: 90 })).body.version).toBe(1)
    const both = await Promise.all([owner, admin].map((who) => on.call(who, 'PUT', path(), { expectedVersion: 1, place: { kind: 'any' }, minutesPerDay: null })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await choose(owner, {})).body).toMatchObject({ minutesPerDay: 60, version: 3 })
    expect((await audited('ai_talk.updated')).map(({ details }) => details)).toEqual([
      { place: 'connection', connection: 'voice', minutesPerDay: 90 }, { place: 'any', minutesPerDay: null }, { place: 'any', minutesPerDay: 60 },
    ])
  })

  test('a chosen voice that is gone leaves the browser, and says so', async () => {
    const { owner, dana } = T.P
    await on.call(owner, 'POST', `/api/v1/orgs/${T.A}/ai-connections`, { slug: 'short', name: 'Short', presetId: 'xai', providerType: 'pi', apiKey: 'made-up-voice-key-0002', workspaceScope: 'all' })
    await choose(owner, { place: { kind: 'connection', connection: 'short' } })
    await T.w.t.admin`delete from org_ai_connections where org_id = ${T.A} and slug = 'short'`
    expect(await read(dana)).toMatchObject({ isGone: true, place: { kind: 'connection', connection: 'short' } })
    const id = await begin(dana)
    expect((await on.call(dana, 'POST', path(`/calls/${id}/speech`), { text: 'Yes.', language: 'en' })).body).toEqual({ code: 'no_voice', end: null })
    expect((await choose(owner, {})).status).toBe(200)
  })
})

describe('the minutes of a day', () => {
  const limit = async (minutesPerDay: number | null) => {
    const { version } = OrgTalk.parse((await on.call(T.P.owner, 'GET', path())).body)
    expect((await on.call(T.P.owner, 'PUT', path(), { expectedVersion: version, place: { kind: 'any' }, minutesPerDay })).status).toBe(200)
  }
  const used = async (who: Person) => OrgTalk.parse((await on.call(who, 'GET', path())).body).usedSeconds

  test('the time between two calls counts, a minute at most, until the day is used up', async () => {
    const { dana, ravi } = T.P
    await limit(2)
    const id = await begin(dana)
    T.w.clock.now += 15_000
    expect(await beat(dana, id)).toEqual({ state: 'on', secondsLeft: 105, minutesPerDay: 2 })
    T.w.clock.now += 10 * MINUTE
    expect(await beat(dana, id)).toMatchObject({ state: 'on', secondsLeft: 45 })
    // somebody else has their own minutes, and a clock that went back takes nothing
    await begin(ravi)
    T.w.clock.now -= 5_000
    expect(await beat(dana, id)).toMatchObject({ secondsLeft: 45 })
    T.w.clock.now += 60_000
    expect(await beat(dana, id)).toMatchObject({ state: 'limit', secondsLeft: 0 })
    T.w.clock.now += 60_000
    expect(await beat(dana, id)).toMatchObject({ state: 'limit' })
    expect(await used(dana)).toBe(135)
    expect((await say(dana, 'Go on', {}, id)).error).toBe('limit')
    expect((await on.call(dana, 'POST', path(`/calls/${id}/speech`), { text: 'Yes.', language: 'en' })).body.code).toBe('limit')
    expect((await on.call(dana, 'POST', path('/calls'), { id: crypto.randomUUID() })).body.state).toBe('limit')
    expect(asked).toEqual([])
    await limit(null)
    expect((await on.call(dana, 'POST', path('/calls'), { id })).body).toEqual({ state: 'on', secondsLeft: null, minutesPerDay: null })
  })

  test('one that begins takes the place of the other, also at the same moment; one that ended does not go on', async () => {
    const { dana } = T.P
    const first = await begin(dana)
    T.w.clock.now += 20_000
    const second = await begin(dana)
    expect([(await beat(dana, first)).state, (await beat(dana, second)).state]).toEqual(['elsewhere', 'on'])
    expect((await say(dana, 'Hello', {}, first)).error).toBe('elsewhere')
    expect(await used(dana)).toBe(20)
    // the same call twice is one talk
    await Promise.all([1, 2, 3].map(() => on.call(dana, 'POST', path('/calls'), { id: second })))
    expect((await beat(dana, second)).state).toBe('on')
    const many = Array.from({ length: 6 }, () => crypto.randomUUID())
    await Promise.all(many.map((id) => on.call(dana, 'POST', path('/calls'), { id })))
    const states = await Promise.all(many.map(async (id) => (await beat(dana, id)).state))
    expect(states.filter((state) => state === 'on')).toHaveLength(1)
    const last = many[states.indexOf('on')]!
    T.w.clock.now += 5_000
    expect((await beat(dana, last, true)).state).toBe('on')
    expect((await beat(dana, last)).state).toBe('elsewhere')
    T.w.clock.now += 30_000
    await begin(dana)
    expect(await used(dana)).toBe(25)
  })

  test('a day that begins in the middle of a talk has its own minutes, and old days go', async () => {
    const { dana } = T.P
    await limit(1)
    const midnight = Math.ceil(T.w.clock.now / DAY) * DAY
    T.w.clock.now = midnight - 40_000
    const id = await begin(dana)
    T.w.clock.now = midnight - 10_000
    expect(await beat(dana, id)).toMatchObject({ secondsLeft: 30 })
    T.w.clock.now = midnight + 10_000
    expect(await beat(dana, id)).toMatchObject({ state: 'on', secondsLeft: 40 })
    expect(await beat(dana, id)).toMatchObject({ state: 'on', secondsLeft: 40 })
    const days = (await T.w.t.admin`select seconds, call_id from talk_days where org_id = ${T.A} order by day`) as Array<{ seconds: number; call_id: string | null }>
    expect(days.map((day) => ({ ...day }))).toEqual([{ seconds: 30, call_id: null }, { seconds: 20, call_id: id }])
    expect(await sweepTalkDays(T.w.t.db, new Date(T.w.clock.now + (TALK_DAYS_KEPT - 1) * DAY), 1)).toBe(0)
    expect(await sweepTalkDays(T.w.t.db, new Date(T.w.clock.now + (TALK_DAYS_KEPT + 1) * DAY), 1)).toBeGreaterThanOrEqual(2)
    await limit(60)
  })

  test('one that stayed open yesterday is over when a new one begins today', async () => {
    const { dana } = T.P
    const midnight = Math.ceil(T.w.clock.now / DAY) * DAY
    T.w.clock.now = midnight - 20_000
    const old = await begin(dana)
    T.w.clock.now = midnight + 5_000
    const fresh = await begin(dana)
    expect([(await beat(dana, old)).state, (await beat(dana, fresh)).state]).toEqual(['elsewhere', 'on'])
  })
})

describe('an answer', () => {
  test('knows what waits without asking for it, only of workspaces of this person', async () => {
    const { dana, ravi } = T.P
    await work(T.WS.dana, wants('a1'), runs('a2'), entry('a3', { state: 'works', doing: 'It writes the tests' }), entry('a4', { isClosed: true, title: 'An old one' }))
    await work(T.WS.ravi, wants('b1', { title: 'Only for Ravi' }))
    says = () => ({ text: 'Two things wait: the export and a test run.\n---\n- **Export**' })
    const got = await say(dana, 'What waits for me?')
    expect(got.lines[0]).toEqual({ model: MODEL })
    expect([got.text, got.lines.at(-1)]).toEqual(['Two things wait: the export and a test run.\n---\n- **Export**', { done: true }])
    const told = system(asked[0]!)
    expect(told).toContain('2 things wait for the user')
    expect(told).toContain(`"Export a1" (${ref('a1')}), a thread in Shop: waits: it asks "Which format?"`)
    expect(told).toContain('it asks whether it may run "bun test"')
    expect(told).toContain('1 works now')
    expect(told).toContain('it does: It writes the tests')
    expect(told).not.toMatch(/Only for Ravi|An old one/)
    expect(asked[0]!.tools!.map((one) => one.function.name)).toEqual(['what_waits', 'find_work', 'read_work', 'show_work', 'propose_answer', 'propose_message', 'list_repositories', 'propose_task', 'end_talk'])
    await say(ravi, 'Was wartet?', { language: 'de' })
    expect(system(asked[1]!)).toContain('Only for Ravi')
    expect(system(asked[1]!)).toContain('The user speaks German')
  })

  test('looks where it has to: what waits, by words, one of them whole, the repositories; and takes no word that it made up', async () => {
    const { dana } = T.P
    await work(T.WS.dana, wants('a1'), entry('a2', { title: 'Invoices', result: `The number is ${SECRET}`, pullRequest: { number: 12, url: 'https://github.com/acme/app/pull/12', state: 'open' } }))
    says = (_asked, round) => ([
      { text: 'I look.', calls: [['find_work', { words: 'INVOICES' }], ['read_work', { ref: ref('a2') }], ['what_waits', {}], ['list_repositories', { words: 'app' }], ['read_work', { ref: 'wmadeup0' }], ['delete_everything', {}], ['what_waits', {}]] },
      { text: 'It is done.', calls: [['show_work', { ref: ref('a2') }]] },
      { text: 'There is the link.' },
    ] as Says[])[round - 1]!
    const got = await say(dana, 'How far are the invoices?')
    expect(got.lines.filter((line) => !('text' in line))).toEqual([
      { model: MODEL }, { step: 'find' }, { step: 'read' }, { step: 'waiting' }, { step: 'repositories' }, { step: 'read' },
      { show: { workspaceId: T.WS.dana, kind: 'thread', id: 'a2', projectId: 'p1', title: 'Invoices' } }, { done: true },
    ])
    expect(got.text).toBe('I look.\n\nIt is done.\n\nThere is the link.')
    const [found, whole, waits, repositories, madeUp, noTool, tooMany] = results(asked[1]!)
    expect(found).toContain(`"Invoices" (${ref('a2')})`)
    expect(whole).toContain('pull request: number 12, open')
    expect(whole).toContain(SECRET)
    expect(waits).toContain('to choose from: "CSV", "JSON"')
    expect(repositories).toBe(T.repos.app.name)
    expect(madeUp).toContain('There is no such chat')
    expect(noTool).toContain('There is no tool delete_everything')
    expect(tooMany).toContain('too many at once')
  })

  test('proposes, and what it proposes ends it: nothing happens yet', async () => {
    const { dana } = T.P
    await work(T.WS.dana, wants('a1'), runs('a2'), runs('a3', 'git push --force'), entry('a4'), runs('a5', 'x', { ask: { id: 'ask-a5', kind: 'open', why: 'plan', text: null } }))
    says = () => ({
      text: 'Good.', calls: [
        ['propose_answer', { ref: ref('a1'), text: 'csv' }], ['propose_answer', { ref: ref('a2'), allow: true }], ['propose_answer', { ref: ref('a3'), allow: true }], ['propose_message', { ref: ref('a4'), text: 'Leave the old format alone.' }],
      ],
    })
    const got = await say(dana, 'CSV, and yes to both, and leave the old format alone')
    expect(asked).toHaveLength(1)
    expect(got.proposals).toEqual([
      { deed: { do: 'answer', workspaceId: T.WS.dana, kind: 'thread', id: 'a1', askId: 'words:a1', answer: { text: 'CSV' } }, title: 'Export a1', asked: 'Which format?', needsTap: false },
      { deed: { do: 'answer', workspaceId: T.WS.dana, kind: 'thread', id: 'a2', askId: 'ask-a2', answer: { isAllowed: true } }, title: 'Export a2', asked: 'bun test', needsTap: false },
      { deed: { do: 'answer', workspaceId: T.WS.dana, kind: 'thread', id: 'a3', askId: 'ask-a3', answer: { isAllowed: true } }, title: 'Export a3', asked: 'git push --force', needsTap: true },
    ])
    expect(got.lines.at(-1)).toEqual({ done: true })
    expect(T.runner.calls).toEqual([])

    const wrong: Array<[string, object, string]> = [
      ['propose_answer', { ref: ref('a4'), text: 'x' }, 'asks nothing now'], ['propose_answer', { ref: ref('a2'), text: 'x' }, 'give "allow"'], ['propose_answer', { ref: ref('a1') }, 'give the answer as "text"'],
      ['propose_answer', { ref: ref('a5'), allow: true }, 'in the app itself'], ['propose_message', { ref: ref('a4'), text: ' ' }, 'what the message is'], ['propose_message', { ref: 5, text: 'x' }, 'no such chat'],
      ['propose_task', { repository: 'nowhere', task: 'x' }, 'no such repository'], ['propose_task', { repository: 'app', task: '' }, 'what the task is'],
    ]
    for (const [name, args, why] of wrong) {
      asked = []
      says = (_a, round) => (round === 1 ? { calls: [[name, args]] } : { text: 'Which one?' })
      const { proposals, text } = await say(dana, 'x')
      expect([name, proposals, text, results(asked[1]!)[0]]).toEqual([name, [], 'Which one?', expect.stringContaining(why)])
    }
    asked = []
    says = () => ({ calls: [['propose_task', { repository: 'APP', task: 'Write the tests for the export' }]] })
    expect((await say(dana, 'x')).proposals).toEqual([{ deed: { do: 'start', repositoryId: T.repos.app.id, task: 'Write the tests for the export' }, title: T.repos.app.name, asked: null, needsTap: false }])
  })

  test('ends the talk with a goodbye, and in words when it finds no end', async () => {
    const { dana } = T.P
    says = () => ({ text: 'See you.', calls: [['end_talk', {}]] })
    expect((await say(dana, 'Bye')).lines.slice(-2)).toEqual([{ bye: true }, { done: true }])
    asked = []
    await work(T.WS.dana, entry('a1'))
    says = (_a, round) => (round < 6 ? { calls: [['find_work', { words: `export${round}` }]] } : { text: 'I did not find it.' })
    expect((await say(dana, 'x')).text).toBe('I did not find it.')
    expect([asked.length, asked.at(-1)!.tool_choice]).toEqual([6, 'none'])
    asked = []
    says = () => ({ calls: [['what_waits', {}]] })
    expect((await say(dana, 'x')).error).toBe('steps')
  })

  test('begun from a chat, "it" is this one; what a page sends of another person is not told', async () => {
    const { dana } = T.P
    await work(T.WS.dana, entry('a1'), entry('a2'))
    await work(T.WS.ravi, entry('b1', { title: 'Only for Ravi' }))
    await say(dana, 'How far is it?', { about: { workspaceId: T.WS.dana, kind: 'thread', id: 'a2' } })
    expect(system(asked[0]!)).toContain('The user began this talk from - "Export a2"')
    await say(dana, 'How far is it?', { about: { workspaceId: T.WS.ravi, kind: 'thread', id: 'b1' } })
    expect(system(asked[1]!)).not.toMatch(/began this talk from|Only for Ravi/)
  })

  test('without the list of all work or the way to start a thread it says so, and has no tool for it', async () => {
    const { dana } = T.P
    await work(T.WS.dana, wants('a1'))
    await turn('cloud.voice_talk')
    await say(dana, 'What waits?')
    expect(system(asked[0]!)).toContain('is off for this organisation')
    expect(system(asked[0]!)).not.toContain('Export a1')
    expect(asked[0]!.tools!.map((one) => one.function.name)).toEqual(['end_talk'])
  })

  test('a person who may only look at a workspace proposes nothing there', async () => {
    const { ravi } = T.P
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { viewers: [ravi] })
    await work(id, wants('v1'))
    says = (_a, round) => (round === 1 ? { calls: [['propose_answer', { ref: ref('v1'), text: 'CSV' }], ['propose_message', { ref: ref('v1'), text: 'x' }]] } : { text: 'You may not.' })
    const got = await say(ravi, 'CSV')
    expect(got.proposals).toEqual([])
    expect(results(asked[1]!)).toEqual([expect.stringContaining('may not answer'), expect.stringContaining('may only look')])
    expect(system(asked[0]!)).toContain('Nothing waits for the user')
  })

  test('tells of nothing in a repository that the person may not read at the Git host, and proposes nothing there (CTL-5)', async () => {
    const { dana } = T.P
    await work(T.WS.dana, wants('a1'))
    const goBy = async (by: 'list' | 'person') => {
      await T.w.t.admin`insert into org_git_settings (org_id, repositories_by) values (${T.A}, ${by}) on conflict (org_id) do update set repositories_by = excluded.repositories_by`
      await on.deps.rights.settle(T.A)
    }
    await turn(...ALL, 'cloud.repository_rights')
    await goBy('person')
    try {
      says = (_a, round) => (round === 1 ? { calls: [['list_repositories', {}], ['propose_task', { repository: T.repos.app.name, task: 'Write the tests' }], ['find_work', { words: 'export' }]] } : { text: 'There is nothing.' })
      const got = await say(dana, 'Write the tests for the export')
      expect([got.text, got.proposals]).toEqual(['There is nothing.', []])
      expect(JSON.stringify(asked)).not.toContain('Export a1')
      // the name is only there where they said it themselves
      expect(system(asked[0]!)).not.toContain(T.repos.app.name)
      expect(system(asked[0]!)).toContain('There is no repository in which the user could start a task.')
      const start = { deed: { do: 'start', repositoryId: T.repos.app.id, task: 'Write the tests' } }
      expect((await deed(dana, start, 404)).code).toBe('not_found')
    } finally {
      await goBy('list')
    }
    await say(dana, 'And now?')
    expect(system(asked.at(-1)!)).toContain('Export a1')
  })

  test('a set of rules keeps a repository from the model: nothing of its chats is told or started, and the answer may say that there is more', async () => {
    const { dana, admin } = T.P
    await work(T.WS.dana, wants('a1'))
    await work(T.WS.shared, entry('b1', { repository: T.repos.app.name }), entry('b2', { repository: T.repos.api.name }), entry('b3', { repository: null }))
    const sets = `/api/v1/orgs/${T.A}/rule-sets`
    const made = await on.call(admin, 'POST', sets, { name: 'Own models only', rules: { models: { words: [], names: ['own-*'] } } })
    expect(made.status).toBe(201)
    const given = await on.call(admin, 'POST', `${sets}/${made.body.id}/places`, { to: [{ kind: 'repository', id: T.repos.app.id }] })
    expect([given.status, given.text.slice(0, 200)]).toEqual([200, expect.any(String)])
    try {
      says = (_a, round) => (round === 1
        ? { calls: [['find_work', { words: 'export' }], ['read_work', { ref: ref('a1') }], ['propose_answer', { ref: ref('a1'), text: 'CSV' }], ['propose_task', { repository: T.repos.app.name, task: 'Write the tests' }]] }
        : { text: 'I see one.' })
      const got = await say(dana, 'What do you see of the export?')
      expect([got.text, got.proposals]).toEqual(['I see one.', []])
      const told = JSON.stringify(asked)
      for (const id of ['a1', 'b1', 'b3']) expect(told).not.toContain(`Export ${id}`)
      expect(system(asked[0]!)).toContain('Export b2')
      expect(system(asked[0]!)).toContain('3 more cannot be shown to you, because a set of rules keeps their repository from this model.')
    } finally {
      await T.w.t.admin`delete from org_rule_sets where org_id = ${T.A}`
    }
    await say(dana, 'And now?')
    expect(system(asked.at(-1)!)).toContain('Export a1')
  })

  test('a person who loses their place in the middle hears nothing more', async () => {
    const { w, A } = T
    const leaver = await w.signIn(`talk-leaver-${Date.now()}@a.test`)
    await w.t.admin`insert into memberships (org_id, user_id, role, created_at) values (${A}, ${leaver.userId}, 'editor', now())`
    says = async (_a, round) => {
      if (round === 1) await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
      return round === 1 ? { calls: [['list_repositories', {}]] } : { text: SECRET }
    }
    const got = await say(leaver, 'x')
    expect([got.error, got.text, asked.length]).toEqual(['access', '', 1])
  })

  test('says why there is none: no model, a provider that refuses, minutes that end in the middle', async () => {
    const { dana } = T.P
    says = () => ({ status: 401 })
    expect((await say(dana, 'x')).error).toBe('credentials')
    expect((await say(dana, 'x', { modelId: 'another-model' })).error).toBe('no_model')
    const id = await begin(dana)
    says = async (_a, round) => {
      await T.w.t.admin`update talk_days set seconds = 100000 where org_id = ${T.A} and user_id = ${dana.userId}`
      return round <= 2 ? { calls: [['list_repositories', {}]] } : { text: 'x' }
    }
    asked = []
    expect((await say(dana, 'x', {}, id)).error).toBe('limit')
    expect(asked).toHaveLength(1)
  })
})

describe('a sentence as sound', () => {
  const speak = async (who: Person, body: object = {}, talkId?: string) => {
    const res = await on.fetch(`${BASE}${path(`/calls/${talkId ?? (await begin(who))}/speech`)}`, {
      method: 'POST', headers: { cookie: who.cookie, origin: BASE, 'x-csrf-token': who.csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'I tell it: only new ones.', language: 'en', ...body }),
    })
    const bytes = Buffer.from(await res.arrayBuffer())
    return { status: res.status, type: res.headers.get('content-type'), bytes, failure: res.headers.get('content-type')?.includes('json') ? JSON.parse(bytes.toString()) : null }
  }

  test('comes from a connection with a voice, and costs the organisation; the browser speaks when nobody else may', async () => {
    const { dana, owner } = T.P
    const got = await speak(dana)
    expect([got.status, got.type]).toEqual([200, 'audio/pcm'])
    const values = Float32Array.from(new Int16Array(got.bytes.buffer.slice(got.bytes.byteOffset, got.bytes.byteOffset + got.bytes.length)), (value) => value / 32_768)
    expect(hearTones(values, 24_000).map(({ word }) => word)).toEqual(['only new ones.'])
    expect(voiced).toHaveLength(1)
    expect((await speak(dana, { text: 'voiceless' })).failure).toEqual({ code: 'failed', end: null })
    expect((await speak(dana, { connection: 'chat' })).failure).toEqual({ code: 'no_voice', end: null })
    const { version } = OrgTalk.parse((await on.call(owner, 'GET', path())).body)
    await on.call(owner, 'PUT', path(), { expectedVersion: version, place: { kind: 'browser' }, minutesPerDay: 60 })
    expect((await speak(dana)).failure).toEqual({ code: 'not_allowed', end: null })
    expect(voiced).toHaveLength(2)
    await on.call(owner, 'PUT', path(), { expectedVersion: version + 1, place: { kind: 'any' }, minutesPerDay: 60 })
  })
})

test('nothing of a talk is kept: what was said, answered and read aloud stands in no table and no log', async () => {
  const { dana } = T.P
  const [said, answered, read] = ['the heron waits by the water', 'the badger went home early', 'the lynx counts to seven']
  says = () => ({ text: `Nothing waits, and ${answered}.` })
  const talk = await begin(dana)
  expect((await say(dana, `Is it true that ${said}?`, { turns: [{ question: `And ${said}?`, answer: `Yes, ${answered}.` }] }, talk)).text).toContain(answered)
  const sound = await on.fetch(`${BASE}${path(`/calls/${talk}/speech`)}`, {
    method: 'POST', headers: { cookie: dana.cookie, origin: BASE, 'x-csrf-token': dana.csrfToken, 'content-type': 'application/json' }, body: JSON.stringify({ text: `I see: ${read}.`, language: 'en' }),
  })
  expect(sound.status).toBe(200)
  await sound.arrayBuffer()
  await beat(dana, talk, true)
  const tables = (await T.w.t.admin`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`) as Array<{ name: string }>
  expect(tables.length).toBeGreaterThan(100)
  const found: string[] = []
  for (const { name } of tables) {
    const [row] = (await T.w.t.admin.unsafe(`select count(*)::int as n from ${name} t where t::text ~ '${said}|${answered}|${read}'`)) as Array<{ n: number }>
    if (row!.n > 0) found.push(name)
  }
  expect(found).toEqual([])
  expect([...T.w.lines, ...on.lines].join('\n')).not.toMatch(new RegExp(`${said}|${answered}|${read}`))
})

describe('what holds a talk too', () => {
  test('a budget that is used up ends the answer and the voice, and what was used counts for the person', async () => {
    const { dana, owner } = T.P
    says = () => ({ text: 'Good.' })
    await T.w.t.admin`delete from spend_entries where org_id = ${T.A}`
    await say(dana, 'x')
    await on.call(dana, 'POST', path(`/calls/${await begin(dana)}/speech`), { text: 'Good.', language: 'en' })
    const spent = async () => ((await T.w.t.admin`select work, user_id, workspace_id, model from spend_entries where org_id = ${T.A} and user_id = ${dana.userId} order by at, model`) as object[]).map((row) => ({ ...row }))
    expect(await spent()).toEqual([
      { work: 'talk', user_id: dana.userId, workspace_id: null, model: MODEL }, { work: 'talk', user_id: dana.userId, workspace_id: null, model: 'voxtral-mini-tts-3-0' },
    ])
    const budget = await on.call(owner, 'POST', `/api/v1/orgs/${T.A}/budgets`, { scope: 'each_person', period: 'day', amountUsd: 0.01 })
    expect(budget.status).toBe(200)
    await T.w.t.db.withOrg(T.A, (tx) => on.deps.usage.aiUse.record(tx, {
      key: `test:${crypto.randomUUID()}`, source: 'test', at: new Date(T.w.clock.now), model: MODEL, connectionKind: 'byok', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 1, userId: dana.userId, workspaceId: null,
    }))
    ;[asked, voiced] = [[], []]
    const got = await say(dana, 'x')
    expect(got.lines.at(-1)).toMatchObject({ error: 'budget', end: { scope: 'person' } })
    expect((await on.call(dana, 'POST', path(`/calls/${await begin(dana)}/speech`), { text: 'Good.', language: 'en' })).body).toMatchObject({ code: 'budget', end: { scope: 'person' } })
    expect([asked, voiced]).toEqual([[], []])
    // what would let an agent go on is refused with the reason
    await work(T.WS.dana, entry('a1'))
    const tell = { deed: { do: 'tell', workspaceId: T.WS.dana, kind: 'thread', id: 'a1', text: 'Go on.' } }
    expect((await deed(dana, tell, 409)).details).toMatchObject({ reason: 'budget_ended' })
    await deed(dana, { deed: { do: 'start', repositoryId: T.repos.app.id, task: 'Write the tests' } }, 402)
    expect(T.runner.calls).toEqual([])
    await T.w.t.admin`delete from spend_budgets where org_id = ${T.A}`
  })

  test('while another answer may use up the rest of a budget, the voice waits a little and then leaves it to the browser', async () => {
    const { ravi, owner } = T.P
    expect((await on.call(owner, 'POST', `/api/v1/orgs/${T.A}/budgets`, { scope: 'each_person', period: 'day', amountUsd: 0.01 })).status).toBe(200)
    try {
      const talkId = await begin(ravi)
      const held = await T.w.t.db.withOrg(T.A, (tx) => on.deps.usage.budgets.open(tx, { userId: ravi.userId, work: 'chat' }, { most: 50_000, certain: 0 }))
      expect(held.state).toBe('granted')
      const spoken = await on.call(ravi, 'POST', path(`/calls/${talkId}/speech`), { text: 'Good morning.', language: 'en' })
      expect([spoken.body.code, voiced.length]).toEqual(['busy', 0])
    } finally {
      await T.w.t.admin`delete from spend_budgets where org_id = ${T.A}`
    }
  })

  test('a rule for messages looks at what is said, at what the chats say and at what is read aloud', async () => {
    const { dana, admin } = T.P
    const made = await on.call(admin, 'POST', `/api/v1/orgs/${T.A}/message-rules`, { name: 'Heron', what: { kind: 'words', words: ['Project Heron'] }, then: 'hide' })
    expect(made.status).toBe(201)
    await work(T.WS.dana, wants('a1', { title: 'Ship Project Heron' }), entry('a2', { result: 'Project Heron is late' }))
    says = (_a, round) => (round === 1 ? { calls: [['read_work', { ref: ref('a2') }]] } : { text: 'It is late.' })
    const got = await say(dana, 'How far is Project Heron?')
    expect(got.lines[0]).toMatchObject({ ruled: 'kept', did: 'hid', rules: ['Heron'] })
    expect(got.text).toBe('It is late.')
    await on.call(dana, 'POST', path(`/calls/${await begin(dana)}/speech`), { text: 'Project Heron is late.', language: 'en' })
    expect(voiced).toHaveLength(1)
    expect(JSON.stringify([asked, voiced])).not.toContain('Heron')
    await T.w.t.admin`delete from org_message_rules where org_id = ${T.A}`
  })

  test('what a rule refuses is not asked; and while nobody can look for names, no chat is told and nothing is read aloud by a service', async () => {
    const { dana, admin } = T.P
    const rules = `/api/v1/orgs/${T.A}/message-rules`
    const heron = await on.call(admin, 'POST', rules, { name: 'Heron', what: { kind: 'words', words: ['Project Heron'] }, then: 'refuse' })
    expect(heron.status).toBe(201)
    const no = await say(dana, 'How far is Project Heron?')
    expect([no.lines.length, no.lines[0], no.error, asked.length]).toEqual([1, expect.objectContaining({ ruled: 'refused', rules: ['Heron'] }), undefined, 0])
    await T.w.t.admin`delete from org_message_rules where org_id = ${T.A}`

    expect((await on.call(admin, 'POST', rules, { name: 'Names', what: { kind: 'personal', kinds: ['name'] }, then: 'hide' })).status).toBe(201)
    await work(T.WS.dana, wants('a1', { title: 'Mail it to Petra Schneider' }))
    // As on a machine with too little memory, for the texts of the chats and of the answer, not for what the person says
    const away = () => Promise.reject(new MeaningsAway('too_little_memory'))
    on.deps.meaningFinder = {
      find: async (texts) => (texts.some((text) => text.includes('Petra')) ? away() : texts.map(() => [])), places: away, harms: away, whyNot: async () => 'too_little_memory', close: async () => {},
    }
    try {
      const got = await say(dana, 'What waits for me?')
      expect([got.error, got.text, asked.length]).toEqual(['rules', '', 0])
      const spoken = await on.call(dana, 'POST', path(`/calls/${await begin(dana)}/speech`), { text: 'Petra Schneider waits.', language: 'en' })
      expect(voiced).toEqual([])
      expect(spoken.text).toContain('failed')
    } finally {
      delete on.deps.meaningFinder
      await T.w.t.admin`delete from org_message_rules where org_id = ${T.A}`
    }
  })
})

describe('after a yes', () => {
  test('an answer goes to the one that asks, once, with how the person agreed', async () => {
    const { dana, ravi, viewer, outsider } = T.P
    await work(T.WS.dana, wants('a1'), runs('a2'), runs('a3', 'git push --force'))
    const of = (id: string, askId: string, answer: object) => ({ deed: { do: 'answer', workspaceId: T.WS.dana, kind: 'thread', id, askId, answer } })
    expect(await deed(dana, of('a1', 'words:a1', { text: 'CSV' }))).toEqual({ result: 'taken', thread: null })
    expect(await deed(dana, of('a2', 'ask-a2', { isAllowed: true }))).toEqual({ result: 'taken', thread: null })
    // What cannot be undone: a voice says yes for nothing, whatever the page says; a no needs no tap
    expect((await deed(dana, of('a3', 'ask-a3', { isAllowed: true }), 409)).details).toMatchObject({ reason: 'needs_tap' })
    expect(await deed(dana, { ...of('a3', 'ask-a3', { isAllowed: true }), yes: 'tap' })).toEqual({ result: 'taken', thread: null })
    expect(await deed(dana, of('a3', 'ask-a3', { isAllowed: false }))).toEqual({ result: 'taken', thread: null })
    // it asks something else by now
    expect(await deed(dana, of('a1', 'words:older', { text: 'CSV' }))).toEqual({ result: 'over', thread: null })
    T.runner.onCall('allWork:answer', () => ({ result: 'over' }))
    expect(await deed(dana, of('a1', 'words:a1', { text: 'CSV' }))).toEqual({ result: 'over', thread: null })
    expect(T.runner.calls.map(({ channel, actingFor, args }) => [channel, actingFor, (args[0] as { answer: object }).answer])).toEqual([
      { text: 'CSV' }, { isAllowed: true }, { isAllowed: true }, { isAllowed: false }, { text: 'CSV' },
    ].map((answer) => ['allWork:answer', { userId: dana.userId }, answer]))
    expect((await audited('workspace.work_answered')).filter(({ actor_id }) => actor_id === dana.userId).map(({ details }) => details)).toEqual([
      { kind: 'thread', id: 'a1', answer: 'words', yes: 'voice' }, { kind: 'thread', id: 'a2', answer: 'allowed', yes: 'voice' },
      { kind: 'thread', id: 'a3', answer: 'allowed', yes: 'tap' }, { kind: 'thread', id: 'a3', answer: 'refused', yes: 'voice' },
    ])
    T.runner.calls.length = 0
    await deed(ravi, of('a1', 'words:a1', { text: 'CSV' }), 404)
    await deed(viewer, of('a1', 'words:a1', { text: 'CSV' }), 403)
    await deed(outsider, of('a1', 'words:a1', { text: 'CSV' }), 404)
    // who may not come in does not hear either that a spoken yes would not do for what is asked there
    for (const [who, status] of [[ravi, 404], [viewer, 403], [outsider, 404]] as const) await deed(who, of('a3', 'ask-a3', { isAllowed: true }), status)
    expect(T.runner.calls).toEqual([])
  })

  test('where the list of all work is off, nothing is answered and no message goes, as in the app', async () => {
    const { dana } = T.P
    await work(T.WS.dana, wants('a1'))
    await turn(...ALL.filter((key) => key !== 'cloud.handoff'))
    const at = { workspaceId: T.WS.dana, kind: 'thread', id: 'a1' }
    for (const yes of ['voice', 'tap']) {
      for (const one of [{ do: 'answer', ...at, askId: 'words:a1', answer: { text: 'CSV' } }, { do: 'tell', ...at, text: 'Leave the old format alone.' }]) {
        expect(await deed(dana, { yes, deed: one }, 403)).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.handoff' } })
      }
    }
    expect(T.runner.calls).toEqual([])
  })

  test('a message goes to the right chat with the name of the person; the same one again is the same one', async () => {
    const { dana, ravi } = T.P
    await work(T.WS.dana, entry('a1'))
    const told = { id: crypto.randomUUID(), deed: { do: 'tell', workspaceId: T.WS.dana, kind: 'thread', id: 'a1', text: 'Leave the old format alone.' } }
    expect(await deed(dana, told)).toEqual({ result: 'taken', thread: null })
    expect(T.runner.calls[0]).toMatchObject({ channel: 'allWork:tell', target: { workspaceId: T.WS.dana }, wake: true, args: [{ kind: 'thread', id: 'a1', key: told.id, text: 'Leave the old format alone.' }] })
    expect((await audited('workspace.work_told')).map(({ details }) => details)).toEqual([{ kind: 'thread', id: 'a1', yes: 'voice' }])
    expect((await deed(dana, { deed: { ...told.deed, text: 'Delete the production database.' } }, 409)).details).toMatchObject({ reason: 'needs_tap' })
    expect(await deed(dana, { deed: { ...told.deed, id: 'nowhere' } })).toEqual({ result: 'gone', thread: null })
    await deed(ravi, told, 404)
    for (const result of ['gone', 'not_begun']) {
      T.runner.onCall('allWork:tell', () => ({ result }))
      expect(await deed(dana, { deed: told.deed })).toEqual({ result, thread: null } as TalkDone)
    }
    expect(await audited('workspace.work_told')).toHaveLength(1)
    const fails: Array<[RunnerCallError | Error, number, string]> = [
      [new RunnerCallError('refused', 'x', 'CHANNEL_NOT_FOUND'), 409, 'workspace_outdated'], [new RunnerCallError('timeout', 'x'), 503, 'workspace_starting'],
      [new RunnerCallError('workspace_unavailable', 'x', 'failed'), 409, 'workspace_unavailable'], [new Error(SECRET), 409, 'not_taken'],
    ]
    for (const [error, status, reason] of fails) {
      T.runner.onCall('allWork:tell', () => { throw error })
      expect((await deed(dana, { deed: told.deed }, status)).details).toMatchObject({ reason })
    }
    T.runner.onCall('allWork:tell', () => ({ something: 'else' }))
    expect((await deed(dana, { deed: told.deed }, 503)).details).toMatchObject({ reason: 'runner_answer_invalid' })
  })

  test('a thread is started as from every other door, once for one yes, also when it comes twice at the same moment', async () => {
    const { dana } = T.P
    const start = { id: crypto.randomUUID(), deed: { do: 'start', repositoryId: T.repos.app.id, task: 'Write the tests for the export' } }
    const [one, two] = await Promise.all([deed(dana, start), deed(dana, start)])
    expect(one.thread!.id).toBe(two.thread!.id)
    expect(one).toMatchObject({ result: 'taken', thread: { workspaceId: T.WS.dana, title: 'Write the tests for the export' } })
    const row = await T.row(one.thread!.id)
    expect([row.door, row.actsFor, row.permissionMode]).toEqual(['voice', dana.userId, 'guarded'])
    expect((await T.audit(one.thread!.id)).map(({ action, actorId, details }) => [action, actorId, details.door])).toEqual([['cowork_thread.requested', dana.userId, 'voice']])
    expect((await deed(dana, { deed: { ...start.deed, task: 'Drop the table orders in production' } }, 409)).details).toMatchObject({ reason: 'needs_tap' })
    await deed(dana, { deed: { ...start.deed, repositoryId: Bun.randomUUIDv7() } }, 404)
    T.flags['cloud.start_outside'] = false
    expect((await deed(dana, { deed: start.deed }, 403)).code).toBe('feature_disabled')
    T.flags['cloud.start_outside'] = true
  })
})

describe('each route', () => {
  const calls = (org = T.A): Array<[keyof typeof TALK_ROUTES, string, string, object | undefined]> => [
    ['talk.get', 'GET', path('', org), undefined], ['talk.put', 'PUT', path('', org), { expectedVersion: 0, place: { kind: 'any' }, minutesPerDay: 60 }],
    ['talk.begin', 'POST', path('/calls', org), { id: crypto.randomUUID() }], ['talk.beat', 'POST', path(`/calls/${crypto.randomUUID()}/beat`, org), { isOver: false }],
    ['talk.turn', 'POST', path(`/calls/${crypto.randomUUID()}/turn`, org), { message: 'x', turns: [], language: 'en' }],
    ['talk.speech', 'POST', path(`/calls/${crypto.randomUUID()}/speech`, org), { text: 'x', language: 'en' }],
    ['talk.do', 'POST', path(`/calls/${crypto.randomUUID()}/deeds`, org), { id: crypto.randomUUID(), yes: 'tap', deed: { do: 'start', repositoryId: T.repos.app.id, task: 'x' } }],
  ]

  test('is all of them; off, it is not there; a viewer, somebody of another organisation, nobody and a token get no further', async () => {
    expect(calls().map(([id]) => id).sort()).toEqual(Object.keys(TALK_ROUTES).sort() as never)
    for (const [id, method, url, body] of calls()) {
      expect([id, (await off.call(T.P.owner, method, url, body)).body.error?.code]).toEqual([id, 'feature_disabled'])
      expect([id, (await on.call(T.P.outsider, method, url, body)).status]).toEqual([id, 404])
      expect([id, (await on.call(null, method, url, body)).status]).toEqual([id, 401])
      expect([id, (await on.call(T.P.viewer, method, url, body)).status]).toEqual([id, id === 'talk.get' ? 200 : 403])
      const token = await on.fetch(`${BASE}${url}`, { method, headers: { authorization: `Bearer ngp_${'a'.repeat(50)}`, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
      expect([id, token.status]).toEqual([id, 401])
    }
    expect([asked, voiced, T.runner.calls]).toEqual([[], [], []])
  })

  test('refuses a wrong body with the name of the field, and one that is too large', async () => {
    for (const [id, method, url, body] of calls().slice(1)) {
      for (const wrong of [{}, { ...body, more: 1 }, []]) {
        const got = await on.call(T.P.owner, method, url, wrong)
        expect([id, [400, 422].includes(got.status), got.text.includes('body')]).toEqual([id, true, true])
      }
      const large = await on.call(T.P.owner, method, url, { ...body, text: 'x'.repeat(600_000) })
      expect([id, [400, 413, 422].includes(large.status)]).toEqual([id, true])
    }
    const talkId = await begin(T.P.dana)
    const fields: Array<[string, object, string]> = [
      ['/turn', { message: ' ', turns: [], language: 'en' }, 'body.message'], ['/turn', { message: 'x', turns: [], language: 'english' }, 'body.language'], ['/speech', { text: 'x'.repeat(1_001), language: 'en' }, 'body.text'],
      ['/deeds', { id: 'x', yes: 'tap', deed: { do: 'start', repositoryId: T.repos.app.id, task: 'x' } }, 'body.id'], ['/deeds', { id: crypto.randomUUID(), yes: 'maybe', deed: { do: 'start', repositoryId: T.repos.app.id, task: 'x' } }, 'body.yes'],
      ['/deeds', { id: crypto.randomUUID(), yes: 'tap', deed: { do: 'merge', workspaceId: T.WS.dana } }, 'body.deed'],
    ]
    for (const [rest, body, field] of fields) expect((await on.call(T.P.dana, 'POST', path(`/calls/${talkId}${rest}`), body)).text).toContain(field)
    expect((await on.call(T.P.dana, 'POST', path('/calls/not-a-number/beat'), { isOver: false })).status).toBe(400)
  })
})
