/**
 * What L4 and L8 do to the environment itself (OPS-08 step 3): lower the cap on running runners for L4's second
 * phase, kill one API instance and one runner host for L8.
 *
 * - **local** (`LocalControl`): OPS-01's stack. platform-api runs under `scripts/cloud-dev/run-service.ts` with the
 *   pid file `infra/.data/pids/platform-api.json`; a new cap is a restart of that service with
 *   `PLATFORM_MAX_RUNNING_RUNNERS` set (platform-api reads it at start), killing an API instance is `SIGKILL` to its
 *   process group followed at once by a start, as an orchestrator restarts a dead container (the local stack has one
 *   instance, as staging's minimum), and a runner host is this machine's Docker, so killing it is `docker kill` of the
 *   load workspaces' runner containers. Linux only (`/proc/<pid>/environ` gives the service's environment back).
 * - **staging** (`KubectlControl`): OPS-02's cluster (`infra/deploy/environments/staging.json`): the cap is
 *   `kubectl set env` on the platform-api deployment and its rollout, put back after the run; an API instance is one
 *   platform-api pod deleted without grace; a runner host is the node of a load runner, stopped with the command the
 *   operator gives in `NEXGILE_LOAD_KILL_HOST_COMMAND` (`{node}` replaced; OPS-11's hosts, #580 A).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..')

export interface StackControl {
  label: string
  /** Restarts the API with the environment's cap on running runners at `cap`, until `restoreCap`. */
  setCap(cap: number, log: (line: string) => void): Promise<void>
  restoreCap(log: (line: string) => void): Promise<void>
  /** Kills one API instance without warning; answers when (epoch ms). */
  killApiInstance(log: (line: string) => void): Promise<number>
  /** Kills the runner host of `workspaceIds`' runners without warning; answers when and how many runners went with it. */
  killRunnerHost(workspaceIds: readonly string[], log: (line: string) => void): Promise<{ at: number; runners: number }>
}

/** `KEY=value\0KEY=value…` (a `/proc/<pid>/environ`) as a record. */
export function parseEnviron(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of text.split('\0')) {
    const eq = entry.indexOf('=')
    if (eq > 0) out[entry.slice(0, eq)] = entry.slice(eq + 1)
  }
  return out
}

