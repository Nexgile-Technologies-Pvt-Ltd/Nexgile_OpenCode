import { expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { AllWork } from '../../all-work/service'
import type { HandlerDeps } from '../handler-deps'
import { HANDLED_CHANNELS, makeAllWork, registerAllWorkHandlers } from './all-work'

type Handler = (ctx: unknown, ...args: unknown[]) => Promise<unknown>
const { allWork } = RPC_CHANNELS

function handlers(work: AllWork | null): Map<string, Handler> {
  const all = new Map<string, Handler>()
  registerAllWorkHandlers({ handle: (channel: string, handler: Handler) => all.set(channel, handler) } as unknown as RpcServer, work)
  return all
}

test('a server that is not the desktop app has the channels, and no list (CLI-8)', async () => {
  const account = { getApiToken: async () => { throw new Error('asked') }, getProfile: async () => { throw new Error('asked') } }
  const deps = { platform: { logger: { info() {}, warn() {} } }, sessionManager: { chatsNow: () => [] } } as unknown as HandlerDeps
  expect(makeAllWork({} as RpcServer, deps, account, () => 'https://cloud.test')).toBeNull()

  const all = handlers(null)
  expect([...all.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
  expect(await all.get(allWork.LIST)!({}, true)).toMatchObject({ isOffered: false, waiting: 0, items: [] })
  expect(await all.get(allWork.FIND)!({}, 'invoices')).toEqual({ items: [], hasMore: false, failed: [] })
  expect(await all.get(allWork.REPLY)!({}, 'computer/ws/chat/a', 'a1', { isAllowed: true })).toEqual({ result: 'over' })
  expect(await all.get(allWork.AGAIN)!({})).toBeUndefined()
})

test('what a window sends is checked before anything happens (CLI-8)', async () => {
  const asked: unknown[] = []
  const note = (name: string) => async (...args: unknown[]) => { asked.push([name, ...args]); return null }
  const all = handlers({ list: note('list'), find: note('find'), reply: note('reply'), readAgain: note('again') } as unknown as AllWork)
  await all.get(allWork.LIST)!({}, 'yes')
  await all.get(allWork.FIND)!({}, '  invoices ')
  await all.get(allWork.REPLY)!({}, 'key', 'a1', { text: ' CSV ' })
  await all.get(allWork.REPLY)!({}, 'key', 'a1', { isAllowed: false })
  const good = [['list', false], ['find', 'invoices'], ['reply', 'key', 'a1', { text: 'CSV' }], ['reply', 'key', 'a1', { isAllowed: false }]]
  expect(asked).toEqual(good)

  for (const words of [undefined, '', '   ', 'x'.repeat(201), { words: 'a' }]) await expect(all.get(allWork.FIND)!({}, words)).rejects.toThrow()
  for (const answer of [undefined, 'yes', {}, { text: '' }, { text: '  ' }, { text: 'x'.repeat(10_001) }, { isAllowed: 'yes' }, { isAllowed: true, text: 'a' }, { isAllowed: true, forAll: true }]) {
    await expect(all.get(allWork.REPLY)!({}, 'key', 'a1', answer)).rejects.toThrow()
  }
  for (const [key, askId] of [['', 'a1'], ['key', ''], [undefined, 'a1'], ['key', { id: 'a1' }]]) await expect(all.get(allWork.REPLY)!({}, key, askId, { isAllowed: true })).rejects.toThrow()
  expect(asked).toEqual(good)
})
