/**
 * A workspace whose threads work on machines of their own (MCH-2), with real programs: the workspace's runner, and one runner for the
 * machine of each thread, on a copy of the workspace's disk. What stands between them in the cloud is played here: platform-api's five
 * routes of the line (tested in `apps/platform-api/src/modules/runners/threads`), the copy of the disk, and who starts and stops a machine.
 * GitHub, the platform's other routes and the model are the made-up ones of the other suites.
 *
 * `offline(threadId)` and `kill` are for what goes wrong: the line between the two is gone, or a machine stops in the middle of its work.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { RunnerThreadHome, RunnerThreadMachineCall, RunnerThreadMachineRest, RunnerThreadMachineStart, type RunnerThreadMachines } from '@nexgile/platform-client/internal'
import type { ProjectThreadsState, ThreadRecord } from '@nexgile/shared/threads'
import { offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { bareRepoPath } from '../../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { startFakePlatform, type FakePlatform } from './fake-platform.ts'
import { connectRpc, type RpcConn } from './rpc-client.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun, unprivilegedPath } from './run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerDirs, type RunnerProcess } from './runner-process.ts'

const MODEL = 'fake-model'
export const REPO = 'acme-dev/hello-world'
export const OLIVIA = '0a5c3c1e-0f5e-4c1b-9a53-3f1c1f3f0a01'
export const VICTOR = '0a5c3c1e-0f5e-4c1b-9a53-3f1c1f3f0a02'
type Role = 'owner' | 'editor' | 'viewer'
type Seen = RunnerThreadMachines['items'][number]

const works = (command: string, args: string[]) => spawnSync(command, args).status === 0
/** Why these suites cannot run here, or null. */
export const threadMachinesSkip = process.platform !== 'linux' ? 'Linux only (the runner image)'
  : isRoot() && !canDropRoot() ? 'root cannot drop to uid 65534 here (no setpriv)'
  : !works('gh', ['--version']) ? 'gh is not installed'
  : !works('openssl', ['version']) ? 'openssl is not installed'
  : null

interface Side {
  platform: FakePlatform
  dirs: RunnerDirs
  credentials: string
  runner?: RunnerProcess
  starting?: Promise<void>
  /** The platform's own connection, for `machine:home` or `machine:thread`. */
  line?: Promise<RpcConn>
  env: Record<string, string>
}

interface Machine extends Side { id: string; threadId: string; state: Seen['state']; problem: Seen['problem']; size: Seen['resourceClass'] }

export interface WorldOptions {
  /** What the model answers a request of the agent in a chat with, by the last words of the person or the coordinator. */
  respond(body: unknown): FakeTurn | undefined
  timeScale?: number
  env?: Record<string, string>
}

export class ThreadMachinesWorld {
  readonly machines = new Map<string, Machine>()
  readonly lineCalls: Array<{ to: 'home' | 'machine'; kind: string; ms: number }> = []
  /** Which machines were let go, and how, in this order. */
  readonly rests: Array<{ threadId: string; how: string }> = []
  /** Whether the platform gives machines to threads. */
  isOn = true
  /** So many machines of threads work at once, and the next one waits. */
  max: number | null = 8
  /** How a start is refused, in the platform's word. */
  refuses: { status: number; reason: string } | null = null
  /** A new machine waits, as when all of the organisation's are busy. */
  holdsBack = false
  /** What becomes of a message on its way: it never comes (`before`), or its answer does not (`after`). */
  loses: ((to: 'home' | 'machine', kind: string) => 'before' | 'after' | undefined) | null = null
  readonly roles = new Map<string, Role>([[OLIVIA, 'owner'], [VICTOR, 'viewer']])
  private readonly cutOff = new Set<string>()
  private isHomeCutOff = false
  gh!: FakeGitHub
  llm!: FakeLlmServer
  home!: Side
  workspace!: string
  project!: { id: string; slug: string }
  olivia!: RpcConn

  private constructor(private readonly options: WorldOptions) {}

