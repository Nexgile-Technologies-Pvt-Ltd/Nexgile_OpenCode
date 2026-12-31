/**
 * Preview addresses in tests (SHW-1): platform-api's public listener with the previews door, a workspace of the fake provider whose runner is the test
 * runner with the cloud runner's own part of the way (`createRunnerPreviews`, with its token check), and an app of this test in place of a dev server in
 * a sandbox. So a request goes the whole way but the sandbox's socket.
 *
 * The clock of sessions, rows, tokens and limits is the world's fake clock.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet } from 'jose'
import type { WebEditorStatus } from '@nexgile/platform-client'
import { type PreviewCommentArgs, type PreviewDescribeArgs, type PreviewLinkArgs, type PreviewStartArgs, type PreviewStartResult, WebEditorOpenArgs, WebEditorPersonArgs } from '@nexgile/platform-client/internal'
import type { GitState } from '../../../cloud-runner/src/git-state.ts'
import type { PreviewApps } from '../../../cloud-runner/src/preview-apps.ts'
import { createRunnerPreviews, previewTokenVerifier, type RunnerPreviews } from '../../../cloud-runner/src/previews.ts'
import type { JwksCache } from '../../../cloud-runner/src/jwks.ts'
import type { RunnerEventEntry } from '../../../cloud-runner/src/events-outbox.ts'
import { runAdmin } from '../../src/admin/cli.ts'
import { createAuditSink } from '../../src/audit/sink.ts'
import { dbAuthorizer } from '../../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { Lifecycle } from '../../src/lifecycle.ts'
import type { DoorOf, PreviewsDoor } from '../../src/modules/previews/door.ts'
import { previewsDoor, previewSocketRoute } from '../../src/modules/previews/index.ts'
import { OFF } from '../../src/modules/web-editor/editor.ts'
import { createRunnerServices, type RunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { createHttpMetrics } from '../../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../src/server.ts'
import { startTestRunner, type TestRunner } from './test-runner.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './two-orgs.ts'

export const PREVIEWS_HOST = 'previews.localhost'
export const PORT = 5173
export const CHAT = 'chat-one'
/** As a browser asks for a page that a person typed in. */
export const PAGE = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', 'sec-fetch-user': '?1' }

