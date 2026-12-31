/**
 * Looks at a maker of models before anybody saves it (BLD-1): which models it has for this key, and whether one of them can do the work of an agent. The key
 * is used for this question alone: it is never kept, never logged, and goes to the address of the connection and to no other one. The rules of the organisation
 * come first: what they forbid is not asked at all.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { areaConnection, askMaker, type ConnectionSettings, givenKeys, type MakerAnswer, makerFor, type ModelAtMaker, type ModelChoice, type ModelTried, ofArea, type SecretSource, tryOne } from '@nexgile/agent-runtime/models'
import { connectionNotAllowed, type HeldRules, type NotAllowed, notAllowed } from '@nexgile/agent-runtime/organization-rules'
import type { MakerId } from '@nexgile/agent-spec/model-makers'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { namesIn } from './model-connections.ts'
import { asPromised, type asksOneModel } from './models-part.ts'
import type { Settings } from './settings.ts'

/** A connection as somebody fills it in, with the name that it is going to have. */
export interface UnsavedConnection {
  name: string
  /** As the settings file writes it, with `stored` in place of its key. */
  value: JsonObject
  keys: Readonly<Record<string, string>>
}
/** With what nobody may have here of it. */
export type MakerModelHere = ModelAtMaker & { notAllowed: NotAllowed | null }
type Here<T> = T extends { models: ModelAtMaker[] } ? Omit<T, 'models'> & { models: MakerModelHere[] } : T
export type LookedAtMaker =
  | { kind: 'looked'; maker: MakerId | null; today: string; answer: Here<MakerAnswer> }
  | NotAllowedMaker
type NotAllowedMaker = { kind: 'not_allowed'; maker: MakerId | null; notAllowed: NotAllowed }
type Wrong = { kind: 'wrong_key'; part: string; message: string } | (SettingAnswer & { kind: 'refused' })
export type TriedAtMaker = { kind: 'tried'; tried: ModelTried } | { kind: 'not_allowed'; notAllowed: NotAllowed } | { kind: 'too_long' }

export interface MakerDeskOptions {
  settings: Pick<Settings, 'models' | 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'look' | 'of'>
  desk: Pick<SettingsDesk, 'problemOf'>
  /** Newest first: they can change at any moment. */
  rules: { look(): Promise<void>; now(): HeldRules['models'] }
  secrets: SecretSource
  network: Pick<Network, 'fetch'>
  ask: ReturnType<typeof asksOneModel>
  clock: Clock
}

export class MakerDesk {
  constructor(private readonly options: MakerDeskOptions) {}

  async look(area: string, unsaved: UnsavedConnection, signal: AbortSignal): Promise<LookedAtMaker | Wrong> {
    const read = await this.read(area, unsaved)
    return 'kind' in read ? read : this.lookAt(area, unsaved.name, read.connection, read.secrets, signal)
  }

  /** The list of a connection that is there, with the key that it has. Null: there is none with this name. */
  async lookAgain(area: string, name: string, signal: AbortSignal): Promise<LookedAtMaker | null> {
    await this.options.areaSettings.look()
    const all = this.options.areaSettings.of(area, 'modelConnections')
    return Object.hasOwn(all, name) ? this.lookAt(area, name, all[name]!, this.options.secrets, signal) : null
  }

  /** Asks one model the questions of a test. `chosen` without its connection. */
  async try(area: string, unsaved: UnsavedConnection, chosen: Omit<ModelChoice, 'connection'>, { gone, within }: { gone: AbortSignal; within: number }): Promise<TriedAtMaker | Wrong> {
    const read = await this.read(area, unsaved)
    if ('kind' in read) return read
    const { connection, secrets } = read
    const { name } = unsaved
    const why = await this.whyNot(area, name, connection, chosen)
    if (why) return { kind: 'not_allowed', notAllowed: why }
    const late = AbortSignal.timeout(within)
    try {
      const ask = this.options.ask({ unsaved: { name, connection, secrets } })
      return { kind: 'tried', tried: await tryOne(ask, area, { [name]: connection }, { ...chosen, connection: name } as ModelChoice, { signal: AbortSignal.any([gone, late]) }) }
    } catch (error) {
      if (late.aborted && !gone.aborted) return { kind: 'too_long' }
      throw error
    }
  }

  private async lookAt(area: string, name: string, connection: ConnectionSettings, secrets: SecretSource, signal: AbortSignal): Promise<LookedAtMaker> {
    const { settings, rules, network, clock } = this.options
    const maker = makerFor(connection)
    const why = await this.whyNot(area, name, connection, null)
    if (why) return { kind: 'not_allowed', maker, notAllowed: why }
    const today = dayOf(clock.now(), settings.areas.find(({ id }) => id === area)?.timeZone ?? 'UTC')
    const answer = await askMaker({ name, connection, secrets, fetch: network.fetch, signal, today })
    if (answer.kind === 'failed') return { kind: 'looked', maker, today, answer }
    const promised = asPromised(settings, area, name, connection)
    return { kind: 'looked', maker, today, answer: { ...answer, models: answer.models.map((one) => ({ ...one, notAllowed: notAllowed(rules.now(), one, promised) })) } }
  }

  /** What the rules of the organisation say: of a model, or of the maker and its place alone, before there is one. */
  private async whyNot(area: string, name: string, connection: ConnectionSettings, one: Pick<ModelChoice, 'model' | 'knownAs'> | null): Promise<NotAllowed | null> {
    const { settings, rules } = this.options
    await rules.look()
    const promised = asPromised(settings, area, name, connection)
    return one ? notAllowed(rules.now(), one, promised) : connectionNotAllowed(rules.now(), promised)
  }

  private async read(area: string, { name, value, keys }: UnsavedConnection): Promise<Wrong | NotAllowedMaker | { connection: ConnectionSettings; secrets: SecretSource }> {
    const { areaSettings, desk, secrets, clock } = this.options
    await areaSettings.look()
    // before anything else: whoever may not use this maker needs to repair nothing
    const typed = areaConnection.safeParse(value)
    const connection = typed.success ? ofArea(typed.data, area, name) : null
    const why = connection && (await this.whyNot(area, name, connection, null))
    if (why) return { kind: 'not_allowed', maker: makerFor(connection), notAllowed: why }
    const problem = desk.problemOf(area, `modelConnections.${name}`, value as Json)
    if (problem) return problem
    if (!connection) throw new Error('What the desk takes is a connection.')
    const [named] = namesIn(connection)
    // it goes where somebody has just typed, and nobody has agreed to that
    if (named !== undefined) return { kind: 'wrong_key', part: 'key', message: `is the secret "${named}" of the area. Only a connection that is saved uses it: type a key, or save the connection and look at its models then` }
    const given = givenKeys(connection, keys, clock.now())
    if (!given.ok) return { kind: 'wrong_key', part: given.part, message: given.message }
    return { connection, secrets: { read: (place) => ('kept' in place && place.kept === name && Object.hasOwn(given.parts, place.part) ? Promise.resolve(given.parts[place.part]!) : secrets.read(place)) } }
  }
}
