/**
 * The Docker form of the runner security profile (RUN-09 step 1), for PLT-07's local Docker provider
 * (`RunnerSecuritySpec` `{ profile: 'runner', dockerArgs }`) and the break-out suite.
 *
 * It holds no resource limit and no volume: the provider adds `--cpus`, `--memory`, `--memory-swap` (equal to
 * `--memory`) and `--pids-limit` from the resource class, the volume on `/data` and the bootstrap mount.
 * `profile.test.ts` reads the arguments back field by field against profile.json.
 *
 * PLT-07's Docker provider sets the network itself (`--network` is one of its own flags, and with RUN-09's egress
 * gateway registered it is the gateway's internal network), so it calls `dockerRunArgs({ seccompFile })` and the
 * result has no `--network`. The break-out suite and `docker-egress.ts`'s checks pass the internal network.
 */

import { join } from 'path'
import { loadRunnerSecurityProfile, type RunnerSecurityProfile } from './profile.ts'

export const SECURITY_DIR = import.meta.dir
/** The seccomp file to pass as `seccompFile` when the provider runs from this checkout */
export const DEFAULT_SECCOMP_FILE = join(SECURITY_DIR, 'seccomp-runner.json')

/** Arguments a provider adds itself; dockerRunArgs never returns them (unit test) */
export const PROVIDER_ONLY_ARGS = ['--cpus', '--memory', '--memory-swap', '--pids-limit', '--mount', '-v', '--volume'] as const
/** Arguments no runner may get */
export const FORBIDDEN_ARGS = ['--privileged', '--cap-add', '--user 0', '--net=host', '--network host', '--pid host', '--ipc host', '--userns host'] as const

/** `1g`, `1m`, `512k` or bytes, as Docker's tmpfs `size=` takes them */
export function tmpfsSize(bytes: number): string {
  for (const [unit, size] of [['g', 1024 ** 3], ['m', 1024 ** 2], ['k', 1024]] as const) {
    if (bytes % size === 0) return `${bytes / size}${unit}`
  }
  return String(bytes)
}

export function dockerRunArgs(
  opts: { seccompFile: string; network?: string },
  profile: RunnerSecurityProfile = loadRunnerSecurityProfile(),
): readonly string[] {
  if (!opts.seccompFile) throw new Error('dockerRunArgs: seccompFile is required')
  const { network } = opts
  if (network !== undefined && (!network || network === 'host' || network === 'none' || network.startsWith('container:'))) {
    throw new Error(`dockerRunArgs: network must be the runner's internal network, not "${network}"`)
  }
  const args: string[] = [
    '--user', `${profile.user.uid}:${profile.user.gid}`,
    '--read-only',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--security-opt', `seccomp=${opts.seccompFile}`,
    '--security-opt', `apparmor=${profile.apparmor.profile}`,
    '--security-opt', 'systempaths=unconfined',
  ]
  for (const mount of profile.tmpfs) {
    const options = [...mount.options, `size=${tmpfsSize(mount.sizeBytes)}`]
    if (mount.uid !== undefined) options.push(`uid=${mount.uid}`)
    if (mount.gid !== undefined) options.push(`gid=${mount.gid}`)
    args.push('--tmpfs', `${mount.path}:${options.join(',')}`)
  }
  args.push('--ipc', profile.ipc)
  if (network !== undefined) args.push('--network', network)
  return Object.freeze(args)
}

/** What a list of `docker run` arguments says, in profile.json's terms (for the field-by-field test). */
export interface DockerArgsReading {
  user: { uid: number; gid: number } | null
  readOnly: boolean
  capDrop: string[]
  capAdd: string[]
  noNewPrivileges: boolean
  seccompFile: string | null
  apparmor: string | null
  systempathsUnconfined: boolean
  privileged: boolean
  tmpfs: Array<{ path: string; options: string[]; sizeBytes: number | null; uid?: number; gid?: number }>
  ipc: string | null
  network: string | null
  pid: string | null
  mounts: string[]
}

function sizeToBytes(size: string): number | null {
  const match = /^(\d+)([kmg]?)$/i.exec(size)
  if (!match) return null
  const unit = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[match[2]!.toLowerCase() as '' | 'k' | 'm' | 'g']
  return Number(match[1]) * unit
}

