/**
 * RUN-08 on a running runner: the real runner in `platform` mode against the fake platform (heartbeat every 30 s
 * scaled by `NEXGILE_RUNNER_TEST_TIME_SCALE=0.05`, so 1.5 s, and the person's hold 3 s) and OPS-01's fake GitHub
 * (`acme-dev/hello-world`, trusted at HEAD before any thread starts). The fake model plays the coordinator (a
 * message `DURABLE_<KIND> please` starts a thread whose task is `DURABLETASK_<KIND>`) and each thread, whose plan
 * depends on its kind: finish, hold its turn until the test lets it go, ask the person, or never answer.
 *
 * Covers the acceptance criteria that need a runner: the register answer's idle settings are logged and not
 * overridden; a person's client is counted, and a person's request is `person_active` within 5 s and idle (with
 * `idleSince`) once its hold passes; a platform service's request is neither; two members act on one project and
 * neither is read-only; a thread finishes with every client gone (busy with `thread_working` meanwhile), its
 * `thread.finished` reaches the platform once even though an events send was refused; a thread that asks the person
 * sends `thread.needs_you` within 5 s; a heartbeat outage stops no work and the first beat after it carries the
 * state as it is then; while `cloud.tasks.start` is off a scheduled time is counted missed and does not run, once on
 * the next one runs, and `nextWakeAt` is that time less 60 s; a runner killed mid-turn is resumed by itself at its
 * next start (the thread is told the runner stopped), finishes, and its record keeps the resume; a drain
 * (`desiredState: 'stopped'`) reports `draining`, refuses new connections with 403, exits 0 and the next start
 * resumes the thread it cut off, and a scheduled time while it was stopped runs late, once; a thread cut
 * off 4 times is resumed 3 times, then `thread.resume_limit` reaches the platform and Resume is still offered.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { projectThreadsPaths } from '@nexgile/shared/threads'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../infra/dev/fake-github/server.ts'
import { connectRpc, probeUpgrade, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

const REPO = 'acme-dev/hello-world'
const FAKE_MODEL = 'fake-model'
const RESUMED_WORDS = 'The cloud runner stopped while you were working'

function tool(command: string, args: string[]): boolean {
  return spawnSync(command, args, { encoding: 'utf8' }).status === 0
}
const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : !tool('git', ['--version']) ? 'git is not installed'
  : null
if (skipReason) console.log(`durable-threads.test: skipped, ${skipReason}`)

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 30_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (performance.now() > end) throw new Error(`${what}: still ${JSON.stringify(value)?.slice(0, 2_000)}`)
    await Bun.sleep(100)
  }
}

/** Waits until the wall clock reaches `at` (epoch ms). */
async function sleepUntil(at: number): Promise<void> {
  const wait = at - Date.now()
  if (wait > 0) await Bun.sleep(wait)
}

interface Report { outcome: string; summary?: string }
interface Thread {
  id: string
  title: string
  task: string
  sessionId?: string
  running?: boolean
  resolvedAt?: string
  stopped?: { reason: string; at: string }
  lastReport?: { at: string; report: Report }
  autoResumes?: string[]
}
type Plan = 'finish' | 'hold' | 'ask' | 'hang'
type Beat = RunnerHeartbeat

