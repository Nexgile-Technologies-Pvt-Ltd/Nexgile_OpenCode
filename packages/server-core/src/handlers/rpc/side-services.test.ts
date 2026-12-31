import { describe, expect, it } from 'bun:test'
import { RPC_CHANNELS, usualChoice, type SideServiceChoice, type SideServicesState } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { ISideServicesHost } from '../side-services-host-interface.ts'
import { registerSideServicesHandlers } from './side-services.ts'

const STATE: SideServicesState = { isOffered: true, services: [] }
const CONTEXT = { principal: { sub: 'u-1' } } as unknown as RequestContext
const CHOICE: SideServiceChoice = { isOn: true, version: '16', port: 5432, fill: 'db/seed.sql', variables: ['SHOP_DATABASE_URL'] }
const { STATE: READ, SET, EMPTY, LOG, STATE_CHANGED } = RPC_CHANNELS.sideServices

function serve() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: unknown[][] = []
  const asked: unknown[][] = []
  const listeners: Array<(state: SideServicesState) => void> = []
  const did = (...what: unknown[]) => { asked.push(what); return STATE }
  const host: ISideServicesHost = {
    state: () => STATE, set: (...a) => did('set', ...a), empty: (...a) => did('empty', ...a), log: kind => [`${kind} is ready`], onState: listener => { listeners.push(listener) },
  }
  registerSideServicesHandlers({
    handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) },
    push: (channel: string, target: unknown, ...args: unknown[]) => { pushed.push([channel, target, ...args]) },
  } as unknown as RpcServer, host)
  const call = async (channel: string, ...args: unknown[]) => await handlers.get(channel)!(CONTEXT, ...args) as unknown
  return { call, asked, pushed, change: () => { for (const listener of listeners) listener(STATE) } }
}

describe('the channels of the databases beside a workspace', () => {
  it('tells the state and the log, and every change to all members', async () => {
    const { call, pushed, change } = serve()
    expect(await call(READ)).toEqual(STATE)
    expect(await call(LOG, 'redis')).toEqual({ lines: ['redis is ready'] })
    change()
    expect(pushed).toEqual([[STATE_CHANGED, { to: 'all' }, STATE]])
  })

  it('passes on what was chosen, by whom, and what the person had seen; nothing else that came with it', async () => {
    const { call, asked } = serve()
    await call(SET, 'postgres', { ...CHOICE, status: 'ready', password: 'x' })
    await call(SET, 'mysql', usualChoice('mysql'), { ...usualChoice('mysql'), bytes: 9 })
    await call(EMPTY, 'redis')
    expect(asked).toEqual([['set', 'postgres', CHOICE, 'u-1', undefined], ['set', 'mysql', usualChoice('mysql'), 'u-1', usualChoice('mysql')], ['empty', 'redis', 'u-1']])
  })

  it('refuses what is none of the three and what is no choice before the host hears of it', async () => {
    const { call, asked } = serve()
    for (const channel of [SET, EMPTY, LOG]) {
      for (const kind of [undefined, null, 'mongo', 'toString', '__proto__', 1, {}, ['redis']]) await expect(call(channel, kind, CHOICE)).rejects.toThrow('There is PostgreSQL, MySQL and Redis.')
    }
    const wrong = [undefined, null, 'on', [], {}, { ...CHOICE, isOn: 1 }, { ...CHOICE, version: 16 }, { ...CHOICE, port: '5432' }, { ...CHOICE, fill: null }, { ...CHOICE, fill: 'x'.repeat(501) }, { ...CHOICE, variables: 'A' }, { ...CHOICE, variables: [1] }, { ...CHOICE, variables: ['x'.repeat(101)] }, { ...CHOICE, variables: Array.from({ length: 11 }, (_, i) => `A${i}`) }]
    for (const choice of wrong) await expect(call(SET, 'postgres', choice)).rejects.toThrow('A database is chosen with')
    await expect(call(SET, 'postgres', CHOICE, 'seen')).rejects.toThrow('A database is chosen with')
    expect(asked).toEqual([])
  })
})
