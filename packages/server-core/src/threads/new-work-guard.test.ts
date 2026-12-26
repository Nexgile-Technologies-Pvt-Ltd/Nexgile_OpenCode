/**
 * RUN-09 step 6: a host's new-work guard (`@nexgile/shared/utils/new-work-guard`) refuses thread starts.
 * The cloud runner installs one while its volume is full (DISK_FULL); without one, threads start as before.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { readThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { setNewWorkGuard, type NewWorkKind } from '@nexgile/shared/utils/new-work-guard'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadsService } from './service'
import { ThreadStartRefusal } from './coordinator'
import { ThreadWorktrees } from './worktrees'

const DISK_FULL_MESSAGE = 'This cloud workspace is out of disk space. Delete files until less than 90% of it is used.'

class FakeSessions {
  readonly sent: Array<{ sessionId: string; text: string }> = []
  private created = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()

  readonly api = {
    createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `s${++this.created}` }) as never,
    sendMessage: (sessionId: string, text: string) => {
      this.sent.push({ sessionId, text })
      return new Promise<void>(() => {})
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
    getSession: async () => null,
    getSessionSnapshot: (sessionId: string) => ({ id: sessionId, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } }) as never,
    getProjectUsage: async () => null as never,
    updateWorkingDirectory: () => {},
    setSessionProjectId: async () => {},
    setSessionThinkingLevel: () => {},
  }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let service: ThreadsService

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'run09-guard-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  sessions = new FakeSessions()
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    sessions: sessions.api as never,
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, maxAtOnce: 3, defaultIsolation: 'folder' }),
    onChanged: () => {},
    worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
  })
  addTrustedFolder(folder)
})

afterEach(() => {
  // The runner leaves its chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  setNewWorkGuard(null)
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 5))
  }
}

async function coordinatorTools() {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  updateProject(root, project.slug, { threadSettings: { startPolicy: 'start' } })
  service.coordinator.postMessage('ws', project.id, 'Add a health check')
  await until(() => sessions.sent.length > 0)
  return { project, tools: service.coordinator.toolCallbacksFor(sessions.sent[0]!.sessionId)! }
}

describe('new-work guard and thread starts', () => {
  it('refuses a thread start with the guard reason while it refuses, and starts it once lifted', async () => {
    const asked: NewWorkKind[] = []
    let full = true
    setNewWorkGuard(kind => {
      asked.push(kind)
      return full ? Object.assign(new Error(DISK_FULL_MESSAGE), { code: 'DISK_FULL' }) : null
    })
    const { project, tools } = await coordinatorTools()

    const refused = tools.startThread({ title: 'Health check', task: 'Add GET /health' })
    await expect(refused).rejects.toBeInstanceOf(ThreadStartRefusal)
    await expect(tools.startThread({ title: 'Health check', task: 'Add GET /health' })).rejects.toThrow(DISK_FULL_MESSAGE)
    expect(asked).toEqual(['thread', 'thread'])
    expect(readThreadsIndex(root, project.slug).threads).toEqual([])

    full = false
    const started = await tools.startThread({ title: 'Health check', task: 'Add GET /health' })
    expect(started.threadId).toBeTruthy()
    expect(readThreadsIndex(root, project.slug).threads.map(th => th.title)).toEqual(['Health check'])
  })

  it('counts a guard that throws as a refusal', async () => {
    setNewWorkGuard(() => {
      throw new Error('statfs failed')
    })
    const { project, tools } = await coordinatorTools()
    await expect(tools.startThread({ title: 'Health check', task: 'Add GET /health' })).rejects.toThrow('statfs failed')
    expect(readThreadsIndex(root, project.slug).threads).toEqual([])
  })

  it('skips a scheduled run with the reason while it refuses, and starts the next one once lifted', () => {
    let full = true
    setNewWorkGuard(() => (full ? new Error(DISK_FULL_MESSAGE) : null))
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const run = () => service.startScheduledRun('ws', project.id, { taskId: 'audit', name: 'Dependency audit', prompt: 'Check the dependencies', trigger: 'schedule' })
    expect(run()).toEqual({ skipped: DISK_FULL_MESSAGE })
    expect(readThreadsIndex(root, project.slug).threads).toEqual([])
    full = false
    const started = run()
    expect(started && 'threadId' in started ? started.threadId : undefined).toBeTruthy()
    expect(readThreadsIndex(root, project.slug).threads.map(th => th.scheduled?.taskId)).toEqual(['audit'])
  })

  it('starts threads as before without a guard', async () => {
    const { project, tools } = await coordinatorTools()
    expect((await tools.startThread({ title: 'Health check', task: 'Add GET /health' })).threadId).toBeTruthy()
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(1)
  })
})
