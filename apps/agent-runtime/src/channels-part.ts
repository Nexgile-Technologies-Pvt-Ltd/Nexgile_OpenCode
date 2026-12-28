/** People talk with the agents of an area in their chat program (CHN-1): the desk that takes what comes in and gives the answers, and the part that keeps it at work. docs/agents/channels.md is the page. */
import { ChannelDesk, type ChannelOfArea, type Talks } from '@nexgile/agent-runtime/channels'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { setChannels, type Store } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface ChannelsBase {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys'>
  store: Store
  /** The conversations to which they lead. */
  talks: Talks
  clock: Clock
  log: Log
}

/** The chat programs of each area. An area has them only when its settings switch `channels` on. */
export interface ChannelsOf {
  areas: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** Other conversations than those of the Runtime, in a test. */
  talks?: Talks
  /** `ChannelDeskDeps.leaseMs`, for a test. */
  leaseMs?: number
}

/** No area has channels. Each chat program (CHN-2 to CHN-4) brings its settings with it. */
const NONE: ChannelsOf = { areas: new Map() }

export function createChannels({ settings, store, talks: own, clock, log }: ChannelsBase, { areas: all, talks = own, leaseMs }: ChannelsOf = NONE): { part: Part; channels: ChannelDesk } {
  const { origin, path } = settings.address
  const areas = new Map(settings.areas.filter(({ id }) => hasFeature(settings, id, 'channels')).map(({ id }) => [id, all.get(id) ?? []]))
  const channels = new ChannelDesk({ store, clock, log, keys: settings.encryptionKeys, talks, address: `${origin}${path}`, channels: areas, ...(leaseMs !== undefined && { leaseMs }) })
  const stopped = new AbortController()
  let work = Promise.resolve()
  return {
    channels,
    part: {
      name: 'channels',
      start: async () => {
        for (const { id } of settings.areas) await store.inArea(id, (tx) => setChannels(tx, (areas.get(id) ?? []).map(({ channel }) => channel.kind), clock.now()), 'channels.set')
        if (areas.size > 0) work = channels.run(stopped.signal)
      },
      stop: async () => {
        stopped.abort()
        await work
      },
    },
  }
}
