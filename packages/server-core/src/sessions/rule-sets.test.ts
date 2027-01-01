/**
 * CTL-6: named sets of rules in the chats of a workspace. A chat begins under the rules of whom and what it is made for, a change of them holds for the
 * turns that run, and a page shows the rules of whoever looks.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir, type LlmConnection } from '@nexgile/shared/config'
import { managedStateFor, onManagedSettingsChanged } from '@nexgile/shared/managed-settings'
import { EMPTY_MANAGED_SETTINGS_STATE } from '@nexgile/shared/managed-settings/types'
import type { HeldRules } from '@nexgile/shared/rule-sets/join'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { SessionManager } from './SessionManager.ts'
import { comesFrom } from './session-manager/turn-persons.ts'
import { sessionModelNow } from './session-manager/mini-completion.ts'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-ctl6'
const profile = (slug: string, models: string[]): LlmConnection => ({ slug, name: slug, providerType: 'anthropic', authType: 'api_key', models, defaultModel: models[0], createdAt: 1 })

let previousConfig: string | null = null
let workspaceRoot: string
let sm: SessionManager
/** The rules of a source, under its name. */
let rules: Record<string, HeldRules>
beforeAll(() => {
  previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
  workspaceRoot = mkdtempSync(join(tmpdir(), 'ctl6-ws-'))
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: WS, name: 'CTL-6', slug: 'ctl6', createdAt: 1, updatedAt: 1, defaults: { permissionMode: 'allow-all', thinkingLevel: 'medium' } }))
  mkdirSync(CONFIG_DIR, { recursive: true })
  ensureConfigDir()
  writeFileSync(configPath, JSON.stringify({
    workspaces: [{ id: WS, name: 'CTL-6', rootPath: workspaceRoot, createdAt: 1 }], activeWorkspaceId: WS, activeSessionId: null, defaultLlmConnection: 'all',
    llmConnections: [profile('all', ['claude-sonnet-5-5', 'claude-haiku-5-5'])],
  }))
  sm = new SessionManager()
  sm.setEventSink(() => {})
  const of = (from: readonly string[]) => {
    const held = from.flatMap(one => (rules[one] ? [[one, rules[one]] as const] : []))[0]
    return held ? { rules: held[1], saidBy: Object.fromEntries(Object.keys(held[1]).map(kind => [kind, [`Set of ${held[0]}`]])) } : null
  }
  setRulesOfSessions(id => of(id ? sm.comesFrom(id) : []), of)
})
afterEach(() => { rules = {} })
afterAll(() => {
  setRulesOfSessions(null)
  if (previousConfig === null) rmSync(configPath, { force: true })
  else writeFileSync(configPath, previousConfig)
  rmSync(workspaceRoot, { recursive: true, force: true })
})

const made = async (options: object = {}, internal: object = {}) => {
  const { id } = await sm.createSession(WS, { hidden: true, ...options } as never, internal as never)
  return sm.sessions.get(id)!
}

describe('a new chat', () => {
  it('begins under the rules of the person that it is made for, and nobody else\'s', async () => {
    rules = { 'person:erin': { mode: 'ask', models: ['claude-haiku-5-5'] } }
    const erins = await made({}, { worksFor: 'erin' })
    expect([erins.permissionMode, erins.model]).toEqual(['ask', 'claude-haiku-5-5'])
    const mias = await made({}, { worksFor: 'mia' })
    expect([mias.permissionMode, mias.model]).toEqual(['allow-all', 'claude-sonnet-5-5'])
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    // Asked for by name: refused, not changed in silence
    await expect(made({ model: 'claude-sonnet-5-5' }, { worksFor: 'erin' })).rejects.toThrow('Pick an allowed model for this chat (set of rules: Set of person:erin).')
    expect((await made({ model: 'claude-sonnet-5-5' }, { worksFor: 'mia' })).model).toBe('claude-sonnet-5-5')
    expect((await made({ permissionMode: 'allow-all' }, { worksFor: 'erin' })).permissionMode).toBe('ask')
    onRefusedWork(null)
    expect(told).toEqual([{ by: 'rules', what: 'models', from: expect.arrayContaining(['person:erin']) as never }])
  })

  it('knows what it comes from, and so does whatever is made on the way', async () => {
    rules = { 'task:nightly': { mode: 'safe' }, 'door:address': { mode: 'ask' } }
    const run = await made({}, { triggeredBy: { automationId: 'nightly', event: 'SchedulerTick', timestamp: 1 } })
    expect([comesFrom(run), run.permissionMode]).toEqual([['task:nightly'], 'safe'])
    const child = await made({ parentSessionId: run.id })
    expect([comesFrom(child), child.permissionMode]).toEqual([['task:nightly'], 'safe'])
    const branch = await made({ parentSessionId: child.id }, { worksFor: 'mia' })
    expect([comesFrom(branch).sort(), branch.permissionMode]).toEqual([['person:mia', 'task:nightly'], 'safe'])
    const started = await made({}, { triggeredBy: { automationId: 'other', event: 'Webhook', timestamp: 1, startId: 'x' } })
    expect([comesFrom(started), started.permissionMode]).toEqual([['task:other', 'door:address'], 'ask'])
    const thread = await made({}, { worksFor: 'mia', work: { kind: 'thread', goesOnBy: 'thread', from: ['door:chat'] } })
    expect(comesFrom(thread)).toEqual(['person:mia', 'door:chat'])
    // Whoever says later what kind of work it is does not make it forget
    sm.setWork(thread.id, { kind: 'cloud_run', goesOnBy: 'thread' })
    sm.alsoFrom(thread.id, ['person:mia', 'automation:a1'])
    expect(sm.comesFrom(thread.id)).toEqual(['person:mia', 'door:chat', 'automation:a1'])
    expect(sm.comesFrom('nobody')).toEqual([])
  })
})

