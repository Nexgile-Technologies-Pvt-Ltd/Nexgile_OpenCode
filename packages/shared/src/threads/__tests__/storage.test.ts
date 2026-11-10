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
  updateThreads,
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

  it('write threads.json in the reference format and drop unknown fields', () => {
    const project = createProject(root, { name: 'Shop' })
    const t = thread()
    updateThreads(root, project.slug, threads => { threads.push({ ...t, extra: 'x' } as ThreadRecord) })
    const raw = JSON.parse(readFileSync(projectThreadsPaths(root, project.slug).threads, 'utf-8'))
    expect(raw.version).toBe(1)
    expect(raw.threads).toEqual([t])
    expect(readThreadsIndex(root, project.slug).threads).toEqual([t])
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
