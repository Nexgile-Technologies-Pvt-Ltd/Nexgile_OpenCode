import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { PiAgent } from '../pi-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { AbortReason, type BackendConfig } from '../backend/types.ts'

// MSH-07: Pi checks a proxy tool twice (its wrapper, then the proxy); the person is asked once.
const SESSION = 'pi-delegation-prompt'

function createAgent() {
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/pi-delegation-ws' },
    session: { id: SESSION, workspaceRootPath: '/tmp/pi-delegation-ws', createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: '/tmp/pi-delegation-project' },
    isHeadless: true,
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, unknown>> = []
  ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
  ;(agent as any).emitAutomationEvent = async () => {}
  return { agent, sent }
}

const call = (requestId: string, toolCallId: string) => ({
  requestId,
  toolName: 'mcp__session__switch_mode',
  toolCallId,
  input: { mode_slug: 'code', reason: 'Edit app.ts' },
})

describe('PiAgent approval of a proxy tool call', () => {
  beforeEach(() => initializeModeState(SESSION, 'ask'))
  afterEach(() => cleanupModeState(SESSION))

  it('asks once for the two checks of one call, and again for the next call', async () => {
    const { agent, sent } = createAgent()
    const prompts: string[] = []
    agent.onPermissionRequest = (request) => {
      prompts.push(request.description)
      agent.respondToPermission(request.requestId, true, false)
    }
    await (agent as any).handlePreToolUseRequest(call('r1', 'tc-1'))
    await (agent as any).handlePreToolUseRequest(call('r2', 'tc-1'))
    expect(prompts).toEqual(['Switch to Code mode: Edit app.ts'])
    expect(sent.filter(m => m.type === 'pre_tool_use_response').map(m => m.action)).not.toContain('block')
    await (agent as any).handlePreToolUseRequest(call('r3', 'tc-2'))
    expect(prompts).toHaveLength(2)
  })

  it('says what a file edit would change, and nothing of the kind for other calls (#1113)', async () => {
    const { agent } = createAgent()
    const changes: unknown[] = []
    agent.onPermissionRequest = (request) => {
      changes.push(request.change)
      agent.respondToPermission(request.requestId, false, false)
    }
    await (agent as any).handlePreToolUseRequest({ requestId: 'r1', toolName: 'Write', toolCallId: 'tc-1', input: { file_path: '/tmp/pi-delegation-project/late.md', content: 'Money back\n' } })
    await (agent as any).handlePreToolUseRequest(call('r2', 'tc-2'))
    expect(changes).toEqual([{ lines: [{ kind: 'added', text: 'Money back' }], added: 1, removed: 0 }, undefined])
  })

  it('asks again after a denial', async () => {
    const { agent, sent } = createAgent()
    let prompts = 0
    agent.onPermissionRequest = (request) => { prompts++; agent.respondToPermission(request.requestId, false, false) }
    await (agent as any).handlePreToolUseRequest(call('r1', 'tc-1'))
    expect(sent.at(-1)).toMatchObject({ requestId: 'r1', action: 'block' })
    await (agent as any).handlePreToolUseRequest(call('r2', 'tc-1'))
    expect(prompts).toBe(2)
    expect(sent.at(-1)?.reason).toBe('Permission denied by user.')
  })

  it.each(['stop', 'force-stop'])('reports %s while permission is pending as cancellation, not denial', async (kind) => {
    const { agent, sent } = createAgent()
    agent.onPermissionRequest = () => {
      if (kind === 'force-stop') agent.forceAbort(AbortReason.UserStop)
      else void agent.abort('user stop')
    }
    await (agent as any).handlePreToolUseRequest(call('stopped', 'tc-stop'))
    expect(sent.find(m => m.type === 'pre_tool_use_response')).toMatchObject({
      action: 'block', reason: 'The turn was stopped before permission was answered. The tool was not run.',
    })
    expect(agent.pendingPermissions.size).toBe(0)
    expect(sent.some(m => m.action === 'allow' || m.action === 'modify')).toBe(false)
  })
})