  static async start(options: WorldOptions): Promise<ThreadMachinesWorld> {
    const world = new ThreadMachinesWorld(options)
    await world.begin()
    return world
  }

  // ─── Programs ─────────────────────────────────────────────────────────────

  private async side(workspaceId?: string): Promise<Side> {
    const made = runnerDirs()
    // The names that the volume has in the cloud: what a copy keeps is a list of them
    const dirs = { ...made, workspace: join(made.root, 'workspace') }
    const { gh } = this
    const tmp = mkdtempSync(join(tmpdir(), 'thread-line-tmp-'))
    // Beside the credential socket: what an agent's command sees of /tmp
    const caFile = join(tmp, 'ca.pem')
    copyFileSync(gh.caFile!, caFile)
    const credentials = mkdtempSync(join(tmpdir(), 'thread-line-cred-'))
    const platform = await startFakePlatform({
      ...(workspaceId ? { orgId: this.home.platform.orgId } : {}),
      heartbeatSeconds: 5,
      onBootstrapReissued: () => { platform.writeCredentialFile(join(credentials, 'runner-credential')); giveToChild(credentials) },
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    platform.writeCredentialFile(join(credentials, 'runner-credential'))
    giveToChild(credentials)
    giveToChild(tmp)
    return {
      platform, dirs, credentials,
      env: {
        PATH: `${dirname(unprivilegedBun())}${delimiter}${unprivilegedPath()}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId, NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: join(credentials, 'runner-credential'),
        GITHUB_API_URL: gh.apiUrl, GITHUB_WEB_URL: gh.webUrl, NEXGILE_DEV_GH_HOST: gh.ghHost!, NEXGILE_DEV_GH_CA_FILE: caFile, NEXGILE_GIT_CREDENTIAL_SOCKET: join(tmp, 'git.sock'),
        NEXGILE_RUNNER_TEST_TIME_SCALE: String(this.options.timeScale ?? 0.05),
        NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1', TMPDIR: tmp, ...devEndpointEnv(this.llm.baseUrl),
        ...(workspaceId ? { NEXGILE_RUNNER_COPY_OF: workspaceId } : {}),
        ...this.options.env,
      },
    }
  }

  private async run(side: Side): Promise<RunnerProcess> {
    const runner = await spawnRunner({ mode: 'platform', dirs: side.dirs, unprivileged: true, env: side.env })
    side.runner = runner
    side.line = undefined
    return runner
  }

  private async begin(): Promise<void> {
    this.gh = await startFakeGitHub({ port: 0, tlsPort: 0 })
    this.llm = await startFakeLlmServer({ reply: 'Done.', model: MODEL, autoModeReview: 'allow', respond: body => this.options.respond(body) })
    this.home = await this.side()
    const { platform } = this.home
    platform.route('GET', '/internal/v1/runner/thread-machines', () => Response.json({ isOn: this.isOn, max: this.max, items: [...this.machines.values()].filter(m => m.state !== 'deleting').map(m => this.seen(m)) } satisfies RunnerThreadMachines))
    platform.route('POST', '/internal/v1/runner/thread-machines/start', async (request) => {
      const { threadId, resourceClass } = RunnerThreadMachineStart.parse(await request.json())
      if (!this.isOn) return refusal(403, 'feature_disabled')
      if (this.refuses) return refusal(this.refuses.status, this.refuses.reason)
      return Response.json({ machine: this.seen(await this.give(threadId, resourceClass ?? 'medium')) })
    })
    platform.route('POST', '/internal/v1/runner/thread-machines/rest', async (request) => {
      const { machineId, how } = RunnerThreadMachineRest.parse(await request.json())
      const machine = this.byId(machineId)
      if (!machine) return refusal(404, 'not_found')
      this.rests.push({ threadId: machine.threadId, how })
      if (how === 'now') await this.remove(machine)
      else {
        machine.state = 'stopped'
        void machine.runner?.stop()
        this.letGo()
      }
      return Response.json({ machine: this.seen(machine) })
    })
    platform.route('POST', '/internal/v1/runner/thread-machines/call', async (request) => {
      const { machineId, userId, timeoutMs, message } = RunnerThreadMachineCall.parse(await request.json())
      const machine = this.byId(machineId)
      if (!machine) return refusal(404, 'not_found')
      const role = userId ? this.roles.get(userId) : null
      if (role === undefined) return refusal(403, 'forbidden')
      if (machine.state !== 'running') return refusal(409, 'asleep')
      return this.handOn(machine, 'machine', 'machine:thread', { as: userId ? { userId, name: 'Olivia Owner', role } : null, message }, timeoutMs, this.cutOff.has(machine.threadId))
    })
    await (await this.run(this.home)).waitReady(60_000)
    this.workspace = String(runnerEvents(this.home.runner!.output(), 'runner.engine_workspace').at(-1)?.id)
    this.olivia = await this.connect(OLIVIA)
    await this.olivia.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    await this.olivia.invoke('settings:setupLlmConnection', { slug: 'fake-llm', credential: 'sk-line-fake', baseUrl: this.llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: MODEL, models: [MODEL] })
    const [project] = await this.olivia.invoke<Array<{ config: { id: string; slug: string } }>>('projects:get', this.workspace)
    this.project = { id: project!.config.id, slug: project!.config.slug }
    await this.olivia.invoke('trust:add', join(this.home.dirs.workspace, REPO))
    await this.settings({ startPolicy: 'start', verify: false, approvals: { autoMode: true, edits: true, pushOwnBranch: true } })
  }

  async connect(sub: string): Promise<RpcConn> {
    const page = await connectRpc(this.home.runner!.rpcUrl, await this.home.platform.mintClientToken({ sub, role: this.roles.get(sub)!, name: sub === OLIVIA ? 'Olivia Owner' : 'Victor Viewer' }), { workspaceId: this.workspace })
    await page.invoke('window:switchWorkspace', this.workspace)
    return page
  }

  async stop(): Promise<void> {
    const kept = process.env.NEXGILE_TEST_LOGS
    // For who looks for a mistake: what each runner said, a file each
    if (kept) for (const [name, side] of [['workspace', this.home] as const, ...[...this.machines].map(([id, machine]) => [id, machine] as const)]) writeFileSync(join(kept, `${name}.log`), linesOf(side?.runner, Infinity))
    await this.olivia?.close().catch(() => {})
    const sides: Side[] = [this.home, ...this.machines.values()].filter(Boolean)
    await Promise.all(sides.map(async ({ runner, platform, dirs, credentials }) => {
      if (isRunning(runner)) await runner!.stop('SIGKILL')
      await platform.stop()
      for (const folder of [dirs.root, credentials]) rmSync(folder, { recursive: true, force: true })
    }))
    await this.llm?.close()
    await this.gh?.stop()
  }

  // ─── The platform between the two ─────────────────────────────────────────

  private byId(id: string): Machine | undefined {
    return [...this.machines.values()].find(m => m.id === id && m.state !== 'deleting')
  }

  private seen({ id, threadId, state, problem, size }: Machine): Seen {
    return {
      id, threadId, state, problem, resourceClass: size, retryAt: null, cpus: 2, memoryMiB: 4096, diskGiB: 20, line: null, readySeconds: null, ranSeconds: 0, costMicroUsd: null, startedBy: null,
      createdAt: new Date().toISOString(), overAt: null, deleteAt: null, isKept: false, canChange: true,
    }
  }

  /** The machine of a thread: a copy of the workspace's disk, or the one that is there, awake. */
  private async give(threadId: string, size: Seen['resourceClass']): Promise<Machine> {
    const known = this.machines.get(threadId)
    if (known && known.state !== 'deleting') {
      if (known.state === 'stopped' || known.state === 'failed') {
        known.state = 'waiting'
        known.problem = null
        this.letGo()
      }
      return known
    }
    const made = await this.side(this.home.platform.workspaceId)
    const machine: Machine = { ...made, id: made.platform.workspaceId, threadId, state: 'waiting', problem: null, size }
    this.machines.set(threadId, machine)
    machine.platform.route('POST', '/internal/v1/runner/thread-home', async (request) => {
      const { wake, timeoutMs, message } = RunnerThreadHome.parse(await request.json())
      if (machine.state === 'deleting') return refusal(404, 'not_found')
      if (!isRunning(this.home.runner) || this.home.starting) {
        if (!wake) return refusal(409, 'asleep')
        await this.wakeHome()
      }
      return this.handOn(this.home, 'home', 'machine:home', { machineId: machine.id, threadId, message }, timeoutMs, this.cutOff.has(threadId) || this.isHomeCutOff)
    })
    this.letGo()
    return machine
  }

  /** Each machine that waits starts as soon as there is a place for it. */
  letGo(): void {
    if (this.holdsBack) return
    const working = () => [...this.machines.values()].filter(m => ['copying', 'starting', 'running'].includes(m.state)).length
    for (const machine of this.machines.values()) {
      if (machine.state !== 'waiting' || (this.max !== null && working() >= this.max)) continue
      if (machine.runner) this.wake(machine)
      else void this.startMachine(machine)
    }
  }

  /** One copy of the workspace after the other, as the platform makes them. */
  private copies: Promise<void> = Promise.resolve()

  private startMachine(machine: Machine): Promise<void> {
    machine.state = 'copying'
    return this.copies = this.copies.then(() => this.copyFor(machine))
  }

  private async copyFor(machine: Machine): Promise<void> {
    const hold = { id: randomUUID(), maxMs: 60_000, sync: false }
    const line = await this.lineOf(this.home)
    await line.invoke('machine:hold', hold)
    const from = this.home.dirs.root
    for (const name of ['workspace', 'home', 'config', '.nexgile-volume.json', '.nexgile-lease.json']) if (existsSync(join(from, name))) spawnSync('cp', ['-a', join(from, name), join(machine.dirs.root, name)])
    await line.invoke('machine:release', { id: hold.id })
    this.wake(machine)
  }

  private wake(machine: Machine): void {
    if (machine.starting) return
    machine.state = 'starting'
    machine.problem = null
    machine.starting = (async () => {
      if (isRunning(machine.runner)) await machine.runner!.exited
      const runner = await this.run(machine)
      // The platform calls a machine as soon as its connection stands
      await runner.waitReady(90_000).catch((error: unknown) => {
        if (machine.runner === runner && machine.state === 'starting') Object.assign(machine, { state: 'failed', problem: 'start_timeout' })
        throw error
      })
      if (machine.state === 'starting') machine.state = 'running'
    })().catch((error: unknown) => { console.error(`[world] a machine did not start: ${error instanceof Error ? error.message : String(error)}`) }).finally(() => { machine.starting = undefined })
  }

  private async remove(machine: Machine): Promise<void> {
    machine.state = 'deleting'
    if (isRunning(machine.runner)) await machine.runner!.stop('SIGKILL')
    this.machines.delete(machine.threadId)
    this.letGo()
    await machine.platform.stop()
    for (const folder of [machine.dirs.root, machine.credentials]) rmSync(folder, { recursive: true, force: true })
  }

  private async lineOf(side: Side): Promise<RpcConn> {
    side.line ??= (async () => {
      const line = await connectRpc(side.runner!.rpcUrl, await side.platform.mintPlatformCall({ service: 'thread-machines', actSub: `thread:${side.platform.workspaceId}` }))
      void line.closed.then(() => { side.line = undefined })
      return line
    })()
    side.line.catch(() => { side.line = undefined })
    return side.line
  }

  private async handOn(side: Side, to: 'home' | 'machine', channel: string, call: { message?: unknown; [key: string]: unknown }, timeoutMs: number, isCut: boolean): Promise<Response> {
    if (isCut) return refusal(409, 'away')
    const kind = String((call.message as { kind?: unknown } | null | undefined)?.kind)
    const at = performance.now()
    const lost = this.loses?.(to, kind)
    if (lost === 'before') return refusal(409, 'away')
    try {
      const line = await this.lineOf(side)
      const answer = await Promise.race([line.request(channel, call), line.closed.then(() => null), Bun.sleep(timeoutMs).then(() => null)])
      if (!answer || lost) return refusal(409, 'away')
      if (answer.error) return Response.json({ error: { code: 'conflict', message: answer.error.message, details: { reason: 'refused', code: answer.error.code } } }, { status: 409 })
      return Response.json({ answer: answer.result ?? null })
    } catch {
      return refusal(409, 'away')
    } finally {
      this.lineCalls.push({ to, kind, ms: performance.now() - at })
    }
  }

  /** The platform asks the workspace, or the machine of a thread, about shared apps, in the name of Olivia (`apps/platform-api/src/modules/previews`). */
  async askPreviews<T>(where: 'home' | { threadId: string }, channel: string, args: unknown): Promise<T> {
    const side = where === 'home' ? this.home : this.machines.get(where.threadId)!
    const line = await connectRpc(side.runner!.rpcUrl, await side.platform.mintPlatformCall({ service: 'previews', actSub: OLIVIA }))
    try {
      return await line.invoke<T>(channel, args)
    } finally {
      await line.close()
    }
  }

  // ─── What goes wrong ──────────────────────────────────────────────────────

  /** The line between a thread's machine and the workspace is gone, or there again. */
  offline(threadId: string, isCut: boolean): void {
    if (isCut) this.cutOff.add(threadId)
    else this.cutOff.delete(threadId)
  }

  /** The machine stops without a word, and starts again as the platform starts one that crashed. */
  async kill(threadId: string, startsAgain = true): Promise<void> {
    const machine = this.machines.get(threadId)!
    await machine.starting
    await machine.runner!.stop('SIGKILL')
    machine.state = 'stopped'
    if (startsAgain) this.wake(machine)
  }

  /** It starts for somebody else than the workspace, as for a visitor of its app. */
  async wakeMachine(threadId: string): Promise<void> {
    const machine = this.machines.get(threadId)!
    this.wake(machine)
    await machine.starting
  }

  /** It sleeps, as after an idle stop. */
  async sleep(threadId: string): Promise<void> {
    const machine = this.machines.get(threadId)!
    await machine.starting
    machine.state = 'stopped'
    this.letGo()
    await machine.runner!.stop()
  }

  async stopHome(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    await this.olivia.close().catch(() => {})
    await this.home.runner!.stop(signal)
  }

  async wakeHome(): Promise<void> {
    this.home.starting ??= (async () => { await (await this.run(this.home)).waitReady(90_000) })().finally(() => { this.home.starting = undefined })
    await this.home.starting
  }

  /** The workspace runs (again), and Olivia has its page open. */
  async openHome(): Promise<void> {
    if (!isRunning(this.home.runner) || this.home.starting) await this.wakeHome()
    this.olivia = await this.connect(OLIVIA)
  }

  // ─── What people do and see ───────────────────────────────────────────────

  async settings(patch: Record<string, unknown>): Promise<void> {
    await this.olivia.invoke('threads:updateProjectSettings', this.workspace, this.project.id, patch)
  }

  async state(page = this.olivia): Promise<ProjectThreadsState> {
    return page.invoke('threads:getProject', this.workspace, this.project.id)
  }

  async thread(title: string): Promise<ThreadRecord | undefined> {
    return (await this.state()).threads.find(thread => thread.title === title)
  }

  /** Waits until the thread is so, and says how it was when that takes too long. */
  async until(title: string, isSo: (thread: ThreadRecord) => boolean | Promise<boolean>, what: string, ms = 30_000): Promise<ThreadRecord> {
    const end = performance.now() + ms
    let last: ThreadRecord | undefined
    for (;;) {
      last = await this.thread(title).catch(() => last)
      if (last && await isSo(last)) return last
      if (performance.now() > end) {
        const machine = last && this.machines.get(last.id)
        throw new Error(`"${title}": ${what} did not happen in ${ms} ms.\n${JSON.stringify(last, null, 1)?.slice(0, 3_000)}\n--- tools\n${this.toolResults().slice(-6).join('\n')}\n--- workspace\n${linesOf(this.home.runner)}\n--- machine (${machine?.state})\n${linesOf(machine?.runner)}`)
      }
      await Bun.sleep(50)
    }
  }

  async say(text: string): Promise<void> {
    await this.olivia.invoke('threads:sendMessage', this.workspace, this.project.id, text)
  }

  async tell(threadId: string, text: string): Promise<unknown> {
    return this.olivia.invoke('threads:sendToThread', this.workspace, this.project.id, threadId, text)
  }

  async messages(sessionId: string, page = this.olivia): Promise<Array<{ id: string; role: string; content: string; toolName?: string; toolResult?: string; isQueued?: boolean; author?: { id: string; name: string } }>> {
    return (await page.invoke<{ messages?: [] } | null>('sessions:getMessages', sessionId))?.messages ?? []
  }

  /** What the agents' tools answered, in every chat. */
  toolResults(): string[] {
    return [...new Set(this.llm.requests.flatMap(r => toolResultTexts(r.body)))]
  }

  /** A command of Git in the repository at GitHub. */
  atGitHub(...args: string[]): string {
    return spawnSync('git', ['--git-dir', bareRepoPath(this.gh.gitRoot, REPO), ...args], { encoding: 'utf8' }).stdout.trim()
  }

  /** Somebody else's commit on the main branch at GitHub. */
  commitAtGitHub(file: string, text: string): void {
    const folder = mkdtempSync(join(tmpdir(), 'thread-line-other-'))
    const git = (...args: string[]) => {
      const { status, stderr } = spawnSync('git', ['-C', folder, '-c', 'user.name=Eddie Editor', '-c', 'user.email=editor@acme.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
      if (status !== 0) throw new Error(`git ${args[0]}: ${stderr}`)
    }
    try {
      git('clone', '-q', '--branch', 'main', bareRepoPath(this.gh.gitRoot, REPO), '.')
      writeFileSync(join(folder, file), text)
      git('add', '-A')
      git('commit', '-q', '-m', `Change ${file}`)
      git('push', '-q', 'origin', 'main')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }

  /** The same in the workspace's checkout. */
  inWorkspace(...args: string[]): string {
    return spawnSync('git', ['-c', 'safe.directory=*', '-C', join(this.home.dirs.workspace, REPO), ...args], { encoding: 'utf8' }).stdout.trim()
  }
}

// One that was killed has no exit code
const isRunning = (runner: RunnerProcess | undefined): boolean => !!runner && runner.proc.exitCode === null && runner.proc.signalCode === null

const refusal = (status: number, reason: string): Response => Response.json({ error: { code: status === 404 ? 'not_found' : status === 403 ? 'forbidden' : 'conflict', message: `It said ${reason}.`, details: { reason } } }, { status })

const linesOf = (runner: RunnerProcess | undefined, last = 40): string => (runner?.output() ?? 'never ran').split('\n').filter(line => !/"level":"(debug)"|runner\.platform_call|channel_used|Got event: |"component":"(code_index|code_graph|usage)"/.test(line)).slice(-last).map(line => line.replace(/^\{"ts":"[^T]*T([^"]*)".*?"msg":/, '$1 ').replace(/,"(workspace|runner)_id":"[^"]*"/g, '').slice(0, 600)).join('\n')

// ─── The model ───────────────────────────────────────────────────────────────

/**
 * A model that does what is written in what it is told, a line each:
 * - `START <title> :: <task>`: the coordinator starts that thread. ` // ` in the task is a new line.
 * - `RUN <command>`: a thread runs that command.
 * - `PROPOSE <name>`: it makes the file `<name>.txt`, commits and pushes it, and opens the pull request "Add <name>".
 * - `REMEMBER <text>`: it writes that into the memory of its workstream.
 * - `REPORT <words>`: after all of it, it reports that it is finished. With `DELIVER <path>` lines it hands those files over.
 * - `ASK <question> :: <answer> | <answer>`: it reports that it cannot go on without an answer of the person.
 * - `SAY <words>`: it answers with these words. Without one it says what its last tool answered.
 */
export function doesWhatIsWritten(body: unknown): FakeTurn | undefined {
  const { tools, messages = [] } = body as { tools?: unknown[]; messages?: Array<{ role: string; content: unknown; tool_calls?: unknown[] }> }
  if (!tools?.length) return undefined
  const textOf = (message: { content: unknown } | undefined): string => (typeof message?.content === 'string' ? message.content : ((message?.content ?? []) as Array<{ text?: string }>).map(part => part.text ?? '').join('\n'))
  const at = messages.findLastIndex(message => message.role === 'user')
  // What the person said is told to a thread beside its task: the task alone counts
  const written = messages.slice(0, at + 1).filter(message => message.role === 'user').map(message => textOf(message).replace(/<person_message>[\s\S]*?<\/person_message>/g, ''))
  // A thread that goes on after its machine stopped does what it was told before that
  const isTold = (words: string) => /^\s*(START|RUN|PROPOSE|ASK|REMEMBER|REPORT|SAY) /m.test(words)
  const text = offeredToolName(body, /report_to_project$/) ? written.findLast(isTold) ?? '' : written.at(-1) ?? ''
  const did = messages.slice(at + 1)
  const lines = (word: string) => [...text.matchAll(new RegExp(`^\\s*${word} (.+)$`, 'gm'))].map(match => match[1]!)
  const call = (name: RegExp, args: (line: string) => Record<string, unknown>, word: string) => {
    const tool = offeredToolName(body, name)
    return tool ? lines(word).map(line => ({ name: tool, arguments: args(line) })) : []
  }
  const first = [
    ...call(/start_thread$/, (line) => { const [title, task] = line.split(' :: '); return { title, task: task!.replaceAll(' // ', '\n') } }, 'START'),
    ...call(/^bash$/i, command => ({ command }), 'RUN'),
    ...call(/project_memory_append$/, note => ({ note }), 'REMEMBER'),
  ]
  const report = [
    ...call(/report_to_project$/, summary => ({ outcome: 'finished', summary, did: summary, delivered: lines('DELIVER') }), 'REPORT'),
    ...call(/report_to_project$/, (line) => { const [text, answers] = line.split(' :: '); return { outcome: 'blocked', summary: 'It needs an answer.', did: 'It looked.', waits_on: 'An answer', question: { text, suggestions: answers!.split(' | ') } } }, 'ASK'),
  ]
  const bash = offeredToolName(body, /^bash$/i)
  // A push is a command of its own: only then is it the thread's own branch that nobody needs to be asked about
  const branch = did.flatMap(message => (message.role === 'tool' ? [...textOf(message).matchAll(/^on branch (\S+)$/gm)] : [])).at(-1)?.[1] ?? 'unknown'
  const propose = bash ? lines('PROPOSE').flatMap(name => [
    `echo '${name}' > '${name}.txt' && git add -A && git commit -q -m 'Add ${name}' && echo "on branch $(git branch --show-current)"`,
    `git push -u origin ${branch}`,
    `gh pr create --head ${branch} --base main --title 'Add ${name}' --body 'By the agent'`,
  ]) : []
  const steps = [first, ...propose.map(command => [{ name: bash!, arguments: { command } }]), report].filter(step => step.length)
  const done = did.filter(message => message.role === 'assistant').length
  if (steps[done]) return { toolCalls: steps[done] }
  const said = lines('SAY').join('\n')
  return said ? { content: said } : did.length ? { content: `It said: ${textOf(did.at(-1)).slice(0, 2_000)}` } : undefined
}
