/**
 * COW-04 (issue #217): the last model and effort chosen in a chat are remembered for new chats,
 * unless Settings > AI says to always start on the default.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir, type LlmConnection } from '@nexgile/shared/config'
import {
  getLastSessionChoice,
  getNewSessionModelChoice,
  rememberLastSessionChoice,
  setNewSessionModelChoice,
} from '@nexgile/shared/config/storage'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { SessionManager } from './SessionManager.ts'
import { listSessionsAsync } from '@nexgile/shared/sessions'
import { rememberModelPick, rememberSessionChoice } from '../handlers/rpc/session-choice.ts'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-cow04'

function profile(slug: string, name: string, models: string[]): LlmConnection {
  return { slug, name, providerType: 'anthropic', authType: 'api_key', models, defaultModel: models[0], createdAt: 1 }
}

describe('COW-04: new chats start on the last model and effort chosen', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string
  let sm: SessionManager

  const writeConfig = (extra: Record<string, unknown> = {}) => writeFileSync(configPath, JSON.stringify({
    workspaces: [{ id: WS, name: 'COW-04', rootPath: workspaceRoot, createdAt: 1 }],
    activeWorkspaceId: WS,
    activeSessionId: null,
    defaultLlmConnection: 'everyday',
    newSessionModelChoice: 'last',
    llmConnections: [
      profile('everyday', 'Everyday', ['claude-sonnet-5-5', 'claude-haiku-5-5']),
      profile('deep', 'Deep', ['claude-opus-5-5', 'claude-haiku-5-5']),
    ],
    ...extra,
  }, null, 2))

  /** The user picks a model (and connection) in a chat, as the model picker does (sessions SET_MODEL). */
  const pickModel = async (sessionId: string, model: string, connection?: string) => {
    await sm.updateSessionModel(sessionId, WS, model, connection)
    rememberModelPick(sm, await sm.getSession(sessionId))
  }
  /** The user picks an effort in a chat. */
  const pickEffort = async (sessionId: string, level: 'low' | 'high' | 'max') => {
    sm.setSessionThinkingLevel(sessionId, level)
    rememberSessionChoice(await sm.getSession(sessionId), 'thinkingLevel')
  }

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'cow04-ws-'))
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({
      id: WS, name: 'COW-04', slug: 'cow04', createdAt: 1, updatedAt: 1,
      defaults: { permissionMode: 'ask', thinkingLevel: 'medium' },
    }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    sm = new SessionManager()
    sm.setEventSink(() => {})
  })

  beforeEach(() => writeConfig())

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  it('when last-choice is enabled, a model or effort only goes with its own connection', () => {
    expect(getNewSessionModelChoice()).toBe('last')
    expect(getLastSessionChoice()).toBeUndefined()
    rememberLastSessionChoice({ llmConnection: 'deep', model: 'claude-haiku-5-5' })
    rememberLastSessionChoice({ llmConnection: 'deep', thinkingLevel: 'high' })
    expect(getLastSessionChoice()).toEqual({ llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'high' })
    // Another connection starts the record over
    rememberLastSessionChoice({ llmConnection: 'everyday', model: 'claude-sonnet-5-5' })
    expect(getLastSessionChoice()).toEqual({ llmConnection: 'everyday', model: 'claude-sonnet-5-5' })
    // An unknown effort is not kept
    rememberLastSessionChoice({ llmConnection: 'everyday', thinkingLevel: 'loud' as never })
    expect(getLastSessionChoice()).toEqual({ llmConnection: 'everyday', model: 'claude-sonnet-5-5' })
  })

  it('a new chat starts on the model, connection and effort picked last in a chat', async () => {
    const first = await sm.createSession(WS)
    expect(first.llmConnection).toBeUndefined()
    expect(first.model).toBe('claude-sonnet-5-5')
    expect(first.thinkingLevel).toBe('medium')

    await pickModel(first.id, 'claude-haiku-5-5', 'deep')
    await pickEffort(first.id, 'high')
    const second = await sm.createSession(WS)
    expect(second.llmConnection).toBe('deep')
    expect(second.model).toBe('claude-haiku-5-5')
    expect(second.thinkingLevel).toBe('high')

    // A chat on the default connection is remembered with that connection
    const third = await sm.createSession(WS, { llmConnection: 'everyday' })
    await pickEffort(third.id, 'low')
    // The effort is kept per model too, across connections
    expect(getLastSessionChoice()).toEqual({ llmConnection: 'everyday', thinkingLevel: 'low', efforts: { 'claude-haiku-5-5': 'high', 'claude-sonnet-5-5': 'low' } })
    const fourth = await sm.createSession(WS)
    expect(fourth.llmConnection).toBe('everyday')
    expect(fourth.model).toBe('claude-sonnet-5-5')
    expect(fourth.thinkingLevel).toBe('low')
  })

  it('"Always start new chats on the default" uses the defaults and forgets the last choice', async () => {
    rememberLastSessionChoice({ llmConnection: 'deep', model: 'claude-opus-5-5', thinkingLevel: 'max' })
    setNewSessionModelChoice('default')
    expect(getNewSessionModelChoice()).toBe('default')
    expect(getLastSessionChoice()).toBeUndefined()

    const session = await sm.createSession(WS)
    expect(session.llmConnection).toBeUndefined()
    expect(session.model).toBe('claude-sonnet-5-5')
    expect(session.thinkingLevel).toBe('medium')
    // Picks are not kept while it is on
    await pickModel(session.id, 'claude-haiku-5-5', 'deep')
    expect(JSON.parse(readFileSync(configPath, 'utf-8')).lastSessionChoice).toBeUndefined()

    setNewSessionModelChoice('last')
    expect(getNewSessionModelChoice()).toBe('last')
    expect(JSON.parse(readFileSync(configPath, 'utf-8')).newSessionModelChoice).toBe('last')
    expect((await sm.createSession(WS)).model).toBe('claude-sonnet-5-5')
  })

  it('a caller\'s choice, a project\'s connection, subtasks and hidden sessions come first', async () => {
    rememberLastSessionChoice({ llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'high' })

    const asked = await sm.createSession(WS, { llmConnection: 'everyday', model: 'claude-sonnet-5-5' })
    expect(asked.llmConnection).toBe('everyday')
    expect(asked.thinkingLevel).toBe('medium')
    const askedEffort = await sm.createSession(WS, { thinkingLevel: 'low' })
    expect(askedEffort.llmConnection).toBe('deep')
    expect(askedEffort.thinkingLevel).toBe('low')

    const hidden = await sm.createSession(WS, { hidden: true })
    expect(hidden.llmConnection).toBeUndefined()
    const parent = await sm.createSession(WS)
    const subtask = await sm.createSession(WS, { parentSessionId: parent.id })
    expect(subtask.llmConnection).toBeUndefined()
    // Picks in either are not remembered
    await pickEffort(hidden.id, 'max')
    await pickEffort(subtask.id, 'max')
    expect(getLastSessionChoice()?.thinkingLevel).toBe('high')

    const project = createProject(workspaceRoot, { name: 'Pinned' })
    updateProject(workspaceRoot, project.slug, { sessionDefaults: { llmConnection: 'everyday', thinkingLevel: 'low' } })
    const pinned = await sm.createSession(WS, { projectId: project.id })
    expect(pinned.llmConnection).toBe('everyday')
    expect(pinned.model).toBe('claude-sonnet-5-5')
    expect(pinned.thinkingLevel).toBe('low')

    // A project on the same connection still uses its own default model, not a regular chat's pick.
    const same = createProject(workspaceRoot, { name: 'Same' })
    updateProject(workspaceRoot, same.slug, { sessionDefaults: { llmConnection: 'deep', thinkingLevel: 'low' } })
    const onSame = await sm.createSession(WS, { projectId: same.id })
    expect(onSame.llmConnection).toBe('deep')
    expect(onSame.model).toBe('claude-opus-5-5')
    expect(onSame.thinkingLevel).toBe('low')
  })

  it('new chats use Settings defaults unless remembering the last pick is explicitly enabled', async () => {
    writeConfig({ newSessionModelChoice: undefined, lastSessionChoice: { llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'high' } })
    expect(getNewSessionModelChoice()).toBe('default')
    expect(getLastSessionChoice()).toBeUndefined()
    const first = await sm.createSession(WS)
    await pickModel(first.id, 'claude-haiku-5-5', 'deep')
    await pickEffort(first.id, 'high')
    const next = await sm.createSession(WS)
    expect(next.model).toBe('claude-sonnet-5-5')
    expect(next.thinkingLevel).toBe('medium')
    expect((await sm.getSession(first.id))?.model).toBe('claude-haiku-5-5')
  })

  it('project chats ignore regular chat picks and do not change the next regular chat', async () => {
    const draft = await sm.createSession(WS)
    rememberLastSessionChoice({ llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'high' })
    const project = createProject(workspaceRoot, { name: 'Independent project' })
    const thread = await sm.createSession(WS, { projectId: project.id })
    expect(thread.model).toBe('claude-sonnet-5-5')
    expect(thread.thinkingLevel).toBe('medium')
    const before = getLastSessionChoice()
    await pickModel(thread.id, 'claude-opus-5-5', 'deep')
    await pickEffort(thread.id, 'max')
    expect(getLastSessionChoice()).toEqual(before)
    expect((await sm.getSession(draft.id))?.model).toBe('claude-sonnet-5-5')
    expect((await sm.createSession(WS)).model).toBe('claude-haiku-5-5')
  })

  it('refreshes untouched empty drafts as a connection/model pair while preserving explicit picks', async () => {
    writeConfig({ newSessionModelChoice: 'default' })
    const empty = await sm.createSession(WS)
    const explicit = await sm.createSession(WS, { model: 'claude-haiku-5-5' })
    const picked = await sm.createSession(WS)
    await sm.updateSessionModel(picked.id, WS, 'claude-haiku-5-5')
    writeConfig({ newSessionModelChoice: 'default', defaultLlmConnection: 'deep' })
    await sm.refreshDefaultSessionModels()
    expect((await sm.getSession(empty.id))?.model).toBe('claude-opus-5-5')
    expect((await sm.getSession(explicit.id))?.model).toBe('claude-haiku-5-5')
    expect((await sm.getSession(explicit.id))?.llmConnection).toBe('everyday')
    expect((await sm.getSession(picked.id))?.llmConnection).toBe('everyday')
    const newChat = await sm.createSession(WS)
    expect(newChat.model).toBe('claude-opus-5-5')
    // An untouched draft restored from disk follows the current default too.
    const restored = new SessionManager()
    restored.setEventSink(() => {})
    restored.ingestWorkspaceSessions({ id: WS, name: 'COW-04', slug: 'cow04', rootPath: workspaceRoot, createdAt: 1 }, await listSessionsAsync(workspaceRoot))
    expect((await restored.getSession(empty.id))?.model).toBe('claude-opus-5-5')
    expect((await restored.getSession(explicit.id))?.model).toBe('claude-haiku-5-5')
  })

  it('a connection that is gone is not used, and a model it no longer lists is left out', async () => {
    writeConfig({ lastSessionChoice: { llmConnection: 'removed', model: 'claude-opus-5-5', thinkingLevel: 'max' } })
    const gone = await sm.createSession(WS)
    expect(gone.llmConnection).toBeUndefined()
    expect(gone.thinkingLevel).toBe('medium')

    writeConfig({ lastSessionChoice: { llmConnection: 'deep', model: 'claude-retired', thinkingLevel: 'max' } })
    const unlisted = await sm.createSession(WS)
    expect(unlisted.llmConnection).toBe('deep')
    expect(unlisted.model).toBe('claude-opus-5-5')
    expect(unlisted.thinkingLevel).toBe('max')
  })

  it('keeps the effort per model, as Claude Code does: a model brings back its effort, in a chat and in a new one', async () => {
    const chat = await sm.createSession(WS, { llmConnection: 'deep' })
    await pickModel(chat.id, 'claude-opus-5-5', 'deep')
    await pickEffort(chat.id, 'max')
    await pickModel(chat.id, 'claude-haiku-5-5', 'deep')
    await pickEffort(chat.id, 'low')
    expect(getLastSessionChoice()?.efforts).toMatchObject({ 'claude-opus-5-5': 'max', 'claude-haiku-5-5': 'low' })

    // Picking Opus again in the chat brings back Max
    await pickModel(chat.id, 'claude-opus-5-5', 'deep')
    expect((await sm.getSession(chat.id))?.thinkingLevel).toBe('max')
    // A new chat starts on the last pick, Opus, with Opus's effort
    const next = await sm.createSession(WS)
    expect(next.model).toBe('claude-opus-5-5')
    expect(next.thinkingLevel).toBe('max')

    // Another chat already open keeps its own model and effort (Claude Code changes no open session)
    const other = await sm.createSession(WS, { llmConnection: 'deep', model: 'claude-haiku-5-5', thinkingLevel: 'medium' })
    await pickModel(next.id, 'claude-haiku-5-5', 'deep')
    await pickEffort(next.id, 'high')
    const otherNow = await sm.getSession(other.id)
    expect(otherNow?.model).toBe('claude-haiku-5-5')
    expect(otherNow?.thinkingLevel).toBe('medium')
  })
})
