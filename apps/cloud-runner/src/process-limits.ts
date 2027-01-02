/**
 * Process controls for what the runner starts (RUN-09 step 5; infra/runner/security/README.md, "Processes").
 *
 * Every process the runner starts for an agent, a hook or an MCP server runs at nice 10, with
 * `oom_score_adj` 1000 (the kernel's OOM killer picks it before the runner; the agent's own process has
 * `AGENT_OOM_SCORE_ADJ`, so its commands go before it; Docker, databases and phones have `SERVICE_OOM_SCORE_ADJ`), and with `RLIMIT_NPROC` set to
 * the container's PID limit minus 256, so commands stop forking while the runner keeps 256 PIDs. The PID
 * limit is read once at start from the cgroup (`pids.max`, cgroup v2 or v1), lowered to the runner host's
 * `NEXGILE_PIDS_LIMIT` where it sets one: on Kubernetes the limit is the pod's (the kubelet's
 * `podPidsLimit`, or a microVM's guest), above the container's own cgroup, which reads `max` (or, under the
 * systemd cgroup driver, systemd's default for the container's unit: 19277 on a kind node whose pods had 4096), so the binding
 * passes the resource class's limit (OPS-11, kubernetes-host.ts). `max` with no `NEXGILE_PIDS_LIMIT` means
 * the provider set none, which the runner logs as an error, and commands then get 768 more than its user id already runs
 * (`readUserTasks()`). A runner started outside a container (a developer's host runner) reads no `pids.max`
 * and shares its user id with the whole desktop session, whose browsers alone can hold more than 768 threads.
 *
 * The limits are applied by `limit-run` (`apps/cloud-runner/bin/limit-run`, `/opt/nexgile/bin/limit-run` in
 * RUN-02's image), which RUN-16's sandbox launcher and RUN-07's terminal put in front of each command (the cap
 * from `NEXGILE_COMMAND_NPROC`), and which the runner sets as the engine's child command wrapper
 * (`limit-run --nproc=<n>`, `@nexgile/shared/utils/child-command-wrapper`). Where the file is missing (a
 * checkout), the same chain goes inline (`limitedArgv`).
 *
 * `RLIMIT_NPROC` counts the processes and threads of the user id across the kernel, not of the container: a
 * runner that shares the host's user ids (no user namespace: Docker's default) counts together with every
 * other container running as uid 10001 on that host, so one workspace's fork bomb held at the cap stops the
 * other workspaces' commands from forking too (break-out check 12 measured it). The cap stays anyway: without
 * it a fork bomb fills the container's PID limit and the runner itself aborts (measured too). The runner logs
 * `sharedUids` (`sharesHostUids()`), a warning in development and an error elsewhere; a runner in a user
 * namespace of its own (`pod-security.yaml`'s `hostUsers: false`) counts alone.
 *
 * Where workspaces stand beside each other on one machine with one user id, a customer's own (MCH-9) or a developer's, that is the
 * everyday case, and the cap of one would be the cap of all: with nine workspaces, whose browsers have about 130 threads each, the
 * next browser could not start a thread, and with 900 threads in the others a small workspace could start no command at all. There
 * (`NEXGILE_RUNNER_SHARES_MACHINE`) nothing is capped outside of a sandbox, and each sandbox gets a cap of its own inside (`sandboxNproc`):
 * bubblewrap gives it a user namespace, and from Linux 5.14 on the kernel counts that one's processes for themselves. So a fork bomb is
 * held in its sandbox, and neither the runner nor another workspace notices it. On an older kernel the container's PID limit alone
 * holds it, for that workspace.
 *
 * The agent's own subprocess (Pi) runs under a higher cap, `agentNproc` (half of the runner's 256 more, so
 * 1920 under a 2048 limit), and puts the commands' cap back in front of the bubblewrap of each Bash command
 * it runs (`prlimit`, RUN-16; the session sandbox's `nproc`). The cap is counted across the command's user
 * namespace too, since bubblewrap creates it under that cap, so a fork bomb in one session stops at 1792 while
 * the agents of every session can still start threads: with one cap for both, the bomb took the agents' last
 * threads and every session's Pi subprocess aborted (Bun cannot run without starting threads), which in the
 * sandbox also ended the bomb's command with its parent (break-out check 12, RUN-16).
 */
import { accessSync, constants, readdirSync, readFileSync } from 'node:fs'
import { release } from 'node:os'

export const RUNNER_RESERVED_PIDS = 256
/** What the agent's subprocess may use above its commands' cap, at most half of what is left above it */
export const AGENT_EXTRA_PIDS = 128
/** Commands' share above what the user id already runs, when the cgroup says `max` (no PID limit) or cannot be read */
export const NPROC_WITHOUT_PID_LIMIT = 768
/** The smallest cap worth applying; a PID limit that leaves less than this after the runner's share gets half */
export const MIN_COMMAND_NPROC = 64
export const COMMAND_NICE = 10
export const COMMAND_OOM_SCORE_ADJ = 1000
/**
 * Of the agent's own process. With the same score as its commands the kernel ends whichever uses most at that moment: in a small
 * container whose memory the runner and a full /tmp hold, that was the agent (200 MB) and not the command that took the rest (180 MB).
 */
