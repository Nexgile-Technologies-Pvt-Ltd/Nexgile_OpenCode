import { describe, expect, it } from 'bun:test'
import type { ActivityItem, Turn } from '@nexgile/ui'
import type { SessionCheckpoint } from '@nexgile/shared/protocol'
import { findRevertTurn } from '../revert-turn'

const prompt = (id: string, over: Record<string, unknown> = {}) =>
  ({ type: 'user', message: { id, role: 'user', content: id, timestamp: 1, ...over }, timestamp: 1 }) as unknown as Turn
const edit: ActivityItem = { id: 'e', type: 'tool', status: 'completed', timestamp: 1, toolName: 'Edit', toolInput: { file_path: '/p/notes.txt', old_string: 'a', new_string: 'b' } }
const answer = (...activities: ActivityItem[]) =>
  ({ type: 'assistant', turnId: 't', activities, isStreaming: false, isComplete: true, timestamp: 1 }) as unknown as Turn
const list = (...points: Array<Partial<SessionCheckpoint> & { messageId: string }>) =>
  new Map(points.map(p => [p.messageId, { files: [{ path: '/p/notes.txt', displayPath: 'notes.txt' }], isLatest: false, ...p } as unknown as SessionCheckpoint]))

describe('the Undo of the latest turn', () => {
  it('stands under the latest turn and belongs to its prompt', () => {
    const found = findRevertTurn([prompt('one'), answer(edit), prompt('two'), answer(edit)], list({ messageId: 'one' }, { messageId: 'two', isLatest: true }), true)
    expect(found).toMatchObject({ index: 3, checkpoint: { messageId: 'two' }, ready: true })
  })

  it('waits right after a turn: the list is still the one before, whose latest prompt is not this one', () => {
    const found = findRevertTurn([prompt('one'), answer(edit), prompt('two'), answer(edit)], list({ messageId: 'one', isLatest: true }), false)
    expect(found?.ready).toBe(false)
  })

  it('stands under the part that changed files when a message was sent while the turn ran', () => {
    const turns = [prompt('one'), answer(edit), prompt('steered', { steered: true }), answer()]
    expect(findRevertTurn(turns, list({ messageId: 'one', isLatest: true }), true)).toMatchObject({ index: 1, ready: true })
  })

  it('knows the prompt by the id the server gave it', () => {
    expect(findRevertTurn([prompt('mine', { serverId: 'one' }), answer(edit)], list({ messageId: 'one', isLatest: true }), true)?.index).toBe(1)
  })

  it('is not there for a turn that changed no file, was undone, has no answer yet or is not on the page', () => {
    const turns = [prompt('one'), answer(edit)]
    expect(findRevertTurn(turns, list({ messageId: 'one', isLatest: true, files: [] }), true)).toBeUndefined()
    expect(findRevertTurn(turns, list({ messageId: 'one', isLatest: true, revertedAt: 5 }), true)).toBeUndefined()
    expect(findRevertTurn([prompt('one')], list({ messageId: 'one', isLatest: true }), true)).toBeUndefined()
    expect(findRevertTurn([answer(edit)], list({ messageId: 'one', isLatest: true }), true)).toBeUndefined()
    expect(findRevertTurn(turns, new Map(), true)).toBeUndefined()
  })
})
