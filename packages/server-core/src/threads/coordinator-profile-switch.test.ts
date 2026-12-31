/**
 * The coordinator's profile set to another provider: on the same engine (Pi) its chat moves in place
 * through the chat's own switch and keeps its conversation; to another engine (a direct Anthropic
 * API connection), or when the switch is refused, a fresh coordinator chat takes over, as before.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR, type LlmConnection } from '@nexgile/shared/config'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { readThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'

const configPath = join(CONFIG_DIR, 'config.json')
const connection = (slug: string, providerType: LlmConnection['providerType'], model: string) =>
  ({ slug, name: slug, providerType, authType: 'api_key', models: [model], defaultModel: model, createdAt: 1, ...(providerType === 'pi' ? { piAuthProvider: 'openai' } : {}) }) as LlmConnection

/** Chats that remember their connection; `updateSessionModel` moves one (or refuses, when told to). */
class Sessions {
  readonly created: CreateSessionOptions[] = []
  readonly moves: Array<[string, string | null, string | undefined]> = []
  refuseMove: string | null = null
  private readonly chats = new Map<string, { llmConnection?: string; model?: string }>()
  readonly has = (id: string, chat: { llmConnection?: string; model?: string }) => { this.chats.set(id, chat) }
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      this.created.push(options!)
      const id = `coord-${this.created.length}`
      this.chats.set(id, { llmConnection: options?.llmConnection, model: options?.model })
      return { id } as never
    },
    getSession: async (id: string) => (this.chats.has(id) ? ({ id, ...this.chats.get(id) } as never) : null),
    sendMessage: async (sessionId: string) => {
      for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'Noted.' })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    setSessionThinkingLevel: () => {},
    updateSessionModel: async (sessionId: string, _ws: string, model: string | null, to?: string) => {
      this.moves.push([sessionId, model, to])
      if (this.refuseMove) throw new Error(this.refuseMove)
      this.chats.set(sessionId, { llmConnection: to, model: model ?? undefined })
    },
  } as unknown as CoordinatorSessions
}

let previousConfig: string | null = null
let dir: string
let root: string
let sessions: Sessions
let coordinator: ProjectCoordinator

beforeAll(() => {
  previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configPath, JSON.stringify({
    workspaces: [],
    activeWorkspaceId: null,
    activeSessionId: null,
    defaultLlmConnection: 'deepseek',
    llmConnections: [connection('deepseek', 'pi_compat', 'deepseek-v4-pro'), connection('chatgpt', 'pi', 'gpt-6-astra'), connection('claude', 'anthropic', 'claude-opus-5-5')],
  }, null, 2))
})

afterAll(() => {
  if (previousConfig === null) rmSync(configPath, { force: true })
  else writeFileSync(configPath, previousConfig)
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coord-switch-'))
  root = join(dir, 'workspace')
  sessions = new Sessions()
  coordinator = new ProjectCoordinator(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, exploreOnFirstOpen: false }),
      changed: () => {},
      isFolderTrusted: () => true,
      onThreadStarted: () => {},
    },
    (_ws, idOrSlug) => {
      const project = loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)
      if (!project) throw new Error(`Project not found: ${idOrSlug}`)
      return project
    },
  )
})

afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

async function say(slug: string, id: string, text: string) {
  coordinator.postMessage('ws', slug, text)
  await coordinator.idle('ws', id)
}

const setCoordinator = (slug: string, coordinatorProfile: { connection?: string; model?: string }) =>
  updateProject(root, slug, { threadSettings: { coordinator: coordinatorProfile } })