interface PidFile {
  supervisorPid: number
  childPid: number
  command: string[]
  cwd: string
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export class LocalControl implements StackControl {
  readonly label = 'local stack (cloud:dev supervisor, Docker)'
  private original: Record<string, string> | null = null
  private current: Record<string, string> | null = null

  constructor(
    private readonly repoRoot = REPO_ROOT,
    private readonly apiHealth = `http://127.0.0.1:${process.env.NEXGILE_DEV_PLATFORM_PORT || '4100'}/healthz`,
  ) {}

  private get pidFile() {
    return join(this.repoRoot, 'infra', '.data', 'pids', 'platform-api.json')
  }

  private readPid(): PidFile {
    if (!existsSync(this.pidFile)) throw new Error(`platform-api is not running under cloud:dev (${this.pidFile} is missing): start the stack`)
    return JSON.parse(readFileSync(this.pidFile, 'utf8')) as PidFile
  }

  private environOf(pid: number): Record<string, string> {
    const file = `/proc/${pid}/environ`
    if (!existsSync(file)) throw new Error(`cannot read platform-api's environment (${file}): L4's cap phase and L8 run locally on Linux only`)
    return parseEnviron(readFileSync(file, 'utf8'))
  }

  /** Stops platform-api's supervisor (its process group) and waits until it is gone. */
  private async stop(pid: PidFile, signal: NodeJS.Signals): Promise<void> {
    try {
      process.kill(signal === 'SIGKILL' ? -pid.childPid : pid.supervisorPid, signal)
    } catch {
      /* already gone */
    }
    const deadline = Date.now() + 20_000
    while ((alive(pid.supervisorPid) || alive(pid.childPid)) && Date.now() < deadline) await Bun.sleep(100)
    if (alive(pid.supervisorPid)) process.kill(pid.supervisorPid, 'SIGKILL')
  }

  /** Starts platform-api's supervisor again with `env`, and waits until `/healthz` answers 200. */
  private async start(pid: PidFile, env: Record<string, string>): Promise<void> {
    const logFile = join(this.repoRoot, 'infra', '.data', 'logs', 'platform-api.log')
    const supervisor = spawn('bun', [join(this.repoRoot, 'scripts', 'cloud-dev', 'run-service.ts'), this.pidFile, logFile, '--', ...pid.command], { cwd: pid.cwd, env, stdio: 'ignore', detached: true })
    supervisor.unref()
    const deadline = Date.now() + 120_000
    for (;;) {
      try {
        if ((await fetch(this.apiHealth, { signal: AbortSignal.timeout(2_000) })).status === 200) return
      } catch {
        /* still starting */
      }
      if (Date.now() > deadline) throw new Error(`platform-api did not answer ${this.apiHealth} within 120 s of its restart (infra/.data/logs/platform-api.log)`)
      await Bun.sleep(250)
    }
  }

  private async restart(env: Record<string, string>, log: (line: string) => void, why: string): Promise<void> {
    const pid = this.readPid()
    await this.stop(pid, 'SIGTERM')
    log(`platform-api restarted: ${why}`)
    await this.start(pid, env)
    this.current = env
  }

  async setCap(cap: number, log: (line: string) => void): Promise<void> {
    const pid = this.readPid()
    this.original ??= this.environOf(pid.supervisorPid)
    await this.restart({ ...this.original, PLATFORM_MAX_RUNNING_RUNNERS: String(cap) }, log, `PLATFORM_MAX_RUNNING_RUNNERS=${cap}`)
  }

  async restoreCap(log: (line: string) => void): Promise<void> {
    if (!this.original) return
    await this.restart(this.original, log, `PLATFORM_MAX_RUNNING_RUNNERS ${this.original.PLATFORM_MAX_RUNNING_RUNNERS ?? 'unset (the default)'} again`)
    this.original = null
    this.current = null
  }

  async killApiInstance(log: (line: string) => void): Promise<number> {
    const pid = this.readPid()
    const env = this.current ?? this.environOf(pid.supervisorPid)
    const at = Date.now()
    await this.stop(pid, 'SIGKILL')
    log(`killed platform-api (SIGKILL to process group ${pid.childPid}); starting it again as an orchestrator would`)
    await this.start(pid, env)
    log(`platform-api answers again ${Date.now() - at} ms after the kill`)
    return at
  }

  async killRunnerHost(workspaceIds: readonly string[], log: (line: string) => void): Promise<{ at: number; runners: number }> {
    const containers: string[] = []
    for (const id of workspaceIds) {
      const ps = spawnSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${id}`], { encoding: 'utf8', timeout: 15_000 })
      if (ps.status !== 0) throw new Error(`docker ps failed: ${ps.stderr.slice(0, 200)}`)
      containers.push(...ps.stdout.split('\n').filter(Boolean))
    }
    if (containers.length === 0) throw new Error('no running runner container of the load workspaces to kill')
    const at = Date.now()
    const killed = spawnSync('docker', ['kill', ...containers], { encoding: 'utf8', timeout: 30_000 })
    if (killed.status !== 0) throw new Error(`docker kill failed: ${killed.stderr.slice(0, 200)}`)
    log(`killed the runner host: docker kill of ${containers.length} runner containers`)
    return { at, runners: containers.length }
  }
}

/** Runs a command; its exit status and output. */
export type CommandRunner = (argv: readonly string[]) => { status: number; output: string }

export const runCommand: CommandRunner = (argv) => {
  const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8', timeout: 15 * 60_000 })
  return { status: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

export interface KubeTarget {
  namespace: string
  deployment: string
  container: string
  /** The namespace of the runners' pods (OPS-11) and the label naming their workspace. */
  runnerNamespace: string
  workspaceLabel: string
}

/** Staging's names: infra/deploy/environments/staging.json, and OPS-11's runner namespace. */
export function stagingKubeTarget(repoRoot = REPO_ROOT, env: Record<string, string | undefined> = process.env): KubeTarget {
  const e = JSON.parse(readFileSync(join(repoRoot, 'infra', 'deploy', 'environments', 'staging.json'), 'utf8')) as { namespace: string; deployment: string; container: string }
  return { namespace: e.namespace, deployment: e.deployment, container: e.container, runnerNamespace: env.NEXGILE_LOAD_RUNNER_NAMESPACE || 'nexgile-runners', workspaceLabel: 'nexgile.workspace' }
}

export class KubectlControl implements StackControl {
  readonly label = 'staging (kubectl on OPS-02\'s cluster)'
  private hadCap: string | null | undefined = undefined

  constructor(
    private readonly target: KubeTarget,
    private readonly killHostCommand: string | undefined,
    private readonly run: CommandRunner = runCommand,
  ) {}

  private kubectl(args: string[]): string {
    const r = this.run(['kubectl', '-n', this.target.namespace, ...args])
    if (r.status !== 0) throw new Error(`kubectl ${args.slice(0, 3).join(' ')} failed: ${r.output.slice(0, 300)}`)
    return r.output
  }

  async setCap(cap: number, log: (line: string) => void): Promise<void> {
    if (this.hadCap === undefined) {
      const jsonpath = `{.spec.template.spec.containers[?(@.name=="${this.target.container}")].env[?(@.name=="PLATFORM_MAX_RUNNING_RUNNERS")].value}`
      this.hadCap = this.kubectl(['get', `deployment/${this.target.deployment}`, '-o', `jsonpath=${jsonpath}`]).trim() || null
    }
    this.kubectl(['set', 'env', `deployment/${this.target.deployment}`, `-c`, this.target.container, `PLATFORM_MAX_RUNNING_RUNNERS=${cap}`])
    this.kubectl(['rollout', 'status', `deployment/${this.target.deployment}`, '--timeout=10m'])
    log(`platform-api rolled out with PLATFORM_MAX_RUNNING_RUNNERS=${cap}`)
  }

  async restoreCap(log: (line: string) => void): Promise<void> {
    if (this.hadCap === undefined) return
    const value = this.hadCap === null ? 'PLATFORM_MAX_RUNNING_RUNNERS-' : `PLATFORM_MAX_RUNNING_RUNNERS=${this.hadCap}`
    this.kubectl(['set', 'env', `deployment/${this.target.deployment}`, '-c', this.target.container, value])
    this.kubectl(['rollout', 'status', `deployment/${this.target.deployment}`, '--timeout=10m'])
    log(`platform-api rolled out with PLATFORM_MAX_RUNNING_RUNNERS ${this.hadCap ?? 'as the deploy sets it'} again`)
    this.hadCap = undefined
  }

  async killApiInstance(log: (line: string) => void): Promise<number> {
    const pods = this.kubectl(['get', 'pods', '-l', `app.kubernetes.io/name=${this.target.deployment}`, '-o', 'name']).split('\n').filter(Boolean)
    if (pods.length === 0) throw new Error(`no ${this.target.deployment} pod in ${this.target.namespace}`)
    const at = Date.now()
    this.kubectl(['delete', pods[0]!, '--grace-period=0', '--force', '--wait=false'])
    log(`deleted ${pods[0]} without grace (${pods.length} platform-api pods before)`)
    return at
  }

  async killRunnerHost(workspaceIds: readonly string[], log: (line: string) => void): Promise<{ at: number; runners: number }> {
    if (!this.killHostCommand?.includes('{node}')) throw new Error('killing a staging runner host needs NEXGILE_LOAD_KILL_HOST_COMMAND with {node} (OPS-11\'s hosts, #580 A)')
    const r = this.run(['kubectl', '-n', this.target.runnerNamespace, 'get', 'pods', '-l', `${this.target.workspaceLabel} in (${workspaceIds.join(',')})`, '-o', 'jsonpath={range .items[*]}{.spec.nodeName}{"\\n"}{end}'])
    if (r.status !== 0) throw new Error(`kubectl get pods failed: ${r.output.slice(0, 300)}`)
    const nodes = r.output.split('\n').filter(Boolean)
    const node = nodes[0]
    if (!node) throw new Error('no load runner pod is on a node')
    const runners = nodes.filter((n) => n === node).length
    if (!/^[a-z0-9.-]{1,253}$/.test(node)) throw new Error('the node name is not a DNS name')
    const at = Date.now()
    const killed = this.run(['sh', '-c', this.killHostCommand.replaceAll('{node}', node)])
    if (killed.status !== 0) throw new Error(`the kill-host command failed: ${killed.output.slice(0, 300)}`)
    log(`killed runner host ${node} with ${runners} load runners`)
    return { at, runners }
  }
}

/** The control a run in `env` uses. */
export function controlFor(env: 'local' | 'staging', settings: Record<string, string | undefined> = process.env): StackControl {
  return env === 'local' ? new LocalControl() : new KubectlControl(stagingKubeTarget(REPO_ROOT, settings), settings.NEXGILE_LOAD_KILL_HOST_COMMAND)
}
