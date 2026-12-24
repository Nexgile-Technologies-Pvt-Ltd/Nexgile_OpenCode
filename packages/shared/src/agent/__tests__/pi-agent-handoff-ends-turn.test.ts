import { beforeAll, describe, expect, it } from 'bun:test'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import { AbortReason } from '../backend/types.ts'
import type { BackendConfig } from '../backend/types.ts'
import { PiAgent } from '../pi-agent.ts'

// A plan that waits for its approval and a source that waits for its sign-in take the turn over. The
// subprocess has to end it as well: it went on calling the model, whose next tools ran unseen.

function createAgent() {
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/pi-handoff-ws' },
    session: { id: 'pi-handoff', workspaceRootPath: '/tmp/pi-handoff-ws', createdAt: Date.now(), lastUsedAt: Date.now() },
    isHeadless: true,
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, any>> = []
  const any = agent as any
  any.send = (message: Record<string, unknown>) => { sent.push(message) }
  any.subprocess = { stdin: { writable: true } }
  // The tool itself: it asks the app for the sign-in, which takes the turn over before the result is sent
  any.routeToolCall = async (name: string) => {
    if (name === 'mcp__session__source_oauth_trigger') agent.interruptForHandoff(AbortReason.AuthRequest)
    if (name === 'mcp__session__SubmitPlan') agent.interruptForHandoff(AbortReason.PlanSubmitted)
    return { content: 'done', isError: false }
  }
  return { agent: any, sent }
}

describe('a turn the app took over for a person', () => {
  beforeAll(() => ensureConfigDir())

  for (const toolName of ['mcp__session__source_oauth_trigger', 'mcp__session__SubmitPlan']) {
    it(`${toolName}: its result ends the turn in the subprocess`, async () => {
      const { agent, sent } = createAgent()
      await agent.handleToolExecuteRequest({ requestId: 'r1', toolName, args: {} })
      expect(sent.filter(m => m.type === 'tool_execute_response')).toEqual([{ type: 'tool_execute_response', requestId: 'r1', result: { content: 'done', isError: false, terminate: true } }])
      // The result stays in the history: the turn is not aborted
      expect(sent.some(m => m.type === 'abort')).toBe(false)
    })
  }

  it('a call made beside it does not run, and stops the subprocess', async () => {
    const { agent, sent } = createAgent()
    agent.interruptForHandoff(AbortReason.PlanSubmitted)
    await agent.handlePreToolUseRequest({ requestId: 'r2', toolName: 'bash', toolCallId: 'c2', input: { command: 'rm -r build' } })
    expect(sent).toEqual([
      { type: 'pre_tool_use_response', requestId: 'r2', action: 'block', reason: expect.stringContaining('the turn has ended') },
      { type: 'abort' },
    ])
  })

  it('any other tool goes on as before', async () => {
    const { agent, sent } = createAgent()
    await agent.handleToolExecuteRequest({ requestId: 'r3', toolName: 'mcp__session__get_time', args: {} })
    expect(sent.at(-1)).toEqual({ type: 'tool_execute_response', requestId: 'r3', result: { content: 'done', isError: false } })
  })
})
