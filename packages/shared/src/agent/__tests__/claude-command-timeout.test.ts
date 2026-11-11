/**
 * Terminal command timeout (KR-44) on Claude: the PostToolUse hook stops a Bash command the CLI
 * moved to the background when it hit its (capped) timeout, and tells the model either way.
 * The test config dir has no setting, so the 2-minute default applies.
 */
import { describe, expect, it } from 'bun:test'
import { ClaudeAgent } from '../claude-agent.ts'

type HookResult = { continue: boolean; hookSpecificOutput?: { hookEventName: string; additionalContext: string } }

function claudeAgent() {
  // Only the hook is under test: skip the constructor (it needs the app's config folder).
  const agent = Object.create(ClaudeAgent.prototype) as {
    enforceCommandTimeoutHook(input: unknown): Promise<HookResult>
    stopBackgroundTask(taskId: string): Promise<boolean>
    onDebug: ((message: string) => void) | null
  }
  const stopped: string[] = []
  agent.onDebug = null
  agent.stopBackgroundTask = async (taskId: string) => { stopped.push(taskId); return true }
  return { agent, stopped }
}

const postBash = (toolInput: Record<string, unknown>, toolResponse: unknown, toolName = 'Bash') => ({
  hook_event_name: 'PostToolUse',
  tool_name: toolName,
  tool_input: toolInput,
  tool_response: toolResponse,
})

describe('Claude PostToolUse: terminal command timeout', () => {
  it('stops a command the CLI auto-backgrounded at its timeout and tells the model', async () => {
    const { agent, stopped } = claudeAgent()
    const out = await agent.enforceCommandTimeoutHook(postBash(
      { command: 'npm run build', timeout: 120_000 },
      { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bash_7', timedOutAfterMs: 120_000 },
    ))
    expect(stopped).toEqual(['bash_7'])
    expect(out.hookSpecificOutput?.hookEventName).toBe('PostToolUse')
    expect(out.hookSpecificOutput?.additionalContext).toContain('timed out')
    expect(out.hookSpecificOutput?.additionalContext).toContain('2 minutes')
    expect(out.hookSpecificOutput?.additionalContext).toContain('bash_7')
  })

  it('adds the reason when the CLI killed the command itself', async () => {
    const { agent, stopped } = claudeAgent()
    const out = await agent.enforceCommandTimeoutHook(postBash(
      { command: 'sleep 300', timeout: 120_000 },
      { stdout: '', stderr: 'Command timed out after 2m 0s', interrupted: true },
    ))
    expect(stopped).toEqual([])
    expect(out.hookSpecificOutput?.additionalContext).toContain('terminal command timeout of 2 minutes')
  })

  it('leaves background commands, user-backgrounded ones, normal results and other tools alone', async () => {
    const { agent, stopped } = claudeAgent()
    const quiet = [
      postBash({ command: 'npm run dev', run_in_background: true }, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bash_1' }),
      postBash({ command: 'make' }, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bash_2', backgroundedByUser: true }),
      // The agent's own shorter timeout ran out, not the setting's limit.
      postBash({ command: 'npm run dev', timeout: 5_000 }, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bash_3', timedOutAfterMs: 5_000 }),
      postBash({ command: 'sleep 9', timeout: 5_000 }, { stdout: '', stderr: 'Command timed out after 5s', interrupted: true }),
      postBash({ command: 'ls' }, { stdout: 'a\nb', stderr: '', interrupted: false }),
      postBash({ command: 'tail -f log' }, { stdout: 'Command timed out after 2m 0s' }, 'Monitor'),
    ]
    for (const input of quiet) expect(await agent.enforceCommandTimeoutHook(input)).toEqual({ continue: true })
    expect(stopped).toEqual([])
  })
})
