/**
 * How an administrator sets up a chat program on a page (CHN-2, #1990): what the settings say of it, the secrets of its bot in the same step, and
 * whether the chat program can reach this Runtime at all. docs/agents/channels.md is the page.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { ChannelDesk } from '@nexgile/agent-runtime/channels'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type LookUp, lookUp, type NotOutside, overProxy, whereItLeads } from '@nexgile/agent-runtime/http'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { type AreaSecrets, sealSecret, SecretUnreadable, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, dropChannelSecret, listChannels, listChannelSecrets, putChannelSecret, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { writeChannel } from './area-settings/channels.ts'
import { type AppAbout, type ChannelProgram, type ChannelSettings, eventsAddress, placeOf, PROGRAMS, programOf } from './channel-programs.ts'
import { channelSecrets } from './channels-part.ts'
import { NOTHING_THERE } from './inbox/cards/settings.ts'
import type { Settings } from './settings.ts'

/** So long the page waits for whoever knows where the name of the Runtime leads. */
const LOOK_UP_MS = 2_000

export interface ShownSecret {
  name: string
  /** `elsewhere`: the settings file names its place, and nobody gives it here. */
  state: 'kept' | 'missing' | 'elsewhere'
  changedBy: { id: string; name: string } | null
  changedAt: Date | null
  /** Until when it holds, where it says so itself. */
  until: Date | null
}

/**
 * Whether the chat program can send its events here. `seen`: it has. `open`: nothing speaks against it, and nothing has come yet. Else why
 * probably not: the address has no encryption, it leads into the network of the company, or nobody knows the name.
 */
export type ChannelReach = 'seen' | 'open' | NotOutside

export interface ShownChannel {
  title: string
  /** Null: nobody has set it up. */
  from: 'file' | 'page' | null
  /** The number of its newest change on a page, also of one that took it away. */
  change: number | null
  /** As the settings file writes them, without the places of the secrets. */
  settings: JsonObject | null
  secrets: ShownSecret[]
  /** Whether the bot can sign in with them. */
  isReady: boolean
  /** The service that people sign in to is one that the chat program knows them by. */
  canKnowPeople: boolean
  /** There is a file for the administrator of the chat program. */
  hasAppFile: boolean
  /** Opens the chat program with this file filled in. Null: it has no such page, or nobody has set it up here. */
  appLink: string | null
  /** What the app may do there. */
  rights: string[]
  reach: ChannelReach
}

export interface ChannelToSave {
  kind: string
  /** As the settings file writes them. */
  settings: JsonObject
  /** By their names. What is not here stays. */
  secrets: Readonly<Record<string, string>>
  replaces: number | null
  reason: string
  by: string
}
export type ChannelAnswer = { kind: 'saved'; number: number | null; proposal: string | null } | { kind: 'wrong_secret'; name: string; message: string } | (SettingAnswer & { kind: 'refused' })
export type SecretAnswer = { kind: 'kept' | 'no_channel' | 'elsewhere' } | { kind: 'wrong_secret'; name: string; message: string }

export interface SavedChannelsOptions {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys' | 'folder' | 'signIn'>
  areaSettings: AreaSettingsNow
  store: Store
  desk: Pick<SettingsDesk, 'one' | 'change'>
  secrets: Pick<AreaSecrets, 'readPlace'>
  channels: Pick<ChannelDesk, 'lookAtBot'>
  clock: Pick<Clock, 'now'>
  lookup?: LookUp
}

export class SavedChannels {
  private readonly secretIn: ReturnType<typeof channelSecrets>

  constructor(private readonly options: SavedChannelsOptions) {
    this.secretIn = channelSecrets(options)
  }

  private of(areaId: string, kind: string) {
    const all = this.options.areaSettings.of(areaId, 'channels')
    return Object.hasOwn(all, kind) ? all[kind]! : null
  }

  /** The chat programs whose bot lacks a secret that it needs to sign in. */
  async withoutSecret(areaId: string): Promise<Set<string>> {
    const kept = await this.options.store.inArea(areaId, listChannelSecrets, 'channels.without_secret')
    const has = (kind: string, now: ChannelSettings, name: string): boolean => Object.hasOwn(programOf(kind)!.secrets, name) && (placeOf(now, name) !== 'stored' || kept.some((one) => one.kind === kind && one.name === name))
    return new Set(Object.entries(this.options.areaSettings.of(areaId, 'channels')).filter(([kind, now]) => !programOf(kind)!.isReady((name) => has(kind, now, name), now)).map(([kind]) => kind))
  }

