import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { LookBackView } from '@nexgile/shared/look-back/types'
import { setMessageRules } from '@nexgile/shared/message-rules'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { CLOUD_RIGHTS, callNeeds, missingRights } from '@nexgile/shared/protocol/cloud-rights'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { voucherChat, World } from '../../look-back/__tests__/world'
import type { HandlerDeps } from '../handler-deps'
import { HANDLED_CHANNELS, registerLookBackHandlers, stopLookBack } from './look-back'

const C = RPC_CHANNELS.lookBack
const person = (sub: string, name: string, role: string) => ({ principal: { kind: 'person', sub, name, role } })
const MIA = person('mia', 'Mia Member', 'editor')
type Handler = (ctx: unknown, ...args: unknown[]) => Promise<unknown>

let world: World
let isOn: boolean
let who: unknown
let stopped: number
let call: <T = LookBackView>(channel: string, ...args: unknown[]) => Promise<T>

beforeEach(() => {
  world = new World()
  isOn = true
  stopped = 0
  const all = new Map<string, Handler>()
  const server = { handle: (channel: string, handler: Handler) => all.set(channel, handler), push: () => {} } as unknown as RpcServer
  registerLookBackHandlers(server, { sessionManager: {}, platform: { logger: { info() {} } } } as unknown as HandlerDeps, () => ({
    look: world.look, isOn: () => isOn, sweep: async () => {}, stop: async () => { stopped++ },
    workspace: id => (id === 'ws' ? world.workspace : null),
  }))
  expect([...all.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  // As over the line: what is not said arrives as null
  call = async <T>(channel: string, ...args: unknown[]) => (await all.get(channel)!(who, ...JSON.parse(JSON.stringify(args)) as unknown[])) as T
  who = MIA
  world.add('a', voucherChat(), { projectId: world.project.id })
})
afterEach(() => {
  setMessageRules(null)
  world.end()
})

test('a look back, a yes, a no and the way back, with the person from the connection', async () => {
  expect((await call(C.GET, 'ws', 'a')).words.state).toBe('open')
  await call(C.MAKE, 'ws', 'a', { language: 'pt-BR', by: 'olivia' })
  await world.look.idle()
  expect(world.asked[0]!.person).toBe('mia')
  const { proposals } = await call(C.GET, 'ws', 'a')
  const [first, second] = proposals as [LookBackView['proposals'][number], LookBackView['proposals'][number]]
  const view = await call(C.ANSWER, 'ws', 'a', first.target, first.id, 'take', undefined)
  expect(view.taken).toHaveLength(1)
  await call(C.ANSWER, 'ws', 'a', second.target, second.id, 'no')
  await call(C.UNDO, 'ws', first.target, view.taken[0]!.id)
  expect(world.acts.map(({ change, by }) => [change, by])).toEqual([['taken', 'mia'], ['declined', 'mia'], ['undone', 'mia']])
  expect(await call(C.GET_WORKSTREAM, 'ws', world.project.id)).toMatchObject({ projectId: world.project.id, chats: 1, proposals: [] })
  expect(await call(C.SET, 'ws', true)).toEqual({ isForAll: true, asks: [] } as never)
  expect(await call(C.GET_STATE, 'ws')).toEqual({ isForAll: true, asks: [] } as never)
})

test('what a person takes over is looked at by the rules for messages first, and a refusal writes nothing', async () => {
  world.hasModel = false
  const { proposals: [first] } = await call(C.MAKE, 'ws', 'a')
  setMessageRules(() => { throw new Error('A rule does not let this go to a model') })
  await expect(call(C.ANSWER, 'ws', 'a', first!.target, first!.id, 'take', 'Call +49 30 1234567 first.')).rejects.toThrow('does not let this go')
  expect(world.details()).toBe('')
  expect(world.acts).toEqual([])
})

test('what a window sends is checked', async () => {
  for (const wrong of [undefined, null, 7, {}, 'other']) for (const channel of [C.GET, C.MAKE, C.GET_WORKSTREAM, C.GET_STATE]) await expect(call(channel, wrong, 'a')).rejects.toThrow('There is no such workspace.')
  for (const wrong of [undefined, 7, '', 'b', 'x'.repeat(201)]) await expect(call(C.MAKE, 'ws', wrong)).rejects.toThrow('There is no such chat.')
  for (const wrong of [undefined, 7, '../../etc', 'nobody']) await expect(call(C.GET_WORKSTREAM, 'ws', wrong)).rejects.toThrow('There is no such workstream.')
  for (const wrong of [7, {}, 'english; and more', 'e']) await expect(call(C.MAKE, 'ws', 'a', { language: wrong })).rejects.toThrow('This is no language.')
  for (const args of [['ask', 'x', 'approve'], ['ask', { id: 'x' }, 'take'], ['ask', 'x']]) await expect(call(C.ANSWER, 'ws', 'a', ...args)).rejects.toThrow('Invalid answer')
  for (const target of [undefined, 'constructor', 'merge']) await expect(call(C.ANSWER, 'ws', 'a', target, 'x', 'take')).rejects.toThrow('no place that is known')
  for (const text of [7, 'x'.repeat(401)]) await expect(call(C.ANSWER, 'ws', 'a', 'ask', 'x', 'take', text)).rejects.toThrow('at most 400')
  await expect(call(C.UNDO, 'ws', 'ask', 7)).rejects.toThrow('Invalid change')
  for (const wrong of [undefined, 'yes', 1, {}]) await expect(call(C.SET, 'ws', wrong)).rejects.toThrow('Invalid setting')
})

test('while it is off nothing is shown and nothing is done', async () => {
  isOn = false
  for (const [channel, ...args] of [[C.GET, 'ws', 'a'], [C.GET_WORKSTREAM, 'ws', world.project.id], [C.GET_STATE, 'ws']] as const) expect(await call(channel, ...args)).toBeNull()
  for (const [channel, ...args] of [[C.MAKE, 'ws', 'a'], [C.ANSWER, 'ws', 'a', 'ask', 'x', 'take'], [C.UNDO, 'ws', 'ask', 'x'], [C.SET, 'ws', true]] as const) await expect(call<unknown>(channel, ...args)).rejects.toThrow('switched off')
  expect(world.asked).toEqual([])
  await stopLookBack()
  expect(stopped).toBe(1)
})

test('a viewer reads, and whoever takes a proposal over needs the right that writing it by hand needs', async () => {
  for (const channel of [C.GET, C.GET_WORKSTREAM, C.GET_STATE]) expect(CLOUD_CHANNELS[channel]).toMatchObject({ minRole: 'viewer' })
  for (const channel of [C.MAKE, C.ANSWER, C.UNDO, C.SET]) expect(CLOUD_CHANNELS[channel]).toMatchObject({ minRole: 'editor' })
  const lacks = (channel: string, args: unknown[], have: readonly string[]) => missingRights(callNeeds(channel, args), have as never)
  const FILES = CLOUD_RIGHTS.find(right => right.endsWith('files.change'))!
  const SETTINGS = CLOUD_RIGHTS.find(right => right.endsWith('.settings'))!
  for (const [target, right] of [['workstream', SETTINGS], ['memory', SETTINGS], ['skill', SETTINGS], ['service', SETTINGS], ['folder', FILES], ['rule', FILES], ['packages', FILES]] as const) {
    for (const [channel, args] of [[C.ANSWER, ['ws', 'a', target, 'x', 'take']], [C.UNDO, ['ws', target, 'x']]] as const) {
      expect([channel, target, lacks(channel, [...args], CLOUD_RIGHTS.filter(one => one !== right)).length]).toEqual([channel, target, 1])
      expect(lacks(channel, [...args], [right])).toEqual([])
    }
  }
  expect(lacks(C.ANSWER, ['ws', 'a', 'ask', 'x', 'take'], [])).toEqual([])
  // Another word is not a way around it: the table's own right holds, and the handler refuses
  expect(lacks(C.ANSWER, ['ws', 'a', 'constructor', 'x', 'take'], []).length).toBe(lacks(C.ANSWER, ['ws', 'a'], []).length)
})
