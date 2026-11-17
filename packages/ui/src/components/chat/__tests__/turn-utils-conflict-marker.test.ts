import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn, type AssistantTurn } from '../turn-utils'

const command = 'git grep -n -I -e "^<<<<<<< " -e "^>>>>>>> " -e "^=======$"'
const empty = '(no output)\n\nCommand exited with code 1'
function activity(overrides: Partial<Message> = {}) {
  const messages: Message[] = [
    { id: 'user', role: 'user', content: 'Assess conflicts', timestamp: 1 },
    { id: 'probe', role: 'tool', toolName: 'Bash', toolUseId: 'probe', timestamp: 2,
      content: 'Running Bash...', toolInput: { command }, toolResult: empty,
      toolStatus: 'completed', isError: true, ...overrides },
  ]
  const original = JSON.stringify(messages)
  const turn = groupMessagesByTurn(messages, { isSessionProcessing: false }).find((t): t is AssistantTurn => t.type === 'assistant')!
  expect(JSON.stringify(messages)).toBe(original)
  return turn.activities.find(a => a.id === 'probe')!
}

describe('stored conflict-marker results', () => {
  it('renders ordinary empty searches as completed while preserving their recorded exit code', () => {
    for (const search of ['git grep -n -e "first_number" -e "FiniteFloat" --all -- src', 'rg -n absent src']) {
      const result = activity({ toolInput: { command: search } })
      expect(result.status).toBe('completed')
      expect(result.error).toBeUndefined()
      expect(result.content).toBe(empty)
    }
  })
  it('renders the no-match probe as completed without rewriting history', () => {
    const result = activity()
    expect(result.status).toBe('completed')
    expect(result.error).toBeUndefined()
    expect(result.content).toBe(empty)
  })
  it('retains real errors and failures from unrelated commands', () => {
    for (const overrides of [
      { toolResult: 'fatal: not a git repository\n\nCommand exited with code 128' },
      { toolResult: 'warning: incomplete\n\nCommand exited with code 1' },
      { toolResult: '(no output)\n\nCommand exited with code 2' },
      { toolInput: { command: 'python -m unittest' } },
      { toolInput: { command: `${command} && python -m unittest` } },
      { toolInput: { command: `${command} 2>/dev/null` } },
      { toolName: 'OtherTool' },
    ]) {
      expect(activity(overrides).status).toBe('error')
      expect(activity(overrides).error).toBeTruthy()
    }
  })
  it('keeps a running probe running until there is a result', () => {
    expect(activity({ isError: false, toolResult: undefined, toolStatus: 'executing' }).status).toBe('running')
  })
})
