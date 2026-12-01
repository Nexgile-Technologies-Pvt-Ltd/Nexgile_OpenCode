/**
 * RUN-09's runner security profile in the Docker provider's form (`RunnerSecuritySpec` `{ profile: 'runner',
 * dockerArgs }`), for every runner `DockerRunnerProvider` starts.
 *
 * Since RUN-16 a runner serves nothing until its bubblewrap sandbox starts (`/ready` fails on `sandbox`). Under Docker's
 * defaults bubblewrap cannot start: the default seccomp profile refuses the user namespace it creates, and the masked
 * `/proc` stops it mounting its own. RUN-09's profile allows both (`seccomp-runner.json`, `systempaths=unconfined`)
 * while taking everything else away (no root, no capability, a read-only root, its AppArmor profile).
 *
 * - `dockerSecurityFromProfile` builds the arguments RUN-09's `dockerRunArgs({ seccompFile })`
 *   (`infra/runner/security/docker-run-args.ts`) returns, from profile.json's shape, without importing RUN-09's code
 *   (platform-api does not import `infra/`; hosted-security.ts does the same for the hosted form).
 *   `infra/runner/security/__tests__/docker-provider.test.ts` checks the two are equal.
 * - It refuses a profile weaker than RUN-09's instead of quietly tightening it, so a changed profile.json is noticed
 *   when platform-api starts.
 * - `loadDockerRunnerSecurity(dir)` reads `<dir>/profile.json` and checks that `<dir>/<seccomp.file>` is a seccomp
 *   profile. The `docker` CLI reads that file and sends its content to the daemon, so the path is on platform-api's
 *   host, which also works with Docker Desktop.
 * - AppArmor: Docker ignores `apparmor=` on a host without AppArmor (Docker Desktop, WSL 2). On a host with it, the
 *   profile must be loaded (`sudo infra/runner/security/load-apparmor.sh`); otherwise the container does not start,
 *   and the provider's error says so (`APPARMOR_NOT_LOADED` in docker.ts).
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { RunnerSecuritySpec } from '../provider.ts'

/** The fields of RUN-09's profile.json this needs (a structural subset, so nothing is imported from infra/). */
export interface DockerProfileShape {
  user: { uid: number; gid: number; runAsNonRoot: boolean }
  rootFilesystem: string
  capabilities: { drop: readonly string[]; add: readonly string[] }
  noNewPrivileges: boolean
  privileged: boolean
  hostNetwork: boolean
  hostPID: boolean
  hostIPC: boolean
  ipc: string
  seccomp: { file: string }
  apparmor: { profile: string }
  procMount: string
  tmpfs: ReadonlyArray<{ path: string; sizeBytes: number; options: readonly string[]; uid?: number; gid?: number }>
}

/** profile.json's file names: a name in the same folder, never a path. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.json$/
const PROFILE_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/
const TMPFS_PATHS = new Set(['/tmp', '/run/nexgile'])
const TMPFS_OPTIONS = new Set(['rw', 'exec', 'noexec', 'nosuid', 'nodev'])

/** `1g`, `1m`, `512k` or bytes, as Docker's tmpfs `size=` takes them (RUN-09's `tmpfsSize`). */
export function tmpfsSize(bytes: number): string {
  for (const [unit, size] of [['g', 1024 ** 3], ['m', 1024 ** 2], ['k', 1024]] as const) {
    if (bytes % size === 0) return `${bytes / size}${unit}`
  }
  return String(bytes)
}

