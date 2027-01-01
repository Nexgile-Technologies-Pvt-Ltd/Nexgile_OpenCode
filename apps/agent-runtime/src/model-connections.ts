/**
 * The connections to models that administrators set up on the page "Models" (MDL-1, #2029): what each one is, how the Runtime signs in there, which of
 * its models have passed a test, and the keys, which are held to the connection before anything is saved. docs/agents/models.md is the page.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import {
  areaConnection, type AzureTokens, connectionsIn, type ConnectionSettings, digestOfTest, everyModel, givenKeys, isOfMachine, keysIn, type ModelChoice, ofArea, partsToGive, placeOfTest, signedInAs, writtenOf,
} from '@nexgile/agent-runtime/models'
import type { ModelKeys } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, getNewestSetting, holdSettings, type ModelTestRow, type ModelTestState, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Settings } from './settings.ts'

/** `machine`: as who it is in the cloud, and nothing is stored. `client`: as a program that the cloud knows, with its secret, its certificate or its file. */
export const WAYS_IN = ['key', 'machine', 'client', 'none'] as const
export type WayIn = (typeof WAYS_IN)[number]
/** `elsewhere`: the settings file names its place. `named`: it is a secret of the area, whose value is there. */
export const KEY_STATES = ['kept', 'missing', 'none', 'elsewhere', 'named'] as const
export type KeyState = (typeof KEY_STATES)[number]

export function wayInto(connection: ConnectionSettings): WayIn {
  if (isOfMachine(connection)) return 'machine'
  if ('access' in connection && typeof connection.access === 'object' && !('key' in connection.access)) return 'client'
  return keysIn(connection).length > 0 ? 'key' : 'none'
}

/** `named` null: an administrator gives it, and it is only for this connection. */
export interface SecretPart {
  part: string
  named: string | null
}

export interface TestedModel {
  model: string
  /** Null: it was good. */
  problem: ModelTestRow['problem']
  at: Date
  ms: number
  /** What each question of it brought. */
  lines: ModelTestRow['lines']
}
export interface ConnectionState {
  /** Whether the settings file names it, or somebody has saved it on a page. */
  from: 'file' | 'page'
  signIn: WayIn
  /** The name that the cloud has for the Runtime. Null: it has none, or nobody has tested the connection yet. */
  signsInAs: string | null
  key: KeyState
  /** What it signs in with, by the names of the parts, and the secret of the area that stands for one. None of those that the settings file places elsewhere. */
  secrets: SecretPart[]
  /** What was tested as the connection is now and with the key that it has now, each model once, by its name. */
  tested: TestedModel[]
}

export interface ModelConnectionToSave {
  name: string
  /** As the settings file writes it, with `stored` in place of each key. */
  value: JsonObject
  /** By the names of their parts. Null: what is kept stays, as long as it fits. */
  keys: Readonly<Record<string, string>> | null
  replaces: number | null
  reason: string
  by: string
}
export interface ModelConnectionSaved {
  number: number | null
  /** Another administrator has to agree first. */
  proposal: string | null
  key: Exclude<KeyState, 'elsewhere'>
}
type WrongKey = { kind: 'wrong_key'; part: string; message: string }
export type ModelConnectionAnswer = { kind: 'saved'; saved: ModelConnectionSaved } | WrongKey | (SettingAnswer & { kind: 'refused' })
export type KeyGiven = { kind: 'given' } | WrongKey | { kind: 'refused'; code: 'not_there' | 'not_stored' | 'behind'; message: string }

export interface ModelConnectionsOptions {
  settings: Pick<Settings, 'models'>
  areaSettings: Pick<AreaSettingsNow, 'look' | 'of'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe'>
  store: Pick<Store, 'inArea'>
  keys: Pick<ModelKeys, 'list' | 'namedSince' | 'putWith'>
  azure: AzureTokens
  clock: Pick<Clock, 'now'>
}

const settingOf = (name: string): string => `modelConnections.${name}`
const BEHIND = { kind: 'refused' as const, code: 'behind' as const, message: 'Somebody else has changed this connection in the meantime. Look at their change, and give the key once more.' }

export class ModelConnections {
  constructor(private readonly options: ModelConnectionsOptions) {}

