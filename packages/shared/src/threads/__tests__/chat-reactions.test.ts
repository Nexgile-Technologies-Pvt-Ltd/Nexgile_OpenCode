/**
 * Emoji reactions in the project chat: on the line of the message they are on, the person's toggled
 * and the coordinator's one set, kept through an edit and gone with a delete, and shown to the
 * coordinator beside the message in its wake.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatReactionsNote, isReactableEntry, setCoordinatorChatReaction, toggleChatReaction } from '../chat-reactions.ts'
import { deleteChatMessage, editChatMessage } from '../chat-edits.ts'
import { projectChatEntrySchema, type ProjectChatEntry } from '../types.ts'
import { buildCoordinatorWake, type CoordinatorWakeInput } from '../wake.ts'
import { readProjectChat, writeProjectChat } from '../storage.ts'
import { projectThreadsPaths } from '../storage.ts'

const person = (id: string, text: string, at = '2026-11-10T10:00:00.000Z'): Extract<ProjectChatEntry, { kind: 'user_message' }> =>
  ({ id, at, kind: 'user_message', text, files: [] })

function input(over: Partial<CoordinatorWakeInput> = {}): CoordinatorWakeInput {
  return {
    project: { name: 'Shop', goal: 'Sell things', folder: '/work/shop', folderIsGit: true, folderTrusted: true, openPullRequests: true, maxAtOnce: 3 },
    instructions: 'Use bun.',
    memory: '',
    threads: [],
    chat: [],
    events: [{ kind: 'person', entry: person('msg_1', 'What does this project do?') }],
    ...over,
  }
}

const reply: ProjectChatEntry = { id: 'msg_r', at: '2026-11-10T10:00:05.000Z', kind: 'coordinator_message', text: 'Started a thread for it.', replyTo: 'msg_1' }

describe('project chat reactions', () => {
  it('toggles the person\'s emoji on their message and the coordinator\'s', () => {
    const chat: ProjectChatEntry[] = [person('msg_1', 'Fix the cart'), reply]
    const onReply = toggleChatReaction(chat, 'msg_r', '👍', 10)!
    expect(onReply.entry).toMatchObject({ id: 'msg_r', reactions: [{ emoji: '👍', by: 'person', at: 10 }] })
    const onMine = toggleChatReaction(onReply.entries, 'msg_1', '🙏', 11)!
    expect((onMine.entries[0] as { reactions?: unknown }).reactions).toEqual([{ emoji: '🙏', by: 'person', at: 11 }])
    const back = toggleChatReaction(onMine.entries, 'msg_r', '👍', 12)!
    expect('reactions' in back.entry).toBe(false)
  })

  it('takes no reaction on a deleted message, a card, an unknown id or a non-emoji', () => {
    const chat: ProjectChatEntry[] = [
      { ...person('msg_d', ''), deletedAt: '2026-11-10T10:01:00.000Z' },
      { id: 'card', at: '2026-11-10T10:00:00.000Z', kind: 'thread_card', threadId: 'thr_1', title: 'Cart' },
      reply,
    ]
    expect(isReactableEntry(chat[0]!)).toBe(false)
    expect(toggleChatReaction(chat, 'msg_d', '👍', 1)).toBeNull()
    expect(toggleChatReaction(chat, 'card', '👍', 1)).toBeNull()
    expect(toggleChatReaction(chat, 'missing', '👍', 1)).toBeNull()
    expect(toggleChatReaction(chat, 'msg_r', 'great', 1)).toBeNull()
  })

  it('sets the coordinator\'s one reaction on the person\'s message only', () => {
    const chat: ProjectChatEntry[] = [person('msg_1', 'Fix the cart'), reply]
    const first = setCoordinatorChatReaction(chat, 'msg_1', '👀', 1)!
    const second = setCoordinatorChatReaction(first.entries, 'msg_1', '👍', 2)!
    expect((second.entry as { reactions?: unknown }).reactions).toEqual([{ emoji: '👍', by: 'agent', at: 2 }])
    expect(setCoordinatorChatReaction(chat, 'msg_r', '👍', 1)).toBeNull()
  })

  it('keeps reactions through an edit, and drops them with a delete', () => {
    const chat = toggleChatReaction([person('msg_1', 'Fix the cart')], 'msg_1', '🎉', 1)!.entries
    const edited = editChatMessage(chat, 'msg_1', { text: 'Fix the cart total' }, '2026-11-10T11:00:00.000Z')!
    expect(edited.edited.reactions).toEqual([{ emoji: '🎉', by: 'person', at: 1 }])
    const deleted = deleteChatMessage(chat, 'msg_1', '2026-11-10T11:00:00.000Z')!
    expect(deleted.deleted.reactions).toBeUndefined()
  })

  it('reads and writes them in chat.jsonl, and a malformed list never drops the line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-reactions-'))
    try {
      const chat = toggleChatReaction([person('msg_1', 'Fix the cart'), reply], 'msg_r', '❤️', 5)!.entries
      writeProjectChat(dir, 'shop', chat)
      expect(readProjectChat(dir, 'shop')).toEqual(chat)
      const bad = { ...reply, id: 'msg_bad', reactions: [{ emoji: '👍', by: 'robot', at: 1 }] }
      expect(projectChatEntrySchema.parse(bad)).toEqual(reply.kind === 'coordinator_message' ? { ...reply, id: 'msg_bad', reactions: undefined } as never : bad as never)
      const paths = projectThreadsPaths(dir, 'shop')
      mkdirSync(paths.dir, { recursive: true })
      writeFileSync(paths.chat, `${JSON.stringify(bad)}\n`)
      expect(readProjectChat(dir, 'shop').map(e => e.id)).toEqual(['msg_bad'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('shows reactions to the coordinator beside the message, as data', () => {
    expect(chatReactionsNote(undefined)).toBe('')
    expect(chatReactionsNote([{ emoji: '👍', by: 'person', at: 1 }, { emoji: '👀', by: 'agent', at: 2 }])).toBe(' [reactions: the person 👍; you 👀]')
    const chat: ProjectChatEntry[] = [
      { ...person('msg_0', 'Earlier question'), reactions: [{ emoji: '👀', by: 'agent', at: 1 }] },
      { ...reply, id: 'msg_a', replyTo: 'msg_0', text: 'Earlier answer', reactions: [{ emoji: '🎉', by: 'person', at: 2 }] },
      person('msg_1', 'What does this project do?'),
    ]
    const wake = buildCoordinatorWake(input({ chat }))
    expect(wake).toContain('you: Earlier answer [reactions: the person 🎉]')
    expect(wake).toContain('Earlier question [reactions: you 👀]')
  })
})
