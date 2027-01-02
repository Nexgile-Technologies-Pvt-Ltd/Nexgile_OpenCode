import { expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { ChatsToCloud } from '../../chat-moves/to-cloud'
import type { HandlerDeps } from '../handler-deps'
import { HANDLED_CHANNELS, makeChatsToCloud, registerChatToCloudHandlers } from './chat-to-cloud'

type Handler = (ctx: unknown, ...args: unknown[]) => Promise<unknown>
const { chatToCloud } = RPC_CHANNELS

function handlers(moves: ChatsToCloud | null): Map<string, Handler> {
  const all = new Map<string, Handler>()
  registerChatToCloudHandlers({ handle: (channel: string, handler: Handler) => all.set(channel, handler) } as unknown as RpcServer, moves)
  return all
}

const TARGET = { orgId: '01a2273d-97a2-7000-9e62-918f72541c91', orgSlug: 'acme', organisation: 'Acme', workspaceId: '01a2273d-97a2-7000-9e62-918f72541c92', workspace: 'shop' }

test('a server that is not the desktop app has the channels, offers nothing and sends nothing (CLI-5)', async () => {
  const account = { getApiToken: async () => { throw new Error('asked') }, getProfile: async () => { throw new Error('asked') } }
  const deps = { platform: { logger: { info() {}, warn() {} } }, sessionManager: {} } as unknown as HandlerDeps
  expect(makeChatsToCloud({} as RpcServer, deps, account, () => 'https://cloud.test')).toBeNull()

  const all = handlers(null)
  expect([...all.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  expect(await all.get(chatToCloud.GET_OVERVIEW)!({})).toEqual({ isOffered: false, moves: [] })
  expect(await all.get(chatToCloud.LOOK)!({}, 'ws', 'chat')).toEqual({ problem: 'off' })
  expect(await all.get(chatToCloud.GET_TARGETS)!({}, 'ws', 'chat')).toEqual({ state: 'off' })
  expect(await all.get(chatToCloud.GO_ON)!({}, 'move')).toBeNull()
  expect(await all.get(chatToCloud.STOP)!({}, 'move')).toBeNull()
  await expect(all.get(chatToCloud.SEND)!({}, { workspaceId: 'ws', sessionId: 'chat', target: TARGET, answers: {} })).rejects.toThrow('from here')
})

test('what a window sends is checked before the engine gets it (CLI-5)', async () => {
  const asked: unknown[] = []
  const note = (name: string) => async (...args: unknown[]) => { asked.push([name, ...args]); return null }
  const all = handlers({ overview: note('overview'), look: note('look'), targets: note('targets'), send: note('send'), goOn: note('goOn'), stop: note('stop') } as unknown as ChatsToCloud)
  const request = { workspaceId: 'ws', sessionId: 'chat', target: TARGET, answers: { k1: 'leave', k2: 'send' } }
  await all.get(chatToCloud.SEND)!({}, request)
  await all.get(chatToCloud.LOOK)!({}, 'ws', 'chat')
  await all.get(chatToCloud.GET_TARGETS)!({}, 'ws', 'chat')
  await all.get(chatToCloud.STOP)!({}, 'move')
  const good = [['send', request], ['look', 'ws', 'chat'], ['targets', 'ws', 'chat'], ['stop', 'move']]
  expect(asked).toEqual(good)

  const bad: unknown[] = [
    undefined, null, 'chat', {},
    { ...request, sessionId: '' },
    { ...request, sessionId: ['chat'] },
    { ...request, answers: { k1: 'maybe' } },
    { ...request, target: { ...TARGET, workspaceId: '../../orgs' } },
    { ...request, target: { ...TARGET, orgId: 'acme' } },
    { ...request, address: 'https://elsewhere.test' },
  ]
  for (const one of bad) await expect(all.get(chatToCloud.SEND)!({}, one)).rejects.toThrow()
  for (const channel of [chatToCloud.LOOK, chatToCloud.GET_TARGETS]) await expect(all.get(channel)!({}, 'ws', undefined)).rejects.toThrow()
  for (const channel of [chatToCloud.GO_ON, chatToCloud.STOP]) await expect(all.get(channel)!({}, { id: 'move' })).rejects.toThrow()
  expect(asked).toEqual(good)
})
