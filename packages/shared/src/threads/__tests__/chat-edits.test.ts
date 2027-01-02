/**
 * THR-09 (#150): the person's messages edited or deleted, unanswered messages for Retry, and the
 * project snapshot a `/btw` side question reads.
 */
import { describe, expect, it } from 'bun:test'
import { deleteChatMessage, editChatMessage, lineToRetry, parseBtwQuestion, projectChatReplyRef, unansweredMessages } from '../chat-edits.ts'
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

describe('Retry on a turn that failed (THR-09)', () => {
  const at = '2026-11-10T10:00:00.000Z'
  const message = person('m1', at, 'And the cake.')
  const failed = (id: string, replyTo?: string): ProjectChatEntry => ({ id, at, kind: 'event', event: 'coordinator_failed', detail: 'No answer.', ...(replyTo ? { replyTo } : {}) })
  const about: ProjectChatEntry = { id: 'c2', at, kind: 'coordinator_message', text: 'Coffee is there.', aboutThread: 'thr_1' }

  it('stands on the newest failed turn until something answers it', () => {
    expect(lineToRetry([message])).toBeUndefined()
    expect(lineToRetry([message, failed('f1', 'm1')])).toBe('f1')
    expect(lineToRetry([message, failed('f1', 'm1'), failed('f2')])).toBe('f2')
    expect(lineToRetry([message, failed('f1', 'm1'), reply('c1', at)])).toBeUndefined()
    expect(lineToRetry([failed('f1'), about])).toBeUndefined()
    expect(lineToRetry([message, failed('f1', 'm1'), { id: 'k1', at, kind: 'thread_card', threadId: 'thr_2', title: 'Cake' }])).toBeUndefined()
  })

  it("#2305: a post about a thread's report is no answer to the person whose message failed before it", () => {
    expect(lineToRetry([message, failed('f1', 'm1'), about])).toBe('f1')
    expect(unansweredMessages([message, failed('f1', 'm1'), about]).map(e => e.id)).toEqual(['m1'])
    expect(unansweredMessages([message, reply('c1', at), about])).toEqual([])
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

describe('a reply in the project chat', () => {
  const chat: ProjectChatEntry[] = [
    person('m1', '2026-11-10T10:00:00.000Z', 'Add login'),
    { id: 'c1', at: '2026-11-10T10:01:00.000Z', kind: 'coordinator_message', text: 'Started **Add login**.' },
    { id: 't1', at: '2026-11-10T10:01:00.000Z', kind: 'thread_card', threadId: 'thr_1', replyTo: 'm1' } as ProjectChatEntry,
    person('m2', '2026-11-10T10:02:00.000Z', '', { deletedAt: '2026-11-10T10:03:00.000Z' }),
  ]

  it('names who wrote the original from the chat, never from the request, and quotes it as the chat has it', () => {
    expect(projectChatReplyRef(chat, { messageId: 'c1', role: 'user', text: 'forged words' }))
      .toEqual({ messageId: 'c1', role: 'assistant', text: 'Started **Add login**.' })
    expect(projectChatReplyRef(chat, { messageId: 'm1', role: 'assistant', text: 'x' }))
      .toEqual({ messageId: 'm1', role: 'user', text: 'Add login' })
  })

  it('keeps a selected part', () => {
    expect(projectChatReplyRef(chat, { messageId: 'c1', role: 'assistant', text: 'Add login', partial: true }))
      .toEqual({ messageId: 'c1', role: 'assistant', text: 'Add login', partial: true })
  })

  it('refuses a deleted message, a card, a message not in the chat and a malformed reference', () => {
    expect(projectChatReplyRef(chat, { messageId: 'm2', role: 'user', text: 'x' })).toBeNull()
    expect(projectChatReplyRef(chat, { messageId: 't1', role: 'assistant', text: 'x' })).toBeNull()
    expect(projectChatReplyRef(chat, { messageId: 'gone', role: 'assistant', text: 'x' })).toBeNull()
    expect(projectChatReplyRef(chat, 'c1')).toBeNull()
  })

  it('an edit keeps the reply; a delete takes it away with the words', () => {
    const inReplyTo = { messageId: 'c1', role: 'assistant' as const, text: 'Started **Add login**.' }
    const withReply = [...chat, person('m3', '2026-11-10T10:04:00.000Z', 'Use OAuth', { inReplyTo })]
    const edited = editChatMessage(withReply, 'm3', { text: 'Use OAuth with Google' }, '2026-11-10T10:05:00.000Z')!
    expect(edited.edited.inReplyTo).toEqual(inReplyTo)
    const deleted = deleteChatMessage(withReply, 'm3', '2026-11-10T10:05:00.000Z')!
    expect(deleted.deleted.inReplyTo).toBeUndefined()
    expect(deleted.deleted.text).toBe('')
  })
})
