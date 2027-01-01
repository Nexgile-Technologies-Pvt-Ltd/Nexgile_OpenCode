/**
 * How an administrator sets up a chat program on a page (CHN-2, #1990): what the settings say of it, the secrets of its bot in the same step, and
 * whether the chat program can reach this Runtime at all. docs/agents/channels.md is the page.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { ChannelDesk } from '@nexgile/agent-runtime/channels'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type LookUp, lookUp, type NotOutside, overHttpsProxy, whereItLeads } from '@nexgile/agent-runtime/http'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { type AreaSecrets, nameIn, rowOfNamed, sealSecret, SecretUnreadable, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { agreeToChannel, type AreaTx, dropChannelSecret, holdArea, listChannelAgreements, listChannels, listChannelSecrets, listSecrets, putChannelSecret, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { writeChannel } from './area-settings/channels.ts'
import { type AppAbout, type ChannelProgram, type ChannelSettings, eventsAddress, placeOf, PROGRAMS, programOf } from './channel-programs.ts'
import { channelSecrets, mayBeUsed } from './channels-part.ts'
import type { Settings } from './settings.ts'

/** So long the page waits for whoever knows where the name of the Runtime leads. */
const LOOK_UP_MS = 2_000

export interface ShownSecret {
  name: string
  /** `elsewhere`: the settings file names its place, and nobody gives it here. */
  state: 'kept' | 'missing' | 'elsewhere'
  /** The secret of the area that the bot uses in place of one of its own (TOL-1). Null: its own. */
  named: string | null
  changedBy: { id: string; name: string } | null
  changedAt: Date | null
  /** Until when it holds, where it says so itself. */
  until: Date | null
}

/**
 * Whether the chat program can send its events here. `seen`: it has. `open`: nothing speaks against it, and nothing has come yet. Else why
 * probably not: the address has no encryption, it leads into the network of the company, nobody knows the name, or it has a port to which the chat
 * program sends nothing.
 */
export type ChannelReach = 'seen' | 'open' | 'other_port' | Exclude<NotOutside, 'never'>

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
  /** Who has said that texts may go through the company behind the chat program, and when. Both null: nobody has yet. Null: nobody has to. */
  agreement: { by: { id: string; name: string } | null; at: Date | null } | null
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
  /** Which of them are secrets of the area (TOL-1). Null: this one is its own again. What is not here stays as it is. */
  named?: Readonly<Record<string, string | null>> | undefined
  /** The yes that some chat programs need, together with the rest. */
  agrees?: boolean
  replaces: number | null
  reason: string
  by: string
}
export type ChannelAnswer = { kind: 'saved'; number: number | null; proposal: string | null } | { kind: 'wrong_secret'; name: string; message: string } | (SettingAnswer & { kind: 'refused' })
export type SecretAnswer = { kind: 'kept' | 'no_channel' | 'elsewhere' } | { kind: 'named'; secret: string } | { kind: 'wrong_secret'; name: string; message: string }

export interface SavedChannelsOptions {
  settings: Pick<Settings, 'address' | 'areas' | 'encryptionKeys' | 'folder' | 'signIn'>
  areaSettings: AreaSettingsNow
  store: Store
  desk: Pick<SettingsDesk, 'one' | 'change'>
  secrets: Pick<AreaSecrets, 'readPlace'>
  channels: Pick<ChannelDesk, 'lookAtBot'>
  setAsking(areaId: string): Promise<void>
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