  /** Those that nobody has set up. */
  others(areaId: string): Array<{ channel: string; title: string }> {
    return Object.entries(PROGRAMS).flatMap(([channel, { title }]) => (this.of(areaId, channel) ? [] : [{ channel, title }]))
  }

  /** Null: this program knows no such chat program. */
  async get(areaId: string, kind: string): Promise<ShownChannel | null> {
    const { areaSettings, desk, settings, store } = this.options
    const program = programOf(kind)
    if (!program) return null
    // another copy of the Runtime may have saved it a moment ago
    await areaSettings.look()
    const now = this.of(areaId, kind)
    const [kept, rows] = await store.inArea(areaId, async (tx) => [await listChannelSecrets(tx), await listChannels(tx)] as const, 'channels.get')
    const secrets = await Promise.all(Object.entries(program.secrets).map(async ([name, { until }]): Promise<ShownSecret> => {
      if (now && placeOf(now, name) !== 'stored') return { name, state: 'elsewhere', changedBy: null, changedAt: null, until: await this.untilOf(areaId, kind, name, until) }
      const row = kept.find((one) => one.kind === kind && one.name === name)
      return row ? { name, state: 'kept', changedBy: { id: row.changedBy, name: row.changedByName }, changedAt: row.changedAt, until: await this.untilOf(areaId, kind, name, until) } : { name, state: 'missing', changedBy: null, changedAt: null, until: null }
    }))
    const { value, file, change } = desk.one(areaId, `channels.${kind}`)
    return {
      title: program.title, secrets,
      from: !now ? null : file !== null || value === null ? 'file' : 'page',
      change: change?.row.number ?? null,
      settings: now && this.withoutPlaces(program, writeChannel(now)),
      isReady: program.isReady((name) => secrets.some((one) => one.name === name && one.state !== 'missing'), now),
      canKnowPeople: program.knowsPeople?.(settings.signIn?.issuer ?? null) ?? false,
      hasAppFile: program.appFile !== undefined,
      appLink: (now && program.appLink?.(now, this.aboutApp(areaId, kind))) ?? null,
      rights: [...(program.rights ?? [])],
      reach: rows.some((row) => row.kind === kind && row.lastAt !== null) || now?.madeUp !== undefined ? 'seen' : await this.reach(),
    }
  }

