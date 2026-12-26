/**
 * What a session's commands leave behind (RUN-09 step 5, break-out check 12; README.md, "Processes").
 *
 * The agent's Bash tool waits for the command's shell, not for what the shell started: a command that puts
 * work in the background (`server &`, or a fork bomb whose first shell has already exited) leaves processes
 * that no tool call owns any more, so the session's Stop cannot reach them and they hold the workspace's
 * processes until the runner stops. When a session is stopped (`sessions:cancel`) or deleted, the runner
 * therefore ends every process its commands left running: each process whose environment carries the
 * session's folder (`NEXGILE_SESSION_DIR`, which the engine gives the agent's subprocess and so every command
 * it starts), except the runner itself and what the runner started directly (the agent's subprocess, hooks,
 * MCP servers), which the session's own Stop and delete handle.
 *
 * Processes are ended by process group where the group is a command's own (the agent's Bash starts each
 * command in a new one), so a fork bomb's processes go at once instead of one by one while they fork, and
 * one by one otherwise; the search repeats until none is left or 5 s have passed.
 *
 * This is recovery, not a boundary: a command that clears its environment escapes it, and RUN-16's sandbox
 * (a PID namespace per command) ends a command's processes with the command. The container stays the boundary.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChannelOverride } from './channel-guard.ts'

/** The variable that names a session's folder in its commands' environment */
export const SESSION_MARKER_VARIABLE = 'NEXGILE_SESSION_DIR'
export const REAP_DEADLINE_MS = 5000
const PASS_PAUSE_MS = 20

/** `NEXGILE_SESSION_DIR=<root>/sessions/<id>`: the entry the engine's agent subprocess gets (pi-agent/subprocess.ts) */
export function sessionMarker(workspaceRoot: string, sessionId: string): string {
  return `${SESSION_MARKER_VARIABLE}=${join(workspaceRoot, 'sessions', sessionId)}`
}

export interface ProcStat {
  pid: number
  ppid: number
  pgid: number
  state: string
}

/** The fields of /proc/<pid>/stat this needs; the command name (field 2) may hold spaces and parentheses. */
export function parseStat(text: string): ProcStat | null {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 1 || close < open) return null
  const pid = Number(text.slice(0, open).trim())
  const [state, ppid, pgid] = text.slice(close + 2).split(' ')
  const numbers = [pid, Number(ppid), Number(pgid)]
  if (!state || numbers.some(n => !Number.isInteger(n) || n < 0)) return null
  return { pid, ppid: numbers[1]!, pgid: numbers[2]!, state }
}

/** Whether a NUL-separated environment (/proc/<pid>/environ) holds exactly that entry */
export function environHas(environ: string, entry: string): boolean {
  return environ.split('\0').includes(entry)
}

export interface ProcSource {
  pids(): number[]
  stat(pid: number): string | null
  environ(pid: number): string | null
}

const readOrNull = (path: string): string | null => {
  try {
    return readFileSync(path, 'latin1')
  } catch {
    return null
  }
}

/** This container's processes, from /proc */
export const procFs: ProcSource = {
  pids: () => readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(Number),
  stat: pid => readOrNull(`/proc/${pid}/stat`),
  environ: pid => readOrNull(`/proc/${pid}/environ`),
}

export interface Leftovers {
  /** The session's processes to end */
  found: ProcStat[]
  /** Groups the runner or what it started directly are in: never signalled as a group */
  protectedGroups: Set<number>
}

/**
 * The processes the session's commands left: the marker in their environment, alive (not a zombie), not
 * the runner (`runnerPid`) and not started by the runner directly.
 */
export function findLeftovers(marker: string, runnerPid: number, source: ProcSource = procFs): Leftovers {
  const stats: ProcStat[] = []
  for (const pid of source.pids()) {
    const text = source.stat(pid)
    const stat = text ? parseStat(text) : null
    if (stat) stats.push(stat)
  }
  const protectedGroups = new Set<number>([0, 1])
  for (const stat of stats) {
    if (stat.pid === runnerPid || stat.ppid === runnerPid) protectedGroups.add(stat.pgid)
  }
  const found: ProcStat[] = []
  for (const stat of stats) {
    if (stat.pid <= 1 || stat.pid === runnerPid || stat.ppid === runnerPid || stat.state === 'Z') continue
    const environ = source.environ(stat.pid)
    if (environ && environHas(environ, marker)) found.push(stat)
  }
  return { found, protectedGroups }
}

export interface ReapResult {
  /** Signals sent: one per group plus one per process outside a command's group */
  signals: number
  /** Distinct processes seen to end */
  processes: number
  passes: number
  /** Processes still there at the deadline */
  left: number
  ms: number
}

export interface ReapOptions {
  runnerPid?: number
  source?: ProcSource
  kill?: (pid: number, signal: NodeJS.Signals) => void
  deadlineMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** End the session's leftover processes (SIGKILL), repeating until none is left or the deadline passes. */
export async function reapSession(marker: string, opts: ReapOptions = {}): Promise<ReapResult> {
  const runnerPid = opts.runnerPid ?? process.pid
  const source = opts.source ?? procFs
  const kill = opts.kill ?? ((pid: number, signal: NodeJS.Signals) => process.kill(pid, signal))
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const started = now()
  const deadline = started + (opts.deadlineMs ?? REAP_DEADLINE_MS)
  const seen = new Set<number>()
  let signals = 0
  let passes = 0
  let left = 0
  for (;;) {
    const { found, protectedGroups } = findLeftovers(marker, runnerPid, source)
    left = found.length
    if (!found.length || now() > deadline) break
    passes++
    const groups = new Set<number>()
    for (const stat of found) {
      seen.add(stat.pid)
      if (!protectedGroups.has(stat.pgid)) groups.add(stat.pgid)
    }
    const send = (pid: number) => {
      try {
        kill(pid, 'SIGKILL')
        signals++
      } catch {
        // gone already, or not ours to signal
      }
    }
    for (const group of groups) send(-group)
    for (const stat of found) if (protectedGroups.has(stat.pgid)) send(stat.pid)
    await sleep(PASS_PAUSE_MS)
  }
  return { signals, processes: seen.size, passes, left, ms: now() - started }
}

export interface SessionReaperOptions {
  workspaceRoot: (workspaceId: string) => string | null
  log: (sessionId: string, result: ReapResult) => void
  reap?: (marker: string) => Promise<ReapResult>
}

/**
 * The runner's override (RUN-10) for `sessions:cancel` and `sessions:delete`: core's handler first (the
 * agent stops its running command), then the session's leftovers. A failure to reap never fails the call.
 */
export function sessionReaperOverride(opts: SessionReaperOptions): ChannelOverride {
  const reap = opts.reap ?? ((marker: string) => reapSession(marker))
  return core => async (ctx, ...args: unknown[]) => {
    const result = await core(ctx, ...args)
    // the chat was not deleted, because somebody has written in it: what runs there goes on
    if (typeof result === 'object' && result !== null && 'kept' in result) return result
    const sessionId = args[0]
    const root = ctx.workspaceId ? opts.workspaceRoot(ctx.workspaceId) : null
    if (typeof sessionId === 'string' && /^[\w.-]+$/.test(sessionId) && root) {
      try {
        const reaped = await reap(sessionMarker(root, sessionId))
        if (reaped.processes || reaped.left) opts.log(sessionId, reaped)
      } catch {
        // /proc unreadable: nothing to end
      }
    }
    return result
  }
}
