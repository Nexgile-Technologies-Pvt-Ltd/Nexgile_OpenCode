/**
 * What the database tests of people's own computers share (CLI-7): two copies of platform-api with real listeners behind one address that can be cut, an organisation
 * with two workspaces and their runners' tokens, and computers: `LocalFolders` of the desktop app itself, with folders on this disk.
 *
 * Afterwards nothing that a folder, a file or a command is called, and nothing that is in one (`WORDS`), stands in a log line, an audit row or a table.
 */
import { afterAll, afterEach, beforeAll, expect } from 'bun:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FolderPlaces, FolderReach, LocalFoldersState, ShareFoldersRequest, ShareFoldersResult } from '@nexgile/shared/local-folders'
import { COMPUTER_LINE_CLOSED, COMPUTER_LINE_PATH, type ComputerDo, type ComputerSaid } from '@nexgile/platform-client/computer-line'
import { RunnerComputerLine } from '@nexgile/platform-client/internal'
import { createAuditSink } from '../../src/audit/sink.ts'
import { FlagService, staticFlagSource } from '../../src/flags/flags.ts'
import { MemoryRateLimitStore } from '../../src/http/middleware/rate-limit.ts'
import { Computers, COMPUTERS_FLAG, sweepComputers } from '../../src/modules/computers/index.ts'
import { TestNetwork } from '../../src/modules/own-machines/__tests__/network.ts'
import { createRunnerServices } from '../../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { createHttpMetrics } from '../../src/observability/metrics.ts'
import { type RunningServers, startServers, WebSocketRouteRegistry } from '../../src/server.ts'
import { mintToken } from './api-tokens.ts'
import { testConfig } from '../../src/config.ts'
import { issueTestGrant } from './oauth.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './two-orgs.ts'


/** `LocalFolders` of the desktop app. Its sources belong to another program with its own settings of the compiler, so this one does not look into them. */
interface LocalFolders {
  start(): Promise<void>
  state(): LocalFoldersState
  places(): Promise<FolderPlaces>
  share(request: ShareFoldersRequest): Promise<ShareFoldersResult>
  stop(): Promise<void>
  answer(id: string, says: 'yes' | 'no'): void
  accountChanged(): void
  sleeps(): void
  wakes(): void
  close(): Promise<void>
}
const bridge = '../../../../packages/server-core/src/local-folders/bridge.ts'
const rules = '../../../../packages/server-core/src/local-folders/rules.ts'
const { LocalFolders: LocalFoldersOfTheApp } = (await import(bridge)) as { LocalFolders: new (options: Record<string, unknown>) => LocalFolders }
const { ruleOf: ruleOfTheApp } = (await import(rules)) as { ruleOf(call: unknown, places: readonly unknown[]): unknown }

/** In every folder, file and command: nothing on the platform may hold it. */
export const WORDS = `secret-plan-${randomBytes(5).toString('hex')}`
export const HOUR = 3_600_000
export const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

export interface Copy { app: WorldApp; computers: Computers; servers: RunningServers; log: ReturnType<typeof createCapturingLogger>; stop(): void }
export interface Came { lines: RunnerComputerLine[]; said: ComputerSaid | null; no: string | null; text: string; asked: boolean; status: number }
export type Ask = (what: ComputerDo, more?: { person?: Person; owner?: Person; computer?: string; content?: string | Buffer; id?: string; signal?: AbortSignal; workspace?: string }) => Promise<Came>

export async function until(holds: () => boolean | Promise<boolean>, ms = 8_000): Promise<void> {
  const end = performance.now() + ms
  while (!(await holds())) {
    if (performance.now() > end) throw new Error(`it did not happen within ${ms} ms: ${String(holds)}`)
    await Bun.sleep(10)
  }
}

export const writes = (path: string, expects: string | null): ComputerDo => ({ do: 'write', path, expects, bytes: 0, sha256: sha('') })
export const runs = (command: string): ComputerDo => ({ do: 'run', command, seconds: 30 })


