/**
 * THR-09 (#150): the person's messages edited or deleted, unanswered messages for Retry, and the
 * project snapshot a `/btw` side question reads.
 */
import { describe, expect, it } from 'bun:test'
import { deleteChatMessage, editChatMessage, parseBtwQuestion, unansweredMessages } from '../chat-edits.ts'
import { buildProjectSnapshot } from '../wake.ts'
import type { ProjectChatEntry } from '../types.ts'

const person = (id: string, at: string, text: string, extra: Partial<Extract<ProjectChatEntry, { kind: 'user_message' }>> = {}): ProjectChatEntry =>
  ({ id, at, kind: 'user_message', text, files: [], ...extra })
const reply = (id: string, at: string): ProjectChatEntry => ({ id, at, kind: 'coordinator_message', text: 'ok' })

describe('/btw (THR-09)', () => {
  it('reads the question after /btw, and a bare /btw as empty', () => {
    expect(parseBtwQuestion('/btw which threads touched login?')).toBe('which threads touched login?')
    expect(parseBtwQuestion('  /BTW  ')).toBe('')
    expect(parseBtwQuestion('/btwx no')).toBeUndefined()
    expect(parseBtwQuestion('by the way /btw')).toBeUndefined()
  })
})

describe('editing and deleting (THR-09)', () => {
  const chat = [person('m1', '2026-11-10T10:00:00.000Z', 'Fix it', { files: ['/a.txt', '/b.txt'], command: { name: 'fix', prompt: 'x' } }), reply('c1', '2026-11-10T10:01:00.000Z')]

  it('keeps the message in its place, marked edited, with the files it keeps', () => {
    const result = editChatMessage(chat, 'm1', { text: ' Fix the signup ', files: ['/b.txt'] }, '2026-11-10T11:00:00.000Z')!
    expect(result.edited).toEqual({ id: 'm1', at: '2026-11-10T10:00:00.000Z', kind: 'user_message', text: 'Fix the signup', files: ['/b.txt'], editedAt: '2026-11-10T11:00:00.000Z' })
    expect(result.entries.map(e => e.id)).toEqual(['m1', 'c1'])
    expect(editChatMessage(chat, 'm1', { text: 'Fix it' }, 'now')).toBeNull()
    expect(() => editChatMessage(chat, 'm1', { text: '', files: [] }, 'now')).toThrow('needs words or a file')
    expect(editChatMessage(chat, 'm1', { text: '', files: ['/a.txt'] }, '2026-11-10T11:00:00.000Z')?.edited.files).toEqual(['/a.txt'])
    expect(() => editChatMessage(chat, 'nope', { text: 'x' }, 'now')).toThrow('no longer in the project chat')
  })

  it('new words take off the coordinator\'s reaction and keep the person\'s; a files-only edit keeps both', () => {
    const reacted = [person('m1', '2026-11-10T10:00:00.000Z', 'Thanks!', {
      files: ['/a.txt', '/b.txt'],
      reactions: [{ emoji: '😊', by: 'agent', at: 1 }, { emoji: '👍', by: 'person', at: 2 }],
    })]
    expect(editChatMessage(reacted, 'm1', { text: 'Fix the cart' }, 'later')!.edited.reactions).toEqual([{ emoji: '👍', by: 'person', at: 2 }])
    expect(editChatMessage(reacted, 'm1', { text: 'Thanks!', files: ['/a.txt'] }, 'later')!.edited.reactions).toHaveLength(2)
    const onlyAgent = [person('m1', '2026-11-10T10:00:00.000Z', 'Thanks!', { reactions: [{ emoji: '😊', by: 'agent', at: 1 }] })]
    expect(editChatMessage(onlyAgent, 'm1', { text: 'Fix the cart' }, 'later')!.edited).not.toHaveProperty('reactions')
  })

  it('a deleted message keeps its place with nothing in it', () => {
    const result = deleteChatMessage(chat, 'm1', '2026-11-10T11:00:00.000Z')!
    expect(result.deleted).toEqual({ id: 'm1', at: '2026-11-10T10:00:00.000Z', kind: 'user_message', text: '', files: [], deletedAt: '2026-11-10T11:00:00.000Z' })
    expect(deleteChatMessage(result.entries, 'm1', 'later')).toBeNull()
  })

  it('unanswered: the messages since the last answer, and an older one edited since', () => {
    const entries = [
      person('m1', '2026-11-10T10:00:00.000Z', 'old', { editedAt: '2026-11-10T10:05:00.000Z' }),
      person('m2', '2026-11-10T10:00:30.000Z', 'old, not edited'),
      reply('c1', '2026-11-10T10:01:00.000Z'),
      person('m3', '2026-11-10T10:02:00.000Z', 'new'),
      person('m4', '2026-11-10T10:03:00.000Z', 'gone', { deletedAt: '2026-11-10T10:04:00.000Z' }),
    ]
    expect(unansweredMessages(entries).map(e => e.id)).toEqual(['m1', 'm3'])
    expect(unansweredMessages([person('m1', '2026-11-10T10:00:00.000Z', 'first')]).map(e => e.id)).toEqual(['m1'])
  })
})

describe('the project snapshot of a side question (THR-09)', () => {
  const input = {
    project: { name: 'Shop', folder: '/code/shop', folderTrusted: true, openPullRequests: true, maxAtOnce: 3 },
    instructions: 'Keep the API stable.',
    memory: '',
    threads: [],
    chat: Array.from({ length: 20 }, (_, i) => person(`m${i}`, `2026-11-10T10:${String(i).padStart(2, '0')}:00.000Z`, `message ${i} ${'x'.repeat(200)}`)),
  }

  it('holds what a wake holds, without events, and shortens the chat to fit', () => {
    const full = buildProjectSnapshot(input)
    expect(full).toContain('<project>')
    expect(full).toContain('Keep the API stable.')
    expect(full).toContain('message 0')
    expect(full).not.toContain('<events>')
    expect(full).not.toContain('<wake>')
    const short = buildProjectSnapshot(input, 2500)
    expect(short.length).toBeLessThanOrEqual(2500)
    expect(short).toContain('message 19')
    expect(short).not.toContain('message 0 ')
  })
})
