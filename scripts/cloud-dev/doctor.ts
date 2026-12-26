/**
 * `bun run cloud:doctor`: the prerequisites of the local cloud stack (OPS-01 step 1).
 * Prints one row per check and exits 1 when any fails. `cloud:dev` runs the same checks first.
 * Every probe goes through `DoctorProbe`, so the rules are unit-tested without the real tools.
 */
import { connect, createServer } from 'node:net'
import { statfsSync } from 'node:fs'
import { release } from 'node:os'
import { exec } from './exec.ts'
import { stackPorts } from './ports.ts'

export type CheckStatus = 'ok' | 'fail' | 'skip'

export interface CheckResult {
  check: string
  status: CheckStatus
  found: string
  required: string
  /** What to do about a failure, or about something that passes and is still worth knowing. */
  hint?: string
}

export const MINIMUMS = {
  bun: '1.4.4',
  git: '2.39.0',
  docker: '24.0.0',
  compose: '2.22.0',
  diskBytes: 10 * 1000 ** 3,
  /** "4 GB" in Docker Desktop reads a little lower in `docker info` (kernel reservations). */
  dockerMemoryBytes: 3.5 * 1024 ** 3,
} as const

export const RUNNER_IMAGE = 'nexgile/cloud-runner:dev'
/** What a runner image is made of: when none of it changed since the image's commit, the image is still right. */
export const RUNNER_IMAGE_SOURCES = ['apps/cloud-runner', 'packages', 'infra/runner', 'infra/Dockerfile.runner', 'bun.lock', 'patches']

export interface DockerServer {
  version?: string
  /** `missing`: no docker binary; `not-running`: the daemon does not answer. */
  error?: 'missing' | 'not-running'
}

export interface DoctorProbe {
  bunVersion(): Promise<string | null>
  gitVersion(): Promise<string | null>
  dockerServer(): Promise<DockerServer>
  composeVersion(): Promise<string | null>
  dockerMemoryBytes(): Promise<number | null>
  /** True when something accepts connections on, or holds, 127.0.0.1:<port>. */
  portInUse(port: number): Promise<boolean>
  freeDiskBytes(path: string): number | null
  kernelRelease(): string
  imagePresent(image: string): Promise<boolean>
  /** The commit a runner image was built from, and how many files it is made of changed since (tests left out); null when nobody can tell. */
  runnerImageAge(image: string, repoRoot: string): Promise<{ commit: string; changed: number } | null>
  /**
   * RUN-09's AppArmor profile on the Docker host, which every runner container asks for (PLT-07's provider):
   * `none` when the daemon has no AppArmor (Docker ignores the option), else whether a container of `image` starts
   * with `apparmor=nexgile-runner`.
   */
  runnerAppArmor(image: string): Promise<'none' | 'loaded' | 'not-loaded'>
}

export interface DoctorOptions {
  repoRoot: string
  env: Record<string, string>
  profiles?: string[]
  /** Ports the stack itself holds (its running containers and host services): not a conflict. */
  ownPorts?: Set<number>
  probe?: DoctorProbe
}

/** `[major, minor, patch]` of the first version number in a tool's output, or null. */
export function parseVersion(text: string | null | undefined): [number, number, number] | null {
  if (!text) return null
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
}

export function compareVersions(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) if (a[i]! !== b[i]!) return a[i]! - b[i]!
  return 0
}

export function versionAtLeast(found: string | null | undefined, minimum: string): boolean {
  const f = parseVersion(found)
  const m = parseVersion(minimum)
  return !!f && !!m && compareVersions(f, m) >= 0
}

/** WSL 2 refuses a checkout under the Windows drives (/mnt/c and so on): slow file watching and Git. */
export function wslCheckoutProblem(kernelRelease: string, repoRoot: string): string | null {
  if (!/microsoft/i.test(kernelRelease)) return null
  if (!repoRoot.startsWith('/mnt/')) return null
  return `the repository is under ${repoRoot.split('/').slice(0, 3).join('/')} (a Windows drive): clone it inside the Linux file system, for example ~/src`
}