export function readDockerArgs(args: readonly string[]): DockerArgsReading {
  const reading: DockerArgsReading = {
    user: null, readOnly: false, capDrop: [], capAdd: [], noNewPrivileges: false, seccompFile: null, apparmor: null,
    systempathsUnconfined: false, privileged: false, tmpfs: [], ipc: null, network: null, pid: null, mounts: [],
  }
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i]!.includes('=') && args[i]!.startsWith('--') ? args[i]!.split(/=(.*)/s, 2) as [string, string] : [args[i]!, undefined]
    const value = () => inline ?? args[++i] ?? ''
    switch (flag) {
      case '--user': case '-u': {
        const [uid, gid] = value().split(':').map(Number)
        reading.user = { uid: uid!, gid: gid ?? uid! }
        break
      }
      case '--read-only': reading.readOnly = inline === undefined || inline === 'true'; break
      case '--cap-drop': reading.capDrop.push(value()); break
      case '--cap-add': reading.capAdd.push(value()); break
      case '--privileged': reading.privileged = inline === undefined || inline === 'true'; break
      case '--security-opt': {
        const opt = value()
        if (opt === 'no-new-privileges' || opt === 'no-new-privileges=true' || opt === 'no-new-privileges:true') reading.noNewPrivileges = true
        else if (opt.startsWith('seccomp=')) reading.seccompFile = opt.slice('seccomp='.length)
        else if (opt.startsWith('apparmor=')) reading.apparmor = opt.slice('apparmor='.length)
        else if (opt === 'systempaths=unconfined') reading.systempathsUnconfined = true
        break
      }
      case '--tmpfs': {
        const [path, optionText = ''] = value().split(/:(.*)/s, 2)
        const entry: DockerArgsReading['tmpfs'][number] = { path: path!, options: [], sizeBytes: null }
        for (const option of optionText.split(',').filter(Boolean)) {
          const [key, v] = option.split('=')
          if (key === 'size') entry.sizeBytes = sizeToBytes(v!)
          else if (key === 'uid') entry.uid = Number(v)
          else if (key === 'gid') entry.gid = Number(v)
          else entry.options.push(option)
        }
        reading.tmpfs.push(entry)
        break
      }
      case '--ipc': reading.ipc = value(); break
      case '--network': case '--net': reading.network = value(); break
      case '--pid': reading.pid = value(); break
      case '-v': case '--volume': case '--mount': reading.mounts.push(value()); break
      default: break
    }
  }
  return reading
}

/**
 * What the Docker host lacks for the profile, from `docker info --format '{{json .}}'` and, when the caller
 * read it, the host's `/proc/sys/kernel/yama/ptrace_scope` (`null`: the kernel has no Yama). Docker ignores
 * `--security-opt apparmor=...` on a host without AppArmor, so a provider must check before it starts
 * runners. `development` allows a host without AppArmor or Yama (Docker Desktop, WSL, some kernels).
 */
export function dockerHostProblems(
  info: { SecurityOptions?: string[] | null },
  env: string,
  profile: RunnerSecurityProfile = loadRunnerSecurityProfile(),
  kernel?: { yamaPtraceScope: number | null },
): string[] {
  const options = (info.SecurityOptions ?? []).map(option => option.split(',')[0]!)
  const development = env === 'development'
  const problems: string[] = []
  if (profile.host.seccomp === 'required' && !options.includes('name=seccomp')) problems.push('the Docker host has no seccomp')
  if (!options.includes('name=apparmor') && !(profile.host.apparmor === 'required-outside-development' && development)) {
    problems.push(`the Docker host has no AppArmor, which NEXGILE_ENV=${env} requires (load ${profile.apparmor.file} with load-apparmor.sh)`)
  }
  if (kernel && !development && (kernel.yamaPtraceScope ?? 0) < profile.host.yamaPtraceScope) {
    problems.push(`the host's kernel.yama.ptrace_scope is ${kernel.yamaPtraceScope ?? 'missing (no Yama)'}, and NEXGILE_ENV=${env} needs ${profile.host.yamaPtraceScope} or more, so a command can trace only its own descendants`)
  }
  return problems
}
