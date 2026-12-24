import { describe, expect, it } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '../../transport/types'
import type { HandlerDeps } from '../handler-deps'
import { registerSettingsHandlers } from './settings'

/** The drafts handlers, over the test run's own configuration folder. */
function harness() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const log = { info() {}, warn() {}, error() {}, debug() {} }
  registerSettingsHandlers(server, { platform: { logger: log } } as unknown as HandlerDeps)
  return (channel: string, principal: Principal | undefined, ...args: unknown[]) => {
    const context: RequestContext = { clientId: 'client-1', workspaceId: 'ws', webContentsId: null, ...(principal ? { principal } : {}) }
    return handlers.get(channel)!(context, ...args)
  }
}

const member = (sub: string, name: string) => ({ kind: 'person', sub, name }) as Principal
const { GET, SET, DELETE, GET_ALL } = RPC_CHANNELS.drafts

describe('drafts in a workspace several people share', () => {
  const dana = member('member-dana', 'Dana')
  const ines = member('member-ines', 'Ines')

  it('keeps each member\'s own: nobody reads, changes or deletes what another one has not sent', async () => {
    const call = harness()
    await call(SET, dana, 'chat', { text: 'only for Dana' })
    expect(await call(GET, ines, 'chat')).toBeNull()
    expect(await call(GET_ALL, ines)).toEqual({})

    await call(SET, ines, 'chat', { text: 'Ines writes too' })
    await call(DELETE, ines, 'chat')
    expect(await call(GET_ALL, dana)).toEqual({ chat: { text: 'only for Dana' } })
  })

  it('leaves the desktop\'s one person as they were, and gives no member those drafts', async () => {
    const call = harness()
    await call(SET, undefined, 'desk', { text: 'on my computer' })
    expect(await call(GET, undefined, 'desk')).toEqual({ text: 'on my computer' })
    expect(await call(GET, ines, 'desk')).toBeNull()
  })
})