const gb = (bytes: number) => `${(bytes / 1000 ** 3).toFixed(1)} GB`

export async function runDoctor(opts: DoctorOptions): Promise<CheckResult[]> {
  const probe = opts.probe ?? realProbe()
  const own = opts.ownPorts ?? new Set<number>()
  const ports = stackPorts(opts.env, opts.profiles ?? [])
  const runnersMode = opts.env.NEXGILE_DEV_RUNNERS ?? 'host'

  const [bun, git, docker, compose, portStates] = await Promise.all([
    probe.bunVersion(),
    probe.gitVersion(),
    probe.dockerServer(),
    probe.composeVersion(),
    Promise.all(ports.map(async p => ({ ...p, inUse: own.has(p.port) ? false : await probe.portInUse(p.port) }))),
  ])
  const results: CheckResult[] = []

  results.push(versionRow('Bun', bun, MINIMUMS.bun, 'install Bun 1.4.4: curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.4"'))
  results.push(versionRow('Git', git, MINIMUMS.git, 'install Git 2.39 or later (git-scm.com/downloads)'))

  if (docker.error === 'missing') {
    results.push({ check: 'Docker Engine', status: 'fail', found: 'not installed', required: MINIMUMS.docker, hint: 'Docker is not installed: install Docker Desktop (macOS, Windows WSL 2) or Docker Engine (Linux), see docs/cloud/local-stack.md' })
  } else if (docker.error === 'not-running') {
    results.push({ check: 'Docker Engine', status: 'fail', found: 'not running', required: MINIMUMS.docker, hint: 'Docker is not running: start Docker Desktop, or `sudo systemctl start docker` on Linux' })
  } else {
    results.push(versionRow('Docker Engine', docker.version ?? null, MINIMUMS.docker, 'upgrade Docker to 24.0 or later'))
  }
  results.push(versionRow('Docker Compose', compose, MINIMUMS.compose, 'install or upgrade the Compose plugin to v2.22 or later (`docker compose version`)'))

  const busy = portStates.filter(p => p.inUse)
  const held = ports.filter(p => own.has(p.port)).length
  results.push(busy.length === 0
    ? { check: 'Ports free on 127.0.0.1', status: 'ok', found: held ? `${ports.length - held} free, ${held} held by the stack` : `${ports.length} free`, required: ports.map(p => p.port).join(', ') }
    : {
        check: 'Ports free on 127.0.0.1', status: 'fail',
        found: `in use: ${busy.map(p => `${p.port} (${p.label})`).join(', ')}`,
        required: 'all free',
        hint: `a required port is in use: stop what listens there (\`lsof -iTCP:${busy[0]!.port} -sTCP:LISTEN\`), or move the stack with ${busy.map(p => `${p.env}=<port>`).join(', ')} in infra/.env.local`,
      })

  const free = probe.freeDiskBytes(opts.repoRoot)
  results.push(free === null
    ? { check: 'Disk', status: 'skip', found: 'unknown', required: '10 GB free' }
    : { check: 'Disk', status: free >= MINIMUMS.diskBytes ? 'ok' : 'fail', found: `${gb(free)} free`, required: '10 GB free', hint: free >= MINIMUMS.diskBytes ? undefined : 'free disk space on the repository\'s volume (images, volumes and node_modules need about 10 GB)' })

  if (docker.version) {
    const memory = await probe.dockerMemoryBytes()
    results.push(memory === null
      ? { check: 'Memory for Docker', status: 'skip', found: 'unknown', required: '4 GB' }
      : { check: 'Memory for Docker', status: memory >= MINIMUMS.dockerMemoryBytes ? 'ok' : 'fail', found: gb(memory), required: '4 GB (16 GB machine recommended)', hint: memory >= MINIMUMS.dockerMemoryBytes ? undefined : 'give Docker at least 4 GB of memory (Docker Desktop: Settings > Resources)' })
  } else {
    results.push({ check: 'Memory for Docker', status: 'skip', found: 'not checked: Docker is not running', required: '4 GB' })
  }

  const kernel = probe.kernelRelease()
  const wsl = wslCheckoutProblem(kernel, opts.repoRoot)
  if (/microsoft/i.test(kernel)) {
    results.push({ check: 'WSL 2 checkout', status: wsl ? 'fail' : 'ok', found: opts.repoRoot, required: 'inside the Linux file system', hint: wsl ?? undefined })
  }

  if (runnersMode === 'provider') {
    if (!docker.version) {
      results.push({ check: 'Runner image', status: 'skip', found: 'not checked: Docker is not running', required: RUNNER_IMAGE })
    } else {
      const present = await probe.imagePresent(RUNNER_IMAGE)
      const age = present ? await probe.runnerImageAge(RUNNER_IMAGE, opts.repoRoot) : null
      results.push({
        check: 'Runner image',
        status: present ? 'ok' : 'fail',
        found: !present ? 'missing' : age ? `built from ${age.commit.slice(0, 10)}` : 'present',
        required: `${RUNNER_IMAGE} (NEXGILE_DEV_RUNNERS=provider)`,
        hint: !present
          ? 'build it with `bun run runner:image` (RUN-02)'
          : age?.changed
            ? `workspaces run older code than this checkout: ${age.changed} ${age.changed === 1 ? 'file' : 'files'} of the image changed since. Build it again with \`bun run runner:image\``
            : undefined,
      })
      if (present) {
        // Without the profile loaded, a host with AppArmor starts no runner container at all (RUN-09, RUN-16).
        const apparmor = await probe.runnerAppArmor(RUNNER_IMAGE)
        results.push({
          check: 'Runner AppArmor profile',
          status: apparmor === 'not-loaded' ? 'fail' : 'ok',
          found: apparmor === 'none' ? 'the Docker host has no AppArmor' : apparmor === 'loaded' ? 'nexgile-runner loaded' : 'nexgile-runner not loaded',
          required: 'nexgile-runner loaded, on a Docker host with AppArmor',
          hint: apparmor === 'not-loaded' ? 'run `sudo infra/runner/security/load-apparmor.sh` (once after each boot; RUN-09)' : undefined,
        })
      }
    }
  } else if (runnersMode !== 'host') {
    results.push({ check: 'NEXGILE_DEV_RUNNERS', status: 'fail', found: runnersMode, required: 'host or provider', hint: 'set NEXGILE_DEV_RUNNERS to host or provider' })
  }

  return results
}

