/**
 * DBR-10 (#1021) against PostgreSQL: the agent goes through a program whose source is lost, from the button to the document.
 *
 * The routes, the job, the runner services and `/mcp` are the real ones. The runner is `createFakeRunnerCalls`: it plays the
 * turn's agent against the made-up program of the tests (`packages/spec-model/src/__tests__/fixtures/lost-invoices.ts`: six
 * screens, four messages), records through `/mcp` with the turn's token, and hands back the words of the pages and the
 * pictures as `spec-test-execution.ts` does. (`packages/browser-host/src/__tests__/lost-program.integration.test.ts` does the
 * runner's half on a real browser.)
 *
 * - All six screens, their fields and four of four messages are found; no rule claims something that was not seen; what the
 *   agent invented is marked, and left out when a person accepts the screen.
 * - The session stops at an address that is marked as the real system: before the start, by a program's list, by the
 *   repository's file, and while it runs.
 * - Who may start one, what stops it, limits, a runner that is old, lost or not there, and what the turn's token can do.
 * Run by `bun run test:platform lost-program-session` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { FeatureRuleList, LostProgram, WrittenProgramDocument } from '@nexgile/platform-client'
import { programPictureName } from '@nexgile/shared/specs/program-picture'
import { SPEC_PROGRAM_PAGES_FILE, specProgramPictureFile, type SpecTestExecutionRequest } from '@nexgile/shared/specs/test-execution-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { firstTimes, whileDbAway } from '../../../../test/helpers/db-away.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { explore, lostInvoices, LOST_INVOICES, readPage, type ExplorerBrowser, type ExplorerTool } from '../../../../../../packages/spec-model/src/__tests__/fixtures/lost-invoices.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { INTERNAL_AGENT_CLIENT_ID } from '../../../modules/oauth/internal-agent.ts'
import { ApiError } from '../../../http/errors.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../modules/runners/errors.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { configureTestAgent, testAgentWaitsIdle, type TestAgentEnv } from '../../../testing/agent-run.ts'
import { testsJobEnv } from '../../../testing/routes.ts'
import { agentDayCost } from '../../agent-jobs/limits.ts'
import { connectRepository } from '../../store.ts'
import { registerLostProgramJobs, SESSION_JOB, SESSION_WATCHDOG_JOB } from '../session.ts'
import * as world from './lost-world.ts'
import { addScreen, aProgram, aProject, auditOf, call, closeWorld, errorOf, field, get, good, openWorld, orgPath, P, screenOf } from './lost-world.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-dbr10'
const HOST = 'invoices.acme.test'
const ADDRESS = `https://${HOST}/`
const SCREENS = Object.keys(LOST_INVOICES.screens)
const INVENTED = 'Your warranty has expired.'

let runner: FakeRunnerCalls
let runners: RunnerServices
let queue: JobQueue
let env: TestAgentEnv
const registry = new JobRegistry()
let main: { id: string; key: string }

// ── the fake runner ─────────────────────────────────────────────────────────

type ToolAnswer = { isError?: boolean; structuredContent?: Record<string, any>; content?: Array<{ text?: string }> }
interface Agent {
  req: SpecTestExecutionRequest
  browser: ExplorerBrowser
  tool: ExplorerTool
  client: Client
  /** The words of a page that the browser showed. */
  sees: (words: string) => void
  /** Whether somebody ended the turn. */
  over: () => boolean
}
interface Play {
  start?: 'no_tools' | 'unreachable' | 'old' | 'error' | { limitKey: string }
  run?: (agent: Agent) => Promise<void>
  /** How the turn ends; null: it runs until it is told to stop. */
  end?: { kind: 'done' | 'error'; error?: string; costUsd?: number } | null
  /** The words of the pages as the runner hands them back, in place of what was seen. */
  pages?: 'none' | 'broken'
  /** No answer to a stop either. */
  deaf?: boolean
}
interface Turn {
  req: SpecTestExecutionRequest
  play: Play
  files: Map<string, Uint8Array>
  words: string[]
  over: boolean
}
let play: Play = {}
const requests: SpecTestExecutionRequest[] = []
const turns = new Map<string, Turn>()
let accountsFile: Record<string, unknown> | Error = { present: false }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const callsOf = (channel: string) => runner.calls.filter((c) => c.channel === channel)
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

async function mcpOf(mcp: { url: string; token: string }): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { fetch: (url, init) => world.w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }))
  return client
}
const use = async (client: Client, name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as ToolAnswer
const wordsOf = (a: ToolAnswer) => (a.content ?? []).map((c) => c.text ?? '').join('\n')

function finishTurn(id: string, end: { kind: 'done' | 'error'; error?: string; costUsd?: number }): void {
  const t = turns.get(id)
  if (!t || t.over) return
  t.over = true
  if (t.play.pages !== 'none') t.files.set(SPEC_PROGRAM_PAGES_FILE, new TextEncoder().encode(t.play.pages === 'broken' ? '{"pages":[' : JSON.stringify({ pages: t.words })))
  const evidence = [...t.files].map(([name, data]) => ({ name, kind: 'screenshot', format: 'png', contentType: name.endsWith('.json') ? 'application/json' : 'image/png', bytes: data.byteLength }))
  const result = { runId: id, executionId: id, sessionId: `session-${id.slice(-4)}`, kind: end.kind, ...(end.error ? { error: end.error } : {}), recorded: true, usage: { inputTokens: 900, outputTokens: 300, costUsd: end.costUsd ?? 0.05, toolCalls: 4 }, evidence }
  setTimeout(() => runner.push('specs:testExecutionFinished', [ENGINE_WS, result]), 5)
}

async function perform(t: Turn): Promise<void> {
  await sleep(5)
  if (t.play.run) {
    const site = lostInvoices()
    const client = await mcpOf(t.req.mcp)
    let shown = ''
    const page = async (response: Response) => {
      const html = await response.text()
      shown = html
      const p = readPage(html)
      t.words.push(p.words)
      return p
    }
    const browser: ExplorerBrowser = {
      open: async (to) => page(await site.handle(new Request(new URL(to, t.req.environmentUrl).href))),
      send: async (to, values) => page(await site.handle(new Request(new URL(to, t.req.environmentUrl).href, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values).toString() }))),
    }
    const tool: ExplorerTool = async (name, input) => {
      if (t.over) throw new Error('the turn is over')
      const a = await use(client, name, input)
      if (a.isError) throw new Error(`${name}: ${wordsOf(a)}`)
      const picture = programPictureName(name, input)
      // a picture of the page as it is just now: the same page gives the same bytes
      if (picture) t.files.set(specProgramPictureFile(picture), new Uint8Array([...PNG_HEAD, ...new TextEncoder().encode(shown || 'blank')]))
      return a.structuredContent
    }
    try {
      await t.play.run({ req: t.req, browser, tool, client, sees: (words) => void t.words.push(words), over: () => t.over })
    } finally {
      await client.close().catch(() => {})
    }
  }
  if (t.play.end !== null) finishTurn(t.req.runId, t.play.end ?? { kind: 'done' })
}