export const AGENT_OOM_SCORE_ADJ = 500
/**
 * Of what the workspace keeps running beside its commands: Docker with every container, the databases, the phones. None of them takes more
 * than it was given, so the command that took the last memory goes first, whatever its size: Docker may hold 0.6 of the memory
 * (`CONTAINERS_LIMITS.shareOfMemory`), which the kernel counts as 600, and 1000 is a command that holds nothing.
 */
export const SERVICE_OOM_SCORE_ADJ = 400
export const LIMIT_RUN = '/opt/nexgile/bin/limit-run'
export const PIDS_MAX_FILES = ['/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max'] as const
/**
 * The variable a runner host sets to the runner's PID limit where the container's cgroup does not show it
 * (kubernetes-host.ts `PIDS_LIMIT_ENV`); a value that is not a whole number from 1 is ignored
 */
export const PIDS_LIMIT_ENV = 'NEXGILE_PIDS_LIMIT'
/** The variable `limit-run` reads */
export const NPROC_ENV = 'NEXGILE_COMMAND_NPROC'
/**
 * The variable every session sandbox of the runner's process tree reads for the cap bubblewrap starts under
 * (`SANDBOX_NPROC_ENV` in `@nexgile/shared/sandbox`, which the runner imports only once its config is set)
 */
export const SANDBOX_NPROC_ENV = 'NEXGILE_SANDBOX_NPROC'
/** The same for the cap inside of each sandbox (`SANDBOX_OWN_NPROC_ENV` there) */
export const SANDBOX_OWN_NPROC_ENV = 'NEXGILE_SANDBOX_OWN_NPROC'
/** As many as Linux ever has (`PID_MAX_LIMIT`): a cap that holds nobody */
const ALL_PROCESSES = 4_194_304
/** The initial user namespace's map: every id is the host's own */
const HOST_UID_MAP = '0 0 4294967295'
/** What the start log says when the runner shares the host's user ids */
export const SHARED_UIDS_WARNING =
  'the runner shares the host\'s user ids (no user namespace): the process cap counts every container of the same user id on this host together, so a fork bomb in one runner stops commands in the others; give each runner a user namespace of its own (Kubernetes hostUsers: false) or a VM'
/** What it says on a machine of the customer's with an older Linux */
export const OLD_KERNEL_WARNING =
  'this Linux is older than 5.14 and counts the processes of all workspaces of this machine together only, so nothing but the container\'s own limit holds a command that starts processes without end: it can end the runner of its workspace'

export type PidsMax = number | 'max' | null

type Read = (path: string) => string

const readText: Read = path => readFileSync(path, 'utf8')

/**
 * The runner's PID limit: a number, `max` (none set), or null when no cgroup file could be read and the host
 * set none. The cgroup's, lowered to `NEXGILE_PIDS_LIMIT` when the runner host sets it (`host`).
 */
export function readPidsMax(
  read: Read = readText,
  files: readonly string[] = PIDS_MAX_FILES,
  env: Record<string, string | undefined> = process.env,
): { value: PidsMax; file?: string; host?: number } {
  const cgroup = readCgroupPidsMax(read, files)
  const raw = env[PIDS_LIMIT_ENV]?.trim() ?? ''
  if (!/^[1-9]\d{0,8}$/.test(raw)) return cgroup
  const host = Number(raw)
  return { ...cgroup, value: typeof cgroup.value === 'number' ? Math.min(cgroup.value, host) : host, host }
}

function readCgroupPidsMax(read: Read, files: readonly string[]): { value: PidsMax; file?: string } {
  for (const file of files) {
    let text: string
    try {
      text = read(file).trim()
    } catch {
      continue
    }
    if (text === 'max') return { value: 'max', file }
    if (/^\d+$/.test(text)) return { value: Number(text), file }
  }
  return { value: null }
}

/**
 * Whether this process shares the host's user ids: true in the initial user namespace (`/proc/self/uid_map`
 * maps the whole range onto itself), false in a user namespace of its own, null when the map cannot be read.
 * A user namespace several containers share (Docker's `userns-remap` gives them all one range) reads as false
 * but counts together again (README, "Processes").
 */
export function sharesHostUids(read: Read = readText): boolean | null {
  let text: string
  try {
    text = read('/proc/self/uid_map')
  } catch {
    return null
  }
  const rows = text.split('\n').map(row => row.trim().split(/\s+/).join(' ')).filter(Boolean)
  return rows.length === 1 && rows[0] === HOST_UID_MAP
}