function versionRow(check: string, found: string | null, minimum: string, hint: string): CheckResult {
  const parsed = parseVersion(found)
  if (!found || !parsed) return { check, status: 'fail', found: 'not found', required: minimum, hint }
  const ok = versionAtLeast(found, minimum)
  const shown = parsed.join('.')
  return { check, status: ok ? 'ok' : 'fail', found: shown, required: minimum, hint: ok ? undefined : `${check} ${shown} is older than ${minimum}: ${hint}` }
}

export function doctorPassed(results: CheckResult[]): boolean {
  return results.every(r => r.status !== 'fail')
}

/** What passes and is still worth knowing. `cloud:dev` says it too, where the table is not printed. */
export function doctorNotes(results: CheckResult[]): string[] {
  return results.filter(r => r.status === 'ok' && r.hint).map(r => `! ${r.check}: ${r.hint}`)
}

export function formatDoctor(results: CheckResult[]): string {
  const mark = (s: CheckStatus) => (s === 'ok' ? 'ok  ' : s === 'fail' ? 'FAIL' : 'skip')
  const widths = [4, Math.max(5, ...results.map(r => r.check.length)), Math.max(5, ...results.map(r => r.found.length))]
  const lines = [`${'    '}  ${'Check'.padEnd(widths[1]!)}  ${'Found'.padEnd(widths[2]!)}  Minimum`]
  for (const r of results) lines.push(`${mark(r.status)}  ${r.check.padEnd(widths[1]!)}  ${r.found.padEnd(widths[2]!)}  ${r.required}`)
  const failures = results.filter(r => r.status === 'fail' && r.hint)
  if (failures.length) {
    lines.push('')
    for (const r of failures) lines.push(`✗ ${r.check}: ${r.hint}`)
  }
  const notes = doctorNotes(results)
  if (notes.length) lines.push('', ...notes)
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// The real probes
// ---------------------------------------------------------------------------

const firstLine = (text: string) => text.trim().split('\n')[0]?.trim() ?? ''

export function realProbe(): DoctorProbe {
  return {
    async bunVersion() {
      const r = await exec(['bun', '--version'], { timeoutMs: 5000 })
      return r.code === 0 ? firstLine(r.stdout) : (typeof Bun !== 'undefined' ? Bun.version : null)
    },
    async gitVersion() {
      const r = await exec(['git', '--version'], { timeoutMs: 5000 })
      return r.code === 0 ? firstLine(r.stdout) : null
    },
    async dockerServer() {
      const r = await exec(['docker', 'version', '--format', '{{.Server.Version}}'], { timeoutMs: 10_000 })
      if (r.missing) return { error: 'missing' }
      const version = firstLine(r.stdout)
      if (r.code !== 0 || !parseVersion(version)) return { error: 'not-running' }
      return { version }
    },
    async composeVersion() {
      const r = await exec(['docker', 'compose', 'version', '--short'], { timeoutMs: 10_000 })
      return r.code === 0 ? firstLine(r.stdout) : null
    },
    async dockerMemoryBytes() {
      const r = await exec(['docker', 'info', '--format', '{{.MemTotal}}'], { timeoutMs: 10_000 })
      const n = Number(firstLine(r.stdout))
      return r.code === 0 && Number.isFinite(n) && n > 0 ? n : null
    },
    portInUse,
    freeDiskBytes(path) {
      try {
        const s = statfsSync(path)
        return Number(s.bavail) * Number(s.bsize)
      } catch {
        return null
      }
    },
    kernelRelease: () => release(),
    async imagePresent(image) {
      const r = await exec(['docker', 'image', 'inspect', image, '--format', '{{.Id}}'], { timeoutMs: 10_000 })
      return r.code === 0
    },
    async runnerImageAge(image, repoRoot) {
      const label = await exec(['docker', 'image', 'inspect', image, '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}'], { timeoutMs: 10_000 })
      const commit = firstLine(label.stdout)
      if (label.code !== 0 || !/^[0-9a-f]{40}$/.test(commit)) return null
      // Fails when this checkout does not have the commit
      const diff = await exec(['git', '-C', repoRoot, 'diff', '--name-only', commit, '--', ...RUNNER_IMAGE_SOURCES, ':(exclude,glob)**/__tests__/**'], { timeoutMs: 30_000 })
      return diff.code === 0 ? { commit, changed: diff.stdout.split('\n').filter(Boolean).length } : null
    },
    async runnerAppArmor(image) {
      const info = await exec(['docker', 'info', '--format', '{{json .SecurityOptions}}'], { timeoutMs: 10_000 })
      if (!info.stdout.includes('name=apparmor')) return 'none'
      const r = await exec(['docker', 'run', '--rm', '--network', 'none', '--security-opt', 'apparmor=nexgile-runner', '--entrypoint', 'true', image], { timeoutMs: 60_000 })
      return r.code === 0 ? 'loaded' : 'not-loaded'
    },
  }
}

/** In use when 127.0.0.1:<port> cannot be bound, or when something accepts a connection there. */
export async function portInUse(port: number, host = '127.0.0.1'): Promise<boolean> {
  const bindFails = await new Promise<boolean>((resolvePromise) => {
    const server = createServer()
    server.once('error', () => resolvePromise(true))
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolvePromise(false)))
  })
  if (bindFails) return true
  // macOS lets a 127.0.0.1 bind succeed next to a 0.0.0.0 listener: also try to connect.
  return new Promise<boolean>((resolvePromise) => {
    const socket = connect({ port, host })
    const finish = (inUse: boolean) => { socket.destroy(); resolvePromise(inUse) }
    socket.setTimeout(300, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}