// ── helpers ─────────────────────────────────────────────────────────────────

async function runQueued(kind = SESSION_JOB, now: () => number = () => world.w.clock.now): Promise<Array<Error | null>> {
  const out: Array<Error | null> = []
  for (const job of await queue.claim('test-worker', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: world.w.deps.logger, signal: new AbortController().signal, db: world.w.t.db, queue, now: () => new Date(now()) }
    try {
      await registry.get(kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      out.push(err as Error)
    }
  }
  return out
}
async function settle(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([testAgentWaitsIdle(), new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('a turn is still running')), 15_000)))])
  clearTimeout(timer)
}
async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await sleep(10)
  }
  throw new Error(`timed out waiting for ${what}`)
}
async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(world.w.t.db, key, () => (on ? { enabled: true } : { enabled: true, denyOrgs: [world.A] }), { audit: world.w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DBR-10 test: ${key} ${on ? 'on' : 'off'}` })
  await world.w.deps.flags.refresh()
}
const allowHosts = (...hosts: string[]) =>
  world.w.t.admin`update organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{egress}', jsonb_build_object('allowedHosts', ${{ v: hosts }}::jsonb -> 'v')) where id = ${world.A}`
const start = (at: { projectId: string; programId: string }, who: Person | null = P.editor) => call(who, 'startSession', at, {})
/** Starts a session, runs it, and answers the program after it. */
async function session(at: { projectId: string; programId: string }, p: Play = {}): Promise<LostProgram> {
  play = p
  good(await start(at), 201)
  for (const e of await runQueued()) if (e) throw e
  await settle()
  return get(at.projectId, at.programId, P.editor)
}
const outcome = (p: LostProgram) => [p.session?.status, p.session?.error]
const here = async (over: Record<string, unknown> = {}) => ({ projectId: main.id, programId: (await aProgram(main.id, { testAddress: ADDRESS, ...over })).id })
const liveTokens = async () =>
  ((await world.w.t.admin`select count(*)::int as n from oauth_tokens t join oauth_grants g on g.id = t.grant_id where g.user_id = ${P.editor.userId} and g.client_id = ${INTERNAL_AGENT_CLIENT_ID} and t.revoked_at is null and t.expires_at > now()`) as Array<{ n: number }>)[0]!.n
const acceptAll = async (at: { projectId: string; programId: string }): Promise<LostProgram> => {
  for (const s of (await get(at.projectId, at.programId)).screens) if (s.waits || s.tries.some((t) => t.waits)) good(await call(P.editor, 'acceptScreen', { ...at, screenId: s.id }, { version: s.version }))
  return get(at.projectId, at.programId, P.editor)
}
/** A repository of the project, and its running workspace with it. */
async function withRepository(projectId: string): Promise<void> {
  const [inst, repository, ws, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(world.w.clock.now)]
  const tag = `lost${Date.now().toString(36)}`
  const { admin } = world.w.t
  await admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${inst}, ${world.A}, 'github', ${tag}, ${`acme-${tag}`}, 'organization', 'selected', ${now}, ${now})`
  await admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${world.A}, ${inst}, 'github', ${`r${tag}`}, ${`acme-${tag}/invoices`}, 'main', true, ${`https://github.com/acme-${tag}/invoices`}, ${`https://github.com/acme-${tag}/invoices.git`}, ${now})`
  await world.w.t.db.withOrg(world.A, (tx) => connectRepository(tx, world.sctx, { userId: P.owner.userId, source: 'person' }, projectId, { gitRepositoryId: repository }), { userId: P.owner.userId })
  await admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider) values (${ws}, ${world.A}, ${`Agent ${ws.slice(-6)}`}, ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await admin`update spec_projects set agent_workspace_id = ${ws} where id = ${projectId}`
  await admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${ws}, ${world.A}, ${repository}, 0)`
}
const walk = { run: ({ browser, tool }: Agent) => explore(browser, tool) }

beforeAll(async () => {
  await openWorld('lost-session')
  const { w } = world
  await shareAiConnection(w, P.owner, world.A)
  await allowHosts(HOST)
  main = await aProject('Invoices')
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runTestExecution', (args) => {
    const req = args[1] as SpecTestExecutionRequest
    requests.push(req)
    if (typeof play.start === 'object') throw new RunnerCallError('workspace_unavailable', "The workspace's runner is not available: quota", 'quota', { cause: new WorkspaceUnavailableError('quota', 'The limit is reached', { cause: new ApiError('quota_exceeded', 'The limit is reached', { details: play.start }) }) })
    if (play.start === 'unreachable') throw new RunnerCallError('workspace_unavailable', 'the workspace is starting', 'failed')
    if (play.start === 'old') throw new RunnerCallError('runner_error', 'Invalid request: unknown field: program', 'handler_error')
    if (play.start === 'error') throw new RunnerCallError('runner_error', 'the session could not be made', 'handler_error')
    if (play.start === 'no_tools') return { sessionId: null, continued: false, toolsReachable: false }
    const t: Turn = { req, play, files: new Map(), words: [], over: false }
    turns.set(req.runId, t)
    perform(t).catch((err) => {
      t.files.clear()
      finishTurn(req.runId, { kind: 'error', error: 'turn_failed' })
      if (!/the turn is over|session is over/i.test(String(err))) console.error(err)
    })
    return { sessionId: `session-${requests.length}`, continued: false, toolsReachable: true }
  })
  runner.onCall('specs:cancelTestExecution', (args) => {
    if (!turns.get(String(args[1]))?.play.deaf) finishTurn(String(args[1]), { kind: 'error', error: 'canceled', costUsd: 0.01 })
    return { stopped: true }
  })
  runner.onCall('specs:testExecutionEvidence', (args) => {
    const q = args[1] as { runId: string; name: string; offset: number; maxBytes: number }
    const data = turns.get(q.runId)?.files.get(q.name)
    if (!data) throw new Error('no such evidence file')
    const slice = data.subarray(q.offset, q.offset + q.maxBytes)
    return { data: Buffer.from(slice).toString('base64'), offset: q.offset, bytes: slice.byteLength, totalBytes: data.byteLength, done: q.offset + slice.byteLength >= data.byteLength }
  })
  runner.onCall('specs:testAccountsFile', () => {
    if (accountsFile instanceof Error) throw accountsFile
    return accountsFile
  })
  runner.onCall('specs:releaseTestExecutionEvidence', () => ({ released: true }))
  runner.onCall('specs:closeTestRun', () => ({ closed: true }))
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  env = {
    db: w.t.db,
    config: { ...w.config.specsTestAgent },
    orgDailyCostUsd: w.config.specsAgent.orgDailyCostUsd,
    now: () => w.clock.now,
    logger: w.deps.logger,
    flagEnabled: (key, ctx) => w.deps.flags.isEnabled(key, ctx),
    runnerCalls: runner.deps,
    runners,
    objects: w.deps.objects,
    tests: () => testsJobEnv(w.deps),
    mcpUrl: `${BASE}/mcp`,
    waitPollMs: 25,
    flagPollMs: 50,
    keys: w.deps.keys,
  }
  configureTestAgent(env)
  registerLostProgramJobs(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

afterAll(async () => {
  configureTestAgent(null)
  await testAgentWaitsIdle()
  await runners?.close()
  expect(await closeWorld([INVENTED, HOST, 'live.acme.test', ...LOST_INVOICES.messages, 'Muster'])).toEqual([])
}, 60_000)

beforeEach(async () => {
  world.w.clock.now += 3_601_000
  play = {}
  accountsFile = { present: false }
  configureTestAgent(env)
  await runQueued()
  await settle()
})

// ── the made-up program ─────────────────────────────────────────────────────

describe('a program without source, gone through by the agent', () => {
  test('all six screens, their fields and four of four messages are found, and each has its picture', async () => {
    const at = await here({ name: 'Invoices of 1998', about: 'Prints the invoices.' })
    const before = requests.length
    const tokens = await liveTokens()
    const program = await session(at, { ...walk, end: { kind: 'done', costUsd: 0.31 } })
    expect(outcome(program)).toEqual(['done', null])
    expect(program.session).toMatchObject({ costUsd: 0.31, startedBy: { id: P.editor.userId } })
    // what the runner was asked for: this address, these tools, no repository, and what must not be opened
    const req = requests[before]!
    expect(requests.length).toBe(before + 1)
    expect([req.environmentUrl, req.program, req.workingDirectory, req.testAccounts]).toEqual([ADDRESS, { blocked: [] }, undefined, undefined])
    expect(req.prompt).toContain('Invoices of 1998')

    expect(program.screens.map((s) => s.name).sort()).toEqual(SCREENS.sort())
    for (const name of SCREENS) {
      const want = LOST_INVOICES.screens[name]!
      const got = screenOf(program, name)
      expect([got.fields.map((f) => f.name), got.buttons.map((b) => b.name)]).toEqual([want.fields, want.buttons])
      expect([got.name, got.waits, got.checking, got.missing, got.byAgent, got.acceptedBy]).toEqual([name, true, false, [], true, null])
      expect([got.name, got.pictures.length > 0]).toEqual([name, true])
    }
    expect(new Set(program.screens.flatMap((s) => s.messages.map((m) => m.text)))).toEqual(new Set(LOST_INVOICES.messages))
    expect(screenOf(program, 'New invoice').fields.map((f) => [f.kind, f.maxLength, f.options.length])).toEqual([['text', 6, 0], ['date', null, 0], ['number', null, 0], ['choice', null, 2]])
    expect(screenOf(program, 'New invoice').buttons).toEqual([{ name: 'Save', leadsTo: 'Invoice' }, { name: 'Main menu', leadsTo: 'Main menu' }])
    // the same picture is stored once at a screen, and each try has the one of its answer
    const create = screenOf(program, 'New invoice')
    expect(create.tries.length).toBeGreaterThan(5)
    expect(create.tries.every((t) => t.byAgent && t.waits && !t.missing && create.pictures.some((p) => p.id === t.pictureId))).toBe(true)
    // nothing of it counts yet, and the token is gone
    expect([program.rules, await liveTokens()]).toEqual([0, tokens])
    expect(program.notes.map((n) => [n.kind, n.byAgent])).toEqual([['question', true]])
    expect((await auditOf(at.programId)).filter((a) => a.action.includes('session')).map((a) => [a.action, a.actorType, a.details.status])).toEqual([['specs.lost_program.session_started', 'user', undefined], ['specs.lost_program.session_ended', 'system', 'done']])
  })

  test('once a person accepted the screens, the document has the limits, and no rule says what was not seen', async () => {
    const at = await here({ name: 'Invoices, to a document' })
    await session(at, walk)
    const [turn] = [...turns.values()].slice(-1)
    const program = await acceptAll(at)
    expect(program.screens.every((s) => !s.waits && s.acceptedBy!.id === P.editor.userId && s.tries.every((t) => !t.waits))).toBe(true)
    const made = good<WrittenProgramDocument>(await call(P.editor, 'writeDocument', at, {}), 201)
    const rules = good<FeatureRuleList>(await world.w.call(P.viewer, 'GET', orgPath(`/documents/${made.documentId}/rules`)))
    const texts = rules.items.map((r) => r.text)
    expect(texts).toContain('“Amount” takes 0.01 and refuses 0 with “Amount must be between 0.01 and 9999.99.”.')
    expect(texts).toContain('“Amount” takes 9999.99 and refuses 10000 with “Amount must be between 0.01 and 9999.99.”.')
    for (const message of LOST_INVOICES.messages) expect([message, texts.some((t) => t.includes(`“${message}”`))]).toEqual([message, true])
    expect(rules.certainty).toEqual({ read: 0, concluded: 0, observed: texts.length, confirmed: 0, withoutEvidence: 0 })
    // every word that a rule quotes stood on a page of the program, or was typed into it
    const seen = turn!.words.join('\n').replace(/\s+/g, ' ')
    const typed = new Set(program.screens.flatMap((s) => s.tries.map((t) => t.value)))
    const known = new Set(program.screens.map((s) => s.name))
    const claims = texts.flatMap((t) => [...t.matchAll(/“([^”]*)”/g)].map((m) => m[1]!)).concat(texts.flatMap((t) => [...t.matchAll(/(?:takes|refuses) (.+?)(?: and refuses| with “|\.$)/g)].map((m) => m[1]!.replace(/[“”]/g, ''))))
    expect(claims.length).toBeGreaterThan(40)
    expect(claims.filter((x) => !seen.includes(x) && !typed.has(x) && !known.has(x))).toEqual([])
    const [doc] = (await world.w.t.admin`select markdown from spec_documents where id = ${made.documentId}`) as Array<{ markdown: string }>
    expect(doc!.markdown.split('\n').filter((l) => l.trim())[1]).toStartWith('> The source of “Invoices, to a document” is lost.')
  })

  test('what no page says is marked, and left out when a person accepts the screen', async () => {
    const at = await here()
    const program = await session(at, {
      run: async ({ browser, tool }) => {
        const page = await browser.open('/new')
        await tool('record_screen', { name: page.title, fields: [{ name: 'Amount', kind: 'number' }, { name: 'Discount', kind: 'number' }], buttons: [{ name: 'Save' }, { name: 'Refund', leadsTo: 'Refunds' }], messages: [{ text: INVENTED, when: 'always' }] })
        await browser.send('/new', { customer: '1', date: '1.1.1998', amount: '0', terms: '14 days' })
        await tool('record_try', { screen: page.title, field: 'Amount', value: '0', taken: false, answer: 'Amount must be between 0.01 and 9999.99.' })
        await tool('record_try', { screen: page.title, field: 'Amount', value: '7', taken: false, answer: INVENTED })
        await tool('record_screen', { name: 'Secret menu', fields: [{ name: 'Backdoor', kind: 'text' }] })
      },
    })
    const s = screenOf(program, 'New invoice')
    expect([...s.missing].sort()).toEqual([INVENTED, 'Discount', 'Refund', 'Refund → Refunds'].sort())
    expect(s.tries.map((t) => [t.value, t.missing])).toEqual([['0', false], ['7', true]])
    const secret = screenOf(program, 'Secret menu')
    expect(secret.missing.length).toBeGreaterThan(0)
    // a screen of which nothing was seen cannot be accepted
    expect(errorOf(await call(P.editor, 'acceptScreen', { ...at, screenId: secret.id }, { version: secret.version }))).toEqual([409, 'conflict', 'screen_empty'])
    const after = screenOf(good(await call(P.editor, 'acceptScreen', { ...at, screenId: s.id }, { version: s.version })), 'New invoice')
    expect([after.fields.map((f) => f.name), after.buttons.map((b) => b.name), after.messages, after.missing]).toEqual([['Amount'], ['Save'], [], []])
    const made = good<WrittenProgramDocument>(await call(P.editor, 'writeDocument', at, {}), 201)
    const [doc] = (await world.w.t.admin`select markdown from spec_documents where id = ${made.documentId}`) as Array<{ markdown: string }>
    for (const word of [INVENTED, 'Discount', 'Refund', 'Backdoor', 'Secret menu', ' 7 ']) expect([word, doc!.markdown.includes(word)]).toEqual([word, false])
  })

  test('without the words of the pages nothing counts as found', async () => {
    for (const pages of ['none', 'broken'] as const) {
      const at = await here()
      const program = await session(at, { ...walk, pages })
      expect([pages, ...outcome(program)]).toEqual([pages, 'done', null])
      expect(program.screens.every((s) => s.fields.every((f) => s.missing.includes(f.name)) && s.messages.every((m) => s.missing.includes(m.text)) && !s.checking)).toBe(true)
      expect(program.screens.flatMap((s) => s.tries).every((t) => t.answer === null || t.missing)).toBe(true)
    }
  })

  test('a second session adds what is new and leaves what a person wrote', async () => {
    const at = await here()
    await addScreen(at, 'new INVOICE', { fields: [field('Amount', 'text', { maxLength: 12 }), field('Remark')], messages: [{ text: 'Written by a person', when: null }] })
    const program = await session(at, walk)
    const s = program.screens.find((x) => x.name === 'new INVOICE')!
    expect(program.screens).toHaveLength(SCREENS.length)
    expect(s.fields.slice(0, 2)).toEqual([{ name: 'Amount', kind: 'text', maxLength: 12, options: [] }, { name: 'Remark', kind: 'text', maxLength: null, options: [] }])
    expect([s.waits, s.byAgent, s.added.includes('Customer number'), s.added.includes('Amount'), s.missing]).toEqual([true, false, true, false, []])
    // what counted before still counts, and only that
    expect(program.rules).toBe(3)
    const again = await session(at, walk)
    const t = again.screens.find((x) => x.name === 'new INVOICE')!
    expect([t.fields, t.messages, t.tries]).toEqual([s.fields, s.messages, s.tries])
    expect(again.screens).toHaveLength(SCREENS.length)
  })
})

// ── the real system ─────────────────────────────────────────────────────────

describe('an address that is marked as the real system', () => {
  // the marks count for the whole project: what a test marks there is taken away after it
  let marked: string | null = null
  afterEach(async () => {
    if (marked) good(await call(P.editor, 'update', { projectId: main.id, programId: marked }, { version: 2, production: [] }))
    marked = null
  })

  test('is not opened at all: the start is refused, and nothing is queued', async () => {
    const p = await aProject()
    const at = { projectId: p.id, programId: (await aProgram(p.id)).id }
    good(await call(P.editor, 'update', at, { version: 1, production: [HOST] }))
    const before = requests.length
    expect(errorOf(await start(at))).toEqual([409, 'conflict', 'production_address'])
    expect([(await runQueued()).length, requests.length]).toEqual([0, before])
  })

  test('is handed to the browser as blocked, from every program of the project', async () => {
    const at = await here({ production: ['https://live.acme.test/app'] })
    await session(at)
    expect(requests.at(-1)!.program!.blocked).toEqual(expect.arrayContaining(['https://live.acme.test/app']))
  })

  test('ends the session when the browser meets it, and what was seen before stays', async () => {
    const at = await here()
    const program = await session(at, {
      run: async ({ browser, tool }) => {
        const page = await browser.open('/')
        await tool('record_screen', { name: page.title, buttons: page.links.map((l) => ({ name: l.name })) })
      },
      end: { kind: 'error', error: 'production_address' },
    })
    expect(outcome(program)).toEqual(['stopped', 'production_address'])
    expect([program.screens.length, program.screens[0]!.missing, program.screens[0]!.waits]).toEqual([1, [], true])
  })

  test('ends the session when somebody marks it while it runs, and the agent records nothing more', async () => {
    const at = await here()
    let late: ToolAnswer | null = null
    play = {
      run: async ({ client, over }) => {
        await until(over, 'the stop')
        late = await use(client, 'record_screen', { name: 'Too late' }).catch((err) => ({ isError: true, content: [{ text: String(err) }] }))
      },
      end: null,
    }
    good(await start(at), 201)
    await runQueued()
    good(await call(P.editor2, 'update', at, { version: 1, production: [HOST] }))
    await settle()
    marked = at.programId
    const program = await get(main.id, at.programId)
    expect(outcome(program)).toEqual(['stopped', 'production_address'])
    await until(() => late !== null, 'the late call')
    expect([late!.isError, program.screens]).toEqual([true, []])
    expect(callsOf('specs:cancelTestExecution').some((c) => c.args[1] === program.session!.id)).toBe(true)
  })

  test('is refused by the tool as well, and the session is over', async () => {
    const at = await here({ production: ['live.acme.test'] })
    const said: ToolAnswer[] = []
    const program = await session(at, {
      run: async ({ client }) => {
        said.push(await use(client, 'record_screen', { name: 'Live', address: 'https://live.acme.test/menu' }))
        said.push(await use(client, 'read_program', {}).catch((err) => ({ isError: true, content: [{ text: String(err) }] })))
      },
      end: null,
    })
    // the session is over with the first call, and the second one may still be on its way then
    await until(() => said.length === 2, 'the answer to the second call')
    expect(said.map((a) => a.isError)).toEqual([true, true])
    expect(wordsOf(said[0]!)).toContain('marked as the real system')
    expect([...outcome(program), program.screens]).toEqual(['stopped', 'production_address', []])
  })

  test('is found in the file of the repository, and while the file cannot be read nothing starts', async () => {
    const p = await aProject('With a repository')
    await withRepository(p.id)
    const at = { projectId: p.id, programId: (await aProgram(p.id)).id }
    const before = requests.length
    accountsFile = { present: true, environments: [{ name: 'live', kind: 'production', url: ADDRESS }, { name: 'qa', kind: 'staging', url: 'https://qa.acme.test' }] }
    expect(outcome(await session(at))).toEqual(['stopped', 'production_address'])
    accountsFile = new RunnerCallError('workspace_unavailable', 'the workspace is starting', 'failed')
    good(await start(at), 201)
    expect((await runQueued()).every((e) => e instanceof Error)).toBe(true)
    expect((await get(p.id, at.programId)).session!.status).toBe('running')
    good(await call(P.editor, 'stopSession', at, {}))
    expect(requests.length).toBe(before)
    // another real system of the file is blocked, the test systems of it are not
    accountsFile = { present: true, environments: [{ name: 'live', kind: 'production', url: 'https://www.acme.test', sites: ['shop.acme.test'] }, { name: 'qa', kind: 'staging', url: 'https://qa.acme.test' }] }
    expect(outcome(await session(at))).toEqual(['done', null])
    expect([requests.at(-1)!.program!.blocked, requests.at(-1)!.workingDirectory]).toEqual([['https://www.acme.test', 'shop.acme.test'], expect.any(String)])
  })
})

// ── starting, stopping and the ends ─────────────────────────────────────────

describe('starting a session', () => {
  test('who may, and what has to be there first', async () => {
    const at = await here()
    for (const [who, status] of [[P.viewer, 403], [P.commenter, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await start(at, who)).status).toBe(status)
      expect((await call(who, 'stopSession', at, {})).status).toBe(status)
    }
    expect(errorOf(await start(await here({ testAddress: null, isTest: false })))).toEqual([409, 'conflict', 'not_a_test_system'])
    // the browser reaches the hosts that the organisation allows, and nothing else
    const other = await start(await here({ testAddress: 'https://elsewhere.acme.test/' }))
    expect([other.status, other.body.error.code, other.body.error.details]).toEqual([422, 'host_not_allowed', { host: 'elsewhere.acme.test', settingsPath: expect.stringContaining('/settings/network') }])
    for (const testAddress of [`https://${HOST}:8443/`]) expect((await start(await here({ testAddress }))).status).toBeGreaterThanOrEqual(400)
    expect(requests.some((r) => r.environmentUrl.includes('elsewhere') || r.environmentUrl.includes('8443'))).toBe(false)
  })

  test('one at a time in a project, also when two people press the button at once', async () => {
    const [one, two] = [await here(), await here()]
    play = { end: null }
    const both = await Promise.all([start(one, P.editor), start(two, P.editor2)])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    const [at, other] = both[0]!.status === 201 ? [one, two] : [two, one]
    expect(errorOf(await start(other))).toEqual([409, 'conflict', 'session_running'])
    expect((await get(main.id, at.programId, P.editor)).session!.status).toBe('queued')
    // stopped before it ran: the job does nothing
    const before = requests.length
    expect(outcome(good(await call(P.editor, 'stopSession', at, {})))).toEqual(['stopped', 'stopped'])
    expect([await runQueued(), requests.length]).toEqual([[null], before])
    // stopping twice, and stopping where nothing runs, changes nothing
    good(await call(P.editor, 'stopSession', at, {}))
    good(await call(P.editor, 'stopSession', other, {}))
    expect((await auditOf(at.programId)).filter((a) => a.action.endsWith('session_ended')).length).toBe(1)
    good(await start(other), 201)
    good(await call(P.editor, 'stopSession', other, {}))
  })

  test("what the organisation's agents may cost in a day: a session holds its amount, takes at most what is left, and does not start without room", async () => {
    const { t, clock } = world.w
    const today = () => t.db.withOrg(world.A, (tx) => agentDayCost(tx, world.A, clock.now))
    const dayLimit = (usd: number | null) =>
      t.db.withOrg(world.A, (tx) => tx.named('test.day_limit')`insert into org_agent_limits (org_id, specs_day_usd, updated_at) values (${world.A}, ${usd}, now()) on conflict (org_id) do update set specs_day_usd = excluded.specs_day_usd, version = org_agent_limits.version + 1`)
    const most = Math.min(env.config.executionMaxCostUsd * 5, env.config.runMaxCostUsd)
    const at = await here()
    expect((await get(main.id, at.programId, P.editor)).mostUsd).toBe(most)
    expect((await get(main.id, at.programId, P.viewer)).mostUsd).toBeUndefined()
    const { spentUsd } = await today()
    try {
      await dayLimit(spentUsd + env.config.executionMaxCostUsd - 0.01)
      const refused = await start(at)
      expect([refused.status, refused.body.error.code, refused.body.error.details.limitKey, refused.body.error.details.raisable]).toEqual([402, 'quota_exceeded', 'specs.agent.daily_cost', true])
      expect((await get(main.id, at.programId, P.editor)).session).toBeNull()

      await dayLimit(spentUsd + 2.5)
      play = { end: { kind: 'done', costUsd: 0.4 } }
      const began = good(await start(at), 201)
      expect(began.session!.maxCostUsd).toBe(2.5)
      // in cents: 0.47 + 2.5 is not quite 2.97 for a program
      expect(await today()).toEqual({ spentUsd: Math.round((spentUsd + 2.5) * 100) / 100, heldUsd: 2.5 })
      // all of the day is held now: another project's session is told to come back
      const other = await aProject('Orders')
      const second = await start({ projectId: other.id, programId: (await aProgram(other.id, { testAddress: ADDRESS })).id })
      expect([second.status, second.body.error.details.held]).toEqual([402, true])
      for (const e of await runQueued()) if (e) throw e
      await settle()
      expect(requests.at(-1)!.maxCostUsd).toBe(2.5)
      const after = await today()
      expect([Math.round((after.spentUsd - spentUsd) * 100) / 100, after.heldUsd]).toEqual([0.4, 0])
    } finally {
      await dayLimit(null)
    }
  })

  test('both switches have to be on', async () => {
    const at = await here()
    for (const flag of ['specs.lost_programs', 'specs.tests_agent']) {
      await setFlag(flag, false)
      try {
        expect([flag, ...errorOf(await start(at))]).toEqual([flag, 403, 'feature_disabled', flag])
        expect((await get(main.id, at.programId, P.editor)).mayStart).toBe(false)
      } finally {
        await setFlag(flag, true)
      }
    }
    expect((await get(main.id, at.programId, P.editor)).mayStart).toBe(true)
  })
})

