/**
 * The Screen panel's channels (`screen`, MCH-7): the workspace's screen for programs that are no web page, which the
 * cloud runner has. The desktop never registers them. What each needs of the caller's role stands in
 * `cloud-availability.ts`; who may do what while a member drives the screen is the host's to say.
 */
import { RPC_CHANNELS, type BrowserPanelWatchOptions, type ScreenSize, type ScreenTakeoverAction } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { IScreenHost } from '../screen-host-interface.ts'
import { browserPanelCallerOf } from './browser-pane.ts'

export const SCREEN_CHANNELS = [
  RPC_CHANNELS.screen.STATE,
  RPC_CHANNELS.screen.START,
  RPC_CHANNELS.screen.STOP,
  RPC_CHANNELS.screen.TAKEOVER,
  RPC_CHANNELS.screen.SET_SIZE,
  RPC_CHANNELS.screen.COPY,
  RPC_CHANNELS.screen.WATCH,
  RPC_CHANNELS.screen.UNWATCH,
  RPC_CHANNELS.screen.FRAME_ACK,
  RPC_CHANNELS.screen.INPUT,
] as const

const TAKEOVER_ACTIONS: readonly ScreenTakeoverAction[] = ['take-over', 'give-back', 'panel-closed']

export function registerScreenHandlers(server: RpcServer, host: IScreenHost): void {
  server.handle(RPC_CHANNELS.screen.STATE, () => host.state())
  server.handle(RPC_CHANNELS.screen.START, ctx => host.start(browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.screen.STOP, ctx => host.stop(browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.screen.TAKEOVER, (ctx, action: unknown) => {
    const known = TAKEOVER_ACTIONS.find(one => one === action)
    if (!known) throw new Error('The screen knows no such action.')
    host.takeover(known, browserPanelCallerOf(ctx))
  })
  server.handle(RPC_CHANNELS.screen.SET_SIZE, (ctx, size: unknown) => host.setSize(size as ScreenSize, browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.screen.COPY, ctx => host.copy(browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.screen.WATCH, (ctx, options?: BrowserPanelWatchOptions) => host.watch(options, browserPanelCallerOf(ctx)))
  server.handle(RPC_CHANNELS.screen.UNWATCH, (ctx) => { host.unwatch(browserPanelCallerOf(ctx)) })
  server.handle(RPC_CHANNELS.screen.FRAME_ACK, (ctx, seq: unknown) => { host.frameAck(seq, browserPanelCallerOf(ctx)) })
  server.handle(RPC_CHANNELS.screen.INPUT, (ctx, input: unknown) => host.input(input, browserPanelCallerOf(ctx)))

  host.onState(state => pushTyped(server, RPC_CHANNELS.screen.STATE_CHANGED, { to: 'all' }, state))
  host.onFrame((clientId, frame) => pushTyped(server, RPC_CHANNELS.screen.FRAME, { to: 'client', clientId }, frame))
}