/** Whether this Linux counts the processes of a user namespace for themselves (`ucounts`, from 5.14 on), not only all of the user id on the machine. */
export function countsInNamespaces(kernel = release()): boolean {
  const [, major = '0', minor = '0'] = /^(\d+)\.(\d+)/.exec(kernel) ?? []
  return Number(major) > 5 || (major === '5' && Number(minor) >= 14)
}

/** The hard `Max processes` limit of a process from /proc/<pid>/limits: a number, `unlimited`, or null. */
export function readNprocHardLimit(read: Read = readText, pid: number | 'self' = 'self'): number | 'unlimited' | null {
  try {
    const line = read(`/proc/${pid}/limits`).split('\n').find(row => row.startsWith('Max processes'))
    const hard = line?.trim().split(/\s+/)[3]
    if (hard === 'unlimited') return 'unlimited'
    return hard && /^\d+$/.test(hard) ? Number(hard) : null
  } catch {
    return null
  }
}

export interface CommandLimits {
  nproc: number
  /** The cap of the agent's own subprocess (Pi), above `nproc` so its commands cannot take its threads */
  agentNproc: number
  /** The cap inside of each sandbox, where the runner shares its machine; `nproc` holds nobody then */
  sandboxNproc?: number
  nice: number
  oomScoreAdj: number
  /** Why the cap is not pids.max - 256, for the start log (an error when set) */
  problem?: string
}

/**
 * The threads whose real user id is `uid`, which `RLIMIT_NPROC` counts (threads, not processes, across the
 * kernel); null when /proc cannot be listed. A process that ends while it is read is not counted.
 */
export function readUserTasks(
  uid: number | null = process.getuid?.() ?? null,
  read: Read = readText,
  list: () => string[] = () => readdirSync('/proc'),
): number | null {
  if (uid === null) return null
  let entries: string[]
  try {
    entries = list()
  } catch {
    return null
  }
  let tasks = 0
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue
    let status: string
    try {
      status = read(`/proc/${entry}/status`)
    } catch {
      continue
    }
    let realUid: number | null = null
    let threads = 1
    for (const line of status.split('\n')) {
      if (line.startsWith('Uid:')) realUid = Number(line.slice(4).trim().split(/\s+/)[0])
      else if (line.startsWith('Threads:')) threads = Number(line.slice(8).trim()) || 1
    }
    if (realUid === uid) tasks += threads
  }
  return tasks
}

/**
 * The limits for commands, from the container's PID limit and the runner's own hard `RLIMIT_NPROC`
 * (a process may lower its hard limit, never raise it, so the cap is never above the runner's). Without a
 * PID limit, commands get `NPROC_WITHOUT_PID_LIMIT` above `userTasks`, the threads the user id runs at start.
 * The agent's subprocess gets `AGENT_EXTRA_PIDS` more, or half of what the PID limit leaves above `nproc`.
 * A runner that shares its machine with others caps each sandbox by itself, where the kernel `counts` there. A bomb in one of them leaves
 * the others up to 256 besides what the runner keeps.
 */
export function commandLimits(
  pidsMax: PidsMax,
  runnerHard: number | 'unlimited' | null = 'unlimited',
  userTasks = 0,
  shared: { counts: boolean } | null = null,
): CommandLimits {
  let nproc: number
  let problem: string | undefined
  const above = userTasks > 0 ? ` above the ${userTasks} this user id already runs` : ''
  if (pidsMax === 'max') {
    nproc = userTasks + NPROC_WITHOUT_PID_LIMIT
    problem = `the container has no PID limit (pids.max is max): commands get ${NPROC_WITHOUT_PID_LIMIT} processes${above}`
  } else if (pidsMax === null) {
    nproc = userTasks + NPROC_WITHOUT_PID_LIMIT
    problem = `the container's PID limit could not be read (no pids.max): commands get ${NPROC_WITHOUT_PID_LIMIT} processes${above}`
  } else if (pidsMax - RUNNER_RESERVED_PIDS >= MIN_COMMAND_NPROC) {
    nproc = pidsMax - RUNNER_RESERVED_PIDS
  } else {
    nproc = Math.max(1, Math.floor(pidsMax / 2))
    problem = `the container's PID limit ${pidsMax} leaves less than ${MIN_COMMAND_NPROC} processes after the runner's ${RUNNER_RESERVED_PIDS}: commands get ${nproc}`
  }
  let agentNproc = nproc + (typeof pidsMax === 'number' ? Math.min(AGENT_EXTRA_PIDS, Math.max(0, Math.floor((pidsMax - nproc) / 2))) : AGENT_EXTRA_PIDS)
  let sandboxNproc: number | undefined
  if (shared && typeof pidsMax === 'number') {
    if (shared.counts) sandboxNproc = nproc - Math.min(RUNNER_RESERVED_PIDS, Math.floor(nproc / 4))
    nproc = agentNproc = ALL_PROCESSES
  }
  if (typeof runnerHard === 'number') {
    nproc = Math.min(nproc, runnerHard)
    agentNproc = Math.min(agentNproc, runnerHard)
  }
  return { nproc, agentNproc, ...(sandboxNproc ? { sandboxNproc } : {}), nice: COMMAND_NICE, oomScoreAdj: COMMAND_OOM_SCORE_ADJ, ...(problem ? { problem } : {}) }
}

