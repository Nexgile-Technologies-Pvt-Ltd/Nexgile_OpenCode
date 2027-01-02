import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import { listSessionsAsync } from '@nexgile/shared/sessions'
import { createProject, loadProject, updateProject } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import { SessionManager } from './SessionManager'
import type { ManagedSession } from './session-manager/managed-session'
import { recoverProjectConnections } from '../handlers/rpc/connection-recovery'

describe('automatic recovery from a removed connection', () => {
  const configPath = join(CONFIG_DIR, 'config.json')
  let previous: string | undefined
  let root: string
  let manager: SessionManager
  const events: unknown[] = []
  const profile = (slug: string) => ({ slug, name: slug, providerType: 'anthropic', authType: 'api_key', models: [`${slug}-model`], defaultModel: `${slug}-model`, createdAt: 1 })
  const config = (removed = false) => writeFileSync(configPath, JSON.stringify({
    workspaces: [{ id: 'recovery-ws', name: 'Recovery', rootPath: root, createdAt: 1 }],
    defaultLlmConnection: 'replacement', llmConnections: [profile('replacement'), ...(!removed ? [profile('old')] : [])],
  }))
  const raw = (id: string) => (manager as unknown as { sessions: Map<string, ManagedSession> }).sessions.get(id)!

  beforeAll(() => {
    previous = existsSync(configPath) ? readFileSync(configPath, 'utf8') : undefined
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    root = mkdtempSync(join(tmpdir(), 'connection-recovery-'))
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: 'recovery-ws', name: 'Recovery', slug: 'recovery', createdAt: 1, updatedAt: 1 }))
  })
  beforeEach(() => {
    config()
    manager = new SessionManager()
    manager.setEventSink((_channel, _target, event) => { events.push(event) })
    events.length = 0
  })
  afterAll(() => {
    if (previous === undefined) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previous)
    rmSync(root, { recursive: true, force: true })
  })

  it('moves a Claude chat whose program is still open, and one with a turn only after it', async () => {
    for (const isIdle of [true, false]) {
      config()
      const session = await manager.createSession('recovery-ws', { llmConnection: 'old', model: 'old-model' })
      const managed = raw(session.id)
      managed.agent = { isProcessing: () => true, hasIdleProcess: () => isIdle, disposeForRestart: async () => {} } as never
      config(true)
      await manager.recoverMissingSessionConnection(session.id)
      expect([managed.llmConnection, managed.agent === null]).toEqual(isIdle ? ['replacement', true] : ['old', false])
    }
  })

  it('moves started and hidden chats to the default, preserving their transcript and persisting the replacement', async () => {
    for (const hidden of [false, true]) {
      config()
      const session = await manager.createSession('recovery-ws', { llmConnection: 'old', model: 'old-model', hidden })
      const managed = raw(session.id)
      managed.messages.push({ id: 'earlier', role: 'user', content: 'Remember the blue project.', timestamp: 1 })
      managed.connectionLocked = true
      managed.sdkSessionId = 'old-sdk-session'
      const dispose = mock(async () => {})
      managed.agent = { isProcessing: () => false, disposeForRestart: dispose } as never
      config(true)
      await Promise.all([manager.recoverRemovedConnection('old'), manager.recoverMissingSessionConnection(session.id)])
      expect(dispose).toHaveBeenCalledTimes(1)
      expect(managed.llmConnection).toBe('replacement')
      expect(managed.model).toBe('replacement-model')
      expect(managed.messages[0]!.content).toBe('Remember the blue project.')
      expect(managed.transferredSessionSummary).toContain('Remember the blue project.')
      expect(managed.sdkSessionId).toBeUndefined()
      expect(managed.agent).toBeNull()
      const header = JSON.parse(readFileSync(join(root, 'sessions', session.id, 'session.jsonl'), 'utf8').split('\n')[0]!)
      expect(header.llmConnection).toBe('replacement')
      expect(header.model).toBe('replacement-model')
      expect(events).toContainEqual(expect.objectContaining({ type: 'connection_changed', sessionId: session.id, connectionSlug: 'replacement' }))
    }
  })

  it('recovers a cold chat on opening after restart without losing saved messages', async () => {
    const session = await manager.createSession('recovery-ws', { llmConnection: 'old', model: 'old-model' })
    raw(session.id).messages.push({ id: 'saved', role: 'user', content: 'Keep this saved message', timestamp: 1 })
    raw(session.id).connectionLocked = true
    manager.persistSession(raw(session.id))
    await manager.flushSession(session.id)
    config(true)
    const restored = new SessionManager()
    restored.ingestWorkspaceSessions({ id: 'recovery-ws', name: 'Recovery', slug: 'recovery', rootPath: root, createdAt: 1 }, await listSessionsAsync(root))
    const opened = await restored.getSession(session.id)
    expect(opened?.llmConnection).toBe('replacement')
    expect(opened?.model).toBe('replacement-model')
    expect(opened?.messages[0]?.content).toBe('Keep this saved message')
  })

  it('defers a busy chat and leaves valid connections alone', async () => {
    const session = await manager.createSession('recovery-ws', { llmConnection: 'old', model: 'old-model' })
    const valid = await manager.createSession('recovery-ws', { llmConnection: 'replacement', model: 'chosen-model' })
    raw(session.id).isProcessing = true
    config(true)
    await manager.recoverRemovedConnection('old')
    expect(raw(session.id).llmConnection).toBe('old')
    raw(session.id).isProcessing = false
    await manager.recoverMissingSessionConnection(session.id)
    expect(raw(session.id).llmConnection).toBe('replacement')
    expect(raw(valid.id).model).toBe('chosen-model')
  })

  it('repairs coordinator, inherited thread, explicit thread and new-session project profiles', () => {
    const project = createProject(root, { name: 'Recovery project' })
    updateProject(root, project.slug, {
      sessionDefaults: { llmConnection: 'old', model: 'old-model' },
      threadSettings: { coordinator: { connection: 'old', model: 'old-model' }, threads: { connection: 'old', effort: 'high' } },
    })
    updateThreads(root, project.slug, threads => { threads.push({
      id: 'thr_recovery', title: 'Task', task: 'Continue', createdAt: new Date().toISOString(), folder: root,
      isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 'started-thread', profile: { connection: 'old', model: 'old-model' },
    }) })
    config(true)
    expect(recoverProjectConnections()).toContainEqual({ workspaceId: 'recovery-ws', projectId: project.id })
    const saved = loadProject(root, project.slug)!.config
    expect(saved.threadSettings?.coordinator).toMatchObject({ connection: 'replacement', model: 'replacement-model' })
    expect(saved.threadSettings?.threads).toMatchObject({ connection: 'replacement', effort: 'high' })
    expect(saved.sessionDefaults).toMatchObject({ llmConnection: 'replacement', model: 'replacement-model' })
    expect(readThreadsIndex(root, project.slug).threads[0]!.profile?.connection).toBe('replacement')
  })
})