const isId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** RUN-09's `docker run` security arguments for `p`, with the seccomp profile at `seccompFile` (an absolute path). */
export function dockerSecurityFromProfile(p: DockerProfileShape, seccompFile: string): readonly string[] {
  const weaker: string[] = []
  if (!p.user.runAsNonRoot || !isId(p.user.uid) || !isId(p.user.gid) || p.user.uid < 1000 || p.user.gid < 1000) weaker.push('user')
  if (p.rootFilesystem !== 'read-only') weaker.push('rootFilesystem')
  if (p.capabilities.drop.join(',') !== 'ALL' || p.capabilities.add.length > 0) weaker.push('capabilities')
  if (!p.noNewPrivileges) weaker.push('noNewPrivileges')
  if (p.privileged) weaker.push('privileged')
  if (p.hostNetwork || p.hostPID || p.hostIPC) weaker.push('host namespaces')
  if (p.ipc !== 'private') weaker.push('ipc')
  // `systempaths=unconfined` below is what bubblewrap's own /proc needs; the profile has to ask for exactly that.
  if (p.procMount !== 'unmasked') weaker.push('procMount')
  if (!FILE_NAME.test(p.seccomp.file)) weaker.push('seccomp')
  if (!PROFILE_NAME.test(p.apparmor.profile)) weaker.push('apparmor')
  for (const t of p.tmpfs) {
    const ok =
      TMPFS_PATHS.has(t.path) &&
      Number.isInteger(t.sizeBytes) &&
      t.sizeBytes > 0 &&
      t.options.includes('nosuid') &&
      t.options.includes('nodev') &&
      t.options.every((o) => TMPFS_OPTIONS.has(o)) &&
      (t.uid === undefined || isId(t.uid)) &&
      (t.gid === undefined || isId(t.gid))
    if (!ok) weaker.push(`tmpfs ${String(t.path).slice(0, 40)}`)
  }
  if (weaker.length > 0) throw new Error(`the runner security profile is weaker than the Docker provider allows: ${weaker.join(', ')}`)
  // isAbsolute, not a leading "/": platform-api runs on Windows too, where the docker CLI reads C:\… paths.
  if (!isAbsolute(seccompFile) || /[\0\r\n]/.test(seccompFile)) throw new TypeError('docker provider: the seccomp file must be an absolute path')

  const args: string[] = [
    '--user',
    `${p.user.uid}:${p.user.gid}`,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--security-opt',
    `seccomp=${seccompFile}`,
    '--security-opt',
    `apparmor=${p.apparmor.profile}`,
    '--security-opt',
    'systempaths=unconfined',
  ]
  for (const t of p.tmpfs) {
    const options = [...t.options, `size=${tmpfsSize(t.sizeBytes)}`]
    if (t.uid !== undefined) options.push(`uid=${t.uid}`)
    if (t.gid !== undefined) options.push(`gid=${t.gid}`)
    args.push('--tmpfs', `${t.path}:${options.join(',')}`)
  }
  args.push('--ipc', p.ipc)
  return Object.freeze(args)
}

/**
 * The security spec of every runner the Docker provider starts, from RUN-09's folder (`RUNNER_DOCKER_SECURITY_DIR`,
 * absolute; default the checkout's `infra/runner/security`). Throws, naming the setting, when the folder does not
 * hold RUN-09's profile and seccomp file, or the profile is weaker than RUN-09's.
 */
export function loadDockerRunnerSecurity(dir: string): Extract<RunnerSecuritySpec, { profile: 'runner' }> {
  const where = `RUNNER_DOCKER_SECURITY_DIR (${dir})`
  const profileFile = join(dir, 'profile.json')
  if (!existsSync(profileFile)) throw new Error(`${where} has no profile.json: point it at RUN-09's infra/runner/security folder`)
  let profile: DockerProfileShape
  try {
    profile = JSON.parse(readFileSync(profileFile, 'utf8')) as DockerProfileShape
  } catch (err) {
    throw new Error(`${where}: profile.json is not JSON (${err instanceof Error ? err.message : String(err)})`)
  }
  if (typeof profile?.seccomp?.file !== 'string' || !FILE_NAME.test(profile.seccomp.file)) throw new Error(`${where}: profile.json names no seccomp file`)
  const seccompFile = join(dir, profile.seccomp.file)
  let seccomp: { defaultAction?: unknown; syscalls?: unknown }
  try {
    seccomp = JSON.parse(readFileSync(seccompFile, 'utf8')) as typeof seccomp
  } catch (err) {
    throw new Error(`${where}: ${profile.seccomp.file} cannot be read as JSON (${err instanceof Error ? err.message : String(err)})`)
  }
  if (typeof seccomp?.defaultAction !== 'string' || !Array.isArray(seccomp.syscalls)) throw new Error(`${where}: ${profile.seccomp.file} is not a seccomp profile`)
  let dockerArgs: readonly string[]
  try {
    dockerArgs = dockerSecurityFromProfile(profile, seccompFile)
  } catch (err) {
    throw new Error(`${where}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return { profile: 'runner', dockerArgs }
}
