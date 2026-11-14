import { describe, expect, it } from 'bun:test'
import type { Message } from '../../../../../shared/types'
import { latestPlan, sessionOutputFiles } from '../session-details-data'

let next = 0
const tool = (toolName: string, toolInput: Record<string, unknown>, extra: Partial<Message> = {}): Message =>
  ({ id: `m${++next}`, role: 'tool', content: '', timestamp: next, toolName, toolInput, toolStatus: 'completed', toolResult: 'ok', ...extra }) as Message

// The panel beside the chat lists what Claude Code shows under Outputs and Plan
describe('sessionOutputFiles', () => {
  it('lists each file the chat created or changed once, in the order first touched', () => {
    const files = sessionOutputFiles([
      tool('Read', { file_path: '/p/README.md' }),
      tool('Write', { file_path: '/p/src/math.js', content: 'x' }),
      tool('Edit', { file_path: '/p/test/math.test.js', old_string: 'a', new_string: 'b' }),
      tool('Edit', { file_path: '/p/src/math.js', old_string: 'a', new_string: 'b' }),
      tool('write', { file_path: 'notes.md', content: 'x' }),
    ], '/p')
    expect(files.map(f => f.name)).toEqual(['math.js', 'math.test.js', 'notes.md'])
    expect(files[0]!.written).toBe(true)
    expect(files[2]!.path).toBe('/p/notes.md')
  })

  it('leaves out failed edits and edits still running', () => {
    expect(sessionOutputFiles([
      tool('Edit', { file_path: '/p/a.js' }, { isError: true }),
      tool('Edit', { file_path: '/p/b.js' }, { toolStatus: 'executing', toolResult: undefined } as never),
    ])).toEqual([])
  })
})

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
