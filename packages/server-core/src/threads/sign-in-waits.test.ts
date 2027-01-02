/**
 * CTL-7: a thread whose person has to sign in to a source with their own account first. It says what it waits for, and goes on as every
 * thread that is woken: it works again on its card, a paused project keeps the words, and one that somebody resolved does nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, type LoadedProject } from '@nexgile/shared/projects'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { newThreadsId, readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadState } from '@nexgile/shared/threads/state'
import { ownSignInWords } from '@nexgile/shared/sources/own-sign-ins'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { labelSystemNotice } from '../sessions/session-manager/turn-helpers'
import { GO_ON_MESSAGE } from './runner'
import { ThreadsService } from './service'

const WAITS = 'Waits for Mia Member to sign in to Tickets with their own account.'
const THERE = labelSystemNotice(ownSignInWords.there('Tickets'))
const settle = () => Bun.sleep(30)

describe('a thread that waits for a sign-in at a source', () => {
  let dir: string
  let root: string
  let project: LoadedProject['config']
  let service: ThreadsService
  let sent: Array<{ message: string; options?: SendMessageOptions }>
  let end: (event: Partial<SessionCompletionEvent>) => Promise<void>
  /** What `sendMessage` throws, and nothing of the chat runs then. */
  let fails: string | undefined

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sign-in-waits-'))
    root = join(dir, 'workspace')
    mkdirSync(join(dir, 'shop'))
    addTrustedFolder(join(dir, 'shop'))
    sent = []
    fails = undefined
    const complete = new Set<(event: SessionCompletionEvent) => void>()
    let done = () => {}
    end = async (event) => {
      for (const listener of [...complete]) listener({ sessionId: 's1', workspaceId: 'ws', reason: 'complete', ...event })
      done()
      await settle()
    }
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      onChanged: () => {},
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      sessions: {
        createSession: async () => ({ id: 's1' }),
        getSessionSnapshot: () => ({ isProcessing: false }),
        sendMessage: (_id: string, message: string, _a: unknown, _b: unknown, options?: SendMessageOptions) => { if (fails) return Promise.reject(new Error(fails)); sent.push({ message, ...(options ? { options } : {}) }); return new Promise<void>((resolve) => { done = resolve }) },
        onSessionComplete: (listener: (event: SessionCompletionEvent) => void) => { complete.add(listener); return () => complete.delete(listener) },
        onSessionActivity: () => () => {},
        cancelProcessing: async () => {},
        isWaitingForPerson: () => false,
        renameSession: async () => {},
      } as never,
    } as never)
    project = createProject(root, { name: 'Shop', workingDirectory: join(dir, 'shop') })
    updateThreads(root, project.slug, (threads) => { threads.push({ id: newThreadsId('thr'), title: 'Count the tickets', task: 'Count my open tickets', createdAt: new Date().toISOString(), folder: join(dir, 'shop'), isolation: 'folder', waitsFor: [], doneWhen: [], labels: [] }) })
    await service.runner.schedule('ws', project.id)
    await settle()
    expect(sent).toHaveLength(1)
  })
  afterEach(() => {
    forgetThreadSessions()
    removeTrustedFolder(join(dir, 'shop'))
    rmSync(dir, { recursive: true, force: true })
  })
  const thread = () => readThreadsIndex(root, project.slug).threads[0]!

  it('is Blocked with what it waits for, also when it ended without a word, and is not asked to go on', async () => {
    await end({ finalText: '', waitsFor: WAITS })
    expect(thread().lastReport?.report).toMatchObject({ outcome: 'blocked', summary: WAITS, waitsOn: WAITS })
    expect(threadState(thread())).toBe('blocked')
    expect(sent.some(({ message }) => message === GO_ON_MESSAGE)).toBe(false)
  })

  it('works again when they signed in, for the person whom it waited for', async () => {
    await end({ finalText: 'Your tickets wait for your sign-in.', waitsFor: WAITS })
    expect(service.takeNotice('ws', 's1', THERE, { hidden: true, actsFor: ['mia'] })).toBe(true)
    await settle()
    expect(threadState(thread())).toBe('working')
    expect(sent.at(-1)).toEqual({ message: THERE, options: { hidden: true, actsFor: ['mia'] } })
    await end({ finalText: 'You have 3 open tickets.' })
    expect(thread().lastReport?.report).toMatchObject({ summary: 'You have 3 open tickets.' })
    expect(thread().lastReport?.report.waitsOn).toBeUndefined()
  })

  it('works on where its turn ended only to get the tools of a source whose person is signed in: nobody hears that it is blocked', async () => {
    const states: string[] = []
    // what `turn-lifecycle.ts` says of a turn that is followed by one that begins by itself
    await end({ finalText: 'The desk is there in a moment.', backgroundWorkRunning: 1 })
    states.push(threadState(thread()))
    expect(service.takeNotice('ws', 's1', THERE, { hidden: true })).toBe(true)
    await settle()
    states.push(threadState(thread()))
    expect([states, thread().lastReport, sent.at(-1)]).toEqual([['working', 'working'], undefined, { message: THERE, options: { hidden: true } }])
    await end({ finalText: 'You have 3 open tickets.' })
    expect(thread().lastReport?.report).toMatchObject({ summary: 'You have 3 open tickets.' })
  })

  it('is tried again, as every turn that fails, when the one after the sign-in cannot begin', async () => {
    await end({ finalText: 'The desk is there in a moment.', backgroundWorkRunning: 1 })
    fails = 'The chat could not be read.'
    service.takeNotice('ws', 's1', THERE, { hidden: true })
    await settle()
    expect(thread().retry).toMatchObject({ kind: 'failed', attempt: 1, detail: 'The chat could not be read.' })
  })

  it('in a paused project the words wait for Resume, and go out as the app\'s, not as something a person wrote', async () => {
    await end({ finalText: 'Your tickets wait for your sign-in.', waitsFor: WAITS })
    await service.pauseProject('ws', project.id)
    expect(service.takeNotice('ws', 's1', THERE, { hidden: true })).toBe(true)
    await settle()
    expect(sent).toHaveLength(1)
    await service.resumeProject('ws', project.id)
    await settle()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual({ message: THERE, options: { sender: 'app' } })
  })

  it('takes one of the places of its project, behind what somebody asked for meanwhile', async () => {
    await end({ finalText: 'Your tickets wait for your sign-in.', waitsFor: WAITS })
    const change = (id: string, more: object) => updateThreads(root, project.slug, (threads) => { Object.assign(threads.find(one => one.id === id)!, more) })
    const other = (id: string, more: object) => updateThreads(root, project.slug, (threads) => {
      const { sessionId: _, lastReport: __, ...like } = threads[0]!
      threads.push({ ...like, id, title: id, running: false, ...more })
    })
    const isFree = (id = service.placesOf('ws', 's1')!.id) => service.placesOf('ws', 's1')!.look()(id)
    expect([service.placesOf('ws', 's1')!.of, isFree(), service.placesOf('ws', 'another chat')]).toEqual([`ws/${project.slug}`, true, null])
    other('one', { running: true, sessionId: 's2' })
    other('two', { running: true, sessionId: 's3' })
    expect(isFree()).toBe(true)
    other('three', { running: true, sessionId: 's4' })
    expect(isFree()).toBe(false)
    // one that works has its place: its own next turn waits for none
    expect(['one', 'two', 'three'].map(isFree)).toEqual([true, true, true])
    change('three', { running: false, resolvedAt: new Date().toISOString() })
    expect(isFree()).toBe(true)
    // the third place is for what is Queued
    other('new', {})
    expect(isFree()).toBe(false)
    // and not for what cannot begin now
    change('new', { waitsFor: ['one'] })
    expect(isFree()).toBe(true)
  })

  it('one that somebody resolved stays as it is, and a chat of no project is not taken', async () => {
    await end({ finalText: 'Your tickets wait for your sign-in.', waitsFor: WAITS })
    updateThreads(root, project.slug, (threads) => { threads[0]!.resolvedAt = new Date().toISOString() })
    expect(service.takeNotice('ws', 's1', THERE, { hidden: true })).toBe(true)
    await settle()
    expect(sent).toHaveLength(1)
    expect(service.takeNotice('ws', 'another chat', THERE, { hidden: true })).toBe(false)
  })
})
