/** People talk with the agents of an area in their chat program (CHN-1): the desk that takes what comes in and gives the answers, and the part that keeps it at work. docs/agents/channels.md is the page. */
import { type Asks, ChannelDesk, type ChannelOfArea, ChannelProblem, type Talks, type WaitsForPerson } from '@nexgile/agent-runtime/channels'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { eachOf } from '@nexgile/agent-runtime/clock'
import type { BotOfChannel } from '@nexgile/agent-runtime/connectors'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { USUAL_MOST_OF_A_FILE } from '@nexgile/agent-runtime/files'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import { type AreaSecrets, openSecret, referenceOf, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { inboxLink, namesOf } from '@nexgile/agent-runtime/people'
import { addChannels, type AreaTx, asViewer, hiddenClasses, countInbox, getChannelSecret, listChannelAgreements, listInbox, type PersonInArea, setAskingChannels, setChannels, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { PartsInProgram } from './area-settings-part.ts'
import { KEEP_GROUP_ROLES_DAYS } from './cleaning.ts'
import { type ChannelSettings, eventsAddress, placeOf, programOf } from './channel-programs.ts'
import { hasFeature } from './features.ts'
import { type AnswersThere, asksThere, NOTHING_THERE } from './inbox/cards/settings.ts'
import type { Log } from './log.ts'
import { AfterParts } from './new-parts/where-on.ts'
import { AREAS_AT_ONCE, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface ChannelsBase {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys' | 'folder'>
  areaSettings: AreaSettingsNow
  newParts: Pick<PartsInProgram, 'rests'>
  store: Store
  secrets: Pick<AreaSecrets, 'readPlace'>
  network: Pick<OpenNetwork, 'fetch' | 'socket'>
  /** The conversations to which they lead. */
  talks: Talks
  /** What waits for people, for those who may answer it there. */
  asks(there: (areaId: string, kind: string) => AnswersThere): Asks
  classes: ClassDesk
  clock: Clock
  /** Of this machine, for tokens and signatures. */
  machineClock: Pick<Clock, 'now'>
  log: Log
}

/** Of a test. */
export interface ChannelsOf {
  /** The chat programs of an area in place of those of its settings. It has them only when they switch `channels` on. */
  areas?: ReadonlyMap<string, readonly ChannelOfArea[]>
  /** What people may answer in each of `areas`. Nothing without it. */
  answers?: AnswersThere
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

/** Whether an administrator has said yes to this chat program, where it needs that. */
export const mayBeUsed = async (tx: AreaTx, kind: string): Promise<boolean> => !programOf(kind)?.needsYes || (await listChannelAgreements(tx)).some((one) => one.kind === kind)

/** The secret of a channel with which its bot asks the chat program for something. */
const BOT_KEY = 'botToken'
/** A ready connection can sign in as the bot of a channel (`sign_in: channel`), so that nobody enters its key twice. What stops the bot stops the connection too. */
export function botsOfChannels({ settings, areaSettings, store, secrets }: Pick<ChannelsBase, 'settings' | 'areaSettings' | 'store' | 'secrets'>, { madeUp: everywhere }: Pick<ChannelsOf, 'madeUp'> = {}) {
  const secretIn = channelSecrets({ settings, store, secrets })
  return async (area: string, kind: string): Promise<BotOfChannel | null> => {
    const all = hasFeature(settings, area, 'channels') ? areaSettings.of(area, 'channels') : {}
    if (!Object.hasOwn(all, kind) || !(await store.inArea(area, (tx) => mayBeUsed(tx, kind), 'channels.agreed'))) return null
    const [key, madeUp] = [await secretIn(area, kind, all[kind]!, BOT_KEY), everywhere ?? all[kind]!.madeUp]
    return key === null ? null : { key, ...(madeUp !== undefined && { madeUp }) }
  }
}

export interface ChannelsHere {
  part: Part
  channels: ChannelDesk
  /** After an administrator has said yes to a chat program, or has taken that back. */
  setAsking(areaId: string): Promise<void>
}

export function createChannels(base: ChannelsBase, { areas: made, answers = NOTHING_THERE, talks = base.talks, leaseMs, madeUp }: ChannelsOf = {}): ChannelsHere {
  const { settings, areaSettings, newParts, store, network, clock, machineClock, log } = base
  const address = `${settings.address.origin}${settings.address.path}`
  const secretIn = channelSecrets(base)
  const known = new Map<string, { settings: string; channel: ChannelOfArea['channel'] }>()

  const isOn = (area: string): boolean => hasFeature(settings, area, 'channels')
  const rests = (area: string): boolean => newParts.rests(area, 'channels')
  /** Where the part rests, the bots that somebody has set up on the page are still there, and say so to whoever writes to them. */
  const settingsOf = (area: string): Readonly<Record<string, ChannelSettings>> => {
    if (isOn(area)) return areaSettings.of(area, 'channels')
    const kept = [...areaSettings.stored(area).values()].flatMap(({ row, kind, not }): Array<[string, ChannelSettings]> => {
      const reading = kind?.id === 'channels' && not?.why === 'off' && row.value !== null ? kind.kind.read(area, row.value, kind.key) : null
      return reading?.ok ? [[kind!.key!, reading.value as ChannelSettings]] : []
    })
    return { ...areaSettings.ownOf(area, 'channels'), ...Object.fromEntries(kept) }
  }

  /** The bots as the settings of the area name them now. One that stays the same keeps its token. */
  const channelsOf = (area: string): readonly ChannelOfArea[] =>
    made?.get(area) ?? Object.entries(settingsOf(area)).map(([kind, given]) => {
      const { agents, inChannels = false, approvals, alsoForGood, questions, tellsWhatWaits, ...own } = given
      const [name, text] = [JSON.stringify([area, kind]), JSON.stringify(own)]
      const before = known.get(name)
      const channel = before?.settings === text ? before.channel : programOf(kind)!.make(madeUp === undefined ? given : { ...given, madeUp }, {
        mostOfAFile: USUAL_MOST_OF_A_FILE,
        fetch: network.fetch,
        socket: network.socket,
        now: () => machineClock.now(),
        events: eventsAddress(settings.address, area, kind),
        async secretOf(secret) {
          if (!(await store.inArea(area, (tx) => mayBeUsed(tx, kind), 'channels.agreed'))) return null
          // another copy of the program may have given this bot another secret a moment ago. That of another bot is for the channel that comes in its place
          await areaSettings.look().catch(() => {})
          const [now, { bot }] = [settingsOf(area)[kind] ?? given, programOf(kind)!]
          if (bot !== undefined && now[bot] !== given[bot]) throw new ChannelProblem('away', 'bot_changed')
          return secretIn(area, kind, now, secret).catch((err: unknown) => {
            throw err instanceof SecretUnreadable ? new ChannelProblem(err.code === 'away' ? 'away' : 'login', `secret_${err.code}`) : err
          })
        },
      })
      known.set(name, { settings: text, channel })
      return { channel, agents, inChannels }
    })

  /** What stands in the inbox of a person, for the page that some chat programs have for each of them. There is no case and no amount in it. */
  const waitsFor = (area: string, person: PersonInArea, most: number): Promise<WaitsForPerson> => {
    const asked = { personId: person.id, who: namesOf(person) }
    return asViewer({ hidden: hiddenClasses([[area, base.classes.hiddenFrom(area, new Set(person.roles))]]) }, () => store.inArea(area, async (tx) => {
      const [entries, count] = [await listInbox(tx, { ...asked, timeZone: settings.areas.find(({ id }) => id === area)!.timeZone, limit: most }), await countInbox(tx, asked)]
      return { entries: entries.map(({ id, title, until }) => ({ title, until, link: inboxLink(address, area, id) })), more: Math.max(0, count - entries.length), link: inboxLink(address, area) }
    }, 'channels.waits_for'))
  }

  /** One that the settings do not name any more takes no answer either. */
  const answersIn = (area: string, kind: string): AnswersThere => {
    if (made?.has(area)) return answers
    const all = isOn(area) ? areaSettings.of(area, 'channels') : {}
    return Object.hasOwn(all, kind) ? { ...NOTHING_THERE, ...all[kind] } : NOTHING_THERE
  }
  /** Those who are asked get cards there. Every copy of the Runtime does this once it knows the settings, so no card stays as an older one has made it. */
  const setAsking = (area: string): Promise<void> =>
    store.inArea(area, async (tx) => {
      const kinds: string[] = []
      for (const { channel: { kind, takesCards } } of isOn(area) ? (areas.get(area) ?? []) : []) if (takesCards && asksThere(answersIn(area, kind)) && (await mayBeUsed(tx, kind))) kinds.push(kind)
      await setAskingChannels(tx, kinds, clock.now())
    }, 'channels.set_asking')

  const stopped = new AbortController()
  const after = new AfterParts({ clock, log, signal: stopped.signal })
  const hasBots = (area: string): boolean => isOn(area) || rests(area)
  const areas = new Map(settings.areas.filter(({ id }) => hasBots(id)).map(({ id }) => [id, channelsOf(id)]))
  const channels = new ChannelDesk({ store, classes: base.classes, clock, log, keys: settings.encryptionKeys, talks, asks: base.asks(answersIn), address, channels: areas, rests, look: () => areaSettings.look(), waitsFor, rolesEndAfterDays: KEEP_GROUP_ROLES_DAYS, ...(leaseMs !== undefined && { leaseMs }) })
  const forget = areaSettings.onChange(({ areaId, names }) => {
    const kinds = names.flatMap((name) => (name.startsWith('channels.') ? [name.slice('channels.'.length)] : []))
    const isPart = names.some((name) => name.startsWith('parts.'))
    if (kinds.length === 0 && !isPart) return
    const before = areas.get(areaId) ?? []
    if (hasBots(areaId)) areas.set(areaId, channelsOf(areaId))
    else areas.delete(areaId)
    if (isPart) begin()
    if (before.length === 0 && !areas.has(areaId)) return
    for (const { channel } of before) if (!areas.get(areaId)?.some((one) => one.channel === channel)) void channel.leave?.().catch((error: unknown) => log.warn('channels.not_left', { area: areaId, channel: channel.kind, error: error instanceof Error ? error.name : 'unknown' }))
    for (const kind of kinds) void channels.lookAtBot(areaId, kind)
    if (isPart) return after.do(`channels:${areaId}`, async () => {
      await store.inArea(areaId, (tx) => addChannels(tx, (areas.get(areaId) ?? []).map(({ channel }) => channel.kind), clock.now()), 'channels.set')
      await setAsking(areaId)
    })
    void setAsking(areaId).catch((error: unknown) => log.warn('channels.not_asking', { area: areaId, error: error instanceof Error ? error.name : 'unknown' }))
  })
  let work: Promise<void> | null = null
  let isStarted = false
  /** Until an area has channels, nothing works here. */
  const begin = (): void => {
    if (!isStarted || areas.size === 0) return
    if (work) channels.wake()
    else work = channels.run(stopped.signal)
  }
  /** Those that somebody has set up on the page stay known, also while their part or the page rests: with their row an administrator's yes would go. */
  const toKeep = (area: string): string[] => [...new Set([
    ...(areas.get(area) ?? []).map(({ channel }) => channel.kind),
    ...[...areaSettings.stored(area).values()].flatMap(({ row, kind }) => (kind?.id === 'channels' && row.value !== null ? [kind.key!] : [])),
  ])]
  return {
    channels, setAsking,
    part: {
      name: 'channels',
      start: async () => {
        await eachOf(settings.areas, AREAS_AT_ONCE, ({ id }) => store.inArea(id, (tx) => setChannels(tx, toKeep(id), clock.now()), 'channels.set'))
        await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id }) => void (await setAsking(id)))
        isStarted = true
        begin()
      },
      stop: async () => {
        forget()
        stopped.abort()
        await Promise.all([work, after.idle()])
      },
    },
  }
}
