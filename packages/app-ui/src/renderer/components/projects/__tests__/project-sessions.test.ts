/** The workstream page's Sessions list while Threads are off: only chats a person reads, newest first. */

import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SessionMeta } from '@/atoms/sessions'
import { isListedChat } from '@/utils/session'
import { projectPageSessions } from '../project-sessions'

setupI18n()

const meta = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, workspaceId: 'ws', name: id, projectId: 'p1', lastMessageAt: 1, ...over }) as SessionMeta

describe('projectPageSessions', () => {
  it("leaves out the coordinator's chat, archived chats, an agent's own chats and other workstreams'", () => {
    const metas = [
      meta('old'), meta('coordinator', { hidden: true }), meta('archived', { isArchived: true }),
      meta('helper', { parentSessionId: 'old' }), meta('elsewhere', { projectId: 'p2' }), meta('new', { lastMessageAt: 5 }),
    ]
    expect(projectPageSessions(metas, 'p1').map(s => s.id)).toEqual(['new', 'old'])
  })

  it('leaves out the chat in which the plan of a task is still written, until the task is created (dev172, #1120)', () => {
    const plan = (taskDraft: boolean) => projectPageSessions([meta('task'), meta('plan', { taskDraft, lastMessageAt: 5 })], 'p1').map(s => s.id)
    expect(plan(true)).toEqual(['task'])
    expect(plan(false)).toEqual(['plan', 'task'])
    // every other list of chats asks the same (`isListedChat`)
    expect([{}, { hidden: true }, { taskDraft: true }].map(isListedChat)).toEqual([true, false, false])
  })

  it('names a chat without a name by its first words, never by its id', () => {
    const [named] = projectPageSessions([meta('261224-quiet-pine', { name: undefined, preview: 'Add a freeze window' })], 'p1')
    expect(named!.name).toBe('Add a freeze window')
  })
})