export interface Seen {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

/** An app that somebody shared, in the tests' browser. */
export interface Shared {
  id: string
  name: string
  url: string
  workspaceId: string
}

export interface Engine {
  /** The branch and the commit of the app's folder. */
  code: GitState | null
  /** What the runner answers when a visitor waits for the app. */
  start: PreviewStartResult
  asked: Array<{ owner: string; port: number; again: boolean }>
  comments: PreviewCommentArgs[]
  links: Array<{ thread: string; preview: { url: string; until: string } | null; sharedUntil?: string | null }>
  threads: Map<string, string>
}

/** The editor of one person, as the workspace's side knows it (SHW-6). The test's app is its page. */
export interface StandInEditor {
  status: WebEditorStatus
  /** The page of the next answer. */
  page: string | null
  isShown: boolean
  asked: WebEditorOpenArgs[]
  closed: number
}

export interface PreviewsWorld {
  /** By person; one is there from the first time that somebody asks for it, and it runs when a test says `ready`. */
  editors: Map<string, StandInEditor>
  /** What the runner answers to `webEditor:open` instead; null: what `editors` says. */
  editorAnswer: { now: (() => unknown) | null }
  w: OrgsWorld
  ctx: TwoOrgContext
  app: WorldApp
  servers: RunningServers
  door: PreviewsDoor
  runners: RunnerServices
  runner: TestRunner
  previews: RunnerPreviews
  /** What came to the app. */
  seen: Seen[]
  /** What the runner would tell platform-api. */
  events: RunnerEventEntry[]
  /** The apps that listen in the workspaces: owner and port to a real port of this machine. */
  listening: Array<{ owner: string; port: number; at: number }>
  chats: Set<string>
  /** What the workspace's side says and hears about the shared apps (SHW-2); each test sets it as it needs it. */
  engine: Engine
  log: ReturnType<typeof createCapturingLogger>
  metrics: ReturnType<typeof createHttpMetrics>
  /** Megabytes that `/big` gave away. */
  given: { mb: number }
  /** The port of the test's app. */
  appPort: number
  /** Another copy of platform-api on the same database. */
  serve(config?: Partial<PlatformConfig>, deps?: Partial<AppDeps>, more?: Pick<DoorOf, 'recheckMs' | 'answerMs' | 'places'>): { app: WorldApp; servers: RunningServers; door: PreviewsDoor; metrics: ReturnType<typeof createHttpMetrics>; log: ReturnType<typeof createCapturingLogger> }
  workspace(options?: { by?: Person; access?: Array<[Person, 'editor' | 'viewer']> }): Promise<string>
  settle(id: string, orgId?: string): Promise<void>
  share(workspaceId: string, body?: Record<string, unknown>, by?: Person): Promise<Shared>
  /** Opens it as this person, as the web app and a browser do it together: the pass of their browser. */
  enter(shared: Pick<Shared, 'name'>, who: Person, options?: { path?: string; cookie?: string }): Promise<{ cookie: string; to: string; headers: Headers }>
  /** A request to the address of a preview. */
  go(shared: Pick<Shared, 'name'>, path: string, init?: RequestInit & { cookie?: string; port?: number }): Promise<Response>
  socket(shared: Pick<Shared, 'name'>, path: string, options?: { headers?: Record<string, string>; protocols?: string[]; cookie?: string }): WebSocket
  /** The workspace's runner speaks to the platform: a call of an internal route with its session token. */
  asRunner(workspaceId: string): Promise<(route: string, body: unknown) => Promise<{ status: number; body: Record<string, unknown> }>>
  flags(...args: string[]): Promise<void>
  /** The same for another switch. */
  flag(key: string, ...args: string[]): Promise<void>
  close(): Promise<void>
}

export async function previewsWorld(options: { config?: Partial<PlatformConfig>; more?: Pick<DoorOf, 'recheckMs' | 'answerMs' | 'places'>; app?: (request: Request) => Response | Promise<Response> | undefined } = {}): Promise<PreviewsWorld> {
  const base = testConfig()
  const config: Partial<PlatformConfig> = {
    previews: { address: { protocol: 'http:', host: PREVIEWS_HOST }, days: 7 },
    runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 },
    ...options.config,
  }
  const w = await orgsWorld({ config })
  const ctx = await twoOrgs(w, 'preview')
  const [seen, events, chats]: [Seen[], RunnerEventEntry[], Set<string>] = [[], [], new Set([CHAT])]
  const listening: PreviewsWorld['listening'] = []
  const engine: Engine = { code: null, start: { state: 'unknown', command: null }, asked: [], comments: [], links: [], threads: new Map() }
  const given = { mb: 0 }
  /** The connection from platform-api to the runner that the last request came over. */
  const way: { socket: net.Socket | null } = { socket: null }