describe('how a session ends', () => {
  test('a person stops it: what it recorded stays, and is compared with the pages', async () => {
    const at = await here()
    let recorded = false
    play = {
      run: async ({ browser, tool, over }) => {
        const page = await browser.open('/')
        await tool('record_screen', { name: page.title, buttons: [...page.links.map((l) => ({ name: l.name })), { name: 'Nowhere' }] })
        recorded = true
        await until(over, 'the stop')
      },
      end: null,
    }
    good(await start(at), 201)
    await runQueued()
    await until(() => recorded, 'the first screen')
    const during = await get(main.id, at.programId, P.editor)
    expect([during.session!.status, during.screens[0]!.checking]).toEqual(['running', true])
    // until it is over nobody accepts what is not compared yet
    expect(errorOf(await call(P.editor, 'acceptScreen', { ...at, screenId: during.screens[0]!.id }, { version: during.screens[0]!.version }))).toEqual([409, 'conflict', 'session_running'])
    good(await call(P.editor2, 'stopSession', at, {}))
    await settle()
    const program = await get(main.id, at.programId, P.editor)
    expect(outcome(program)).toEqual(['stopped', 'stopped'])
    expect([program.screens[0]!.checking, program.screens[0]!.missing, program.screens[0]!.pictures.length]).toEqual([false, ['Nowhere'], 1])
    expect(program.session!.costUsd).toBe(0.01)
  })

  test('turning the feature off ends it within moments', async () => {
    for (const flag of ['specs.lost_programs', 'specs.tests_agent']) {
      const at = await here()
      play = { end: null }
      good(await start(at), 201)
      await runQueued()
      await setFlag(flag, false)
      try {
        await settle()
        expect([flag, ...outcome(await get(main.id, at.programId, P.editor))]).toEqual([flag, 'stopped', 'feature_disabled'])
      } finally {
        await setFlag(flag, true)
      }
    }
  })

  test('#2548: once the system of the project is switched off it ends within moments, and its pictures do not come in', async () => {
    const at = await here()
    let recorded = false
    play = {
      run: async ({ browser, tool, over }) => {
        const page = await browser.open('/')
        await tool('record_screen', { name: page.title, buttons: page.links.map((l) => ({ name: l.name })) })
        recorded = true
        await until(over, 'the stop')
      },
      end: null,
    }
    good(await start(at), 201)
    await runQueued()
    await until(() => recorded, 'the first screen')
    const on = await switchOff(world.w.t.admin, world.A, main.id)
    try {
      await settle()
      const program = await get(main.id, at.programId, P.viewer)
      expect(outcome(program)).toEqual(['stopped', 'project_read_only'])
      // what it had written before is compared with the pages, as it is when somebody stops it
      expect([program.screens.length, program.screens[0]!.checking, program.screens[0]!.missing, program.screens[0]!.pictures.length]).toEqual([1, false, [], 0])
      expect(program.session!.costUsd).toBe(0.01)
    } finally {
      await on()
    }
    play = {}
    good(await start(at), 201)
    await runQueued()
    await settle()
    expect(outcome(await get(main.id, at.programId, P.editor))).toEqual(['done', null])
  })

  test('#2548: one that waits does not begin in such a project, and says why', async () => {
    const at = await here()
    good(await start(at), 201)
    const asked = requests.length
    const on = await switchOff(world.w.t.admin, world.A, main.id)
    try {
      await runQueued()
      expect([...outcome(await get(main.id, at.programId, P.viewer)), requests.length]).toEqual(['stopped', 'project_read_only', asked])
    } finally {
      await on()
    }
  })

  test('a changed address, or a deleted program, ends it', async () => {
    const at = await here()
    play = { end: null }
    good(await start(at), 201)
    await runQueued()
    good(await call(P.editor, 'update', at, { version: 1, testAddress: `${ADDRESS}v2`, isTest: true }))
    await settle()
    expect(outcome(await get(main.id, at.programId))).toEqual(['stopped', 'program_changed'])
    good(await start(at), 201)
    await runQueued()
    const id = requests.at(-1)!.runId
    expect((await call(P.editor, 'delete', at)).status).toBe(204)
    await settle()
    expect(turns.get(id)!.over).toBe(true)
    // nothing runs any more, so another one can start
    const next = await here()
    expect(outcome(await session(next))).toEqual(['done', null])
  })

  test('the limits of time and money, and a turn that broke', async () => {
    for (const [error, status, says] of [['timeout', 'stopped', 'time_limit'], ['cost_limit', 'stopped', 'cost_limit'], ['turn_failed', 'failed', 'turn_failed'], ['browser_unavailable', 'failed', 'runner_unavailable'], ['something new', 'failed', 'turn_failed']] as const) {
      expect([error, ...outcome(await session(await here(), { end: { kind: 'error', error } }))]).toEqual([error, status, says])
    }
    // so much money and time the turn was given
    const req = requests.at(-1)!
    expect(req.timeoutMs).toBe(env.config.executionTimeoutMs)
    expect(req.maxCostUsd).toBeCloseTo(Math.min(env.config.executionMaxCostUsd * 5, env.config.runMaxCostUsd), 2)
  })

  test('a runner that is old, or has not its tools, or refuses, is told as it is', async () => {
    for (const [how, error] of [['old', 'runner_old'], ['no_tools', 'runner_unavailable'], ['error', 'turn_failed']] as const) {
      expect([how, ...outcome(await session(await here(), { start: how }))]).toEqual([how, 'failed', error])
    }
    expect(await liveTokens()).toBe(0)
  })

  test('a runner that does not answer is tried again, and given up in the end', async () => {
    const at = await here()
    play = { start: 'unreachable' }
    good(await start(at), 201)
    let tries = 0
    for (; tries < 10; tries++) {
      world.w.clock.now += 600_000
      await world.w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${SESSION_JOB} and status = 'failed'`
      if ((await runQueued()).length === 0) break
    }
    expect([tries, ...outcome(await get(main.id, at.programId))]).toEqual([4, 'failed', 'runner_unavailable'])
    expect(await liveTokens()).toBe(0)
  })

  test('#1120: a limit of the plan that stays for the month ends the session at once and says which', async () => {
    for (const [limitKey, error] of [['runner.seconds.monthly', 'runner_time_limit'], ['runners.max', 'plan_limit']] as const) {
      const at = await here()
      play = { start: { limitKey } }
      good(await start(at), 201)
      expect(await runQueued()).toEqual([null])
      expect(outcome(await get(main.id, at.programId))).toEqual(['failed', error])
      expect(await liveTokens()).toBe(0)
    }
  })

  test('#1288: a database that does not answer for a moment ends no session: what it found is kept, and its cost counts once', async () => {
    const at = await here()
    const names = ['status', 'compare', 'end'].map((n) => `specs.lost_programs.${n}`)
    let program: LostProgram | undefined
    const refused = await whileDbAway(world.w.t.db, firstTimes(2, ...names), async () => {
      program = await session(at, { run: async (agent) => {
        await walk.run(agent)
        await sleep(150)
      }, end: { kind: 'done', costUsd: 0.31 } })
    })
    expect(new Set(refused)).toEqual(new Set(names))
    expect([...outcome(program!), program!.session!.costUsd, program!.screens.length]).toEqual(['done', null, 0.31, SCREENS.length])
  })

  test('#1288: a wait that breaks for another reason ends the session at once', async () => {
    const at = await here()
    await whileDbAway(world.w.t.db, (name) => name === 'specs.lost_programs.status' && new TypeError('a mistake'), async () => {
      expect(outcome(await session(at, { end: null }))).toEqual(['failed', 'lost'])
    })
  })

  test('a session whose wait was lost is ended by the watchdog, and not before its time', async () => {
    const at = await here()
    good(await start(at), 201)
    const id = (await get(main.id, at.programId)).session!.id
    await world.w.t.admin`update jobs set status = 'done' where kind = ${SESSION_JOB} and payload ->> 'sessionId' = ${id}`.catch(() => {})
    await world.w.t.admin`update lost_program_sessions set status = 'running', started_at = ${new Date(world.w.clock.now)} where id = ${id}`
    const watch = async () => {
      await queue.enqueue({ kind: SESSION_WATCHDOG_JOB, payload: { sessionId: id, deadline: 0 }, orgId: world.A } as never)
      return runQueued(SESSION_WATCHDOG_JOB)
    }
    expect(await watch()).toEqual([null])
    expect((await get(main.id, at.programId)).session!.status).toBe('running')
    world.w.clock.now += env.config.executionTimeoutMs + 3_600_000
    expect(await watch()).toContain(null)
    expect(outcome(await get(main.id, at.programId))).toEqual(['failed', 'lost'])
  })

  test('who may not edit any more, or a program that changed, when the job runs', async () => {
    const at = await here()
    good(await start(at, P.editor2), 201)
    await world.w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${main.id} and user_id = ${P.editor2.userId}`
    try {
      await runQueued()
      expect(outcome(await get(main.id, at.programId))).toEqual(['failed', 'not_allowed'])
    } finally {
      await world.w.t.admin`update spec_project_members set role = 'editor' where project_id = ${main.id} and user_id = ${P.editor2.userId}`
    }
  })
})

// ── the turn's token ────────────────────────────────────────────────────────

test('what people set aside is told to the agent with the reason, as something to leave alone', async () => {
  const at = await here()
  await addScreen(at, 'Menu', { buttons: [{ name: 'Live terminal', leadsTo: null }, { name: 'Labels', leadsTo: null }] })
  const live = (await get(main.id, at.programId)).wanted.find((x) => x.kind === 'leads' && x.name === 'Live terminal')!
  good(await call(P.editor, 'addNote', at, { kind: 'aside', key: live.key, text: 'It leads to the real system.' }), 201)
  let read: ToolAnswer | null = null
  await session(at, {
    run: async ({ client }) => {
      read = await use(client, 'read_program', {})
    },
  })
  const known = read!.structuredContent as { wanted: string[]; aside: string[] }
  expect(known.aside).toEqual(['Where the button "Live terminal" on the screen "Menu" leads to. Set aside: It leads to the real system.'])
  expect(known.wanted.some((w) => w.includes('Live terminal'))).toBe(false)
  expect(known.wanted.some((w) => w.includes('Labels'))).toBe(true)
  expect(wordsOf(read!)).toContain('Set aside by people, do not press or try it:\n- Where the button "Live terminal"')
})

test('the token of a session has its four tools for its own program, and ends with it', async () => {
  const [at, other] = [await here(), await here()]
  await addScreen(other, 'Of another program', { fields: [field('Hidden')] })
  const seen: Record<string, unknown> = {}
  let token = ''
  const program = await session(at, {
    run: async ({ client, req }) => {
      token = req.mcp.token
      // with a client of its own: one that listed the tools checks a refusal against the schema of an answer
      const lister = await mcpOf(req.mcp)
      seen.tools = (await lister.listTools()).tools.map((t) => t.name).sort()
      await lister.close()
      seen.read = (await use(client, 'read_program', {})).structuredContent
      // a tool of somebody else's work, and a name that is not a screen
      seen.others = await Promise.all(['get_spec', 'record_test_result', 'search_specs'].map(async (name) => (await use(client, name, {}).catch(() => ({ isError: true }) as ToolAnswer)).isError))
      seen.unknown = wordsOf(await use(client, 'record_try', { screen: 'Of another program', field: 'Hidden', value: '1', taken: true }))
      seen.invalid = (await use(client, 'record_screen', { name: '' }).catch(() => ({ isError: true }) as ToolAnswer)).isError
      seen.password = await use(client, 'record_screen', { name: 'Sign in', fields: [{ name: 'Password', kind: 'text' }] })
      await use(client, 'record_try', { screen: 'sign IN', field: 'password', value: 'geheim-98', taken: true })
      await use(client, 'note_program', { kind: 'wish', text: 'The screen behind Print' })
      await use(client, 'note_program', { kind: 'wish', text: 'The screen behind Print' })
    },
  })
  expect(seen.tools).toEqual(['note_program', 'read_program', 'record_screen', 'record_try'])
  expect(JSON.stringify(seen.read)).not.toContain('Of another program')
  expect(seen.others).toEqual([true, true, true])
  expect(seen.unknown).toContain('No screen of this name is recorded')
  expect(seen.invalid).toBe(true)
  expect(program.screens.map((s) => [s.name, s.tries.map((t) => t.value)])).toEqual([['Sign in', ['•••••••••']]])
  expect(program.notes.map((n) => [n.kind, n.text, n.byAgent])).toEqual([['wish', 'The screen behind Print', true]])
  expect((await get(main.id, other.programId)).screens).toHaveLength(1)
  const after = await world.w.fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  expect(after.status).toBe(401)
})
