/**
 * The few workspaces of the walk with many at once (LST-4) that are real: containers of the runner image with the size and the walls of a small workspace,
 * the platform of the walk, the made-up GitHub, and a made-up model that does its work at once. They lie in an organisation of their own, a neighbour
 * of the large one, and get what the played workspaces get: messages at the address of a task, and threads from outside. What they did is read from
 * their disk, as it is, and `compare.ts` holds it against the platform like everything else. So the doubles are known to behave as the real one does
 * under the same troubles.
 *
 * The image is the one of this machine (`RUNNER_IMAGE`, `nexgile/cloud-runner:dev`; build it with `bun run runner:image`). Without it the walk has none.
 */
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { SQL } from 'bun'
import { outsideThreadChange } from '@nexgile/shared/threads/outside'
import { projectThreadsPaths, readThreadsIndex, type ThreadsIndex } from '@nexgile/shared/threads'
import { connectRpc, type RpcConn } from '../../../apps/cloud-runner/src/__tests__/helpers/rpc-client.ts'
import { devEndpointEnv } from '../../../apps/cloud-runner/src/__tests__/helpers/runner-process.ts'
import { lastMessageRole, offeredToolName, startFakeLlmServer, type FakeLlmServer } from '../../../apps/electron/e2e/support/fake-llm-server.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../../apps/platform-api/src/modules/runners/control.ts'
import { RESOURCE_CLASSES, type RunnerEndpoint } from '../../../apps/platform-api/src/modules/runners/provider.ts'
import type { FakeGitHub } from '../../dev/fake-github/server.ts'
import type { Platform } from './platform.ts'
import type { Held, HeldRun, HeldThread } from './runner.ts'
import { Way } from './way.ts'
import type { Side, Space } from './world.ts'

const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
const SECCOMP = resolve(import.meta.dir, '../../runner/security/seccomp-runner.json')
const MODEL = 'fake-model'
/** How long a real workspace may take until it is ready, on a machine that has much to do. */
const READY_MS = 180_000

interface RealSpace {
  space: Space
  instance: string
  token: string
  rpcPort: number
  healthPort: number
  container: string
  /** Its project, and the folder in which its threads are written down. */
  project?: { id: string; slug: string }
  root?: string
}

export interface Around {
  platform: Platform
  github: FakeGitHub
  /** The runners' door of the platform, one address for all of its programs. */
  internal: string
  issuer: string
  /** Where a person's page connects: `ws://…`. */
  gateway: string
  log: (line: string) => void
}

/** The agent of a thread says at once that it is done; everybody else says "OK.". */
const doneAtOnce = (body: unknown) => {
  const report = offeredToolName(body, /report_to_project$/)
  if (!report) return undefined
  return lastMessageRole(body) === 'user' ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Looked into it.', did: 'Looked.' } }] } : { content: 'Reported.' }
}

function docker(...args: string[]): { isOk: boolean; out: string; err: string } {
  const { status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { isOk: status === 0, out: stdout ?? '', err: stderr ?? '' }
}

/**
 * A port that nobody has now, and that the system gives to none of the thousands of connections that are opened until the workspace starts: those get
 * one from 32,768 on.
 */
function quietPort(): number {
  for (;;) {
    const port = 12_000 + Math.floor(Math.random() * 18_000)
    try {
      Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } }).stop(true)
      return port
    } catch {
      // somebody has it
    }
  }
}

/** Whether this machine has the runner image. */
export const hasRunnerImage = (): boolean => docker('image', 'inspect', '-f', '{{.Id}}', IMAGE).isOk

export class RealWorkspaces {
  /** What was read from the disks until now: a workspace may forget a thread that is long over. */
  private readonly runs = new Map<string, HeldRun>()
  private model: FakeLlmServer | null = null
  private readonly folders: string[] = []
  private readonly ways: Way[] = []

  private constructor(readonly side: Side, private readonly all: RealSpace[]) {}

  /** Their rows and their places, before the platform starts: it has to know where they answer. */
  static async prepare(side: Side, count: number, make: (n: number) => Promise<{ space: Space; instance: string; token: string }>): Promise<RealWorkspaces> {
    const all: RealSpace[] = []
    for (let n = 0; n < count; n++) {
      const one = await make(n)
      side.spaces.push(one.space)
      all.push({ ...one, rpcPort: quietPort(), healthPort: quietPort(), container: `cowork-load-real-${one.instance}` })
    }
    return new RealWorkspaces(side, all)
  }

  /** By what the platform's provider calls the runner. */
  get endpoints(): Record<string, RunnerEndpoint> {
    return Object.fromEntries(this.all.map(({ instance, rpcPort, healthPort }) => [`walk-${instance}`, { rpcUrl: `ws://127.0.0.1:${rpcPort}`, healthUrl: `http://127.0.0.1:${healthPort}/health` }]))
  }