  const site = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 0, maxRequestBodySize: 1024 * 1024 * 1024,
    async fetch(request, server) {
      const { pathname, search, searchParams } = new URL(request.url)
      const came: Seen = { method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: '' }
      seen.push(came)
      const own = await options.app?.(request)
      if (own) return own
      if (request.headers.get('upgrade') === 'websocket') {
        if (pathname === '/no-socket') return new Response('no', { status: 403 })
        const protocol = request.headers.get('sec-websocket-protocol')?.split(',').at(-1)?.trim()
        return server.upgrade(request, { data: { path: pathname }, ...(protocol && { headers: { 'sec-websocket-protocol': protocol } }) } as never) ? undefined : new Response('no', { status: 400 })
      }
      if (pathname === '/way-breaks') {
        way.socket?.destroy()
        return new Response('nobody hears this')
      }
      if (pathname === '/count') {
        let bytes = 0
        for await (const chunk of request.body ?? []) bytes += (chunk as Uint8Array).length
        return Response.json({ bytes, length: request.headers.get('content-length') })
      }
      if (pathname === '/big') {
        let left = Number(searchParams.get('mb'))
        return new Response(new ReadableStream({ pull: (out) => { if (left-- > 0) { given.mb += 1; out.enqueue(new Uint8Array(1024 * 1024)) } else out.close() } }), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="big.bin"' } })
      }
      if (pathname === '/events') return new Response(new ReadableStream({ start: (out) => out.enqueue(new TextEncoder().encode('data: first\n\n')) }), { headers: { 'content-type': 'text/event-stream' } })
      if (pathname === '/cut') return new Response(new ReadableStream({ async pull(out) { out.enqueue(new Uint8Array(100_000)); await Bun.sleep(50); out.error(new Error('cut')) } }))
      if (pathname === '/away') return new Response(null, { status: 302, headers: { location: searchParams.get('to')! } })
      if (pathname === '/headers') {
        const headers = new Headers([['content-type', 'text/html']])
        for (const line of searchParams.getAll('h')) headers.append(line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim())
        return new Response('<h1>an app</h1>', { headers })
      }
      if (pathname === '/slow') await Bun.sleep(Number(searchParams.get('ms')))
      if (pathname === '/status') return new Response(searchParams.get('s') === '204' || searchParams.get('s') === '304' ? null : 'a status', { status: Number(searchParams.get('s')) })
      came.body = await request.text()
      return new Response(`an app at ${pathname}`, { headers: { 'content-type': 'text/html', etag: '"1"' } })
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws) {
        if ((ws.data as unknown as { path: string }).path === '/greets') ws.send('hello')
        if ((ws.data as unknown as { path: string }).path === '/leaves') ws.close(4001, 'the app is over')
      },
      message(ws, message) {
        if (message === 'leave') ws.close(4002, 'as you like')
        else if (message === 'die') ws.terminate()
        else ws.send(message)
      },
    },
  })

  // Which workspace a token is for says the token: this runner is the one of every workspace here
  const verify = async (token: string) => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { ws?: string; rid?: string }
    const set = createLocalJWKSet(await w.deps.keys.signing.jwks())
    const jwks = { keySet: async () => set, refetchForUnknownKid: async () => set } as unknown as JwksCache
    return previewTokenVerifier({ jwks, issuer: BASE, workspaceId: claims.ws ?? '', runnerId: claims.rid ?? '', now: () => w.clock.now })(token)
  }
  const editors: PreviewsWorld['editors'] = new Map()
  const editorAnswer: PreviewsWorld['editorAnswer'] = { now: null }
  const editorOf = (person: string): StandInEditor => {
    const one = editors.get(person) ?? { status: OFF, page: null, isShown: false, asked: [], closed: 0 }
    editors.set(person, one)
    return one
  }
  /** What stands in a sandbox: it says OK to a port, then it is the app there. */
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-editor-way-'))
  const bridge = net.createServer((socket) => {
    socket.on('error', () => undefined)
    socket.once('data', () => {
      socket.write('OK\n')
      const inner = net.connect(site.port!, '127.0.0.1')
      inner.on('error', () => undefined)
      socket.pipe(inner).pipe(socket)
    })
  })
  const editorSocket = join(folder, 'in.sock')
  await new Promise<void>((resolve) => bridge.listen(editorSocket, resolve))
  const previews = createRunnerPreviews({
    verify,
    editorOf: (person) => (editors.get(person)?.status.phase === 'ready' ? { socket: editorSocket, port: 8765, key: `the-key-of-${person}` } : null),
    ports: {
      ports: async () => listening.map(({ owner, port }) => ({ owner, port, terminalId: `t-${port}` })),
      attempt: async (port, order = {}) => {
        const found = listening.find((one) => one.port === port && (order.onlyOwner === undefined || one.owner === order.onlyOwner))
        if (!found) return { result: 'no_listener' }
        const stream = net.connect(found.at, '127.0.0.1')
        stream.on('error', () => undefined)
        return new Promise((resolve) => {
          stream.once('connect', () => resolve({ result: 'ok', stream, owner: found.owner }))
          stream.once('error', () => resolve({ result: 'no_listener' }))
        })
      },
    },
    chatExists: (id) => chats.has(id),
    chatTitle: () => 'The start page',
    commandOf: () => 'npm run dev -- --port 5173',
    threadOfChat: (id) => (engine.threads.has(id) ? { threadId: engine.threads.get(id)! } : undefined),
    chatOfThread: (id) => [...engine.threads].find(([, thread]) => thread === id)?.[0],
    gitOf: () => engine.code,
    apps: {
      portOf: (_owner, port) => port,
      folderOf: async () => '/workspace',
      keep: async () => {},
      forget: () => {},
      start: async (owner, port, again) => {
        engine.asked.push({ owner, port, again })
        return engine.start
      },
    } satisfies Pick<PreviewApps, 'portOf' | 'folderOf' | 'keep' | 'forget' | 'start'> as unknown as PreviewApps,
    comment: async (_thread, comment) => {
      if (engine.comments.some(({ id }) => id === comment.id)) return { state: 'sent', isAgain: true }
      engine.comments.push(comment)
      return { state: 'sent' }
    },
    link: async (thread, preview, sharedUntil) => {
      engine.links.push({ thread, preview, ...(sharedUntil !== undefined && { sharedUntil }) })
      return true
    },
    emit: (entries) => void events.push(...entries),
  })
  const runner = await startTestRunner({
    request: (req, res) => {
      way.socket = req.socket
      return previews.request(req, res)
    },
    upgrade: previews.upgrade,
  })
  runner.handle('previews:describe', (args) => previews.describe(args as PreviewDescribeArgs))
  runner.handle('previews:apps', () => previews.running())
  runner.handle('previews:start', (args) => previews.start(args as PreviewStartArgs))
  runner.handle('previews:comment', (args) => previews.comment(args as PreviewCommentArgs))
  runner.handle('webEditor:open', (said) => {
    if (editorAnswer.now) return editorAnswer.now()
    const args = WebEditorOpenArgs.parse(said)
    const one = editorOf(args.person)
    one.asked.push(args)
    return { status: one.status, page: one.status.phase === 'ready' ? one.page : null, isShown: one.isShown }
  })
  runner.handle('webEditor:state', (said) => editorOf(WebEditorPersonArgs.parse(said).person).status)
  runner.handle('webEditor:close', (said) => {
    const one = editorOf(WebEditorPersonArgs.parse(said).person)
    one.closed += 1
    return (one.status = OFF)
  })
  runner.handle('previews:link', (args) => previews.link(args as PreviewLinkArgs))

  const provider = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
  const quiet = createCapturingLogger({ env: 'test', version: 'test' })
  const runners = createRunnerServices({
    config: { ...base, ...config } as PlatformConfig, db: w.t.db, logger: quiet.logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider,
    inProcess: false, activity: { openConnections: async () => 0, runnerBusy: async () => false },
  })

  const served: Array<{ app: WorldApp; servers: RunningServers }> = []
  const serve: PreviewsWorld['serve'] = (more = {}, deps = {}, doorOptions = options.more) => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const metrics = createHttpMetrics()
    const app = w.app({ config: { port: 0, internalPort: 0, ...config, ...more }, deps: { runners, metrics, logger: log.logger, authorizer: dbAuthorizer(w.t.db, { addresses: { refuses: (...asked) => app.deps.addressLists.refuses(...asked) } }), lifecycle: new Lifecycle(), ...deps } })
    const door = previewsDoor(app.deps, doorOptions)!
    const webSockets = new WebSocketRouteRegistry()
    if (door) webSockets.register(previewSocketRoute(door))
    const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
    served.push({ app, servers })
    return { app, servers, door, metrics, log }
  }
  const { app, servers, door, metrics, log } = serve()
  await door.listen()

  const flag = async (key: string, ...args: string[]): Promise<void> => {
    const err: string[] = []
    const code = await runAdmin(['flags', 'set', key, ...args, '--reason', 'previews test', '--operator', 'ops@nexgile.test'], {}, { io: { out: () => {}, err: (line) => void err.push(line) }, db: w.t.db, config: w.config })
    if (code !== 0) throw new Error(err.join(' | '))
    w.clock.now += 11_000
    for (const one of served) await one.app.deps.flags.refresh()
  }
  const flags = (...args: string[]): Promise<void> => flag('cloud.previews', ...args)
  await flags('--enabled', 'true', '--percent', '100')

  const settle = async (id: string, orgId = ctx.orgA.id): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      const at = await runners.reconciler!.reconcileOne(orgId, id)
      if (at === 'settled' || at === 'gone') return
      w.clock.now += 1_000
    }
  }
  let made = 0
  const workspace: PreviewsWorld['workspace'] = async ({ by = ctx.members.A.owner, access = [] } = {}) => {
    const orgId = by.userId === ctx.members.B.owner.userId ? ctx.orgB.id : ctx.orgA.id
    w.clock.now += 400_000
    const [k, now, installation, repository] = [++made, new Date(w.clock.now), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${installation}, ${orgId}, 'github', ${String(35_000_000 + k)}, ${`pv-${k}`}, 'organization', 'selected', ${now}, ${now})`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${orgId}, ${installation}, 'github', ${String(36_000_000 + k)}, ${`pv-${k}/repo`}, 'main', true, ${`http://127.0.0.1:4110/pv-${k}/repo`}, ${`http://127.0.0.1:4110/pv-${k}/repo.git`}, ${now})`
    const out = await app.call(by, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `pv-${k}`, repositoryIds: [repository] })
    if (out.status !== 201) throw new Error(`create answered ${out.status} ${out.text}`)
    const { id } = out.body.workspace as { id: string }
    await settle(id, orgId)
    for (const [person, role] of access) {
      const put = await app.call(by, 'PUT', `/api/v1/orgs/${orgId}/workspaces/${id}/access/${person.userId}`, { role })
      if (put.status >= 300) throw new Error(`access answered ${put.status} ${put.text}`)
    }
    return id
  }
  const orgOf = (who: Person): string => (Object.values(ctx.members.B).some((one) => one.userId === who.userId) ? ctx.orgB.id : ctx.orgA.id)

  const at = (port?: number): string => `http://127.0.0.1:${port ?? servers.public.port}`
  const hostOf = ({ name }: Pick<Shared, 'name'>): string => (name.includes('.') ? name : `${name}.${PREVIEWS_HOST}`)
  const go: PreviewsWorld['go'] = (shared, path, { cookie, port, ...init } = {}) =>
    fetch(`${at(port)}${path}`, { redirect: 'manual', ...init, headers: { host: hostOf(shared), ...(cookie && { cookie }), ...(init.headers as Record<string, string>) } })

  return {
    w, ctx, editors, editorAnswer, flag, given, app, servers, door, runners, runner, previews, seen, events, listening, chats, engine, log, metrics, appPort: site.port!, serve, workspace, settle, go, flags,
    async share(workspaceId, body = {}, by = ctx.members.A.owner) {
      const out = await app.call(by, 'POST', `/api/v1/orgs/${orgOf(by)}/workspaces/${workspaceId}/previews`, { port: PORT, sessionId: CHAT, ...body })
      if (out.status !== 200) throw new Error(`share answered ${out.status} ${out.text}`)
      const { id, name, url } = out.body.preview as Shared
      return { id, name, url, workspaceId }
    },
    async enter(shared, who, { path = '/', cookie } = {}) {
      const out = await app.call(who, 'POST', '/api/v1/me/previews/open', { name: shared.name, path, seen: true })
      if (out.status !== 200 || out.body.state !== 'open') throw new Error(`open answered ${out.status} ${out.text}`)
      const url = new URL(out.body.url as string)
      const first = await go(shared, `${url.pathname}${url.search}`, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' }, ...(cookie && { cookie }) })
      const pass = first.headers.getSetCookie()[0]?.split(';')[0]
      if (first.status !== 303 || !pass) throw new Error(`enter answered ${first.status} ${await first.text()}`)
      const second = await go(shared, first.headers.get('location')!, { headers: { ...PAGE, 'sec-fetch-site': 'cross-site' }, cookie: pass })
      return { cookie: pass, to: second.headers.get('location')!, headers: first.headers }
    },
    socket: (shared, path, { headers = {}, protocols, cookie } = {}) =>
      new WebSocket(`${at().replace('http', 'ws')}${path}`, { headers: { host: hostOf(shared), ...(cookie && { cookie }), ...headers }, ...(protocols && { protocols }) } as unknown as string[]),
    async asRunner(id) {
      const call = async (route: string, token: string, body: unknown) => {
        const answer = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
      }
      const { status, body } = await call('register', provider.bootstrapTokenOf(id)!, { runnerVersion: '1.4.0-test', protocolVersion: 1 })
      if (status !== 200) throw new Error(`register answered ${status} ${JSON.stringify(body)}`)
      return (route, more) => call(route, body.sessionToken as string, more)
    },
    async close() {
      await door.close()
      bridge.close()
      rmSync(folder, { recursive: true, force: true })
      for (const one of served) one.servers.forceClose()
      runner.close()
      void site.stop(true)
      provider.close()
      await runners.close()
      await w.close()
    },
  }
}