  /** What the bots of the area still lack, by their chat programs: the yes of an administrator, or a secret with which they sign in. */
  async lacking(areaId: string): Promise<Map<string, 'not_agreed' | 'no_secret'>> {
    const all = Object.entries(this.options.areaSettings.of(areaId, 'channels'))
    return this.options.store.inArea(areaId, async (tx) => {
      const [kept, ofArea] = [await listChannelSecrets(tx), new Set((await listSecrets(tx)).map(({ name }) => name))]
      const has = (kind: string, now: ChannelSettings, name: string): boolean => {
        if (!Object.hasOwn(programOf(kind)!.secrets, name)) return false
        const [place, named] = [placeOf(now, name), nameIn(placeOf(now, name))]
        return named !== null ? ofArea.has(rowOfNamed(named)) : place !== 'stored' || kept.some((one) => one.kind === kind && one.name === name)
      }
      const lacking = new Map<string, 'not_agreed' | 'no_secret'>()
      for (const [kind, now] of all) {
        if (!(await mayBeUsed(tx, kind))) lacking.set(kind, 'not_agreed')
        else if (!programOf(kind)!.isReady((name) => has(kind, now, name), now)) lacking.set(kind, 'no_secret')
      }
      return lacking
    }, 'channels.lacking')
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
    const [kept, rows, agreements, ofArea] = await store.inArea(areaId, async (tx) => [await listChannelSecrets(tx), await listChannels(tx), await listChannelAgreements(tx), await listSecrets(tx)] as const, 'channels.get')
    const agreed = agreements.find((one) => one.kind === kind)
    const secrets = await Promise.all(Object.entries(program.secrets).map(async ([name, { until }]): Promise<ShownSecret> => {
      const named = now && nameIn(placeOf(now, name))
      if (named) return { name, named, state: ofArea.some((one) => one.name === rowOfNamed(named)) ? 'kept' : 'missing', changedBy: null, changedAt: null, until: await this.untilOf(areaId, kind, name, until) }
      if (now && placeOf(now, name) !== 'stored') return { name, named: null, state: 'elsewhere', changedBy: null, changedAt: null, until: await this.untilOf(areaId, kind, name, until) }
      const row = kept.find((one) => one.kind === kind && one.name === name)
      return row ? { name, named: null, state: 'kept', changedBy: { id: row.changedBy, name: row.changedByName }, changedAt: row.changedAt, until: await this.untilOf(areaId, kind, name, until) } : { name, named: null, state: 'missing', changedBy: null, changedAt: null, until: null }
    }))
    const { value, file, change } = desk.one(areaId, `channels.${kind}`)
    return {
      title: program.title, secrets,
      from: !now ? null : file !== null || value === null ? 'file' : 'page',
      change: change?.row.number ?? null,
      settings: now && this.withoutPlaces(program, writeChannel(now)),
      isReady: program.isReady((name) => secrets.some((one) => one.name === name && one.state !== 'missing'), now),
      agreement: !program.needsYes ? null : agreed ? { by: { id: agreed.by, name: agreed.byName }, at: agreed.at } : { by: null, at: null },
      canKnowPeople: program.knowsPeople?.(settings.signIn?.issuer ?? null) ?? false,
      hasAppFile: program.appFile !== undefined,
      appLink: (now && program.appLink?.(now, this.aboutApp(areaId, kind))) ?? null,
      rights: [...(program.rights ?? [])],
      reach: rows.some((row) => row.kind === kind && row.lastAt !== null) || now?.madeUp !== undefined ? 'seen' : await this.reach(program),
    }
  }

