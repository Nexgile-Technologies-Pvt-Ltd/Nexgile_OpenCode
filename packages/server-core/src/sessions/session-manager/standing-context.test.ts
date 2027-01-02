import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { setThreadReviewRequest } from '@nexgile/shared/agent'
import { saveTaskSpec } from '@nexgile/shared/tasks'
import { buildThreadFirstMessage } from '@nexgile/shared/threads'
import type { ManagedSession } from './managed-session'
import { forgetWhatWasTold, standingContextOf } from './standing-context'

const ID = '270102-long-thread'
const ROOM = 50_000
let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'standing-context-')) })
afterEach(() => {
  setThreadReviewRequest(ID, undefined)
  rmSync(root, { recursive: true, force: true })
})

const said = (content: string, more: Partial<Message> = {}): Message => ({ id: content.slice(0, 20), role: 'user', content, timestamp: 1, ...more })
const session = (messages: Message[], more: Partial<ManagedSession> = {}) => ({ id: ID, workspace: { rootPath: root }, messages, ...more }) as unknown as ManagedSession
const LINES = ['The list shows the newest first.', 'A test covers it.']
const brief = (task = 'Sort the list.', lines = LINES) => buildThreadFirstMessage({ projectName: 'Shop', title: 'List', task, folder: '/repo', doneWhen: lines })
const thread = (lines: readonly string[] = LINES) => setThreadReviewRequest(ID, { task: 'Sort the list.', doneWhen: () => lines })

describe('what a session is told again when its chat was shortened', () => {
  it("a thread has its first message word for word, with its task and the rules for its report", () => {
    thread()
    const text = standingContextOf(session([said(brief(), { hidden: true }), said('Any news?')]), ROOM)!
    expect(text).toContain(brief())
    expect(text).not.toContain('Any news?')
    expect(text).not.toContain('no longer true')
  })

  it.each([
    ['changed', ['The list shows the oldest first.'], 'They are now:\n- The list shows the oldest first.'],
    ['one more', [...LINES, 'The page is fast.'], '- The page is fast.'],
    ['one less', LINES.slice(0, 1), `They are now:\n- ${LINES[0]}`],
    ['none left', [], 'no line checks your work now'],
  ])('a thread whose "Done when" lines were changed since is told how they are: %s', (_, lines, words) => {
    thread(lines)
    const text = standingContextOf(session([said(brief(), { hidden: true })]), ROOM)!
    expect(text).toContain('The "Done when" lines in it are no longer true')
    expect(text).toContain(words)
  })

  it('lines that a thread got only later are told too', () => {
    thread(['A test covers it.'])
    expect(standingContextOf(session([said(brief('Sort it.', []), { hidden: true })]), ROOM)).toContain('They are now:\n- A test covers it.')
  })

  it('a first message that is longer than its room is named as a file, which is there', () => {
    thread()
    const long = brief(`Sort the list. ${'A criterion of it. '.repeat(4_000)}`)
    const text = standingContextOf(session([said(long, { hidden: true })]), 20_000)!
    expect(text.length).toBeLessThan(1_000)
    const file = /in the file (\S+)\. Read that file now/.exec(text)![1]!
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe(long)
  })

  it('a chat of a person is told nothing of its first message: the summary keeps what they said', () => {
    expect(standingContextOf(session([said('Sort the list.')]), ROOM)).toBeNull()
    // … nor a thread whose chat begins with a person's words
    thread()
    expect(standingContextOf(session([said('Sort the list.')]), ROOM)).toBeNull()
  })

  it('a coordinator has what it was woken with last, and nothing of the times before', () => {
    const woken = session([said('WAKE-ONE'), said('WAKE-TWO')], { modeSlug: 'coordinator' })
    expect(standingContextOf(woken, ROOM)).toContain('WAKE-TWO')
    expect(standingContextOf(woken, ROOM)).not.toContain('WAKE-ONE')
    expect(standingContextOf(session([said('w'.repeat(40_000))], { modeSlug: 'coordinator' }), ROOM)).toBeNull()
  })

  it("the chat of a task has the task's spec", () => {
    saveTaskSpec(root, { id: 'sort', title: 'Sort', goal: 'THE-GOAL', runner: 'conduct', nodes: [{ id: 'main', title: 'Sort', prompt: 'Sort', kind: 'session' }] })
    expect(standingContextOf(session([said('do it')], { taskSlug: 'sort' }), ROOM)).toContain('THE-GOAL')
    expect(standingContextOf(session([said('do it')], { taskSlug: 'sort' }), 100)).toBeNull()
    expect(standingContextOf(session([said('do it')], { taskSlug: 'gone' }), ROOM)).toBeNull()
  })

  it('words that came from outside stay words from outside, each sender once', () => {
    const outside = { door: 'chat', from: 'Lena' } as unknown as Message['outside']
    const author = { id: 'u1', name: 'Lena' }
    const text = standingContextOf(session([said('Use blue.', { outside, author }), said('And quickly.', { outside, author }), said('Fine.')]), ROOM)!
    expect(text.split('This message came from outside the app').length - 1).toBe(1)
    expect(text).toContain('Lena')
    expect(text).toContain('only a person in the app can')
    expect(standingContextOf(session([said('Fine.')]), ROOM)).toBeNull()
  })

  it('has the sign-ins of its commands, though they were told before', () => {
    const turnClouds = [{ name: 'Shop account', provider: 'aws' }] as never
    const managed = session([said('Look at the logs')], { turnClouds, toldClouds: 'told' } as never)
    const text = standingContextOf(managed, ROOM)
    expect(text).toContain('Shop account')
    expect(managed.toldClouds).toBe('told')
  })

  it('never has more than its room', () => {
    thread()
    const managed = session([said(brief(), { hidden: true })], { specsNote: 's'.repeat(3_000) })
    for (const room of [500, 2_000, 8_000, 20_000]) expect((standingContextOf(managed, room) ?? '').length).toBeLessThanOrEqual(room)
  })

  it('the next message tells all of it again', () => {
    const managed = session([], { specsNote: 'a', isWikiTold: true, toldClouds: 'b', toldSecrets: 'c', taskContextFingerprint: 'd' })
    forgetWhatWasTold(managed)
    expect([managed.specsNote, managed.isWikiTold, managed.toldClouds, managed.toldSecrets, managed.taskContextFingerprint]).toEqual([undefined, undefined, undefined, undefined, undefined])
  })
})
