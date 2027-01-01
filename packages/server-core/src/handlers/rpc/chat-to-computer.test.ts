import { expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { ChatsToComputer } from '../../chat-moves/to-computer'
import { HANDLED_CHANNELS, registerChatToComputerHandlers } from './chat-to-computer'

type Handler = (ctx: unknown, ...args: unknown[]) => Promise<unknown>
const { chatToComputer } = RPC_CHANNELS

function handlers(moves: ChatsToComputer | null): Map<string, Handler> {
  const all = new Map<string, Handler>()
  registerChatToComputerHandlers({ handle: (channel: string, handler: Handler) => all.set(channel, handler) } as unknown as RpcServer, moves)
  return all
}

const CHAT = { address: 'https://cloud.test', organisation: 'acme-dev', workspaceId: '01a2273d-97a2-7000-9e62-918f72541c92', chatId: '261231-brave-otter' }
const REQUEST = { chat: CHAT, spaceId: 'ws', place: { kind: 'beside', at: '/home/olivia/code/shop' } }

test('a server that is not the desktop app has the channels, offers nothing and brings nothing (CLI-6)', async () => {
  const all = handlers(null)
  expect([...all.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  expect(await all.get(chatToComputer.GET_OVERVIEW)!({})).toEqual({ offeredBy: [], coming: [] })
  expect(await all.get(chatToComputer.LOOK)!({}, CHAT)).toEqual({ state: 'problem', problem: 'off' })
  expect(await all.get(chatToComputer.FOLDER)!({}, CHAT, '/home/olivia/code')).toEqual({ places: [] })
  for (const channel of [chatToComputer.GO_ON, chatToComputer.STOP_STEP, chatToComputer.STOP]) expect(await all.get(channel)!({}, 'move')).toBeNull()
  await expect(all.get(chatToComputer.BRING)!({}, REQUEST)).rejects.toThrow('from here')
})

test('what a window sends, and with it a link, is checked before the engine gets it (CLI-6)', async () => {
  const asked: unknown[] = []
  const note = (name: string) => async (...args: unknown[]) => { asked.push([name, ...args]); return null }
  const all = handlers({ overview: note('overview'), look: note('look'), folder: note('folder'), bring: note('bring'), goOn: note('goOn'), stopStep: note('stopStep'), stop: note('stop') } as unknown as ChatsToComputer)
  await all.get(chatToComputer.LOOK)!({}, CHAT)
  await all.get(chatToComputer.FOLDER)!({}, CHAT, '/home/olivia/code')
  await all.get(chatToComputer.BRING)!({}, REQUEST)
  await all.get(chatToComputer.BRING)!({}, { ...REQUEST, place: null })
  await all.get(chatToComputer.STOP_STEP)!({}, 'move')
  const good = [['look', CHAT], ['folder', CHAT, '/home/olivia/code'], ['bring', REQUEST], ['bring', { ...REQUEST, place: null }], ['stopStep', 'move']]
  expect(asked).toEqual(good)

  const badChats: unknown[] = [
    undefined, null, 'chat', {},
    { ...CHAT, address: 'file:///etc' }, { ...CHAT, address: 'cloud.test' },
    { ...CHAT, workspaceId: '../../orgs' }, { ...CHAT, chatId: '' }, { ...CHAT, chatId: ['chat'] },
    { ...CHAT, token: 'mine' },
  ]
  for (const chat of badChats) {
    await expect(all.get(chatToComputer.LOOK)!({}, chat)).rejects.toThrow()
    await expect(all.get(chatToComputer.FOLDER)!({}, chat, '/home/olivia/code')).rejects.toThrow()
    await expect(all.get(chatToComputer.BRING)!({}, { ...REQUEST, chat })).rejects.toThrow()
  }
  for (const place of [undefined, 'beside', { kind: 'over', at: '/home' }, { kind: 'in', at: '' }, { kind: 'in', at: '/home', force: true }]) await expect(all.get(chatToComputer.BRING)!({}, { ...REQUEST, place })).rejects.toThrow()
  for (const channel of [chatToComputer.GO_ON, chatToComputer.STOP_STEP, chatToComputer.STOP]) await expect(all.get(channel)!({}, { id: 'move' })).rejects.toThrow()
  expect(asked).toEqual(good)
})
