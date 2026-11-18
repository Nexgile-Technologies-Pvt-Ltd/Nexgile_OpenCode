/**
 * Suggest next message, Claude side: the engine's `prompt_suggestion` (sent after a turn's
 * `result` when the query runs with `promptSuggestions`) becomes a `prompt_suggestion` AgentEvent,
 * both between turns (keep-alive consumer) and when it reaches a turn's channel (event adapter).
 */
import { describe, expect, it, mock } from 'bun:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeAgent } from '../claude-agent.ts'
import { ClaudeEventAdapter, type ClaudeAdapterCallbacks } from '../backend/claude/event-adapter.ts'

const suggestionMessage = (suggestion: string) => ({
  type: 'prompt_suggestion',
  suggestion,
  uuid: '00000000-0000-0000-0000-000000000001',
  session_id: 'sdk-session',
}) as unknown as SDKMessage

function createRouter() {
  const agent = Object.create(ClaudeAgent.prototype) as {
    onBackgroundEvent?: (event: unknown) => void
    debug: (message: string) => void
    routeBackgroundMessage: (message: unknown) => void
  }
  const onBackgroundEvent = mock(() => {})
  const debug = mock(() => {})
  agent.onBackgroundEvent = onBackgroundEvent
  agent.debug = debug
  return { agent, onBackgroundEvent, debug }
}

describe('Claude prompt suggestions', () => {
  it('forwards the guess that arrives between turns, cleaned', () => {
    const { agent, onBackgroundEvent, debug } = createRouter()
    agent.routeBackgroundMessage(suggestionMessage('  "run the tests"  '))
    expect(onBackgroundEvent).toHaveBeenCalledWith({ type: 'prompt_suggestion', suggestion: 'run the tests' })
    expect(debug).not.toHaveBeenCalled()
  })

  it('forwards nothing for an empty guess', () => {
    const { agent, onBackgroundEvent } = createRouter()
    agent.routeBackgroundMessage(suggestionMessage('   '))
    expect(onBackgroundEvent).not.toHaveBeenCalled()
  })

  it('maps a guess that reaches a turn\'s channel too', async () => {
    const callbacks: ClaudeAdapterCallbacks = {
      onDebug: undefined,
      mapSDKError: async () => ({ type: 'typed_error', error: { code: 'unknown_error', title: '', message: '', details: [], actions: [], canRetry: false } }),
    }
    const adapter = new ClaudeEventAdapter(callbacks)
    adapter.startTurn()
    expect(await adapter.adapt(suggestionMessage('commit it'))).toEqual([{ type: 'prompt_suggestion', suggestion: 'commit it' }])
  })
})
