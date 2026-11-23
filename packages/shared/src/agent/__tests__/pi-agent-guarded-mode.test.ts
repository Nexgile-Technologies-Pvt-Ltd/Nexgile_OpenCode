import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { PiAgent } from '../pi-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { GuardedModeCheck } from '../core/guarded-mode.ts'
import { forgetAutoMode, type AutoModeHost } from '../core/auto-mode-review.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'

const SESSION = 'pi-guard-session'

function createAgent() {
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/pi-guard-ws' },
    session: { id: SESSION, workspaceRootPath: '/tmp/pi-guard-ws', createdAt: Date.now(), lastUsedAt: Date.now(), workingDirectory: '/tmp/pi-guard-project' },
    isHeadless: true,
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, unknown>> = []
  ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
  ;(agent as any).emitAutomationEvent = async () => {}
  return { agent, sent }
}

// `make release` is not read-only: Auto sends it to the reviewer.
const releaseRequest = { requestId: 'req-1', toolName: 'Bash', input: { command: 'make release' } }

const BLOCK = '{"decision":"block","category":"scope_escalation","reason":"Not part of the request."}'
function reviewer(reply: () => Promise<string>, counter?: { checks: number }): AutoModeHost {
  return {
    history: () => ({ userTurns: [{ text: 'Fix the failing test', from: 'user' }], priorToolCalls: [] }),
    ask: async () => {
      if (counter) counter.checks++
      return reply()
    },
    facts: () => ({ os: 'linux', sandboxed: false }),
  }
}

describe('PiAgent Auto mode (Claude Code auto mode, Cowork Automatically approve)', () => {
  beforeEach(() => {
    initializeModeState(SESSION, 'guarded')
    addTrustedFolder('/tmp/pi-guard-project') // untrusted folders ask before every command (#15)
  })
  afterEach(() => {
    cleanupModeState(SESSION)
    forgetAutoMode(SESSION)
    removeTrustedFolder('/tmp/pi-guard-project')
  })

  it('refuses what the reviewer blocks, without a prompt', async () => {
    const { agent, sent } = createAgent()
    agent.guardedModeCheck = { reviewer: reviewer(async () => BLOCK) } satisfies GuardedModeCheck
    let prompted = 0
    agent.onPermissionRequest = () => { prompted++ }
    await (agent as any).handlePreToolUseRequest(releaseRequest)
    expect(prompted).toBe(0)
    const response = sent.find(m => m.type === 'pre_tool_use_response')
    expect(response).toMatchObject({ requestId: 'req-1', action: 'block' })
    expect(String(response?.reason)).toStartWith('Blocked by auto mode [scope_escalation]')
  })

  it('asks the person, with no "don\'t ask again", when there is no reviewer', async () => {
    const { agent, sent } = createAgent()
    agent.guardedModeCheck = { reviewer: null } satisfies GuardedModeCheck
    const prompts: Array<{ requestId: string; canRemember?: boolean; description: string }> = []
    agent.onPermissionRequest = (request) => {
      prompts.push(request)
      agent.respondToPermission(request.requestId, false, false)
    }
    await (agent as any).handlePreToolUseRequest(releaseRequest)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.canRemember).toBe(false)
    expect(prompts[0]!.description).toContain('Auto (could not be checked)')
    expect(sent.at(-1)).toMatchObject({ type: 'pre_tool_use_response', requestId: 'req-1', action: 'block' })
  })

  it('refuses without prompting when the turn stops while the reviewer thinks', async () => {
    const { agent, sent } = createAgent()
    let release!: () => void
    const thinking = new Promise<void>(resolve => { release = resolve })
    agent.guardedModeCheck = { reviewer: reviewer(async () => { await thinking; return BLOCK }) } satisfies GuardedModeCheck
    let prompted = 0
    agent.onPermissionRequest = () => { prompted++ }
    const handled = (agent as any).handlePreToolUseRequest(releaseRequest)
    await new Promise(resolve => setTimeout(resolve, 5))
    await agent.abort('user stop')
    release()
    await handled
    expect(prompted).toBe(0)
    expect(sent.find(m => m.type === 'pre_tool_use_response')).toMatchObject({ action: 'block' })
  })

  it('never reviews in Bypass permissions', async () => {
    initializeModeState(SESSION, 'allow-all')
    const { agent, sent } = createAgent()
    const counter = { checks: 0 }
    agent.guardedModeCheck = { reviewer: reviewer(async () => BLOCK, counter) } satisfies GuardedModeCheck
    await (agent as any).handlePreToolUseRequest(releaseRequest)
    expect(counter.checks).toBe(0)
    expect(['allow', 'modify']).toContain(sent.at(-1)!.action as string)
  })
})
