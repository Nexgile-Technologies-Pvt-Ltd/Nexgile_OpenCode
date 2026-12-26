/**
 * A command put in front of the child processes the engine starts for its agents, hooks and MCP servers.
 *
 * The cloud runner sets it at start (RUN-09 step 5, `apps/cloud-runner/src/process-limits.ts`) to its
 * `limit-run` wrapper, so those processes, and every command they start in turn, run at a lower CPU priority,
 * are the first the kernel's OOM killer picks, and stop forking before the runner runs out of PIDs. Nothing
 * else sets it, so the desktop's spawns are unchanged.
 *
 * Spawn sites that go through it: command hooks (`hooks/engine.ts`) and MCP servers over stdio (`mcp/client.ts`,
 * `mcp/validation.ts`). The Pi agent's subprocess (`agent/pi-agent/subprocess.ts`) goes through the agent's
 * wrapper instead, when one is set: the same controls with a higher process cap, because the subprocess counts
 * against the same per-user cap as its commands and Bun aborts when it cannot start a thread. Its Bash commands
 * then run under the commands' cap again (the session sandbox puts `prlimit` in front of bubblewrap, RUN-16),
 * so a fork bomb in one session stops at that cap and every session's agent can still start threads. Not the
 * Claude Code subprocess: the SDK starts it, and its own `spawnClaudeCodeProcess` option would drop the SDK's
 * stderr handling, so its commands get the limits from RUN-16's sandbox launcher.
 */

import { existsSync } from 'node:fs'

export type ChildCommandRole = 'command' | 'agent'

let wrapper: readonly string[] = []
let agentWrapper: readonly string[] | null = null

function frozenArgv(argv: readonly string[]): readonly string[] {
  if (argv.some((part) => typeof part !== 'string' || part === '')) {
    throw new Error('setChildCommandWrapper: every part must be a non-empty string')
  }
  return Object.freeze([...argv])
}

/**
 * Set the wrapper (`[program, ...its own arguments]`); an empty list turns it off. `agent` is the agent
 * subprocess's own; left out, the agent's subprocess goes through `argv` too.
 */
export function setChildCommandWrapper(argv: readonly string[], agent?: readonly string[]): void {
  const next = frozenArgv(argv)
  const nextAgent = agent === undefined ? null : frozenArgv(agent)
  wrapper = next
  agentWrapper = nextAgent
}

/** The wrapper for `role`: the agent's when one is set, else the commands'. */
export function childCommandWrapper(role: ChildCommandRole = 'command'): readonly string[] {
  return role === 'agent' && agentWrapper ? agentWrapper : wrapper
}

/** `command args` as the engine should spawn it: unchanged without a wrapper, else `wrapper... command args`. */
export function wrapChildCommand(command: string, args: readonly string[], role: ChildCommandRole = 'command'): { command: string; args: string[] } {
  const prefix = childCommandWrapper(role)
  if (!prefix.length) return { command, args: [...args] }
  return { command: prefix[0]!, args: [...prefix.slice(1), command, ...args] }
}

/**
 * Why a child process did not start. The system blames the program (`ENOENT … posix_spawn '<program>'`) when the
 * folder it was to start in is gone, so a missing folder is named instead.
 */
export function childStartFailure(error: unknown, cwd: string | undefined): string {
  const message = error instanceof Error ? error.message : String(error)
  return cwd && !existsSync(cwd) ? `the folder ${cwd} does not exist` : message
}
