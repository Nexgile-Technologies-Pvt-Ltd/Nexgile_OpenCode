/**
 * A command put in front of the child processes the engine starts for its agents, hooks and MCP servers.
 *
 * The cloud runner sets it at start (RUN-09 step 5, `apps/cloud-runner/src/process-limits.ts`) to its
 * `limit-run` wrapper, so those processes, and every command they start in turn, run at a lower CPU priority,
 * are the first the kernel's OOM killer picks, and stop forking before the runner runs out of PIDs. Nothing
 * else sets it, so the desktop's spawns are unchanged.
 *
 * Spawn sites that go through it: the Pi agent's subprocess (`agent/pi-agent/subprocess.ts`, so the agent's
 * Bash commands inherit the limits), command hooks (`hooks/engine.ts`) and MCP servers over stdio
 * (`mcp/client.ts`, `mcp/validation.ts`). Not the Claude Code subprocess: the SDK starts it, and its own
 * `spawnClaudeCodeProcess` option would drop the SDK's stderr handling, so its commands get the limits from
 * RUN-16's sandbox launcher.
 */

let wrapper: readonly string[] = []

/** Set the wrapper (`[program, ...its own arguments]`); an empty list turns it off. */
export function setChildCommandWrapper(argv: readonly string[]): void {
  if (argv.some((part) => typeof part !== 'string' || part === '')) {
    throw new Error('setChildCommandWrapper: every part must be a non-empty string')
  }
  wrapper = Object.freeze([...argv])
}

export function childCommandWrapper(): readonly string[] {
  return wrapper
}

/** `command args` as the engine should spawn it: unchanged without a wrapper, else `wrapper... command args`. */
export function wrapChildCommand(command: string, args: readonly string[]): { command: string; args: string[] } {
  if (!wrapper.length) return { command, args: [...args] }
  return { command: wrapper[0]!, args: [...wrapper.slice(1), command, ...args] }
}
