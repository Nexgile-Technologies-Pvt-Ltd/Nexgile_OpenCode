/**
 * The Phone panel's channels (`phone`, MCH-8): the workspace's phones for the apps that it builds, which the cloud runner has. The desktop never
 * registers them. What each needs of the caller's role stands in `cloud-availability.ts`; who may do what while a member drives a phone is the host's to say.
 */
import { isPhoneSystem, phoneAction, RPC_CHANNELS, type BrowserPanelWatchOptions, type PhoneTakeoverAction } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { IPhonesHost } from '../phone-host-interface.ts'
import { browserPanelCallerOf } from './browser-pane.ts'

export const PHONE_CHANNELS = [RPC_CHANNELS.phone.STATE, RPC_CHANNELS.phone.START, RPC_CHANNELS.phone.STOP, RPC_CHANNELS.phone.TAKEOVER, RPC_CHANNELS.phone.DO, RPC_CHANNELS.phone.WATCH, RPC_CHANNELS.phone.UNWATCH, RPC_CHANNELS.phone.FRAME_ACK, RPC_CHANNELS.phone.INPUT] as const

const TAKEOVER_ACTIONS: readonly PhoneTakeoverAction[] = ['take-over', 'give-back', 'panel-closed']

export function registerPhoneHandlers(server: RpcServer, host: IPhonesHost): void {
  const named = (id: unknown) => {
    if (typeof id !== 'string' || !/^phone-\d$/.test(id)) throw new Error('There is no such phone.')
    return id
  }
  server.handle(RPC_CHANNELS.phone.STATE, () => host.state())
  server.handle(RPC_CHANNELS.phone.START, (ctx, system: unknown) => {
    if (!isPhoneSystem(system)) throw new Error('There is no phone with this system.')
    return host.start(system, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.phone.STOP, (ctx, id: unknown) => host.stop(named(id), browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.phone.TAKEOVER, (ctx, id: unknown, action: unknown) => {
    const known = TAKEOVER_ACTIONS.find(one => one === action)
    if (!known) throw new Error('The phone knows no such action.')
    host.takeover(named(id), known, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.phone.DO, (ctx, id: unknown, asked: unknown) => {
    const action = phoneAction(asked)
    if (!action) throw new Error('The phone cannot do this.')
    return host.act(named(id), action, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.phone.WATCH, (ctx, id: unknown, options?: BrowserPanelWatchOptions) => host.watch(named(id), options, browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.phone.UNWATCH, (ctx, id: unknown) => { host.unwatch(named(id), browserPanelCallerOf(ctx)) })
  server.handle(RPC_CHANNELS.phone.FRAME_ACK, (ctx, id: unknown, seq: unknown) => { host.frameAck(named(id), seq, browserPanelCallerOf(ctx)) })
  server.handle(RPC_CHANNELS.phone.INPUT, (ctx, id: unknown, input: unknown) => host.input(named(id), input, browserPanelCallerOf(ctx)))

  host.onState(state => pushTyped(server, RPC_CHANNELS.phone.STATE_CHANGED, { to: 'all' }, state))
  host.onFrame((clientId, id, frame) => pushTyped(server, RPC_CHANNELS.phone.FRAME, { to: 'client', clientId }, id, frame))
}