describe('a change of the rules', () => {
  const working = async (model: string, worksFor = 'erin') => {
    const managed = await made({ model }, { worksFor })
    const aborts: string[] = []
    managed.agent = { forceAbort: (reason: string) => aborts.push(reason), stopTurn: () => false, setPermissionMode: () => {}, getModel: () => model } as never
    sm.setProcessing(managed, true)
    return { managed, aborts }
  }

  it('stops the turn whose model is not allowed any more and says why, lowers the mode of the chat, and leaves everybody else alone', async () => {
    rules = {}
    const [one, two, mias] = [await working('claude-sonnet-5-5'), await working('claude-haiku-5-5'), await working('claude-sonnet-5-5', 'mia')]
    const ends: Array<{ sessionId: string; errorText?: string }> = []
    const off = sm.onSessionComplete(evt => { ends.push(evt) })
    let announced = 0
    const offAnnounced = onManagedSettingsChanged(() => { announced++ })
    // The process of an agent holds a part of the rules itself
    let told = 0
    ;(mias.managed.agent as unknown as { rulesChanged: () => void }).rulesChanged = () => { told++ }
    rules = { 'person:erin': { mode: 'ask', models: ['claude-haiku-5-5', 'quick-*'] } }
    const refused: RefusedWork[] = []
    onRefusedWork(stopped => { refused.push(stopped) })
    await sm.rulesChanged()
    onRefusedWork(null)
    expect(refused).toEqual([{ by: 'rules', what: 'models', sessionId: one.managed.id }])
    expect(told).toBe(1)
    expect([one, two, mias].map(({ aborts }) => aborts.length)).toEqual([1, 0, 0])
    expect([one, two, mias].map(({ managed }) => managed.permissionMode)).toEqual(['ask', 'ask', 'allow-all'])
    const notice = one.managed.messages.find(message => message.role === 'info' && message.infoLevel === 'warning')!.content as string
    expect(notice).toContain('claude-haiku-5-5, quick-*')
    expect(notice).toEndWith('(set of rules: Set of person:erin).')
    expect([one, two, mias].map(({ managed }) => sm.modelNotAllowedNow(managed.id))).toEqual([{ model: 'claude-sonnet-5-5', why: notice, isBySet: true }, null, null])
    expect(announced).toBe(1)
    // Whoever waits for the turn, such as a thread, hears the reason
    await sm.onProcessingStopped(one.managed.id, 'interrupted')
    expect(ends.find(end => end.sessionId === one.managed.id)?.errorText).toBe(notice)
    // A second change while it stops does not stop it again
    await sm.rulesChanged()
    expect(one.aborts).toHaveLength(1)
    for (const { managed } of [two, mias]) sm.setProcessing(managed, false)
    offAnnounced()
    off()
  })
})

describe('a chat where nobody chose a model', () => {
  it('works with an allowed one from the next turn on, and with its own again when the rules let it', async () => {
    const managed = await made({}, { worksFor: 'erin' })
    await sm.updateSessionModel(managed.id, WS, null)
    expect(managed.model).toBeUndefined()
    let model = 'claude-sonnet-5-5'
    const aborts: string[] = []
    managed.agent = {
      getModel: () => model, isProcessing: () => false, setPermissionMode: () => {}, stopTurn: () => false, forceAbort: (reason: string) => aborts.push(reason),
      updateRuntimeConfig: async (update: { model: string }) => { model = update.model; return true },
    } as never
    const nextTurn = () => sm.tryRefreshAgentRuntime(managed, 'send')
    await nextTurn()
    expect([model, sessionModelNow(managed)]).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5'])

    // The turn that runs has the model that it began with: it stops, although the chat has another one after it
    rules = { 'person:erin': { models: ['claude-haiku-*'] } }
    sm.setProcessing(managed, true)
    await sm.rulesChanged()
    expect(aborts).toHaveLength(1)
    await sm.onProcessingStopped(managed.id, 'interrupted')
    await nextTurn()
    expect([model, sessionModelNow(managed), managed.model]).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5', undefined])
    sm.setProcessing(managed, true)
    await sm.rulesChanged()
    expect(aborts).toHaveLength(1)
    sm.setProcessing(managed, false)

    rules = {}
    await nextTurn()
    expect(model).toBe('claude-sonnet-5-5')
    // Without an agent it is the same: what the next one begins with
    managed.agent = null
    rules = { 'person:erin': { models: ['claude-haiku-*'] } }
    expect(sessionModelNow(managed)).toBe('claude-haiku-5-5')
  })
})

describe('what a page shows', () => {
  it('are the settings with the rules of whoever looks, and whose set says it', () => {
    rules = { 'person:erin': { mode: 'ask', models: ['claude-haiku-*', 'gone'], sources: ['jira'] }, 'person:mia': { threadsAtOnce: 1 } }
    const state = { ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings: { allowedModels: ['claude-*'], disableBypassPermissions: true }, origins: { allowedModels: 'Organisation' } } as never
    expect(managedStateFor(state, ['person:nobody'])).toBe(state)
    expect(managedStateFor(state, ['person:mia'])).toBe(state)
    expect(managedStateFor(state, ['person:erin'])).toMatchObject({
      active: true, settings: { allowedModels: ['claude-haiku-*'], highestPermissionMode: 'ask', allowedMcpServers: ['jira'], disableBypassPermissions: true },
      origins: { allowedModels: 'Organisation, Set of person:erin', highestPermissionMode: 'Set of person:erin', allowedMcpServers: 'Set of person:erin' },
    })
    expect(managedStateFor(EMPTY_MANAGED_SETTINGS_STATE, ['person:erin']).active).toBe(true)
  })
})
