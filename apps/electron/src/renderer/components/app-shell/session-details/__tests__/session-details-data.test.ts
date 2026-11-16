import { describe, expect, it } from 'bun:test'
import type { Message } from '../../../../../shared/types'
import { latestPlan } from '../session-details-data'

let next = 0
const tool = (toolName: string, toolInput: Record<string, unknown>, extra: Partial<Message> = {}): Message =>
  ({ id: `m${++next}`, role: 'tool', content: '', timestamp: next, toolName, toolInput, toolStatus: 'completed', toolResult: 'ok', ...extra }) as Message

// The Plan column (and the details panel on a narrow page) shows what Claude Code shows under Plan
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
