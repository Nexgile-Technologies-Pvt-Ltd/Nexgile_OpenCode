#!/usr/bin/env bun
/**
 * Plays every workspace of the walk with many at once (LST-4) in a program of its own: other machines, which go on while a part of the platform is
 * away. It answers platform-api's calls as a real workspace does, keeps what it was given by its id, so that the same start or message twice is
 * done once, and tells what happens through the runners' own door (`/internal/v1/runner/events`). What it cannot tell now it keeps and tells
 * later, with the same number, as the real runner's outbox does.
 *
 *   echo '<Setup as JSON>' | bun infra/load/cowork/runner.ts        prints `READY <ws address> <http address>`
 *
 * At the http address the walk asks what each workspace holds (`GET /held`) and says how it behaves (`POST /behave`).
 */
import { WsRpcServer, type Principal, type RequestContext } from '@nexgile/server-core/transport'
import type { TaskStart, TaskStartResult } from '@nexgile/shared/threads/task-starts'
import { outsideThreadChange, type SendToOutsideThreadRequest, type StartOutsideThreadRequest } from '@nexgile/shared/threads/outside'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import net from 'node:net'
import type { PreviewDescribeArgs, PreviewStartArgs } from '@nexgile/platform-client/internal'
import { createRunnerPreviews, type RunnerPreviewsOptions } from '../../../apps/cloud-runner/src/previews.ts'

export interface PlayedWorkspace {
  orgId: string
  workspaceId: string
  /** The session token of its runner. */
  token: string
}
export interface Setup {
  workspaces: PlayedWorkspace[]
  /** The internal addresses of platform-api's programs: the next one is asked when one does not answer. */
  internal: string[]
  /** Where the head of a pull request is asked for: `<heads>/<owner>/<repo>/<number>`. */
  heads: string
  /** Chats that are shared with somebody: their workspaces send the pictures and files of them. */
  shares: Array<{ workspaceId: string; sharedChatId: string }>
}
/** The port of the app that every workspace runs. */
export const APP_PORT = 5173
/** How the played work goes on, in milliseconds. */
export interface Behaviour {
  /** A run that a message started takes so long. */
  runMs: number
  /** A thread says something new after so long. */
  threadStepMs: number
  /** So many times, before it is finished. */
  threadSteps: number
  /** A review takes so long. */
  reviewMs: number
  /** A shared chat gets a new file after so long. */
  fileMs: number
}

/** One run that a message started. `times`: how often it was given; it ran once. */
export interface HeldRun { id: string; taskId: string; number: number; workspaceId: string; times: number; isTold: boolean }
export interface HeldFile { sharedChatId: string; key: string; text: string }
export interface HeldThread { id: string; workspaceId: string; state: string; messages: string[]; times: number }
export interface Held { runs: HeldRun[]; threads: HeldThread[]; reviews: Array<{ id: string; times: number; head: string }>; files: HeldFile[]; waiting: number; told: number; refused: string[]; /** Its heartbeats, by the status that was answered. */ beats: Record<string, number>; calls: Record<string, number> }

const DEFAULTS: Behaviour = { runMs: 4_000, threadStepMs: 20_000, threadSteps: 12, reviewMs: 5_000, fileMs: 10_000 }
/** What the platform takes in one call, and how often it is asked: a workspace may tell 120 times a minute. */
const EVENTS_PER_CALL = 100
const TELL_EVERY_MS = 700
const HEARTBEAT_EVERY_MS = 30_000

if (import.meta.main) await play(JSON.parse(await new Response(Bun.stdin.stream()).text()) as Setup)