/** The shell step after `nice`: raise the OOM score, then become the command (fails closed). */
const oomStep = (score: number): string => `echo ${score} > /proc/self/oom_score_adj || exit 125; exec "$@"`
export const OOM_STEP = oomStep(COMMAND_OOM_SCORE_ADJ)

/**
 * `argv` run under the limits without the `limit-run` file: `prlimit`, `nice`, then `sh` raising the OOM
 * score. Each step `exec`s the next, so the command keeps the process id that was spawned.
 */
export function limitedArgv(argv: readonly string[], limits: Pick<CommandLimits, 'nproc' | 'nice'>): string[] {
  if (!argv.length) throw new Error('limitedArgv: no command')
  return [...inlinePrefix(limits), ...argv]
}

function checkNproc(nproc: number): void {
  if (!Number.isInteger(nproc) || nproc < 1) throw new Error('limitedArgv: nproc must be a whole number from 1')
}

function inlinePrefix(limits: Pick<CommandLimits, 'nproc' | 'nice'>, tools = { prlimit: 'prlimit', nice: 'nice', sh: 'sh' }, oom = COMMAND_OOM_SCORE_ADJ): string[] {
  checkNproc(limits.nproc)
  return [tools.prlimit, `--nproc=${limits.nproc}:${limits.nproc}`, tools.nice, '-n', String(limits.nice), tools.sh, '-c', oomStep(oom), 'limit-run']
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The engine's child command wrapper: `limit-run --nproc=<n>` when the image has it, else the inline chain
 * with the tools' paths as found on the runner's PATH; null where the limits cannot be applied (not Linux,
 * or no `prlimit`). The cap is an argument, not the environment, because the engine builds some children's
 * environment from scratch (an MCP server over stdio gets only HOME, PATH and a few more), and the tools go
 * by their path so a child's own PATH only has to find the command.
 */
export function commandWrapper(
  limits: Pick<CommandLimits, 'nproc' | 'nice'>,
  opts: { platform?: NodeJS.Platform; oom?: number; limitRun?: string; isExecutable?: (path: string) => boolean; which?: (name: string) => string | null } = {},
): { argv: string[]; via: 'limit-run' | 'inline' } | { argv: null; reason: string } {
  const platform = opts.platform ?? process.platform
  if (platform !== 'linux') return { argv: null, reason: `process limits need Linux (this is ${platform})` }
  const isExecutable = opts.isExecutable ?? executable
  const limitRun = opts.limitRun ?? LIMIT_RUN
  checkNproc(limits.nproc)
  if (isExecutable(limitRun)) return { argv: [limitRun, `--nproc=${limits.nproc}`, ...(opts.oom === undefined ? [] : [`--oom=${opts.oom}`])], via: 'limit-run' }
  const which = opts.which ?? ((name: string) => Bun.which(name))
  const found: Record<'prlimit' | 'nice' | 'sh', string> = { prlimit: '', nice: '', sh: '' }
  for (const tool of ['prlimit', 'nice', 'sh'] as const) {
    const path = which(tool)
    if (!path) return { argv: null, reason: `${limitRun} is missing and ${tool} is not on PATH` }
    found[tool] = path
  }
  return { argv: inlinePrefix(limits, found, opts.oom), via: 'inline' }
}

export interface ProcessLimitsReading {
  nice: number | null
  oomScoreAdj: number | null
  nproc: number | 'unlimited' | null
}

/** What a process runs with, from /proc (for the start log and the tests). */
export function readProcessLimits(pid: number | 'self' = 'self', read: Read = readText): ProcessLimitsReading {
  let nice: number | null = null
  try {
    // Field 19 of /proc/<pid>/stat; the command name (field 2) may hold spaces and parentheses
    const stat = read(`/proc/${pid}/stat`)
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    const value = Number(fields[16])
    nice = Number.isInteger(value) ? value : null
  } catch {
    nice = null
  }
  let oomScoreAdj: number | null = null
  try {
    const value = Number(read(`/proc/${pid}/oom_score_adj`).trim())
    oomScoreAdj = Number.isInteger(value) ? value : null
  } catch {
    oomScoreAdj = null
  }
  return { nice, oomScoreAdj, nproc: readNprocHardLimit(read, pid) }
}
