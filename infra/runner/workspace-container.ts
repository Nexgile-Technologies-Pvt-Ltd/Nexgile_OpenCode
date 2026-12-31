/**
 * A workspace for the smoke tests of MCH-5 and MCH-6 (`docker-smoke.ts`, `system-smoke.ts`, `databases-smoke.ts`): the runner image in `platform` mode with
 * RUN-09's security profile on the host network, RUN-01's fake platform, a gateway, and members who type in its terminals
 * over the runner's WebSocket RPC.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startFakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import type { WorkspaceMachineState } from '../../packages/protocol/src/index.ts'
import { startFixtureGateway } from './browser-live-smoke.ts'
import { commandOutput } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
export const IMAGE = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'
/** Where the container has the files of `files`. */
export const FILES = '/opt/smoke'

export interface Offer { isOn: boolean; memoryMb: number; diskGb: number }

export class Checks {
  readonly list: Array<{ ok: boolean; what: string; detail?: string }> = []
  readonly measured: Record<string, unknown> = {}

  readonly check = (ok: boolean, what: string, detail = ''): boolean => {
    this.list.push({ ok, what, ...(detail ? { detail } : {}) })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`)
    return ok
  }

  /** The exit code. */
  end(name: string, json?: string): number {
    const failed = this.list.filter(one => !one.ok).length
    if (json) writeFileSync(json, `${JSON.stringify({ image: IMAGE, at: new Date().toISOString(), failed, checks: this.list, measured: this.measured }, null, 2)}\n`)
    console.log(`${name}: ${this.list.length - failed} passed, ${failed} failed ${JSON.stringify(this.measured)}`)
    return failed === 0 ? 0 : 1
  }
}

export const option = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1] }
export const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
export const now = () => performance.now()

export async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 25): Promise<T> {
  for (const until = Date.now() + ms; ;await sleep(every)) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
  }
}

export function docker(...args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}

export class Member {
  state: WorkspaceMachineState | null = null
  private printed = new Map<string, string>()
  private typed = 0

  constructor(readonly client: CliRpcClient, readonly workspaceId: string) {
    client.on('containers:state-changed', (state: unknown) => { this.state = state as WorkspaceMachineState })
    client.on('terminal:data', (id: unknown, data: unknown) => { this.printed.set(String(id), (this.printed.get(String(id)) ?? '') + String(data)) })
  }

  call<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  refusal(channel: string, ...args: unknown[]): Promise<string> {
    return this.call(channel, ...args).then(() => 'was allowed', (error: Error) => error.message)
  }

  async terminal(name: string): Promise<string> {
    const { id } = await this.call<{ id: string }>('sessions:create', this.workspaceId, { name, permissionMode: 'allow-all' })
    await this.call('terminal:open', id, { cols: 400, rows: 48 })
    return id
  }

  /** What `command` prints in the terminal. */
  async run(terminal: string, command: string, ms = 60_000): Promise<{ text: string; ms: number }> {
    const [from, n, at] = [(this.printed.get(terminal) ?? '').length, ++this.typed, now()]
    const file = `/tmp/smoke-${n}.sh`
    await this.call('terminal:write', terminal, `echo ${Buffer.from(command).toString('base64')} | base64 -d > ${file}; echo smoke-${n}-start-$((40+1)); . ${file}; echo; echo smoke-${n}-end-$((40+2))\r`)
    const { text } = await waitFor(`"${command.slice(0, 80)}"`, () => {
      const text = commandOutput((this.printed.get(terminal) ?? '').slice(from), `smoke-${n}-start-41`, `smoke-${n}-end-42`)
      return text !== null && { text }
    }, ms, 5)
    return { text: text.trim(), ms: Math.round(now() - at) }
  }
}

export interface WorkspaceOptions {
  name: string
  /** Two ports of this host. */
  ports: { rpc: number; health: number }
  /** What the platform says about Docker and packages when the workspace starts. */
  offer: Offer | null
  /** Fills the folder that the container has at `FILES`. */
  files?: (folder: string) => void
  /** Hosts that the workspace reaches, for real; none, and it reaches nothing. */
  hosts?: string[]
  /** Hosts that are servers of the test: their ports on this host. */
  here?: Record<string, number>
  dockerArgs?: string[]
  /** The size of the workspace's disk (`1600m`), which is in memory then; without it, as large as this host's. */
  disk?: string
}

export type Workspace = Awaited<ReturnType<typeof startWorkspace>>

export async function startWorkspace(options: WorkspaceOptions) {
  const { rpc, health } = options.ports
  const work = mkdtempSync(join(tmpdir(), `${options.name}-`))
  const container = `nexgile-${options.name}-${process.pid}`
  chmodSync(work, 0o755)
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  mkdirSync(join(work, 'files'))
  options.files?.(join(work, 'files'))
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
  const gateway = await startFixtureGateway(options.hosts ?? [], proxy ? new URL(proxy) : null, undefined, undefined, options.here)
  const platform = await startFakePlatform({
    heartbeatSeconds: 5,
    onBootstrapReissued: (token) => {
      writeFileSync(credFile, `${token}\n`)
      chmodSync(credFile, 0o644)
    },
  })
  platform.writeCredentialFile(credFile)
  chmodSync(credFile, 0o644)
  const log = () => { const said = docker('logs', container); return `${said.out}\n${said.err}` }
  const offer = (containers: Offer | null) => platform.setHeartbeatAnswer(containers ? { enabledFeatures: ['cloud.containers'], containers } : { enabledFeatures: [] })
  offer(options.offer)
  docker('volume', 'create', ...(options.disk ? ['--opt', 'type=tmpfs', '--opt', 'device=tmpfs', '--opt', `o=size=${options.disk},uid=10001,gid=10001,mode=700`] : []), `${container}-data`)
  const env = {
    NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'development', NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_RPC_PORT: String(rpc), NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_HEALTH_PORT: String(health),
    NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId,
    NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential', NO_PROXY: '127.0.0.1,localhost', HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
    NEXGILE_EGRESS_ALLOWED_DOMAINS: ['registry.npmjs.org', ...(options.hosts ?? []), ...Object.keys(options.here ?? {})].join(','),
  }
  /** The container, new, on the disk that is there. */
  const run = (image = IMAGE, other: Record<string, string> = {}) => {
    docker('rm', '-f', container)
    const started = docker('run', '-d', '--name', container, '--network', 'host', '--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '2', '--memory', '4096m', '--memory-swap', '4096m', '--pids-limit', '2048',
      '-v', `${container}-data:/data`, '-v', `${credDir}:/run/nexgile-cred`, '-v', `${join(work, 'files')}:${FILES}:ro`, ...(options.dockerArgs ?? []),
      ...Object.entries({ ...env, ...other }).flatMap(([name, value]) => ['-e', `${name}=${value}`]), image)
    if (started.code !== 0) throw new Error(started.err.trim())
  }
  const ready = () => waitFor('the runner', () => {
    if (docker('inspect', '-f', '{{.State.Status}}', container).out.trim() === 'exited') throw new Error(`the runner ended: ${log().trim().split('\n').at(-1)}`)
    return fetch(`http://127.0.0.1:${health}/ready`).then(answer => answer.ok, () => false)
  }, 150_000, 200)
  const members: Member[] = []
  return {
    container, platform, log, offer, run, ready,
    async connect(role: 'editor' | 'viewer'): Promise<Member> {
      const client = new CliRpcClient(`ws://127.0.0.1:${rpc}`, { token: await platform.mintClientToken({ sub: randomUUID(), role, name: role }), requestTimeout: 180_000, connectTimeout: 15_000 })
      await client.connect()
      const [workspace] = await client.invoke('workspaces:get') as Array<{ id: string }>
      await client.invoke('window:switchWorkspace', workspace!.id)
      const member = new Member(client, workspace!.id)
      member.state = await member.call<WorkspaceMachineState>('containers:state')
      members.push(member)
      return member
    },
    /** For a run that broke off: what the runner said of `events`, and every error. */
    tail(events: RegExp): string {
      return log().split('\n').filter(line => events.test(line) || /"level":"(error|fatal)"/.test(line)).slice(-15).map(line => line.replace(/^.*?"event":/, '').slice(0, 300)).join('\n')
    },
    async close(keep = false): Promise<void> {
      for (const member of members) member.client.destroy()
      if (keep) console.log(`kept: ${container}`)
      else {
        docker('rm', '-f', container)
        docker('volume', 'rm', '-f', `${container}-data`)
      }
      await platform.stop().catch(() => {})
      await gateway.close().catch(() => {})
      rmSync(work, { recursive: true, force: true })
    },
  }
}

/** Whether these images are here, and what makes them. */
export function haveImages(...images: Array<readonly [image: string, how: string]>): boolean {
  for (const [image, how] of images) {
    if (docker('image', 'inspect', image).code === 0) continue
    console.log(`FAIL the image ${image} is not here: ${how}`)
    return false
  }
  return true
}