  /** How each connection of the area stands, by its name. `known`: what is known of the tests of its models. */
  async states(area: string, known: ReadonlyMap<string, ModelTestState>): Promise<Map<string, ConnectionState>> {
    const { areaSettings, keys, azure } = this.options
    const [connections, roles, kept, named] = [areaSettings.of(area, 'modelConnections'), Object.values(areaSettings.of(area, 'models')), await keys.list(area), await keys.namedSince(area)]
    const used = roles.flatMap(everyModel)
    const tests = Map.groupBy([...known.values()].flatMap(({ test }) => test ?? []), ({ connection }) => connection)
    const states = new Map<string, ConnectionState>()
    // two names for the same place are one thing to a test, and it stands under the name of the last one
    for (const same of Map.groupBy(Object.entries(connections), ([, one]) => placeOfTest(one)).values()) {
      const names = new Set(same.map(([name]) => name))
      const [first, one] = same[0]!
      const times = [kept.get(first)?.changedAt, ...namesIn(one).map((name) => named.get(name))].flatMap((at) => at?.getTime() ?? [])
      const since = times.length === 0 ? undefined : new Date(Math.max(...times))
      const tested = testedNow(one, used.filter(({ connection }) => names.has(connection)), [...names].flatMap((name) => tests.get(name) ?? []).filter(({ at }) => since === undefined || at >= since))
      for (const [name, one] of same) states.set(name, { from: this.isOfFile(area, name) ? 'file' : 'page', signIn: wayInto(one), signsInAs: null, key: keyState(one, kept.has(name), named), secrets: secretsIn(one), tested })
    }
    await Promise.all([...states].map(async ([name, state]) => (state.signsInAs = await signedInAs(azure, name, connections[name]!, state.tested.length > 0))))
    return states
  }

  /** What a page has saved, for whoever changes it. The settings file can name places on the machine, so nothing of it is shown. Null: there is no such connection. */
  async get(area: string, name: string): Promise<{ from: 'file' | 'page'; change: number | null; value: JsonObject | null; parts: string[]; key: KeyState } | null> {
    const { areaSettings, desk, keys } = this.options
    // another copy of the Runtime may have saved it a moment ago
    await areaSettings.look()
    const connection = this.connection(area, name)
    if (!connection) return null
    const from = this.isOfFile(area, name) ? 'file' : 'page'
    return { from, change: desk.one(area, settingOf(name)).change?.row.number ?? null, value: from === 'file' ? null : writtenOf(connection), parts: partsToGive(connection), key: keyState(connection, (await keys.list(area)).has(name), await keys.namedSince(area)) }
  }

