import { describe, expect, it } from 'bun:test'
import { RPC_CHANNELS, SYSTEM_PACKAGES_MAX, type WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { IContainersHost } from '../containers-host-interface.ts'
import { registerContainersHandlers } from './containers.ts'

const STATE: WorkspaceMachineState = {
  docker: { status: 'ready', memoryMb: 2048, diskGb: 8, diskBytes: 0, ports: [] },
  packages: { status: 'ready', names: ['jq'], bytes: 10 },
}
const CONTEXT = { principal: { sub: 'u-1' } } as unknown as RequestContext

function serve() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: unknown[][] = []
  const asked: unknown[][] = []
  const listeners: Array<(state: WorkspaceMachineState) => void> = []
  const did = (...what: unknown[]) => { asked.push(what); return Promise.resolve(STATE) }
  const host: IContainersHost = {
    state: () => STATE,
    setOn: (...a) => did('setOn', ...a), reset: (...a) => did('reset', ...a),
    addPackages: (...a) => did('add', ...a), removePackages: (...a) => did('remove', ...a), resetPackages: (...a) => did('resetPackages', ...a),
    onState: listener => { listeners.push(listener) },
  }
  registerContainersHandlers({
    handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) },
    push: (channel: string, target: unknown, ...args: unknown[]) => { pushed.push([channel, target, ...args]) },
  } as unknown as RpcServer, host)
  const call = async (channel: string, ...args: unknown[]) => await handlers.get(channel)!(CONTEXT, ...args) as unknown
  return { call, asked, pushed, change: () => { for (const listener of listeners) listener(STATE) } }
}

describe('the channels of Docker and the system packages of a workspace', () => {
  it('tells the state, and every change of it to all members', async () => {
    const { call, pushed, change } = serve()
    expect(await call(RPC_CHANNELS.containers.STATE)).toEqual(STATE)
    expect(pushed).toEqual([])
    change()
    expect(pushed).toEqual([[RPC_CHANNELS.containers.STATE_CHANGED, { to: 'all' }, STATE]])
  })

  it('passes on what was asked for and by whom, and each package once', async () => {
    const { call, asked } = serve()
    expect(await call(RPC_CHANNELS.containers.SET_ON, false)).toEqual(STATE)
    await call(RPC_CHANNELS.containers.RESET)
    await call(RPC_CHANNELS.containers.ADD_PACKAGES, ['libvips', 'postgresql-client', 'libvips'])
    await call(RPC_CHANNELS.containers.REMOVE_PACKAGES, ['g++'])
    await call(RPC_CHANNELS.containers.RESET_PACKAGES)
    expect(asked).toEqual([['setOn', false, 'u-1'], ['reset', 'u-1'], ['add', ['libvips', 'postgresql-client'], 'u-1'], ['remove', ['g++'], 'u-1'], ['resetPackages', 'u-1']])
  })

  it('refuses what is no switch and no name of a package before the host hears of it', async () => {
    const { call, asked } = serve()
    for (const isOn of [undefined, null, 'true', 1, {}]) await expect(call(RPC_CHANNELS.containers.SET_ON, isOn)).rejects.toThrow('Docker is either on or off.')
    for (const channel of [RPC_CHANNELS.containers.ADD_PACKAGES, RPC_CHANNELS.containers.REMOVE_PACKAGES]) {
      for (const names of [undefined, 'jq', [], Array.from({ length: SYSTEM_PACKAGES_MAX + 1 }, (_, i) => `package${i}`)]) {
        await expect(call(channel, names)).rejects.toThrow(`Name 1 to ${SYSTEM_PACKAGES_MAX} packages.`)
      }
      for (const name of ['-o', '--root=/', 'a b', 'jq;id', '../x', './x.deb', '$(id)', '', 7, null, 'x'.repeat(300)]) {
        await expect(call(channel, ['jq', name])).rejects.toThrow('is not the name of a package.')
      }
    }
    expect(asked).toEqual([])
  })
})