  async save(areaId: string, { kind, settings, secrets, named = {}, agrees, replaces: given, reason, by }: ChannelToSave): Promise<ChannelAnswer> {
    const { areaSettings, channels, desk, setAsking, store } = this.options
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
      if (agrees) await this.keepAgreement(tx, kind, true, reason, by)
      isKept = true
    }
    const unknown = Object.keys(named).find((one) => !Object.hasOwn(program.secrets, one))
    if (unknown !== undefined) return { kind: 'wrong_secret', name: unknown, message: `is none of the secrets here: ${Object.keys(program.secrets).join(', ')}` }
    const value = { ...this.ofArea(program, this.of(areaId, kind), { secrets, named }), ...settings } as Json
    const answer = await desk.change(areaId, { name, value, replaces, reason, by }, keep)
    const isSame = answer.kind === 'changed' || (answer.kind === 'refused' && answer.code === 'unchanged')
    const isUsed = async (): Promise<void> => {
      if (agrees) await setAsking(areaId)
      await channels.lookAtBot(areaId, kind)
    }
    // the same request once more, or only another secret
    if (isSame && !isKept && (agrees || Object.keys(secrets).length > 0)) {
      await store.inArea(areaId, keep, 'channels.save')
      await isUsed()
      return { kind: 'saved', number: answer.kind === 'changed' ? answer.number : given, proposal: null }
    }
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'saved', number: null, proposal: answer.proposal }
    await isUsed()
    return { kind: 'saved', number: answer.number, proposal: null }
  }

  /** The secrets of the area that the bot uses after this change: what somebody chose, and else those of before. One that is given with it is its own. */
  private ofArea(program: ChannelProgram, before: ChannelSettings | null, { secrets, named }: { secrets: ChannelToSave['secrets']; named: NonNullable<ChannelToSave['named']> }): JsonObject {
    return Object.fromEntries(Object.keys(program.secrets).flatMap((name) => {
      const chosen = Object.hasOwn(secrets, name) ? null : named[name] === undefined ? before && nameIn(placeOf(before, name)) : named[name]
      return chosen ? [[name, { named: chosen }]] : []
    }))
  }

  async putSecret(areaId: string, kind: string, name: string, value: string, by: string): Promise<SecretAnswer> {
    const { channels, store } = this.options
    const no = await this.whyNoOwn(areaId, kind, name)
    if (no) return no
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
      await holdArea(tx)
      if (!(await dropChannelSecret(tx, kind, name))) return false
      await addAreaEvent(tx, clock, { type: 'channel.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { channel: kind, name } })
      return true
    }, 'channels.drop_secret')
    if (isGone) await channels.lookAtBot(areaId, kind)
    return isGone
  }

  /** An administrator says yes to a chat program that needs it, or takes that back. False: there is no such channel, or it needs none. */
  async agree(areaId: string, kind: string, { agrees, reason, by }: { agrees: boolean; reason: string; by: string }): Promise<boolean> {
    const { areaSettings, channels, setAsking, store } = this.options
    await areaSettings.look()
    if (!this.of(areaId, kind) || !programOf(kind)!.needsYes) return false
    await store.inArea(areaId, (tx) => this.keepAgreement(tx, kind, agrees, reason, by), 'channels.agree')
    // what waits is asked by email again. And without the yes, the bot tells its chat program to send nothing more
    await setAsking(areaId)
    await channels.lookAtBot(areaId, kind)
    return true
  }

  private async keepAgreement(tx: AreaTx, kind: string, agrees: boolean, reason: string, by: string): Promise<void> {
    const { clock } = this.options
    if (!programOf(kind)!.needsYes) return
    await holdArea(tx)
    if (!(await agreeToChannel(tx, kind, agrees ? by : null, clock.now()))) return
    await addAreaEvent(tx, clock, { type: agrees ? 'channel.agreed' : 'channel.agreement_ended', v: 1, actor: { kind: 'person', id: by }, details: { channel: kind, reason } })
  }

  /** Null: there is no such channel, or its chat program needs no file. */
  async appFile(areaId: string, kind: string): Promise<{ name: string; type: string; bytes: Uint8Array } | null> {
    await this.options.areaSettings.look()
    const now = this.of(areaId, kind)
    return (now && programOf(kind)?.appFile?.(now, this.aboutApp(areaId, kind))) ?? null
  }

  private aboutApp(areaId: string, kind: string): AppAbout {
    const { clock, settings: { address: { origin, path }, areas } } = this.options
    return { area: areas.find(({ id }) => id === areaId)!.name, areaId, address: `${origin}${path}`, events: eventsAddress({ origin, path }, areaId, kind), at: clock.now() }
  }

  /** Why nobody gives this secret here. Null: it is one of the bot's own. */
  private async whyNoOwn(areaId: string, kind: string, name: string): Promise<Exclude<SecretAnswer, { kind: 'kept' | 'wrong_secret' }> | null> {
    await this.options.areaSettings.look()
    const now = this.of(areaId, kind)
    if (!now || !Object.hasOwn(programOf(kind)!.secrets, name)) return { kind: 'no_channel' }
    const place = placeOf(now, name)
    const secret = nameIn(place)
    return secret !== null ? { kind: 'named', secret } : place === 'stored' ? null : { kind: 'elsewhere' }
  }

  private async keep(tx: AreaTx, areaId: string, kind: string, name: string, value: string, by: string): Promise<void> {
    const { clock, settings } = this.options
    // before the secret, as the change of the settings does that takes the channel away
    await holdArea(tx)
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
      const value = await this.secretIn(areaId, kind, this.of(areaId, kind) ?? { agents: [] }, name)
      return value === null ? null : until(value)
    } catch (error) {
      if (error instanceof SecretUnreadable) return null
      throw error
    }
  }

  private withoutPlaces({ secrets }: ChannelProgram, settings: JsonObject): JsonObject {
    return Object.fromEntries(Object.entries(settings).filter(([name]) => !Object.hasOwn(secrets, name)))
  }

  private async reach({ ports }: ChannelProgram): Promise<ChannelReach> {
    const { settings: { address }, lookup = lookUp } = this.options
    if (ports && address.origin.startsWith('https:') && !ports.includes(Number(new URL(address.origin).port || 443))) return 'other_port'
    const looks = whereItLeads(address.origin, { hosts: [], isOpen: false, isOverProxy: (host) => overHttpsProxy(host) }, lookup)
    const why = await Promise.race([looks, Bun.sleep(LOOK_UP_MS).then(() => 'unknown' as const)])
    return why === 'never' ? 'inside' : why ?? 'open'
  }
}