  async save(area: string, { name, value, keys: given, replaces: seen, reason, by }: ModelConnectionToSave): Promise<ModelConnectionAnswer> {
    const { areaSettings, desk, keys, clock } = this.options
    await areaSettings.look()
    const { value: before, change: last } = desk.one(area, settingOf(name))
    // somebody has taken away the one that had this name. A new one writes over nobody
    const change = { name: settingOf(name), value: value as Json, replaces: seen ?? (before === null ? last?.row.number ?? null : null), reason, by }
    const tried = await desk.wouldBe(area, change)
    const isAsBefore = tried.kind === 'refused' && tried.code === 'unchanged'
    if (tried.kind === 'refused' && !(isAsBefore && given !== null)) return tried
    const connection = ofArea(areaConnection.parse(value), area, name)
    const parts = given === null ? null : givenKeys(connection, given, clock.now())
    if (parts?.ok === false) return { kind: 'wrong_key', part: parts.part, message: parts.message }
    if (isAsBefore) {
      // nothing but the key is another one
      const answer = await this.keep(area, name, parts!.parts, change.replaces, by)
      return answer.kind === 'refused' ? { kind: 'refused', code: 'behind', message: answer.message } : { kind: 'saved', saved: { number: change.replaces, proposal: null, key: 'kept' } }
    }

    // both hold from the same moment, or neither does: whoever sees the connection knows that its key is there
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      if (parts === null || Object.keys(parts.parts).length === 0) return
      await keys.putWith(tx, area, name, parts.parts, { kind: 'person', id: by })
      isKept = true
    }
    const answer = await desk.change(area, change, keep)
    if (answer.kind === 'refused') return answer
    // the same request once more changes nothing, and the key in it can be another one
    if (answer.kind === 'changed' && parts !== null && !isKept && Object.keys(parts.parts).length > 0) {
      const again = await this.keep(area, name, parts.parts, answer.number, by)
      if (again.kind === 'refused') return { kind: 'refused', code: 'behind', message: again.message }
    }
    const state = keyState(connection, answer.kind === 'changed' && (await keys.list(area)).has(name), await keys.namedSince(area))
    return { kind: 'saved', saved: { number: answer.kind === 'changed' ? answer.number : null, proposal: answer.kind === 'waits' ? answer.proposal : null, key: state === 'elsewhere' ? 'none' : state } }
  }

  /** Gives the key alone, also for a connection of the settings file that says `stored`. `seen`: the number of its newest change that the person has seen. */
  async give(area: string, name: string, given: Readonly<Record<string, string>>, seen: number | null, by: string): Promise<KeyGiven> {
    await this.options.areaSettings.look()
    const connection = this.connection(area, name)
    if (!connection) return { kind: 'refused', code: 'not_there', message: 'The area has no such connection to models.' }
    if (partsToGive(connection).length === 0) return { kind: 'refused', code: 'not_stored', message: `Nobody gives a key for the connection "${name}" here: ${namesIn(connection).length > 0 ? `it uses the secret "${namesIn(connection)[0]}" of the area` : keysIn(connection).length > 0 ? 'the settings file says where it lies' : 'it signs in without one'}.` }
    if ((this.options.desk.one(area, settingOf(name)).change?.row.number ?? null) !== seen) return BEHIND
    const parts = givenKeys(connection, given, this.options.clock.now())
    if (!parts.ok) return { kind: 'wrong_key', part: parts.part, message: parts.message }
    return this.keep(area, name, parts.parts, seen, by)
  }

  /** What was given for one address never goes to another one: it is kept only while the connection is the one that the person has seen. */
  private keep(area: string, name: string, parts: Readonly<Record<string, string>>, seen: number | null, by: string): Promise<{ kind: 'given' } | typeof BEHIND> {
    return this.options.store.inArea(area, async (tx) => {
      await holdSettings(tx)
      if (((await getNewestSetting(tx, settingOf(name)))?.number ?? null) !== seen) return BEHIND
      await this.options.keys.putWith(tx, area, name, parts, { kind: 'person', id: by })
      return { kind: 'given' as const }
    }, 'model_connections.keep')
  }

  private isOfFile = (area: string, name: string): boolean => Object.hasOwn(connectionsIn(this.options.settings.models, area), name)
  private connection(area: string, name: string): ConnectionSettings | null {
    const all = this.options.areaSettings.of(area, 'modelConnections')
    return Object.hasOwn(all, name) ? all[name]! : null
  }
}

export const secretsIn = (connection: ConnectionSettings): SecretPart[] =>
  keysIn(connection).flatMap(({ path, place }): SecretPart[] => ('named' in place ? [{ part: path.at(-1)!, named: place.named }] : 'kept' in place ? [{ part: place.part, named: null }] : []))

/** The secrets of the area with which it signs in. */
export const namesIn = (connection: ConnectionSettings): string[] => keysIn(connection).flatMap(({ place }) => ('named' in place ? [place.named] : []))

function keyState(connection: ConnectionSettings, isKept: boolean, named: ReadonlyMap<string, unknown>): KeyState {
  if (partsToGive(connection).length > 0) return isKept ? 'kept' : 'missing'
  const names = namesIn(connection)
  if (names.length > 0) return names.every((name) => named.has(name)) ? 'named' : 'missing'
  return keysIn(connection).length > 0 ? 'elsewhere' : 'none'
}

/** Of each model its newest test that still says something: with another address or another sign-in it was another model. */
function testedNow(connection: ConnectionSettings, used: readonly ModelChoice[], tests: readonly ModelTestRow[]): TestedModel[] {
  const digests = new Set(used.map((one) => digestOfTest(connection, one)))
  const newest = new Map<string, TestedModel>()
  for (const { what, model, problem, at, ms, lines } of tests) {
    if (!digests.has(what) && digestOfTest(connection, { model, thinking: 'off' }) !== what) continue
    const before = newest.get(model)
    if (!before || before.at < at) newest.set(model, { model, problem, at, ms, lines })
  }
  return [...newest.values()].sort((a, b) => (a.model < b.model ? -1 : 1))
}
