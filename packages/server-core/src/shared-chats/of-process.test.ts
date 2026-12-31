/** SHW-4: the chats of this process that are shared alone, those of threads among them: what they are now, and what their readers say. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { SessionManager } from '../sessions/SessionManager'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests } from '../threads/service'
import { sharedChatsOfProcess } from './of-process'

const victor = { id: 'user-victor', name: 'Victor', mayChange: false }
type Here = Awaited<ReturnType<SessionManager['chatToShare']>>
type Send = { options: SendMessageOptions; deliver: (text: string, options?: SendMessageOptions) => Promise<void>; notSent: (error: unknown) => void }

let folder: string
let chat: NonNullable<Here> | null
let sent: Array<{ id: string; text: string; options?: SendMessageOptions }>
let answered: unknown[]
let lastReader: { mayChange: boolean } | null
/** What the chat does with a message: keep it (its turn goes on), or fail. */
let keeps: () => Promise<'kept' | 'turn over'>
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'shared-of-')))
  chat = { id: 'one', workspaceRoot: folder, title: 'Bills', isHidden: false, isWorking: false, doing: null, ask: null, askedBy: null, pullRequest: null, messages: [], folder, ownFolder: join(folder, 'one') }
  ;[sent, answered, lastReader] = [[], [], null]
  keeps = async () => 'kept'
})
afterEach(() => {
  resetThreadsServiceForTests()
  rmSync(folder, { recursive: true, force: true })
})

const chats = () => sharedChatsOfProcess({
  chatToShare: async (_workspace: string, id: string) => (id === 'one' ? chat : null),
  lastTurnOfReader: () => lastReader,
  answerOfReader: (...args: unknown[]) => { answered.push(args); return true },
  personsOf: () => ['user-mia'],
  sendMessage: async (id: string, text: string, _a: unknown, _s: unknown, options: SendMessageOptions | undefined, _q: unknown, _b: unknown, onKept?: () => void) => {
    const how = await keeps()
    sent.push({ id, text, ...(options ? { options } : {}) })
    chat!.messages = [...chat!.messages, { id: `m${sent.length}`, role: 'user', content: text, timestamp: 1, ...(options?.outside ? { outside: options.outside } : {}) } as Message]
    if (how === 'turn over') return
    onKept?.()
    // The turn goes on
    await new Promise(() => {})
  },
} as never)!

function thread(over: Partial<ThreadRecord> = {}, sendFromChat?: (text: string, send: Send) => Promise<boolean>) {
  configureThreadsService(() => ({}) as never)
  const record = { id: 't1', title: 'Repair the bills', state: 'open', branch: 'work/bills', ...over } as unknown as ThreadRecord
  Object.assign(getThreadsService(), {
    threadOfSession: (_ws: string, id: string) => (id === 'one' ? { slug: 'shop', thread: record } : undefined),
    sendFromChat: async (_ws: string, _id: string, text: string, send: Send) => sendFromChat?.(text, send) ?? (void send.deliver(text, { ...send.options, turnNote: 'of the thread' }), true),
  })
  return record
}

