import { describe, expect, it } from 'bun:test'
import { endsTurn } from '../pi-agent/tool-calls.ts'
import { TASK_COMPLETED_ACK } from '../../modes/completion/index.ts'

// A Security scan gave its report through attempt_completion, then DeepSeek wrote a summary of it
// after "End your reply now". The accepted completion now ends the Pi turn, as the Coding Agent's
// loop does.
describe('an accepted attempt_completion ends the Pi turn', () => {
  it('ends it for the accepted result, under either tool name', () => {
    expect(endsTurn('mcp__session__attempt_completion', { content: TASK_COMPLETED_ACK, isError: false })).toBe(true)
    expect(endsTurn('attempt_completion', { content: TASK_COMPLETED_ACK, isError: false })).toBe(true)
  })

  it('lets the agent go on after a refused result, a delegated task or another tool', () => {
    // A refused result is the tool's corrective error: the agent must fix the report
    expect(endsTurn('mcp__session__attempt_completion', { content: 'The result names `npm test` as run, but no command ran it.', isError: true })).toBe(false)
    // A sub-agent's completion returns another text and is handled by its parent
    expect(endsTurn('mcp__session__attempt_completion', { content: 'Your result was sent to the task that delegated this one.', isError: false })).toBe(false)
    expect(endsTurn('mcp__session__ask_followup_question', { content: TASK_COMPLETED_ACK, isError: false })).toBe(false)
    expect(endsTurn('mcp__session__not_attempt_completion_x', { content: TASK_COMPLETED_ACK, isError: false })).toBe(false)
  })
})
