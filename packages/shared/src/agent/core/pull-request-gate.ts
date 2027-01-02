/**
 * SCN-7: before a call of a tool opens a pull request, or pushes to one that is open, the host may look at the new code (docs/cloud/public-code-check.md).
 * It takes a second or more, so it stands behind the checks of `runPreToolUseChecks`, which are quick, and before the question to a person: nobody is
 * asked about something that does not happen.
 *
 * Without a host, on the desktop, nothing is asked and nothing waits. Like the other checks it reads a command to know what it does; a pull request that
 * was opened in a way that it does not see is looked at afterwards (packages/server-core/src/threads/pr-watcher.ts).
 */
import type { PreToolUseCheckResult } from './pre-tool-use.ts'
import { apiTouchesPullRequest, opensPullRequest, OPENS_PULL_REQUEST_TOOL, pushes } from './rule-checks.ts'

export interface GatedCall {
  sessionId: string
  workingDirectory: string
  /** `opens`: a pull request is opened or made ready; `pushes`: commits go to the Git server, perhaps to one that is open. */
  what: 'opens' | 'pushes'
  /** The command; empty for a tool of a source. */
  command: string
  signal?: AbortSignal
}

/** Why the call does not run, or undefined. */
export type PullRequestGate = (call: GatedCall) => Promise<string | undefined>

let gate: PullRequestGate | null = null

/** The cloud runner sets it once; null takes it away (tests). */
export function setPullRequestGate(next: PullRequestGate | null): void {
  gate = next
}

/** What a call does to a pull request, or null. */
export function gatedCall(toolName: string, input: Record<string, unknown>): Pick<GatedCall, 'what' | 'command'> | null {
  if (toolName === 'Bash' || toolName === 'Monitor') {
    const command = typeof input.command === 'string' ? input.command : ''
    return opensPullRequest(command) ? { what: 'opens', command } : pushes(command) ? { what: 'pushes', command } : null
  }
  const [, , ...tool] = toolName.startsWith('mcp__') ? toolName.split('__') : []
  return (tool.length > 0 && OPENS_PULL_REQUEST_TOOL.test(tool.join('__'))) || apiTouchesPullRequest(toolName, input) ? { what: 'opens', command: '' } : null
}

/** `result`, or a refusal in its place. Without a gate, or for any other call, it is `result` itself and nobody waits. */
export function throughPullRequestGate<R extends PreToolUseCheckResult>(
  result: R,
  call: { toolName: string; input: Record<string, unknown>; sessionId: string; workingDirectory?: string; signal?: AbortSignal },
): R | Promise<PreToolUseCheckResult> {
  if (!gate || !call.workingDirectory || (result.type !== 'allow' && result.type !== 'modify' && result.type !== 'prompt')) return result
  const input = result.type === 'modify' ? result.input : result.type === 'prompt' ? (result.modifiedInput ?? call.input) : call.input
  const does = gatedCall(call.toolName, input)
  if (!does) return result
  return gate({ sessionId: call.sessionId, workingDirectory: call.workingDirectory, ...does, ...(call.signal ? { signal: call.signal } : {}) })
    .then((reason): PreToolUseCheckResult => (reason ? { type: 'block', reason } : result))
}