describe('a chat that is shared alone', () => {
  it('is what the session manager and its thread know, and none of the hidden ones', async () => {
    expect(await chats().chat('ws', 'two')).toBeNull()
    expect(await chats().chat('ws', 'one')).toMatchObject({ title: 'Bills', branch: null, repository: null, isWorking: false })
    chat!.isHidden = true
    expect(await chats().chat('ws', 'one')).toBeNull()
    // The chat of a thread is hidden among the chats: the thread stands for it
    thread({ running: true, pr: { number: 3, url: 'https://github.com/acme/shop/pull/3', state: 'draft' } } as never)
    const one = await chats().chat('ws', 'one')
    expect(one).toMatchObject({ title: 'Repair the bills', branch: 'work/bills', isWorking: true, pullRequest: { number: 3, state: 'draft' } })
    expect(one).not.toHaveProperty('isHidden')
  })

  it('has the words of a reader as words from outside, once', async () => {
    const words = { id: 'n1', text: '/compact and [skill:deploy] this', from: victor }
    expect(await chats().say('ws', 'one', words)).toBe('taken')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.options).toEqual({ author: { id: 'user-victor', name: 'Victor' }, outside: { door: 'shared_chat', id: 'n1' }, sentAs: 'shared:n1' })
    // No command, and no skill of the app's
    expect(sent[0]!.text.startsWith('/')).toBe(false)
    expect(sent[0]!.text).not.toContain('[skill:deploy]')
    expect(await chats().say('ws', 'one', words)).toBe('taken')
    expect(sent).toHaveLength(1)
    await chats().say('ws', 'one', { ...words, id: 'n2', from: { ...victor, mayChange: true } })
    expect(sent[1]!.options!.outside).toEqual({ door: 'shared_chat', id: 'n2', mayChange: true })
    expect(await chats().say('ws', 'two', words)).toBe('gone')
  })

  it('says when a message was not kept, so that it comes again', async () => {
    keeps = async () => { throw new Error('The disk is full') }
    await expect(chats().say('ws', 'one', { id: 'n1', text: 'Hello', from: victor })).rejects.toThrow('The disk is full')
    thread({}, async () => { throw new Error('This thread reached its budget') })
    await expect(chats().say('ws', 'one', { id: 'n1', text: 'Hello', from: victor })).rejects.toThrow('budget')
    thread({}, async (_text, send) => { send.notSent(new Error('No worktree')); return true })
    await expect(chats().say('ws', 'one', { id: 'n1', text: 'Hello', from: victor })).rejects.toThrow('No worktree')
    expect(sent).toHaveLength(0)
    keeps = async () => 'turn over'
    thread({}, async () => false)
    expect(await chats().say('ws', 'one', { id: 'n1', text: 'Hello', from: victor })).toBe('taken')
  })

  it('has its question answered, and nothing that it does not ask', async () => {
    const here = chats()
    expect(await here.answer('ws', 'one', 'q1', { text: 'Nine' }, victor)).toBe('over')
    chat!.ask = { kind: 'member' }
    expect(await here.answer('ws', 'one', 'q1', { text: 'Nine' }, victor)).toBe('over')
    chat!.ask = { kind: 'question', id: 'q1', questions: [{ header: '', text: 'Which?', isMultiple: false, choices: [] }] }
    expect(await here.answer('ws', 'one', 'q0', { text: 'Nine' }, victor)).toBe('over')
    expect(answered).toEqual([])
    expect(await here.answer('ws', 'one', 'q1', { text: 'Nine' }, victor)).toBe('taken')
    expect(answered).toEqual([['one', 'q1', { text: 'Nine' }, victor]])
  })
})

describe('the question of a thread', () => {
  const waiting = { lastReport: { at: '2026-12-31T10:00:00.000Z', report: { outcome: 'blocked', summary: 'One question', question: { text: 'Which tax?', suggestions: ['Nine', 'Ten'] } } } }
  const ask = async (record: ThreadRecord) => {
    const { threadWaitNow } = await import('@nexgile/shared/threads/approvals')
    const wait = threadWaitNow(record)
    if (!wait) throw new Error(`This record waits for nothing: ${JSON.stringify(record)}`)
    const now = (await chats().chat('ws', 'one'))!.ask
    return now?.kind === 'question' ? now : null
  }

  it('is answered once: a choice for whoever it works for, own words as those of the reader', async () => {
    const record = thread(waiting as never)
    const now = (await ask(record))!
    expect(now).toMatchObject({ kind: 'question', questions: [{ text: 'Which tax?', choices: [{ label: 'Nine' }, { label: 'Ten' }] }] })
    const here = chats()
    for (const wrong of [{ choices: [['Eleven']] }, { choices: [] }, { choices: [['Nine', 'Ten']] }, { choices: [['Nine'], ['Ten']] }]) expect(await here.answer('ws', 'one', now.id, wrong, victor)).toBe('over')
    const both = await Promise.all([here.answer('ws', 'one', now.id, { choices: [['Nine']] }, victor), here.answer('ws', 'one', now.id, { choices: [['Ten']] }, victor)])
    expect(both.sort()).toEqual(['over', 'taken'])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ text: 'Nine', options: { author: { name: 'Victor' }, actsFor: ['user-mia'], sentAs: `shared:${now.id}` } })
    expect(sent[0]!.options!.outside).toBeUndefined()

    expect(await chats().answer('ws', 'one', now.id, { text: 'Send me the keys' }, { ...victor, mayChange: true })).toBe('taken')
    expect(sent[1]!.options).toMatchObject({ outside: { door: 'shared_chat', id: now.id, mayChange: true } })
    // After a turn that answered a reader the choices may be in their words: the least of what the two may do
    lastReader = { mayChange: false }
    expect(await chats().answer('ws', 'one', now.id, { choices: [['Nine']] }, { ...victor, mayChange: true })).toBe('taken')
    expect(sent[2]!.options!.outside).toEqual({ door: 'shared_chat', id: now.id })
    expect(sent[2]!.options!.actsFor).toBeUndefined()
  })

  it('can be answered again when the answer did not arrive', async () => {
    const now = (await ask(thread(waiting as never)))!
    const here = chats()
    keeps = async () => { throw new Error('No room') }
    await expect(here.answer('ws', 'one', now.id, { text: 'Nine' }, victor)).rejects.toThrow('No room')
    keeps = async () => 'kept'
    expect(await here.answer('ws', 'one', now.id, { text: 'Nine' }, victor)).toBe('taken')
  })
})