  /** They start, and each gets a task with an address. */
  async start(around: Around): Promise<void> {
    this.model = await startFakeLlmServer({ reply: 'OK.', model: MODEL, autoModeReview: 'allow', respond: doneAtOnce })
    // Git runs in the sandbox of the workspace, whose 127.0.0.1 is its own: it finds the made-up GitHub at the address of Docker's bridge
    const bridge = docker('network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}}').out.trim()
    const { host, port } = new URL(around.github.webUrl)
    const inside = `host.docker.internal:${port}`
    const internal = new Way([around.internal], { instead: [host, inside] })
    this.ways.push(internal, new Way([around.github.webUrl], { at: { hostname: bridge, port: Number(port) } }))
    await Promise.all(this.all.map(one => this.startOne(one, { ...around, internal: internal.address }, inside)))
  }

  private async startOne(one: RealSpace, { platform, github, internal, issuer, gateway, log }: Around, git: string): Promise<void> {
    const model = this.model!
    const from = performance.now()
    const cred = this.folder()
    writeFileSync(join(cred, 'runner-credential'), `${one.token}\n`, { mode: 0o644 })
    const env = {
      NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: one.rpcPort, NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: one.healthPort,
      NEXGILE_WORKSPACE_ID: one.space.id, NEXGILE_RUNNER_ID: one.instance, NEXGILE_PLATFORM_URL: internal, NEXGILE_RUNNER_TOKEN_ISSUER: issuer, NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential',
      GITHUB_API_URL: github.apiUrl, GITHUB_WEB_URL: `http://${git}`, NEXGILE_EGRESS_ALLOWED_DOMAINS: git, NO_PROXY: 'localhost,127.0.0.1,::1,host.docker.internal', ...devEndpointEnv(model.baseUrl),
    }
    const { cpus, memoryMiB, pids } = RESOURCE_CLASSES.small
    // the network of this machine, so that nothing made up has to answer outside of it
    const started = docker('run', '-d', '--name', one.container, '--network', 'host', '--add-host', 'host.docker.internal:host-gateway', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${SECCOMP}`, '--security-opt', 'systempaths=unconfined', '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', String(cpus), '--memory', `${memoryMiB}m`, '--memory-swap', `${memoryMiB}m`, '--pids-limit', String(pids),
      '-v', `${one.container}:/data`, '-v', `${cred}:/run/nexgile-cred:ro`, ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), IMAGE)
    if (!started.isOk) throw new Error(`a real workspace does not start: ${started.err.trim()}`)
    this.follow(one)
    for (const end = from + READY_MS; !(await fetch(`http://127.0.0.1:${one.healthPort}/ready`).then(answer => answer.ok, () => false));) {
      const isOver = docker('inspect', '-f', '{{.State.Status}}', one.container).out.trim() === 'exited'
      if (isOver || performance.now() > end) throw new Error(`a real workspace ${isOver ? 'ended before it was ready' : `is not ready after ${READY_MS / 1_000} s`}: ${this.lastWords(one)}`)
      await Bun.sleep(250)
    }

    const { side } = this
    const { owner, org } = side
    const page = await connectRpc(`${gateway}/api/v1/orgs/${org.id}/workspaces/${one.space.id}/rpc`, '', { headers: { cookie: owner.cookie }, origin: platform.origin, timeoutMs: 30_000 })
    try {
      const engine = await this.engineOf(page, one)
      await page.invoke('LLM_Connection:save', { slug: 'made-up', name: 'Made-up model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
      await page.invoke('settings:setupLlmConnection', { slug: 'made-up', credential: 'sk-made-up', baseUrl: model.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: MODEL, models: [MODEL] })
      const [project] = await page.invoke<Array<{ config: { id: string; slug: string } }>>('projects:get', engine)
      if (!project) throw new Error(`a real workspace has no workstream: ${this.lastWords(one)}`)
      one.project = { id: project.config.id, slug: project.config.slug }
      await page.invoke('trust:add', `${REPOSITORY_MOUNT_ROOT}/${one.space.repository}`)
      await page.invoke('threads:updateProjectSettings', engine, one.project.id, { startPolicy: 'start', verify: false, approvals: { autoMode: true, edits: true, pushOwnBranch: true } })
      await page.invoke('automations:createSchedule', { workspaceId: engine, projectId: one.project.id, name: `Look at an alarm ${side.mark}`, prompt: 'Look into {{event.alarm}}', cron: '', noTimes: true })
    } finally {
      await page.close()
    }
    // the workspace tells the platform of its task by itself
    const tasks = `/api/v1/orgs/${org.id}/workspaces/${one.space.id}/tasks`
    for (const end = performance.now() + 60_000; ;) {
      const known = await platform.askPatiently({ side, person: owner }, 'GET', `${tasks}?limit=100`, { as: 'the tasks of a real workspace' })
      const task = (known.body as { tasks?: Array<{ id: string }> } | null)?.tasks?.[0]
      if (task) {
        const address = await platform.askPatiently({ side, person: owner }, 'POST', `${tasks}/${encodeURIComponent(task.id)}/address`, { as: 'make an address', body: { madeAt: null } })
        if (address.status !== 201) throw new Error(`an address for a real task answered ${address.status} ${address.text}`)
        side.addresses.push({ path: new URL((address.body as { url: string }).url).pathname, taskId: task.id, workspaceId: one.space.id })
        break
      }
      if (performance.now() > end) throw new Error(`the platform does not know the task of a real workspace: ${known.status} ${known.text.slice(0, 300)}`)
      await Bun.sleep(500)
    }
    log(`a real workspace is ready after ${Math.round((performance.now() - from) / 1000)} s`)
  }

  private async engineOf(page: RpcConn, one: RealSpace): Promise<string> {
    const [engine] = await page.invoke<Array<{ id: string; rootPath: string }>>('workspaces:get')
    if (!engine) throw new Error('a real workspace has no engine workspace')
    one.root = engine.rootPath
    await page.invoke('window:switchWorkspace', engine.id)
    return engine.id
  }

  private folder(): string {
    const folder = mkdtempSync(join(tmpdir(), 'walk-real-'))
    chmodSync(folder, 0o755)
    this.folders.push(folder)
    return folder
  }

  /** Its log beside those of the platform, for whoever looks for a mistake. */
  private follow({ container }: RealSpace): void {
    if (!process.env.COWORK_LOGS) return
    const file = createWriteStream(join(process.env.COWORK_LOGS, `real-${this.all.findIndex(one => one.container === container) + 1}.log`))
    const logs = spawn('docker', ['logs', '-f', container], { stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [logs.stdout, logs.stderr]) stream.pipe(file, { end: false })
    logs.on('close', () => file.end())
  }

  private lastWords({ container }: RealSpace): string {
    const { out, err } = docker('logs', container)
    return `${out}\n${err}`.split('\n').filter(line => /"level":"(warn|error)"|"event":"github\./.test(line)).slice(-12).join('\n').slice(0, 4_000)
  }

  /** The threads of a workspace, from the file on its disk. */
  private threadsOf({ container, project, root }: RealSpace): ThreadsIndex['threads'] {
    if (!project || !root) return []
    const { isOk, out } = docker('exec', container, 'cat', projectThreadsPaths(root, project.slug).threads)
    if (!isOk) return []
    const copy = this.folder()
    const { dir, threads } = projectThreadsPaths(copy, project.slug)
    mkdirSync(dir, { recursive: true })
    writeFileSync(threads, out)
    return readThreadsIndex(copy, project.slug).threads
  }

  /** What they did, as their disks say it. The platform's rows name the runs: a workspace knows a message by its number. */
  async held(sql: SQL): Promise<Pick<Held, 'runs' | 'threads'>> {
    const ids = this.all.map(({ space }) => space.id)
    const names = new Map((await sql<Array<{ id: string; workspace: string; task: string; number: number }>>`
      select id, workspace_id as workspace, task_id as task, number from cowork_task_messages where number is not null and workspace_id = any(${sql.array(ids, 'uuid')})`)
      .map(row => [`${row.workspace} ${row.task} ${row.number}`, row.id]))
    const threads: HeldThread[] = []
    for (const one of this.all) {
      const { space, project } = one
      for (const thread of this.threadsOf(one)) {
        const taskId = thread.scheduled?.taskId
        for (const [, number] of taskId ? thread.task.matchAll(/\(message (\d+)\), received /g) : []) {
          const key = `${space.id} ${taskId} ${number}`
          this.runs.set(`${thread.id} ${number}`, { id: names.get(key) ?? key, taskId: taskId!, number: Number(number), workspaceId: space.id, times: 1, isTold: !!thread.lastReport && !thread.running })
        }
        const change = thread.outside && outsideThreadChange(project!, thread, new Date())
        if (change) threads.push({ id: change.outsideId, workspaceId: space.id, state: change.state, messages: thread.outside!.taken ?? [], times: 1 })
      }
    }
    return { runs: [...this.runs.values()], threads }
  }

  async close(): Promise<void> {
    const names = this.all.map(({ container }) => container)
    docker('rm', '-f', ...names)
    docker('volume', 'rm', '-f', ...names)
    await Promise.all([this.model?.close(), ...this.ways.map(way => way.close())])
    for (const folder of this.folders) rmSync(folder, { recursive: true, force: true })
  }
}
