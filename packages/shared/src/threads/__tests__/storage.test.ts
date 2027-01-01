/**
 * THR-01 (#142): a project's thread records live inside its folder (`projects/{slug}/threads/`,
 * next to config.json), in the Coding Agent's format (`chat.jsonl`, `threads.json`), and are
 * removed with the project.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createProject, deleteProject, getProjectPath, updateProject } from '../../projects/storage.ts'
import {
  ThreadsRecordError,
  appendProjectChatEntry,
  getProjectThreadsPath,
  newThreadsId,
  projectThreadsPaths,
  readProjectChat,
  readThreadsIndex,
  threadsToRead,
  updateThreads,
  updateThreadsIndex,
  writeProjectChat,
} from '../storage.ts'
import type { ThreadRecord } from '../types.ts'

let tempDir: string
let root: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-threads-'))
  root = join(tempDir, 'workspace')
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

function thread(over: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id: newThreadsId('thr'),
    title: 'Add a health endpoint',
    task: 'Add GET /health returning 200',
    createdAt: new Date().toISOString(),
    folder: '/tmp/repo',
    isolation: 'worktree',
    waitsFor: [],
    doneWhen: [],
    labels: [],
    ...over,
  }
}

describe('project thread records', () => {
  it('live in the project folder, next to config.json', () => {
    const project = createProject(root, { name: 'Shop' })
    const dir = getProjectThreadsPath(root, project.slug)
    expect(dir).toBe(join(getProjectPath(root, project.slug), 'threads'))
    expect(projectThreadsPaths(root, project.slug)).toEqual({
      dir,
      threads: join(dir, 'threads.json'),
      chat: join(dir, 'chat.jsonl'),
    })
    // A project that never ran a thread has no records and reads as empty.
    expect(existsSync(dir)).toBe(false)
    expect(readThreadsIndex(root, project.slug)).toEqual({ version: 1, threads: [] })
    expect(readProjectChat(root, project.slug)).toEqual([])
  })

  it('are kept for whoever only reads, until somebody writes them', () => {
    const project = createProject(root, { name: 'Shop' })
    expect(threadsToRead(root, project.slug)).toEqual([])
    updateThreads(root, project.slug, threads => { threads.push(thread({ id: 'thr_a' })) })
    const first = threadsToRead(root, project.slug)
    expect(first.map(th => th.id)).toEqual(['thr_a'])
    expect(threadsToRead(root, project.slug)).toBe(first)
    // as many threads and bytes as before, at once
    updateThreads(root, project.slug, threads => { threads[0]!.title = 'Add a health endpoinT' })
    expect(threadsToRead(root, project.slug)[0]!.title).toBe('Add a health endpoinT')
    expect(first[0]!.title).toBe('Add a health endpoint')
    // another program that writes into the same file
    writeFileSync(projectThreadsPaths(root, project.slug).threads, JSON.stringify({ version: 1, threads: [] }))
    expect(threadsToRead(root, project.slug)).toEqual([])
    writeFileSync(projectThreadsPaths(root, project.slug).threads, 'broken')
    expect(() => threadsToRead(root, project.slug)).toThrow(ThreadsRecordError)
    deleteProject(root, project.slug)
    expect(threadsToRead(root, project.slug)).toEqual([])
  })

  it('belong to whoever reads them to change them: nobody else sees what is not written', () => {
    const project = createProject(root, { name: 'Shop' })
    const written = thread({ id: 'thr_a', waitsFor: ['thr_b'] })
    updateThreadsIndex(root, project.slug, index => { index.threads.push(written) })
    const mine = readThreadsIndex(root, project.slug)
    mine.threads[0]!.title = 'Not written'
    mine.threads[0]!.waitsFor.push('thr_c')
    mine.threads.push(thread({ id: 'thr_d' }))
    expect(readThreadsIndex(root, project.slug).threads).toEqual([written])
    expect(threadsToRead(root, project.slug)).toHaveLength(1)
    // and nothing of a change that fails on its way
    expect(() => updateThreads(root, project.slug, threads => { threads[0]!.title = 'Half'; throw new Error('no') })).toThrow('no')
    expect(() => updateThreads(root, project.slug, threads => { (threads[0] as { isolation: string }).isolation = 'strange' })).toThrow()
    expect(readThreadsIndex(root, project.slug).threads[0]).toEqual(written)
  })

  it('write threads.json in the reference format and drop unknown fields', () => {
    const project = createProject(root, { name: 'Shop' })
    const t = thread()
    updateThreads(root, project.slug, threads => { threads.push({ ...t, extra: 'x' } as ThreadRecord) })
    const raw = JSON.parse(readFileSync(projectThreadsPaths(root, project.slug).threads, 'utf-8'))
    expect(raw.version).toBe(1)
    expect(raw.threads).toEqual([t])
    expect(readThreadsIndex(root, project.slug).threads).toEqual([t])
  })

  it('keep the coordinator and first-open marks when the threads change (THR-03)', () => {
    const project = createProject(root, { name: 'Shop' })
    updateThreadsIndex(root, project.slug, index => {
      index.firstOpenPending = true
      index.coordinatorSessionId = 'session-1'
    })
    updateThreads(root, project.slug, threads => { threads.push(thread()) })
    const index = readThreadsIndex(root, project.slug)
    expect(index.firstOpenPending).toBe(true)
    expect(index.coordinatorSessionId).toBe('session-1')
    expect(index.threads).toHaveLength(1)
    updateThreadsIndex(root, project.slug, next => { next.firstOpenPending = undefined; next.firstOpenedAt = 'now' })
    expect(readThreadsIndex(root, project.slug)).toMatchObject({ firstOpenedAt: 'now', coordinatorSessionId: 'session-1' })
    expect(readThreadsIndex(root, project.slug).firstOpenPending).toBeUndefined()
  })

  it('record the first look and a failed coordinator turn as chat events (THR-03)', () => {
    const project = createProject(root, { name: 'Shop' })
    const at = new Date().toISOString()
    appendProjectChatEntry(root, project.slug, { id: 'msg_1', at, kind: 'event', event: 'first_look', folder: '/work/shop' })
    appendProjectChatEntry(root, project.slug, { id: 'msg_2', at, kind: 'event', event: 'coordinator_failed', detail: 'the turn failed' })
    expect(readProjectChat(root, project.slug).map(e => (e.kind === 'event' ? e.event : e.kind))).toEqual(['first_look', 'coordinator_failed'])
  })

  it('refuse a threads.json that is not JSON or newer, and never overwrite it', () => {
    const project = createProject(root, { name: 'Shop' })
    const file = projectThreadsPaths(root, project.slug).threads
    updateThreads(root, project.slug, () => [])
    writeFileSync(file, JSON.stringify({ version: 2, threads: [] }))
    expect(() => readThreadsIndex(root, project.slug)).toThrow(ThreadsRecordError)
    expect(() => updateThreads(root, project.slug, threads => { threads.push(thread()) })).toThrow(/newer_version/)
    expect(JSON.parse(readFileSync(file, 'utf-8')).version).toBe(2)
    writeFileSync(file, '{"version":1,')
    expect(() => readThreadsIndex(root, project.slug)).toThrow(/not_json/)
  })

  it('append the chat one entry per line and skip a torn last line', () => {
    const project = createProject(root, { name: 'Shop' })
    const at = new Date().toISOString()
    appendProjectChatEntry(root, project.slug, { id: 'msg_1', at, kind: 'user_message', text: 'Add a health endpoint', files: [] })
    appendProjectChatEntry(root, project.slug, { id: 'msg_2', at, kind: 'thread_card', threadId: 'thr_1', replyTo: 'msg_1', title: 'Health endpoint' })
    const file = projectThreadsPaths(root, project.slug).chat
    appendFileSync(file, '{"id":"msg_3","at":"x","kind":"coordinator_mes')
    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => e.id)).toEqual(['msg_1', 'msg_2'])
    expect(readFileSync(file, 'utf-8').split('\n')[0]).toBe(JSON.stringify(chat[0]))
    // An edit rewrites the file whole.
    writeProjectChat(root, project.slug, [{ ...chat[0]!, text: 'Add /health', editedAt: at } as typeof chat[0]])
    expect(readProjectChat(root, project.slug)).toHaveLength(1)
  })

  it('refuse an entry that is not valid', () => {
    const project = createProject(root, { name: 'Shop' })
    expect(() => appendProjectChatEntry(root, project.slug, { id: 'msg_1', at: 'now', kind: 'nope' } as never)).toThrow()
    expect(existsSync(projectThreadsPaths(root, project.slug).chat)).toBe(false)
  })

  it('are kept when the project is archived and removed with the project', () => {
    const project = createProject(root, { name: 'Shop' })
    updateThreads(root, project.slug, threads => { threads.push(thread()) })
    appendProjectChatEntry(root, project.slug, { id: 'msg_1', at: new Date().toISOString(), kind: 'user_message', text: 'hi', files: [] })
    updateProject(root, project.slug, { archivedAt: Date.now() })
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(1)
    deleteProject(root, project.slug)
    expect(existsSync(getProjectThreadsPath(root, project.slug))).toBe(false)
    expect(existsSync(getProjectPath(root, project.slug))).toBe(false)
  })
})
