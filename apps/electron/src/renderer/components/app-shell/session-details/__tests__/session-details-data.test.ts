import { describe, expect, it } from 'bun:test'
import type { Message } from '../../../../../shared/types'
import { latestPlan, opensForNewPlan } from '../session-details-data'

let next = 0
const tool = (toolName: string, toolInput: Record<string, unknown>, extra: Partial<Message> = {}): Message =>
  ({ id: `m${++next}`, role: 'tool', content: '', timestamp: next, toolName, toolInput, toolStatus: 'completed', toolResult: 'ok', ...extra }) as Message

// The session details panel shows what Claude Code shows under Plan
describe('latestPlan', () => {
  it("reads the agent's latest to-do list", () => {
    const plan = latestPlan([
      tool('TodoWrite', { todos: [{ content: 'old', status: 'pending' }] }),
      tool('TodoWrite', { todos: [
        { content: 'Add README', status: 'completed' },
        { content: 'Add JSDoc', status: 'in_progress', activeForm: 'Adding JSDoc' },
        { content: 'Run tests', status: 'pending' },
      ] }),
    ])
    expect(plan.map(item => item.status)).toEqual(['completed', 'in_progress', 'pending'])
    expect(plan[1]!.activeForm).toBe('Adding JSDoc')
    expect(latestPlan([tool('Read', { file_path: '/a' })])).toEqual([])
  })
})

// A closed panel opens again for a new to-do list from the agent, as the Plan column did
describe('opensForNewPlan', () => {
  const seen = (sessionId: string, signature: string) => ({ sessionId, signature })

  it('opens for a new list in the same chat', () => {
    expect(opensForNewPlan(seen('a', ''), seen('a', 'Read\nFix'))).toBe(true)
    expect(opensForNewPlan(seen('a', 'Read\nFix'), seen('a', 'Plan B'))).toBe(true)
  })

  it('does not open for the same list, an emptied one, the first one seen or another chat', () => {
    expect(opensForNewPlan(seen('a', 'Read\nFix'), seen('a', 'Read\nFix'))).toBe(false)
    expect(opensForNewPlan(seen('a', 'Read\nFix'), seen('a', ''))).toBe(false)
    expect(opensForNewPlan(null, seen('a', 'Read\nFix'))).toBe(false)
    expect(opensForNewPlan(seen('a', ''), seen('b', 'Read\nFix'))).toBe(false)
  })
})
