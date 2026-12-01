/**
 * Which methods and channels the web host offers the shared screens (WEB-02 step 8), from
 * `METHOD_DISPOSITIONS`, RUN-10's channel table and the channels the runner registered:
 *
 * - a `browser` method is always offered (its channel too, so `useNotifications` sees
 *   `notification:show`), except one built on a runner channel (`whenChannel`, WEB-09's
 *   `savePdfFile`), which is offered while the runner offers that channel;
 * - a `runner` method is offered when the runner registered its channel;
 * - a `hidden` method is offered only once RUN-10's table marks its `showWhenChannel` runner and
 *   available and the runner registered it, or, with `devRunner: 'runner'`, on the development
 *   server (no channel guard there). Asking the table as well keeps the development server a true
 *   preview of the cloud: it registers every channel server-core handles, offered or not.
 *
 * A cloud runner registers every handler behind its channel guard, so the runner's handshake alone
 * cannot say what the cloud offers; the table can. The shared app is mounted only after the
 * handshake (WEB-01), because the client answers `true` for every channel before it.
 */
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { CLOUD_CHANNELS, cloudChannel, isAvailableOnRunner, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { METHOD_DISPOSITIONS, methodChannel, type Disposition } from './method-dispositions'

/** The runner the page talks to: the development server (WEB-01) or a cloud runner (WEB-05). */
export type RunnerKind = 'dev-runner' | 'cloud-runner'

export interface RunnerChannels {
  isChannelAvailable(channel: string): boolean
}

export interface WebHostAvailability {
  readonly runnerKind: RunnerKind
  /** Whether the method (`getUpdateInfo`, `browserPane.list`) works in this tab now. */
  isMethodAvailable(method: string): boolean
  /** Whether a channel is offered: through one of its methods, or the runner's own offer. */
  isChannelAvailable(channel: string): boolean
  /** Whether a hidden method is shown after all (its channel came back, or the development server). */
  isHiddenShown(method: string, disposition: Disposition): boolean
}

/** The methods of each channel (a channel can have more than one, `onboarding:getAuthState`). */
const METHODS_BY_CHANNEL: ReadonlyMap<string, readonly string[]> = (() => {
  const byChannel = new Map<string, string[]>()
  for (const [method, entry] of Object.entries(CHANNEL_MAP)) {
    const list = byChannel.get(entry.channel) ?? []
    list.push(method)
    byChannel.set(entry.channel, list)
  }
  return byChannel
})()

export function createAvailability(
  runner: RunnerChannels,
  runnerKind: RunnerKind,
  /** RUN-10's table (a test passes its own) */
  table: Readonly<Record<string, CloudChannelEntry>> = CLOUD_CHANNELS,
): WebHostAvailability {
  const offeredByRunner = (channel: string) => runner.isChannelAvailable(channel)

  const isHiddenShown = (method: string, disposition: Disposition): boolean => {
    if (disposition.kind !== 'hidden') return false
    const channel = methodChannel(method)
    if (disposition.devRunner === 'runner' && runnerKind === 'dev-runner' && channel) return offeredByRunner(channel)
    if (disposition.showWhenChannel) return isAvailableOnRunner(disposition.showWhenChannel, table) && offeredByRunner(disposition.showWhenChannel)
    return false
  }

  const isMethodAvailable = (method: string): boolean => {
    const disposition = (METHOD_DISPOSITIONS as Readonly<Record<string, Disposition | undefined>>)[method]
    if (!disposition) return false
    if (disposition.kind === 'browser') {
      return disposition.whenChannel ? isAvailableOnRunner(disposition.whenChannel, table) && offeredByRunner(disposition.whenChannel) : true
    }
    if (disposition.kind === 'runner') {
      const channel = methodChannel(method)
      return channel ? offeredByRunner(channel) : true
    }
    return isHiddenShown(method, disposition)
  }

  const isChannelAvailable = (channel: string): boolean => {
    const methods = METHODS_BY_CHANNEL.get(channel)
    if (methods) return methods.some(isMethodAvailable)
    // A channel no method calls (a client capability, a push the screens listen for directly):
    // the cloud offers it only where the table says so
    const entry = cloudChannel(channel, table)
    if (entry && entry.host !== 'web' && !isAvailableOnRunner(channel, table)) return false
    return offeredByRunner(channel)
  }

  return { runnerKind, isMethodAvailable, isChannelAvailable, isHiddenShown }
}