async function play(setup: Setup): Promise<void> {
  const behaviour: Behaviour = { ...DEFAULTS }
  const runs = new Map<string, HeldRun>()
  const results = new Map<string, TaskStartResult>()
  const reviews = new Map<string, { times: number; head: string; answer: unknown; result: SpecAgentJobResult | null }>()
  const calls: Record<string, number> = {}
  const refused: string[] = []
  const beats: Record<string, number> = {}
  let told = 0

  type Thread = ThreadRecord & { sessionId: string; workspaceId: string; taken: string[]; given: number; step: number }
  const threads = new Map<string, Thread>()

  // ── what a workspace tells ────────────────────────────────────────────────
  const outbox = new Map<string, Array<{ id: string; type: string; at: string; data: unknown }>>(setup.workspaces.map(({ workspaceId }) => [workspaceId, []]))
  const tell = (workspaceId: string, type: string, data: unknown): void => void outbox.get(workspaceId)?.push({ id: Bun.randomUUIDv7(), type, at: new Date().toISOString(), data })
  let turn = 0
  const post = async (of: PlayedWorkspace, path: string, body: unknown, method = 'POST'): Promise<Response | null> => {
    const from = turn++
    for (let n = 0; n < setup.internal.length; n++) {
      const address = setup.internal[(from + n) % setup.internal.length]!
      const answer = await fetch(`${address}/internal/v1/runner/${path}`, {
        method, headers: { authorization: `Bearer ${of.token}`, 'content-type': typeof body === 'string' ? 'application/octet-stream' : 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      }).catch(() => null)
      if (answer) return answer
    }
    return null
  }
  const tellAll = async (of: PlayedWorkspace): Promise<void> => {
    const kept = outbox.get(of.workspaceId)!
    for (;;) {
      await Bun.sleep(TELL_EVERY_MS)
      const some = kept.slice(0, EVENTS_PER_CALL)
      if (some.length === 0) continue
      const answer = await post(of, 'events', { events: some })
      if (answer?.ok) {
        const { rejected = [] } = (await answer.json().catch(() => ({}))) as { rejected?: Array<{ id: string; reason?: string }> }
        for (const one of rejected) refused.push(`${some.find(({ id }) => id === one.id)?.type}: ${JSON.stringify(one).slice(0, 300)}`)
        kept.splice(0, some.length)
        told += some.length
        continue
      }
      if (answer && answer.status < 500 && answer.status !== 429) {
        refused.push(`${answer.status} ${(await answer.text().catch(() => '')).slice(0, 300)}`)
        kept.splice(0, some.length)
        continue
      }
      await Bun.sleep(1_000 + Math.random() * 2_000)
    }
  }
  const beat = async (of: PlayedWorkspace): Promise<void> => {
    const began = Date.now()
    await Bun.sleep(Math.random() * HEARTBEAT_EVERY_MS)
    for (;;) {
      const now = new Date().toISOString()
      const answer = await post(of, 'heartbeat', {
        state: 'busy', busy: true, busyReasons: ['session'], idleSince: null, activeClients: 0, busySessions: 1, lastActivityAt: now, uptimeSeconds: Math.round((Date.now() - began) / 1000),
        nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: 'played',
      })
      // the workspaces are there before the programs
      if (answer || beats[200]) beats[answer?.status ?? 0] = (beats[answer?.status ?? 0] ?? 0) + 1
      if (answer && answer.status >= 400 && answer.status < 500 && answer.status !== 429) refused.push(`heartbeat: ${answer.status} ${(await answer.text().catch(() => '')).slice(0, 300)}`)
      await Bun.sleep(HEARTBEAT_EVERY_MS * (0.9 + 0.2 * Math.random()))
    }
  }

  /** Files of a shared chat. One that nobody took is sent again; it is named by its content. */
  const files: HeldFile[] = []
  const share = async (of: PlayedWorkspace, sharedChatId: string): Promise<void> => {
    for (let n = 0; ; n++) {
      await Bun.sleep(behaviour.fileMs * (0.5 + Math.random()))
      const text = `Picture ${n} of ${of.workspaceId}\n`.repeat(400)
      const key = new Bun.CryptoHasher('sha256').update(text).digest('hex')
      for (;;) {
        const answer = await post(of, `shared-chats/${sharedChatId}/files/${key}`, text, 'PUT')
        const { result } = answer?.ok ? ((await answer.json()) as { result?: string }) : {}
        if (result === 'taken') files.push({ sharedChatId, key, text })
        if (answer?.ok) break
        if (answer && answer.status < 500 && answer.status !== 429) {
          refused.push(`a file: ${answer.status} ${(await answer.text().catch(() => '')).slice(0, 300)}`)
          break
        }
        await Bun.sleep(2_000 + Math.random() * 3_000)
      }
    }
  }

  // ── its work ──────────────────────────────────────────────────────────────
  const project = (workspaceId: string) => ({ id: `project-${workspaceId}`, slug: 'shop' })
  const changeOf = (thread: Thread) => outsideThreadChange(project(thread.workspaceId), thread, new Date())!
  const start = (workspaceId: string, one: TaskStart): TaskStartResult => {
    const there = runs.get(one.id)
    if (there) {
      there.times++
      return results.get(one.id)!
    }
    const run: HeldRun = { id: one.id, taskId: one.taskId, number: one.number, workspaceId, times: 1, isTold: false }
    const result: TaskStartResult = { id: one.id, state: 'started', projectId: project(workspaceId).id, threadId: `run-${one.id}` }
    runs.set(one.id, run)
    results.set(one.id, result)
    setTimeout(() => {
      tell(workspaceId, 'task_start.changed', { startId: one.id, taskId: one.taskId, threadId: result.threadId, projectId: result.projectId, state: 'finished', spentUsd: 0.01, at: new Date().toISOString() })
      run.isTold = true
    }, behaviour.runMs * (0.5 + Math.random()))
    return result
  }
  /** A thread works for some steps, says what it spent, and is finished; a message lets it go on. */
  const goOn = (thread: Thread): void => {
    const step = thread.step
    setTimeout(() => {
      if (!thread.running || thread.step !== step) return
      thread.step++
      thread.budget = { ...thread.budget!, spentUsd: Math.min(4.9, (thread.budget?.spentUsd ?? 0) + 0.01) }
      const at = new Date().toISOString()
      if (thread.step % behaviour.threadSteps === 0) Object.assign(thread, { running: false, lastReport: { at, report: { outcome: 'finished', summary: `Done after ${thread.step} steps.` } } })
      else thread.lastReport = { at, report: { outcome: 'finished', summary: `Step ${thread.step}` } } as never
      if (thread.running) thread.lastReport = undefined
      tell(thread.workspaceId, 'outside_thread.changed', changeOf(thread))
      if (thread.running) goOn(thread)
    }, behaviour.threadStepMs * (0.5 + Math.random()))
  }
  const startThread = (workspaceId: string, request: StartOutsideThreadRequest) => {
    let thread = threads.get(request.id)
    if (thread) thread.given++
    else {
      const id = `thread-${request.id}`
      thread = {
        id, title: 'Played', workspaceId, sessionId: `session-${id}`, taken: [], given: 1, step: 0, running: true, outside: { id: request.id }, budget: { usd: request.budgetUsd, base: request.budgetUsd, spentUsd: 0 },
      } as unknown as Thread
      threads.set(request.id, thread)
      goOn(thread)
    }
    return { ok: true, now: changeOf(thread) }
  }
  const send = (request: SendToOutsideThreadRequest) => {
    const thread = threads.get(request.id)
    if (!thread) return { ok: false, code: 'thread_gone', message: 'The thread was deleted.' }
    if (thread.taken.includes(request.messageId)) return { ok: true, how: 'again', now: changeOf(thread) }
    thread.taken.push(request.messageId)
    const how = thread.running ? 'steered' : 'resumed'
    if (!thread.running) {
      Object.assign(thread, { running: true, stopped: undefined, lastReport: undefined })
      goOn(thread)
    }
    return { ok: true, how, now: changeOf(thread) }
  }

  // ── the shared app of each workspace ──────────────────────────────────────
  /** Which workspace a call for an app is for. The way through the runner is the real one, and the app says whose it is. */
  const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { ws: string; owner: string; port: number }
  const apps = new Map<string, number>()
  const portOf = (owner: string): number => {
    const known = apps.get(owner)
    if (known) return known
    const { port } = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(`<h1>The app of ${owner}</h1>`, { headers: { 'content-type': 'text/html' } }) })
    apps.set(owner, port!)
    return port!
  }
  const previews = createRunnerPreviews({
    verify: async token => claimsOf(token) as never,
    ports: {
      ports: async () => [], // which apps listen is asked for one port at a time
      attempt: async (port: number, order: { onlyOwner?: string } = {}) => {
        const owner = order.onlyOwner ?? `chat-${port}`
        const stream = net.connect(portOf(owner), '127.0.0.1')
        stream.on('error', () => undefined)
        return new Promise(resolve => {
          stream.once('connect', () => resolve({ result: 'ok', stream, owner }))
          stream.once('error', () => resolve({ result: 'no_listener' }))
        })
      },
    } as unknown as RunnerPreviewsOptions['ports'],
    chatExists: () => true,
  })

  // ── the door for the platform ─────────────────────────────────────────────
  const server = new WsRpcServer({
    host: '127.0.0.1', port: 0, requireAuth: true, serverId: 'played', maxClients: 5_000,
    // Whose call it is stands in the token. This program checks no signature: the platform's own tests do, and nothing here is worth a key
    authenticateToken: async (token: string): Promise<Principal | null> => {
      const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { sub: string; org: string; ws: string; jti: string; role?: 'owner' | 'editor' | 'viewer'; name?: string; act?: { sub: string } }
      if (!claims.ws) return null
      const isPlatform = claims.sub.startsWith('platform:')
      return { sub: claims.sub, orgId: claims.org, workspaceId: claims.ws, role: isPlatform ? 'platform' : claims.role!, name: claims.name ?? claims.sub, kind: isPlatform ? 'platform' : 'person', tokenId: claims.jti, ...(claims.act ? { actingFor: { sub: claims.act.sub } } : {}) }
    },
    authorizeRequest: (_ctx: RequestContext, channel: string) => void (calls[channel] = (calls[channel] ?? 0) + 1),
    httpHandler: (req, res) => void (previews.request(req, res) || res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')),
  })
  const at = (ctx: RequestContext): string => ctx.principal!.workspaceId
  server.handle('workspaces:get', ctx => [{ id: `engine-${at(ctx)}`, rootPath: '/data/config/workspaces/cloud' }])
  server.handle('automations:startTasks', (ctx, _engine: string, starts: TaskStart[]) => ({ results: starts.map(one => start(at(ctx), one)), held: [], full: [] }))
  server.handle('threads:startOutsideThread', (ctx, _engine: string, request: StartOutsideThreadRequest) => startThread(at(ctx), request))
  server.handle('threads:sendToOutsideThread', (_ctx, _engine: string, request: SendToOutsideThreadRequest) => send(request))
  server.handle('threads:stopThread', (_ctx, _engine: string, _project: string, id: string) => {
    const thread = [...threads.values()].find(one => one.id === id)
    if (thread) Object.assign(thread, { running: false, stopped: { reason: 'person', at: new Date().toISOString() } })
  })
  server.handle('threads:getProject', ctx => ({ ...project(at(ctx)), threads: [...threads.values()].filter(one => one.workspaceId === at(ctx)) }))
  server.handle('specs:runAgentJob', async (ctx, _engine: string, request: SpecAgentJobRequest) => {
    const before = reviews.get(request.jobId)
    if (before) {
      before.times++
      // the platform may have missed the end of it
      if (before.result) server.push('specs:agentJobFinished', { to: 'all' }, `engine-${at(ctx)}`, before.result)
      return before.answer
    }
    const { ref, repositoryPath } = request.checkout!
    const head = `${repositoryPath.split('/').slice(-2).join('/')}/${/\d+/.exec(ref)?.[0]}`
    const commit = (await (await fetch(`${setup.heads}/${head}`)).text()).trim()
    const [sessionId, workspaceId] = [`review-${request.jobId}`, at(ctx)]
    const one = { times: 1, head: `${head}@${commit}`, answer: { sessionId, checkout: { commit } }, result: null as SpecAgentJobResult | null }
    reviews.set(request.jobId, one)
    setTimeout(() => {
      one.result = {
        jobId: request.jobId, sessionId, ok: true, usage: { model: 'played', inputTokens: 1_000, outputTokens: 100, costUsd: 0.01 }, checkout: { commit },
        reply: `\`\`\`json\n${JSON.stringify({ summary: 'It reads well.', earlier: [], findings: [] })}\n\`\`\`\n`,
      } as SpecAgentJobResult
      server.push('specs:agentJobFinished', { to: 'all' }, `engine-${workspaceId}`, one.result)
    }, behaviour.reviewMs * (0.5 + Math.random()))
    return one.answer
  })
  server.handle('previews:describe', (_ctx, args: PreviewDescribeArgs) => previews.describe(args))
  server.handle('previews:apps', () => previews.running())
  server.handle('previews:start', (_ctx, args: PreviewStartArgs) => previews.start(args))
  server.handle('previews:link', () => true)
  server.handle('specs:cancelAgentJob', () => ({ stopped: true }))
  await server.listen()

  // ── the door for the walk ─────────────────────────────────────────────────
  const walk = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 0, // a whole walk takes long to answer while everything works
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/behave') return Response.json(Object.assign(behaviour, await request.json()))
      const held: Held = {
        runs: [...runs.values()], files, reviews: [...reviews].map(([id, { times, head }]) => ({ id, times, head })), waiting: [...outbox.values()].reduce((sum, one) => sum + one.length, 0), told, refused: refused.slice(0, 50), beats, calls,
        threads: [...threads.values()].map(one => ({ id: one.outside!.id, workspaceId: one.workspaceId, state: changeOf(one).state, messages: one.taken, times: one.given })),
      }
      return Response.json(held)
    },
  })
  for (const one of setup.workspaces) {
    void tellAll(one)
    void beat(one)
    for (const { sharedChatId } of setup.shares.filter(({ workspaceId }) => workspaceId === one.workspaceId)) void share(one, sharedChatId)
  }
  console.log(`READY ws://127.0.0.1:${server.port} http://127.0.0.1:${walk.port}`)
}
