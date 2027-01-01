/** WIS-6: a workspace that has the look back on for all: when a chat is looked back at by itself, and for whom that counts. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { NO_ANSWER_WITHIN_LIMIT } from '@nexgile/shared/agent'
import { addWorkspace, loadStoredConfig, removeWorkspace, saveConfig } from '@nexgile/shared/config'
import type { SessionManager } from '../../sessions/SessionManager'
import { sessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import type { CompletionModels } from '../../services/code-completion/models'
import { QUIET_MS, startLookBack, type LookBackService } from '../service'
import { servicesOf } from '../services'
import { MIA, voucherChat, World } from './world'

let world: World
let service: LookBackService
let asked: { person: string | null; prompt: string }[]
let ended: Parameters<SessionManager['onSessionComplete']>[0][]
let workspace: string
let now: number
let trouble: Error | undefined

beforeEach(async () => {
  world = new World()
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  workspace = addWorkspace({ name: 'Look', rootPath: world.base } as never).id
  asked = []
  ended = []
  trouble = undefined
  now = Date.UTC(2026, 11, 28, 15)
  const model = { connection: 'one', model: 'small', name: 'Small' }
  const models = {
    pick: () => model,
    ask: async ({ person, prompt }: { person: string | null; prompt: string }) => { asked.push({ person, prompt }); if (trouble) throw trouble; return { text: '{"good":"","detour":"","proposals":[]}', costUsd: 0.001 } },
    stop: () => {},
  } as unknown as CompletionModels
  const here = () => ({ id: workspace, rootPath: world.root })
  service = startLookBack({
    sessions: {
      onSessionComplete: listener => { ended.push(listener); return () => { ended.splice(ended.indexOf(listener), 1) } },
      chatToLookAt: async id => { const chat = world.chats.get(id); return chat ? { ...chat, workspace: here() } : null },
      chatsOfWorkspace: id => (id === workspace ? [...world.chats.values()].map(chat => ({ ...chat, workspace: here() })) : []),
    },
    changed: () => {}, models, now: () => now,
  })
  sessionRuntimeHooks.lookBack = { isOn: () => true, may: () => true, pricesOf: () => ({ input: 0.27, output: 1.1 }) }
})
afterEach(async () => {
  await service.stop()
  sessionRuntimeHooks.lookBack = undefined as never
  await removeWorkspace(workspace)
  world.end()
})
const at = () => ({ id: workspace, rootPath: world.root })
const by = (id: string, chat = voucherChat()) => { Object.assign(chat.messages.find(({ role }) => role === 'user')!, { author: { id, name: id } }); return chat }

test('looks at no chat before somebody turned it on, and then once at each that ended', async () => {
  world.add('a', by('eddie'))
  await service.sweep()
  expect(asked).toEqual([])
  service.look.setForAll(at(), true, MIA)
  await service.sweep()
  await service.sweep()
  expect(asked).toMatchObject([{ person: 'eddie' }])
  expect((await service.look.view(workspace, 'a', MIA))!.words.state).toBe('made')
})

test('knows a model that only thought from one that did not answer', async () => {
  world.add('a', by('eddie'))
  service.look.setForAll(at(), true, MIA)
  trouble = new Error(`Side request failed: ${NO_ANSWER_WITHIN_LIMIT}`)
  await service.sweep()
  expect((await service.look.view(workspace, 'a', MIA))!.words).toMatchObject({ state: 'failed', trouble: 'thought' })
})

test('leaves out what still goes on, what ended long ago, sub-tasks and hidden chats', async () => {
  service.look.setForAll(at(), true, MIA)
  world.add('fresh', by('eddie'), { lastMessageAt: now - QUIET_MS + 1_000 })
  world.add('works', by('eddie'), { isWorking: true })
  world.add('old', by('eddie'), { lastMessageAt: now - 4 * 86_400_000 })
  world.add('hidden', by('eddie'), { isHidden: true })
  await service.sweep()
  expect(asked).toEqual([])
  now += QUIET_MS
  await service.sweep()
  expect(asked).toHaveLength(1)
})

test('counts for whoever wrote last; for who turned it on, when that person may not work here any more; and not at all when neither may', async () => {
  let gone: string[] = ['eddie']
  sessionRuntimeHooks.lookBack = { isOn: () => true, may: person => !gone.includes(person), pricesOf: () => ({ input: 0.27, output: 1.1 }) }
  service.look.setForAll(at(), true, MIA)
  world.add('a', by('eddie'))
  await service.sweep()
  expect(asked.map(({ person }) => person)).toEqual(['mia'])
  gone = ['eddie', 'mia']
  world.add('b', by('eddie'))
  await service.sweep()
  expect(asked).toHaveLength(1)
  world.add('c', by('olivia'))
  await service.sweep()
  expect(asked.map(({ person }) => person)).toEqual(['mia', 'olivia'])
})

test('while it is switched off nothing is asked, and no chat that ended waits for it', async () => {
  service.look.setForAll(at(), true, MIA)
  world.add('a', by('eddie'))
  sessionRuntimeHooks.lookBack = { isOn: () => false, may: () => true }
  await service.sweep()
  for (const listener of ended) await listener({ sessionId: 'a', workspaceId: workspace } as never)
  expect(service.isOn()).toBe(false)
  expect(asked).toEqual([])
  await service.stop()
  expect(ended).toEqual([])
})

test('a database beside the workspace keeps its version and its data when a proposal turns it on', () => {
  const sets: unknown[] = []
  const one = { kind: 'postgres', isOn: false, version: '17', port: 5433, fill: 'own', variables: ['DATABASE_URL'], state: 'off' }
  const host = (isOffered: boolean) => ({ state: () => ({ isOffered, services: [one] }), set: (...args: unknown[]) => { sets.push(args); return {} } }) as unknown as Parameters<typeof servicesOf>[0]
  expect(servicesOf(host(false))).toBeUndefined()
  const here = servicesOf(host(true))!
  expect([here.isOn('postgres' as never), here.isOn('redis' as never)]).toEqual([false, false])
  here.set('postgres' as never, true, { id: 'mia' } as never)
  expect(sets).toEqual([['postgres', { isOn: true, version: '17', port: 5433, fill: 'own', variables: ['DATABASE_URL'] }, { id: 'mia' }]])
})