describe.skipIf(!!skipReason)('RUN-08 on a running runner', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  let projectId: string
  let projectSlug: string
  let owner: RpcConn | undefined
  let editor: RpcConn | undefined
  const ownerSub = randomUUID()
  const editorSub = randomUUID()
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const checkout = join(dirs.workspace, ...REPO.split('/'))
  const bunDir = dirname(unprivilegedBun())
  /** Startup times (spawn to /ready) and kill-to-resumed times, for the closing comment. */
  const timings: Record<string, number[]> = { ready: [], killToResumed: [] }

  // The thread's plan per kind; `hold` turns wait for `release(kind)`.
  const plans: Record<string, { first: Plan; resumed: Plan }> = {
    NOCLIENT: { first: 'hold', resumed: 'finish' },
    ASK: { first: 'ask', resumed: 'finish' },
    OUTAGE: { first: 'hold', resumed: 'finish' },
    KILL: { first: 'hang', resumed: 'finish' },
    DRAIN: { first: 'hang', resumed: 'finish' },
    LIMIT: { first: 'hang', resumed: 'hang' },
    PERSONSTOP: { first: 'hang', resumed: 'finish' },
  }
  const holds = new Map<string, { promise: Promise<void>; release: () => void }>()
  const hold = (kind: string) => {
    let entry = holds.get(kind)
    if (!entry) {
      let release = () => {}
      const promise = new Promise<void>(resolve => { release = resolve })
      entry = { promise, release }
      holds.set(kind, entry)
    }
    return entry
  }
  const release = (kind: string) => hold(kind).release()
  const never = new Promise<void>(() => {})
  /** Thread requests per kind: [first or resumed, when]. */
  const threadRequests: Array<{ kind: string; resumed: boolean; at: number }> = []
  const asked: number[] = []
  /** Scheduled prompts the model was asked to run: marker and when. */
  const scheduledRuns: Array<{ marker: string; at: number }> = []

  const credentialDirs: string[] = []
  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'run08-cred-'))
    credentialDirs.push(dir)
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  const start = async () => {
    const next = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${bunDir}${delimiter}${process.env.PATH ?? ''}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: gh.webUrl,
        NEXGILE_GIT_CREDENTIAL_SOCKET: join(dirs.root, 'git.sock'),
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm?.baseUrl),
      },
    })
    timings.ready!.push(Math.round(await next.waitReady(60_000)))
    return next
  }

  const connect = async (role: 'owner' | 'editor', sub: string) => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    return conn
  }
  const connectAll = async () => {
    owner = await connect('owner', ownerSub)
    editor = await connect('editor', editorSub)
  }
  const closeAll = async () => {
    for (const conn of [owner, editor]) await conn?.close().catch(() => {})
    owner = undefined
    editor = undefined
  }
  const restart = async (signal: NodeJS.Signals = 'SIGTERM') => {
    await closeAll()
    await runner.stop(signal)
    runner = await start()
  }

  /** The project's threads, read from its folder (no client needed, and no person request that keeps it busy). */
  let workspaceRoot = ''
  const threadsFile = () => projectThreadsPaths(workspaceRoot, projectSlug).threads
  const threads = (): Thread[] => {
    try {
      return (JSON.parse(readFileSync(threadsFile(), 'utf8')) as { threads: Thread[] }).threads
    } catch {
      return []
    }
  }
  const threadOf = (kind: string) => threads().find(t => t.task.includes(`DURABLETASK_${kind}`))
  const beats = (from = 0): Beat[] => platform.heartbeats().slice(from)
  const platformEvents = (type: string) => platform.runnerEvents().filter(e => e.type === type)

  /** Sends a project chat message and waits for the thread the coordinator starts for it. */
  const startThread = async (kind: string): Promise<Thread> => {
    if (!owner) await connectAll()
    await owner!.invoke('threads:sendMessage', wsId, projectId, `DURABLE_${kind} please`)
    return until(`a thread for ${kind}`, () => threadOf(kind), t => !!t, 60_000) as Promise<Thread>
  }
  const requestsOf = (kind: string, resumed?: boolean) => threadRequests.filter(r => r.kind === kind && (resumed === undefined || r.resumed === resumed))

  /** A Once task (UTC) at `at`, made by the owner. */
  const onceAt = async (at: number, marker: string): Promise<string> => {
    const d = new Date(at)
    if (!owner) await connectAll()
    const created = await owner!.invoke<{ id: string }>('automations:createSchedule', {
      workspaceId: wsId,
      name: marker,
      prompt: `${marker}: say pong.`,
      cron: `${d.getUTCMinutes()} ${d.getUTCHours()} ${d.getUTCDate()} ${d.getUTCMonth() + 1} *`,
      timezone: 'UTC',
      runAt: d.toISOString(),
    })
    return created.id
  }
  /** The first minute boundary at least `leadMs` from now. */
  const nextMinute = (leadMs: number) => Math.ceil((Date.now() + leadMs) / 60_000) * 60_000

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    mkdirSync(runnerTmp, { recursive: true })
    giveToChild(runnerTmp)
    platform = await startFakePlatform({
      heartbeatSeconds: 30,
      idleStopMinutes: 45,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: (body): FakeTurn | undefined => {
        const startTool = offeredToolName(body, /start_thread$/)
        if (startTool) {
          if (lastMessageRole(body) !== 'user') return { content: 'Started a thread.' }
          const text = lastUserText(body)
          const at = text.lastIndexOf('<event source="person"')
          const kind = /DURABLE_([A-Z]+) please/.exec(at >= 0 ? text.slice(at) : '')?.[1]
          if (kind) return { toolCalls: [{ name: startTool, arguments: { title: `Durable ${kind.toLowerCase()}`, task: `DURABLETASK_${kind}: say hello.` } }] }
          return { content: 'NO_REPLY' }
        }
        const report = offeredToolName(body, /report_to_project$/)
        if (report) {
          if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
          const kind = /DURABLETASK_([A-Z]+)/.exec(allMessagesText(body))?.[1]
          const plan = kind ? plans[kind] : undefined
          if (!kind || !plan) return undefined
          const resumed = lastUserText(body).includes(RESUMED_WORDS)
          threadRequests.push({ kind, resumed, at: Date.now() })
          const finish = { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Said hello.', did: 'Said hello.' } }] }
          switch (resumed ? plan.resumed : plan.first) {
            case 'finish': return finish
            case 'hold': return { ...finish, holdUntil: hold(kind).promise }
            case 'ask':
              asked.push(Date.now())
              return { toolCalls: [{ name: report, arguments: { outcome: 'blocked', summary: 'Which greeting?', did: 'Nothing yet.', question: { text: 'Which greeting should I use?', suggestions: ['Hello', 'Hi'] } } }] }
            case 'hang': return { content: 'Working on it.', holdUntil: never }
          }
        }
        const marker = /(SCHEDULED_[A-Z0-9]+): say pong/.exec(lastUserText(body))?.[1]
        if (marker && Array.isArray(body?.tools) && body.tools.length > 0 && lastMessageRole(body) === 'user') {
          scheduledRuns.push({ marker, at: Date.now() })
          return { content: 'Pong.' }
        }
        return undefined
      },
    })
    runner = await start()
    wsId = String(events(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    const stored = JSON.parse(readFileSync(join(dirs.config, 'config.json'), 'utf8')) as { workspaces: Array<{ id: string; rootPath: string }> }
    workspaceRoot = stored.workspaces.find(w => w.id === wsId)!.rootPath
    await connectAll()
    const projects = await owner!.invoke<Array<{ config: { id: string; slug: string; workingDirectory?: string } }>>('projects:get', wsId)
    const project = projects.find(p => p.config.workingDirectory === checkout)!.config
    projectId = project.id
    projectSlug = project.slug
    const head = (await owner!.invoke<{ headSha: string }>('cloud-workspace:get-trust-summary', checkout)).headSha
    await owner!.invoke('cloud-workspace:trust-repository', checkout, head)
    await owner!.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner!.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-run08-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner!.invoke('LLM_Connection:setDefault', 'fake-llm')
    await owner!.invoke('threads:setSettings', { exploreOnFirstOpen: false, maxAtOnce: 3, defaultIsolation: 'folder' })
    await owner!.invoke('threads:updateProjectSettings', wsId, projectId, { startPolicy: 'start' })
  }, 180_000)

  afterAll(async () => {
    for (const entry of holds.values()) entry.release()
    await closeAll()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
    for (const dir of credentialDirs) rmSync(dir, { recursive: true, force: true })
    console.log(`durable-threads.test timings (ms): ${JSON.stringify(timings)}`)
  })

  it('logs the idle settings the platform gave; a person counts as a client, and a request of theirs is busy, then idle', async () => {
    expect(events(runner.output(), 'runner.idle_settings')).toEqual([{ idleStopMinutes: 45, appliedBy: 'platform', heartbeatSeconds: 30 }])
    // Settle: nothing busy, both people connected
    await until('an idle beat', () => beats().at(-1), b => b?.busy === false && b.activeClients === 2, 30_000)
    const from = beats().length
    const asked = performance.now()
    await owner!.invoke('threads:getProject', wsId, projectId)
    const busy = await until('a person_active beat', () => beats(from).find(b => b.busyReasons.includes('person_active')), b => !!b, 5_000)
    expect(performance.now() - asked).toBeLessThan(5_000)
    expect(busy).toMatchObject({ state: 'busy', busy: true, busyReasons: ['person_active'], idleSince: null, activeClients: 2 })
    expect(Date.parse(busy!.lastActivityAt!)).toBeGreaterThan(Date.now() - 10_000)
    // The hold is 60 s scaled to 3 s: then idle, with idleSince. Look only after the busy beat: an idle beat sent just
    // before the request reached the runner can land after `from` too.
    const afterBusy = from + beats(from).indexOf(busy!) + 1
    const idle = await until('idle again', () => beats(afterBusy).find(b => !b.busy && b.idleSince !== null), b => !!b, 15_000)
    expect(performance.now() - asked).toBeGreaterThan(2_500)
    expect(idle).toMatchObject({ state: 'ready', busyReasons: [], activeClients: 2 })
    expect(Date.parse(idle!.idleSince!)).toBeGreaterThanOrEqual(Date.parse(busy!.lastActivityAt!))
    expect(events(runner.output(), 'activity.changed')).toContainEqual({ busy: true, reasons: ['person_active'], activeClients: 2 })
  }, 60_000)

  it('a platform service\'s request and connection count neither as a person nor as a client', async () => {
    // A test before this one may just have reconnected both people (`--randomize`, DSK-13): their requests keep the
    // runner person_active for the hold (60 s scaled to 3 s), so wait it out, then for an idle beat with both
    await Bun.sleep(3_500)
    await until('idle', () => beats().at(-1), b => b?.busy === false && b.activeClients === 2, 15_000)
    const service = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'test', actSub: ownerSub }), { workspaceId: wsId })
    try {
      const from = beats().length
      expect(await service.invoke<unknown>('test:echo', 1)).toMatchObject({ args: [1], principal: { kind: 'platform', sub: 'platform:test' } })
      await until('two beats', () => beats(from), b => b.length >= 2, 10_000)
      expect(beats(from).every(b => !b.busyReasons.includes('person_active') && b.activeClients === 2)).toBe(true)
    } finally {
      await service.close()
    }
  }, 30_000)

  it('two members act on one project at once: neither is read-only', async () => {
    const [a, b] = await Promise.all([
      owner!.invoke<{ runningElsewhere?: boolean }>('threads:getProject', wsId, projectId),
      editor!.invoke<{ runningElsewhere?: boolean }>('threads:getProject', wsId, projectId),
    ])
    expect(a.runningElsewhere).toBeUndefined()
    expect(b.runningElsewhere).toBeUndefined()
    await Promise.all([
      owner!.invoke('threads:sendMessage', wsId, projectId, 'A note from the owner.'),
      editor!.invoke('threads:sendMessage', wsId, projectId, 'A note from the editor.'),
    ])
    expect((await editor!.invoke<{ runningElsewhere?: boolean }>('threads:getProject', wsId, projectId)).runningElsewhere).toBeUndefined()
  }, 60_000)

  it('a thread finishes with every client gone; thread.finished reaches the platform once, though an events send was refused', async () => {
    const thread = await startThread('NOCLIENT')
    await until('its turn running', () => requestsOf('NOCLIENT').length, n => n > 0, 60_000)
    // Refuse the next events send once (503): the outbox sends the same events again
    const refused: string[] = []
    platform.route('POST', '/internal/v1/runner/events', async req => {
      const body = await req.json() as { events?: Array<{ id: string }> }
      refused.push(...(body.events ?? []).map(e => e.id))
      platform.unroute('POST', '/internal/v1/runner/events')
      return Response.json({ error: 'unavailable' }, { status: 503 })
    })
    await closeAll()
    const from = beats().length
    await until('busy with thread_working and no client', () => beats(from).at(-1), b => !!b?.busyReasons.includes('thread_working') && b.activeClients === 0, 10_000)
    release('NOCLIENT')
    const done = await until('the report', () => threads().find(t => t.id === thread.id), t => t?.lastReport?.report.outcome === 'finished', 30_000)
    expect(done?.running).toBeFalsy()
    const finished = await until('thread.finished at the platform', () => platformEvents('thread.finished').filter(e => e.threadId === thread.id), e => e.length > 0, 30_000)
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({ title: 'Durable noclient', data: {} })
    // The refused batch arrived later, each event once; no event id twice
    await until('the refused batch sent again', () => refused.length > 0 && refused.every(id => platform.runnerEvents().some(e => e.id === id)), ok => ok, 30_000)
    const ids = platform.runnerEvents().map(e => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    // Nothing works any more: idle
    await until('idle after the thread', () => beats().at(-1), b => b?.busy === false && b.activeClients === 0, 15_000)
    await connectAll()
  }, 120_000)

  it('a thread that asks the person sends thread.needs_you within 5 s', async () => {
    const thread = await startThread('ASK')
    await until('its question', () => asked.length, n => n > 0, 60_000)
    const all = await until('thread.needs_you at the platform', () => platform.runnerEvents().filter(e => e.threadId === thread.id), e => e.some(x => x.type === 'thread.needs_you'), 10_000)
    const needs = all.filter(e => e.type === 'thread.needs_you')
    expect(Date.parse(String(needs[0]!.at)) - asked[0]!).toBeLessThan(5_000)
    expect(needs[0]).toMatchObject({ title: 'Durable ask', data: { reason: 'question' } })
    // A thread waiting on the person keeps nothing busy
    await until('not thread_working', () => beats().at(-1), b => !!b && !b.busyReasons.includes('thread_working'), 15_000)
  }, 90_000)

  it('a heartbeat and events outage stops no work; after it the next beat carries the state as it is then, and each event arrives once', async () => {
    const thread = await startThread('OUTAGE')
    await until('its turn running', () => requestsOf('OUTAGE').length, n => n > 0, 60_000)
    let refusedBeats = 0
    const refusedEvents = new Set<string>()
    platform.route('POST', '/internal/v1/runner/heartbeat', () => { refusedBeats++; return Response.json({ error: 'unavailable' }, { status: 503 }) })
    platform.route('POST', '/internal/v1/runner/events', async req => {
      for (const e of ((await req.json()) as { events?: Array<{ id: string }> }).events ?? []) refusedEvents.add(e.id)
      return Response.json({ error: 'unavailable' }, { status: 503 })
    })
    await until('a refused beat', () => refusedBeats, n => n > 0, 10_000)
    const from = beats().length
    const eventsBefore = platform.runnerEvents().length
    release('OUTAGE')
    await until('the report during the outage', () => threads().find(t => t.id === thread.id), t => t?.lastReport?.report.outcome === 'finished', 30_000)
    // RUN08_OUTAGE_MS=600000 runs the issue's 10 minutes (a scratch run); the suite keeps it short
    await Bun.sleep(Number(process.env.RUN08_OUTAGE_MS) || 5_000)
    await until('more refused beats and a refused events send', () => [refusedBeats, refusedEvents.size], ([b, e]) => b! >= 3 && e! > 0, 30_000)
    expect(beats(from)).toEqual([])
    expect(platform.runnerEvents().length).toBe(eventsBefore)
    platform.unroute('POST', '/internal/v1/runner/heartbeat')
    platform.unroute('POST', '/internal/v1/runner/events')
    const after = await until('a beat after the outage', () => beats(from), b => b.length > 0, 30_000)
    expect(after[0]!.busyReasons).not.toContain('thread_working')
    expect(events(runner.output(), 'runner.heartbeat').some(e => e.result === 'failed' && e.status === 503)).toBe(true)
    // The runner logs a beat's result once the platform has answered it, a moment after the platform saw the beat
    // (read at once, it failed 1 full run in 7, DSK-13)
    await until('the beat after the outage in the log', () => events(runner.output(), 'runner.heartbeat').some(e => e.result === 'ok' && Number(e.after) >= 3), ok => ok, 10_000)
    // Every event refused during the outage arrives, once
    await until('the refused events', () => [...refusedEvents].every(id => platform.runnerEvents().some(e => e.id === id)), ok => ok, 60_000)
    const ids = platform.runnerEvents().map(e => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(platformEvents('thread.finished').filter(e => e.threadId === thread.id)).toHaveLength(1)
  }, 900_000)

  it('while cloud.tasks.start is off a scheduled time is counted missed and does not run; once on, the next one runs', async () => {
    platform.setHeartbeatAnswer({ disabledFeatures: ['cloud.tasks.start'] })
    await until('the switch read', () => events(runner.output(), 'runner.features'), e => e.some(x => (x.disabled as string[] | undefined)?.includes('cloud.tasks.start')), 10_000)
    const offAt = nextMinute(10_000)
    const offId = await onceAt(offAt, 'SCHEDULED_OFF')
    const from = beats().length
    const wake = await until('nextWakeAt', () => beats(from).at(-1), b => !!b?.nextWakeAt, 10_000)
    expect(wake!.nextWakeAt).toBe(new Date(offAt - 60_000).toISOString())
    await sleepUntil(offAt + 4_000)
    expect(scheduledRuns.filter(r => r.marker === 'SCHEDULED_OFF')).toEqual([])
    expect(events(runner.output(), 'schedule.missed')).toContainEqual(expect.objectContaining({ matcherId: offId, due: new Date(offAt).toISOString(), count: 1, reason: 'switched_off' }))
    platform.setHeartbeatAnswer(null)
    await until('the switch back on', () => events(runner.output(), 'runner.features').at(-1), e => Array.isArray(e?.disabled) && (e.disabled as string[]).length === 0, 10_000)
    const onAt = nextMinute(10_000)
    await onceAt(onAt, 'SCHEDULED_ON')
    await sleepUntil(onAt)
    const ran = await until('the scheduled run', () => scheduledRuns.filter(r => r.marker === 'SCHEDULED_ON'), r => r.length > 0, 30_000)
    expect(ran[0]!.at - onAt).toBeLessThan(20_000)
    // The off one never ran late
    expect(scheduledRuns.filter(r => r.marker === 'SCHEDULED_OFF')).toEqual([])
  }, 200_000)

  it('a runner killed mid-turn resumes the thread by itself at its next start (not one the person stopped); the record keeps the resume', async () => {
    const stoppedByPerson = await startThread('PERSONSTOP')
    await until('its turn running', () => requestsOf('PERSONSTOP').length, n => n > 0, 60_000)
    await owner!.invoke('threads:stopThread', wsId, projectId, stoppedByPerson.id)
    await until('stopped by the person', () => threads().find(t => t.id === stoppedByPerson.id), t => t?.stopped?.reason === 'person', 30_000)
    const thread = await startThread('KILL')
    await until('its turn running', () => requestsOf('KILL').length, n => n > 0, 60_000)
    await closeAll()
    const killedAt = performance.now()
    await runner.stop('SIGKILL')
    runner = await start()
    const resumed = await until('the resumed request', () => requestsOf('KILL', true), r => r.length > 0, 60_000)
    timings.killToResumed!.push(Math.round(performance.now() - killedAt))
    expect(resumed).toHaveLength(1)
    const done = await until('the report', () => threads().find(t => t.id === thread.id), t => t?.lastReport?.report.outcome === 'finished', 30_000)
    expect(done!.autoResumes).toHaveLength(1)
    expect(done!.stopped).toBeUndefined()
    expect(events(runner.output(), 'thread.auto_resumed')).toContainEqual(expect.objectContaining({ result: 'resumed', threadId: thread.id, count: 1 }))
    // The thread the person stopped stays stopped
    expect(requestsOf('PERSONSTOP', true)).toEqual([])
    expect(threads().find(t => t.id === stoppedByPerson.id)).toMatchObject({ stopped: { reason: 'person' } })
    expect(threads().find(t => t.id === stoppedByPerson.id)!.autoResumes).toBeUndefined()
    await connectAll()
  }, 180_000)

  it('a drain reports draining, refuses new connections, exits 0; the next start resumes its thread and runs the task whose time passed meanwhile, once', async () => {
    const thread = await startThread('DRAIN')
    await until('its turn running', () => requestsOf('DRAIN').length, n => n > 0, 60_000)
    // A Once task in a minute the runner will be stopped for
    const stoppedAt = nextMinute(20_000)
    const stoppedId = await onceAt(stoppedAt, 'SCHEDULED_STOPPED')
    expect(await probeUpgrade(runner.rpcPort)).not.toBe(403)
    const from = beats().length
    const drainAsked = performance.now()
    platform.setHeartbeatAnswer({ desiredState: 'stopped' })
    await until('a draining beat', () => beats(from), b => b.some(x => x.state === 'draining'), 10_000)
    expect(await probeUpgrade(runner.rpcPort)).toBe(403)
    const code = await Promise.race([runner.exited, Bun.sleep(25_000).then(() => 'timeout' as const)])
    expect(code).toBe(0)
    expect(performance.now() - drainAsked).toBeLessThan(25_000)
    expect(events(runner.output(), 'drain.started')).toHaveLength(1)
    await closeAll()
    platform.setHeartbeatAnswer(null)
    expect(Date.now()).toBeLessThan(stoppedAt)
    await sleepUntil(stoppedAt + 2_000)
    runner = await start()
    await until('the resumed request', () => requestsOf('DRAIN', true), r => r.length > 0, 60_000)
    const done = await until('the report', () => threads().find(t => t.id === thread.id), t => t?.lastReport?.report.outcome === 'finished', 30_000)
    expect(done!.autoResumes).toHaveLength(1)
    await until('the run that starts late', () => scheduledRuns.filter(r => r.marker === 'SCHEDULED_STOPPED'), r => r.length > 0, 30_000)
    expect(events(runner.output(), 'schedule.late')).toContainEqual(expect.objectContaining({ matcherId: stoppedId, due: new Date(stoppedAt).toISOString() }))
    expect(events(runner.output(), 'schedule.missed').filter(e => e.matcherId === stoppedId)).toEqual([])
    await connectAll()
    // Killed at once: the next start does not take the same time for one that passed
    await restart('SIGKILL')
    await Bun.sleep(3_000)
    expect(scheduledRuns.filter(r => r.marker === 'SCHEDULED_STOPPED')).toHaveLength(1)
  }, 240_000)

  it('a thread cut off 4 times is resumed 3 times, then thread.resume_limit reaches the platform and Resume is still offered', async () => {
    const thread = await startThread('LIMIT')
    await until('its turn running', () => requestsOf('LIMIT').length, n => n > 0, 60_000)
    for (let resumes = 1; resumes <= 3; resumes++) {
      await restart('SIGKILL')
      await until(`resume ${resumes}`, () => requestsOf('LIMIT', true).length, n => n >= resumes, 60_000).catch(error => {
        // What the runner did at this start, and the record, for the failure message
        const lines = runner.output().split('\n').filter(l => /thread\.auto_resumed|runner\.background_start|\[threads\]/.test(l)).slice(-20)
        console.log(`LIMIT diagnosis:\n${lines.join('\n')}\n${JSON.stringify(threads().find(t => t.id === thread.id))}\n${JSON.stringify(requestsOf('LIMIT'))}`)
        throw error
      })
    }
    await restart('SIGKILL')
    const limit = await until('thread.resume_limit at the platform', () => platformEvents('thread.resume_limit').filter(e => e.threadId === thread.id), e => e.length > 0, 30_000)
    expect(limit).toHaveLength(1)
    expect(limit[0]).toMatchObject({ title: 'Durable limit', data: { resumes: 3, limit: 3 } })
    expect(events(runner.output(), 'thread.auto_resumed')).toContainEqual(expect.objectContaining({ result: 'limit', threadId: thread.id, count: 3 }))
    await Bun.sleep(2_000)
    expect(requestsOf('LIMIT', true)).toHaveLength(3)
    const record = threads().find(t => t.id === thread.id)!
    expect(record.stopped?.reason).toBe('app_closed')
    expect(record.autoResumes).toHaveLength(3)
    // Resume (the person's) is still offered and starts it
    await connectAll()
    const before = requestsOf('LIMIT').length
    await owner!.invoke('threads:resumeThreads', wsId, projectId, [thread.id])
    await until('the person\'s resume', () => requestsOf('LIMIT').length, n => n > before, 30_000)
    expect(threads().find(t => t.id === thread.id)!.autoResumes).toHaveLength(3)
    // Its turn never ends: stop it, so no other test finds a thread working (`--randomize` runs this one before
    // them, DSK-13)
    await owner!.invoke('threads:stopThread', wsId, projectId, thread.id)
    await until('stopped by the person', () => threads().find(t => t.id === thread.id), t => t?.stopped?.reason === 'person', 30_000)
  }, 300_000)
})