  async save(areaId: string, { kind, settings, secrets, replaces: given, reason, by }: ChannelToSave): Promise<ChannelAnswer> {
    const { areaSettings, channels, desk, store } = this.options
    const program = programOf(kind)!
    const wrong = this.wrongIn(program, secrets)
    if ('name' in wrong) return wrong
    await areaSettings.look()
    const name = `channels.${kind}`
    // somebody has taken away the one that was here. A new one writes over nobody
    const replaces = given ?? (this.of(areaId, kind) ? null : desk.one(areaId, name).change?.row.number ?? null)
    // both hold from the same moment, or neither does
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      for (const [secret, value] of Object.entries(wrong.values)) await this.keep(tx, areaId, kind, secret, value, by)
      isKept = true
    }
    const answer = await desk.change(areaId, { name, value: settings as Json, replaces, reason, by }, keep)
    const isSame = answer.kind === 'changed' || (answer.kind === 'refused' && answer.code === 'unchanged')
    // the same request once more, or only another secret
    if (isSame && !isKept && Object.keys(secrets).length > 0) {
      await store.inArea(areaId, keep, 'channels.save')
      await channels.lookAtBot(areaId, kind)
      return { kind: 'saved', number: answer.kind === 'changed' ? answer.number : given, proposal: null }
    }
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'saved', number: null, proposal: answer.proposal }
    await channels.lookAtBot(areaId, kind)
    return { kind: 'saved', number: answer.number, proposal: null }
  }

  async putSecret(areaId: string, kind: string, name: string, value: string, by: string): Promise<SecretAnswer> {
    const { channels, store } = this.options
    const now = await this.withSecret(areaId, kind, name)
    if (now !== 'stored') return { kind: now }
    const read = this.wrongIn(programOf(kind)!, { [name]: value })
    if ('name' in read) return read
    await store.inArea(areaId, (tx) => this.keep(tx, areaId, kind, name, read.values[name]!, by), 'channels.put_secret')
    await channels.lookAtBot(areaId, kind)
    return { kind: 'kept' }
  }

  /** False: there is none. */
  async dropSecret(areaId: string, kind: string, name: string, by: string): Promise<boolean> {
    const { channels, clock, store } = this.options
    const isGone = await store.inArea(areaId, async (tx) => {
      if (!(await dropChannelSecret(tx, kind, name))) return false
      await addAreaEvent(tx, clock, { type: 'channel.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { channel: kind, name } })
      return true
    }, 'channels.drop_secret')
    if (isGone) await channels.lookAtBot(areaId, kind)
    return isGone
  }

  /** Null: there is no such channel, or its chat program needs no file. */
  async appFile(areaId: string, kind: string): Promise<{ name: string; type: string; bytes: Uint8Array } | null> {
    await this.options.areaSettings.look()
    const now = this.of(areaId, kind)
    return (now && programOf(kind)?.appFile?.(now, this.aboutApp(areaId, kind))) ?? null
  }

  private aboutApp(areaId: string, kind: string): AppAbout {
    const { clock, settings: { address: { origin, path }, areas } } = this.options
    return { area: areas.find(({ id }) => id === areaId)!.name, address: `${origin}${path}`, events: eventsAddress({ origin, path }, areaId, kind), at: clock.now() }
  }

  private async withSecret(areaId: string, kind: string, name: string): Promise<'stored' | 'elsewhere' | 'no_channel'> {
    await this.options.areaSettings.look()
    const now = this.of(areaId, kind)
    if (!now || !Object.hasOwn(programOf(kind)!.secrets, name)) return 'no_channel'
    return placeOf(now, name) === 'stored' ? 'stored' : 'elsewhere'
  }

  private async keep(tx: AreaTx, areaId: string, kind: string, name: string, value: string, by: string): Promise<void> {
    const { clock, settings } = this.options
    await putChannelSecret(tx, { kind, name, sealed: sealSecret(settings.encryptionKeys, ['channel_secret', areaId, kind, name], value), by, at: clock.now() })
    await addAreaEvent(tx, clock, { type: 'channel.secret_stored', v: 1, actor: { kind: 'person', id: by }, details: { channel: kind, name } })
  }

  /** The values as they are kept, or the first that cannot be right. */
  private wrongIn({ secrets }: ChannelProgram, given: Readonly<Record<string, string>>): { values: Record<string, string> } | { kind: 'wrong_secret'; name: string; message: string } {
    const values: Record<string, string> = {}
    for (const [name, text] of Object.entries(given)) {
      if (!Object.hasOwn(secrets, name)) return { kind: 'wrong_secret', name, message: `is none of the secrets here: ${Object.keys(secrets).join(', ')}` }
      const usable = usableAsSecret(text)
      const problem = 'problem' in usable ? usable.problem : secrets[name]!.problem(usable.value)
      if (problem !== null) return { kind: 'wrong_secret', name, message: problem }
      values[name] = (usable as { value: string }).value
    }
    return { values }
  }

  private async untilOf(areaId: string, kind: string, name: string, until: ((value: string) => Date | null) | undefined): Promise<Date | null> {
    if (!until) return null
    try {
      const value = await this.secretIn(areaId, kind, this.of(areaId, kind) ?? { agents: [], inChannels: false, ...NOTHING_THERE }, name)
      return value === null ? null : until(value)
    } catch (error) {
      if (error instanceof SecretUnreadable) return null
      throw error
    }
  }

  private withoutPlaces({ secrets }: ChannelProgram, settings: JsonObject): JsonObject {
    return Object.fromEntries(Object.entries(settings).filter(([name]) => !Object.hasOwn(secrets, name)))
  }

  private async reach(): Promise<ChannelReach> {
    const { settings: { address }, lookup = lookUp } = this.options
    const looks = whereItLeads(address.origin, { hosts: [], isOpen: false, isOverProxy: (host) => overProxy(host) }, lookup)
    return (await Promise.race([looks, Bun.sleep(LOOK_UP_MS).then(() => 'unknown' as const)])) ?? 'open'
  }
}