/** Makes the world before the tests of a file, and looks at its traces after them. */
export function useComputers() {
  let real: OrgsWorld
  const w = new Proxy({} as OrgsWorld, { get: (_, key) => Reflect.get(real, key) as unknown })
  let c: TwoOrgContext
  const org = { A: '', B: '' }
  const network = new TestNetwork()
  const copies: Copy[] = []
  const { rows, ...source } = staticFlagSource()
  const clock = { now: (): number => real?.clock.now ?? Date.now() }
  const flags = new FlagService({ env: 'test', source, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => clock.now() })
  let provider: FakeRunnerProvider
  let base = ''
  const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider' | 'leaver', Person>
  const workspaces = {} as Record<'own' | 'others', { id: string; token: string }>
  const homes: Home[] = []
  /** The network of the computers is none from which the organisation lets anybody in. */
  const outside = { isOn: false }

  async function copy(): Promise<Copy> {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const metrics = createHttpMetrics()
    const config = { ...testConfig(), ...w.config, publicUrl: network.url, port: 0, internalPort: 0 }
    const rateLimitStore = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })
    const computers = new Computers({
      config, db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger, keys: w.deps.keys, rateLimitStore, registry: metrics.registry, now: () => w.clock.now,
      enabled: (orgId) => flags.isEnabled(COMPUTERS_FLAG, { orgId }), isOutside: () => outside.isOn, timing: { helloMs: 700, pingMs: 200, silentMs: 1_000, lookMs: 300, quietMs: 1_500 },
    })
    const app = w.app({ config: { publicUrl: network.url, port: 0, internalPort: 0 }, deps: { flags, logger: log.logger, metrics, rateLimitStore, computers } })
    const webSockets = new WebSocketRouteRegistry()
    webSockets.register(computers.lines.route)
    const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets, internalWebSockets: new WebSocketRouteRegistry() })
    const made: Copy = {
      app, computers, servers, log,
      stop() {
        network.targets = network.targets.filter((port) => port !== servers.public.port)
        computers.close()
        servers.forceClose()
        copies.splice(copies.indexOf(made), 1)
        logs.push(...log.lines, ...app.lines)
      },
    }
    copies.push(made)
    network.targets.push(servers.public.port!)
    return made
  }
  const logs: string[] = []

  /** A computer with its app. */
  class Home {
    readonly dir = realpathSync(mkdtempSync(join(base, 'home-')))
    readonly folder = join(this.dir, 'Documents', `Folder ${WORDS}`)
    readonly states: LocalFoldersState[] = []
    /** What the person at the computer says to a question. */
    says: 'yes' | 'no' | 'nothing' = 'yes'
    asked: string[] = []
    secret: string | null = null
    signedIn = true
    isManagedOff = false
    /** The store for secrets of this computer says no. */
    isStoreBroken = false
    denied: string | null = null
    local: LocalFolders
    commands = { ran: [] as string[], run: async (command: string, signal: AbortSignal): Promise<{ exitCode: number; output: string }> => { signal.throwIfAborted(); return { exitCode: 0, output: `ran ${command}` } } }

    constructor(readonly person: Person, readonly token: () => Promise<string>) {
      mkdirSync(this.folder, { recursive: true })
      writeFileSync(join(this.folder, 'budget.csv'), `${WORDS};1200\n`)
      this.local = this.app()
      homes.push(this)
    }

    app(): LocalFolders {
      return new LocalFoldersOfTheApp({
        dir: join(this.dir, '.app'), home: this.dir, clientName: 'desktop-test', places: () => [join(this.dir, '.ssh')], isManagedOff: () => this.isManagedOff,
        account: { address: () => (this.signedIn ? network.url : null), token: () => this.token(), organisations: async () => [{ id: org.A, slug: 'a', name: 'Acme' }] },
        secret: { get: async () => this.secret, set: async (secret: string) => { if (this.isStoreBroken) throw new Error('the store is locked'); this.secret = secret }, delete: async () => { this.secret = null } },
        ruleOf: (call: unknown) => (this.denied !== null && JSON.stringify(call).includes(this.denied) ? { effect: 'deny', words: 'A rule of the app forbids it.' } : ruleOfTheApp(call, [])),
        changed: (state: LocalFoldersState) => {
          this.states.push(state)
          for (const question of state.questions) {
            if (this.asked.includes(question.id)) continue
            this.asked.push(question.id)
            if (this.says !== 'nothing') this.local.answer(question.id, this.says)
          }
        },
        log: { info: () => {}, warn: (message: string) => logs.push(message) },
        commands: () => ({
          isSandboxed: async () => true, close: async () => {},
          run: async (command: string, _folder: unknown, _seconds: number, signal: AbortSignal) => {
            this.commands.ran.push(command)
            return { did: 'run', ...(await this.commands.run(command, signal)), isCut: false, ms: 5, isSandboxed: true, isTimedOut: false }
          },
        }),
        // a connection of before the cable was cut is not taken again, as in the app, where it is kept for four seconds
        fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, { ...init, keepalive: false }),
        timing: { againMs: 40, slowMs: 300, silentMs: 1_000, helloMs: 1_000, graceMs: 1_500, askMs: 1_200, busyMs: 200 },
      })
    }

    get state(): LocalFoldersState { return this.local.state() }
    file(name: string): string { return readFileSync(join(this.folder, name), 'utf8') }

    async share(more: Partial<ShareFoldersRequest> = {}) {
      const came = await this.local.share({ organisation: { id: org.A, name: 'Acme' }, folders: [{ path: this.folder, write: true }], mayRun: true, asksBeforeWrite: false, hours: 24, ...more })
      if (came.ok) await this.there()
      return came
    }

    async there(): Promise<void> {
      await until(() => this.state.share?.line === 'open')
    }

    get id(): string { return this.state.share!.id }
  }

  const grants = new Map<string, string>()
  async function home(person: Person = P.owner): Promise<Home> {
    const { grantId, accessToken } = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes: ['workspaces:connect'], resources: ['/api'], now: new Date(w.clock.now) })
    grants.set(person.userId, grantId)
    return new Home(person, async () => accessToken)
  }

  /** As the runner of a workspace asks. */
  const asks = (at: Home, on: 'own' | 'others' = 'own', through: () => Copy = () => copies[0]!): Ask => async (what, more = {}) => {
    const content = more.content === undefined ? undefined : Buffer.from(more.content)
    const answer = await fetch(`http://127.0.0.1:${through().servers.internal!.port}/internal/v1/runner/computers/call`, {
      method: 'POST', headers: { authorization: `Bearer ${workspaces[on].token}`, 'content-type': 'application/json' }, ...(more.signal ? { signal: more.signal } : {}),
      body: JSON.stringify({
        id: more.id ?? randomUUID(), personId: (more.person ?? at.person).userId, chatOwnerId: (more.owner ?? at.person).userId, computerId: more.computer ?? at.id, sessionId: '270101-quick-otter', chat: `Numbers ${WORDS}`,
        what: what.do === 'write' ? { ...what, bytes: content!.length, sha256: sha(content!) } : what, ...(content ? { content: content.toString('base64') } : {}),
      }),
    })
    const lines = answer.status === 200 ? (await answer.text()).split('\n').filter(Boolean).map((line) => RunnerComputerLine.parse(JSON.parse(line))) : []
    const last = lines.at(-1)
    return {
      lines, status: answer.status, said: last?.line === 'said' ? last.said : null, no: last?.line === 'no' ? last.no.why : last?.line === 'not_asked' ? `platform: ${last.why}` : null,
      text: Buffer.concat(lines.flatMap((line) => (line.line === 'part' ? [Buffer.from(line.data, 'base64')] : []))).toString(), asked: lines.some((line) => line.line === 'wait' && line.asks),
    }
  }
  async function rules(reach: FolderReach): Promise<void> {
    const answer = await copies[0]!.app.call(P.admin, 'PUT', `/api/v1/orgs/${org.A}/computer-rules`, { reach })
    expect(answer.status).toBe(200)
  }
  const auditOf = async (action: string) => (await w.t.admin<Array<{ details: Record<string, unknown>; actor_id: string; outcome: string }>>`select details, actor_id, outcome from audit_events where org_id = ${org.A} and action = ${action} order by id`)

  beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'computers-')))
    real = await orgsWorld()
    c = await twoOrgs(w, 'cli7')
    org.A = c.orgA.id
    org.B = c.orgB.id
    Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
    P.leaver = await w.signIn(`cli7-leaver-${Date.now().toString(36)}@a.test`)
    await addMember(w, org.A, P.leaver, 'editor')
    rows.set(COMPUTERS_FLAG, { enabled: true, percent: 100 })
    await flags.start()
    provider = new FakeRunnerProvider({ registers: true })
    const config = testConfig()
    const runners = createRunnerServices({
      config: { ...config, runners: { ...config.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }, db: w.t.db, logger: w.deps.logger, metrics: createHttpMetrics(),
      auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider, inProcess: false, activity: { openConnections: async () => 0, runnerBusy: async () => false },
    })
    const app = w.app({ deps: { runners, flags } })
    const at = new Date(w.clock.now)
    const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${org.A}, 'github', '25376', 'cli7', 'organization', 'all', ${at}, ${at})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${org.A}, ${installation}, 'github', '26376', 'cli7/shop', 'main', true, 'http://127.0.0.1:4110/cli7/shop', 'http://127.0.0.1:4110/cli7/shop.git', ${at})`
    for (const [name, owner] of [['own', P.owner], ['others', P.editor]] as const) {
      const created = await app.call(owner, 'POST', `/api/v1/orgs/${org.A}/workspaces`, { name: `cli7-${name}`, repositoryIds: [repository] })
      if (created.status !== 201) throw new Error(created.text)
      const id = created.body.workspace.id as string
      for (let turn = 0; turn < 10 && provider.activeRunnerOf(id)?.phase !== 'running'; turn++) {
        await runners.reconciler!.reconcileOne(org.A, id)
        w.clock.now += 1000
      }
      const registered = await app.request('/internal/v1/runner/register', {
        listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${provider.bootstrapTokenOf(id)}`, 'content-type': 'application/json' }, body: JSON.stringify({ runnerVersion: '1.0.0', protocolVersion: 1 }),
      })
      workspaces[name] = { id, token: ((await registered.json()) as { sessionToken: string }).sessionToken }
    }
    for (const [who, role] of [['leaver', 'editor'], ['viewer', 'viewer']] as const) {
      await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaces.own.id}, ${org.A}, ${P[who].userId}, ${role}, ${P.owner.userId}, ${at})`
    }
    await copy()
    await copy()
    await rules('commands')
  }, 120_000)

  afterEach(async () => {
    for (const one of homes.splice(0)) {
      await one.local.stop().catch(() => {})
      await one.local.close().catch(() => {})
    }
  })

  afterAll(async () => {
    for (const one of [...copies]) one.stop()
    const kept = JSON.stringify([await w.t.admin`select * from computers`, await w.t.admin`select action, details, target_id from audit_events where action like 'computer%'`])
    const all = [...logs, ...w.lines].join('\n')
    expect(kept).toContain('computer.used')
    expect(all).toContain('computers.call')
    expect(kept).not.toContain(WORDS)
    expect(all).not.toContain(WORDS)
    network.close()
    provider.close()
    rmSync(base, { recursive: true, force: true })
    await w.close()
  }, 60_000)

  return { outside, w, org, network, copies, rows, flags, P, workspaces, grants, copy, home, asks, rules, auditOf }
}