describe("the coordinator's profile set to another provider", () => {
  it('on the same engine: the same coordinator chat moves to it, keeping its conversation', async () => {
    const project = createProject(root, { name: 'Shop' })
    setCoordinator(project.slug, { connection: 'deepseek', model: 'deepseek-v4-pro' })
    await say(project.slug, project.id, 'What is in the repo?')
    expect(sessions.created.map(c => c.llmConnection)).toEqual(['deepseek'])

    setCoordinator(project.slug, { connection: 'chatgpt', model: 'gpt-6-astra' })
    await say(project.slug, project.id, 'And the tests?')
    expect(sessions.moves).toEqual([['coord-1', 'gpt-6-astra', 'chatgpt']])
    expect(sessions.created).toHaveLength(1)
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBe('coord-1')
  })

  it('to another engine: a fresh coordinator chat on it, as before', async () => {
    const project = createProject(root, { name: 'Shop' })
    setCoordinator(project.slug, { connection: 'deepseek' })
    await say(project.slug, project.id, 'What is in the repo?')

    setCoordinator(project.slug, { connection: 'claude' })
    await say(project.slug, project.id, 'And the tests?')
    expect(sessions.moves).toEqual([])
    expect(sessions.created.map(c => c.llmConnection)).toEqual(['deepseek', 'claude'])
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBe('coord-2')
  })

  it('when the move is refused (a conversation too large for the new model): a fresh coordinator chat', async () => {
    const project = createProject(root, { name: 'Shop' })
    setCoordinator(project.slug, { connection: 'deepseek' })
    await say(project.slug, project.id, 'What is in the repo?')

    sessions.refuseMove = 'Run /compact first, then switch.'
    setCoordinator(project.slug, { connection: 'chatgpt' })
    await say(project.slug, project.id, 'And the tests?')
    expect(sessions.moves).toEqual([['coord-1', null, 'chatgpt']])
    expect(sessions.created.map(c => c.llmConnection)).toEqual(['deepseek', 'chatgpt'])
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBe('coord-2')
  })

  it('a model taken back: the same chat goes to the default model of its profile, once', async () => {
    const project = createProject(root, { name: 'Shop' })
    setCoordinator(project.slug, { connection: 'deepseek', model: 'deepseek-v4-flash' })
    await say(project.slug, project.id, 'What is in the repo?')

    setCoordinator(project.slug, { connection: 'deepseek' })
    await say(project.slug, project.id, 'And the tests?')
    await say(project.slug, project.id, 'And the docs?')
    expect(sessions.moves).toEqual([['coord-1', null, 'deepseek']])
    expect(sessions.created).toHaveLength(1)
  })

  it('a profile taken back: the chat goes back to the default profile and model', async () => {
    const project = createProject(root, { name: 'Shop' })
    setCoordinator(project.slug, { connection: 'chatgpt', model: 'gpt-6-astra' })
    await say(project.slug, project.id, 'What is in the repo?')

    setCoordinator(project.slug, {})
    await say(project.slug, project.id, 'And the tests?')
    await say(project.slug, project.id, 'And the docs?')
    expect(sessions.moves).toEqual([['coord-1', null, 'deepseek']])
    expect(readThreadsIndex(root, project.slug).coordinatorChoice).toBeUndefined()
  })

  it('CTL-6: a set of rules that does not allow the model which nobody chose: the same chat takes the default of the rules; a chosen one stays and is refused', async () => {
    const [free, chosen] = [createProject(root, { name: 'Shop' }), createProject(root, { name: 'Office' })]
    setCoordinator(chosen.slug, { connection: 'deepseek', model: 'deepseek-v4-pro' })
    for (const project of [free, chosen]) await say(project.slug, project.id, 'What is in the repo?')
    // As a chat's own record says it: each one is made with the model that counted then
    for (const id of ['coord-1', 'coord-2']) sessions.has(id, { llmConnection: 'deepseek', model: 'deepseek-v4-pro' })
    setRulesOfSessions(() => ({ rules: { models: ['other-*'] }, saidBy: {} }))
    try {
      for (const project of [free, chosen, free]) await say(project.slug, project.id, 'And the tests?')
      expect(sessions.moves).toEqual([['coord-1', null, 'deepseek']])
      expect(sessions.created).toHaveLength(2)
    } finally {
      setRulesOfSessions(null)
    }
  })

  it('a chat that never had a choice stays as it is', async () => {
    const project = createProject(root, { name: 'Shop' })
    await say(project.slug, project.id, 'What is in the repo?')
    await say(project.slug, project.id, 'And the tests?')
    expect(sessions.moves).toEqual([])
  })
})
