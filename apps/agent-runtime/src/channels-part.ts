/** People talk with the agents of an area in their chat program (CHN-1): the desk that takes what comes in and gives the answers, and the part that keeps it at work. docs/agents/channels.md is the page. */
import { ChannelDesk, type ChannelOfArea, ChannelProblem, type Talks } from '@nexgile/agent-runtime/channels'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { USUAL_MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import type { Network } from '@nexgile/agent-runtime/http'
import { type AreaSecrets, openSecret, referenceOf, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { getChannelSecret, setChannels, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { type ChannelSettings, placeOf, programOf } from './channel-programs.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface ChannelsBase {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys' | 'folder'>
  areaSettings: AreaSettingsNow
  store: Store
  secrets: Pick<AreaSecrets, 'readPlace'>
  network: Pick<Network, 'fetch'>
  /** The conversations to which they lead. */
  talks: Talks
  clock: Clock
  /** Of this machine, for tokens and signatures. */
  machineClock: Pick<Clock, 'now'>
  log: Log
}

/** Of a test. */
export interface ChannelsOf {
  /** The chat programs of each area in place of those of the settings. An area has them only when its settings switch `channels` on. */
  areas?: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** Other conversations than those of the Runtime. */
  talks?: Talks
  /** `ChannelDeskDeps.leaseMs` */
  leaseMs?: number
  /** Every bot that a page sets up talks with the made-up services at this address, as `madeUp` says it in the settings file. */
  madeUp?: string
}

/** Reads the secret of a bot anew each time that it signs in. Null: nobody has given one. */
export function channelSecrets({ settings: { encryptionKeys, folder }, store, secrets }: Pick<ChannelsBase, 'store' | 'secrets'> & { settings: Pick<Settings, 'encryptionKeys' | 'folder'> }) {
  return async (area: string, kind: string, settings: ChannelSettings, name: string): Promise<string | null> => {
    const place = placeOf(settings, name)
    if (place !== 'stored') return secrets.readPlace(area, `channels.${kind}.${name}`, referenceOf(place, folder), 'the bot cannot sign in, and nobody hears its answers')
    const kept = await store.inArea(area, (tx) => getChannelSecret(tx, kind, name), 'channels.secret')
    return kept && openSecret(encryptionKeys, ['channel_secret', area, kind, name], kept)
  }
}

export function createChannels(base: ChannelsBase, { areas: made, talks = base.talks, leaseMs, madeUp }: ChannelsOf = {}): { part: Part; channels: ChannelDesk } {
  const { settings, areaSettings, store, network, clock, machineClock, log } = base
  const { origin, path } = settings.address
  const secretIn = channelSecrets(base)
  const known = new Map<string, { settings: string; channel: ChannelOfArea['channel'] }>()

  /** The bots as the settings of the area name them now. One that stays the same keeps its token. */
  const channelsOf = (area: string): readonly ChannelOfArea[] =>
    made?.get(area) ?? (made ? [] : Object.entries(areaSettings.of(area, 'channels')).map(([kind, given]) => {
      const { agents, inChannels, ...own } = given
      const [name, text] = [JSON.stringify([area, kind]), JSON.stringify(own)]
      const before = known.get(name)
      const channel = before?.settings === text ? before.channel : programOf(kind)!.make(madeUp === undefined ? given : { ...given, madeUp }, {
        mostOfAFile: USUAL_MOST_OF_A_FILE,
        fetch: network.fetch,
        now: () => machineClock.now(),
        secretOf: (secret) => secretIn(area, kind, given, secret).catch((err: unknown) => {
          throw err instanceof SecretUnreadable ? new ChannelProblem(err.code === 'away' ? 'away' : 'login', `secret_${err.code}`) : err
        }),
      })
      known.set(name, { settings: text, channel })
      return { channel, agents, inChannels }
    }))

  const areas = new Map(settings.areas.filter(({ id }) => hasFeature(settings, id, 'channels')).map(({ id }) => [id, channelsOf(id)]))
  const channels = new ChannelDesk({ store, clock, log, keys: settings.encryptionKeys, talks, address: `${origin}${path}`, channels: areas, ...(leaseMs !== undefined && { leaseMs }) })
  const forget = areaSettings.onChange(({ areaId, names }) => {
    const kinds = names.flatMap((name) => (name.startsWith('channels.') ? [name.slice('channels.'.length)] : []))
    if (kinds.length === 0 || !areas.has(areaId)) return
    areas.set(areaId, channelsOf(areaId))
    for (const kind of kinds) void channels.lookAtBot(areaId, kind)
  })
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
        forget()
        stopped.abort()
        await work
      },
    },
  }
}
