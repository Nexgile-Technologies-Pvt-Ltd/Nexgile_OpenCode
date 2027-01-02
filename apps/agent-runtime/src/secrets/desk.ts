/**
 * The named secrets of an area as the page "Secrets" and the interface for programs have them (TOL-1, docs/agents/named-secrets.md): what each one is for, where it lies,
 * who uses it, and the way from a new value to the one that holds: put it beside the old one, test it with every place that uses it, take it. The settings
 * `secrets.<name>` say what one is, `NamedSecrets` looks after the values, and `SecretUses` knows the places.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { lookAtSecret, mayGoOn, ownParts, secretText } from '@nexgile/agent-runtime/connectors'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AddressDesk, type EventAddress, secretOfForm, wrongSecret } from '@nexgile/agent-runtime/event-addresses'
import { keyOfSecret } from '@nexgile/agent-runtime/triggers'
import { type ConnectionSettings as ModelConnection, problemOfKey } from '@nexgile/agent-runtime/models'
import { addAreaEvent, type RuntimeKeys } from '@nexgile/agent-runtime/record'
import {
  type AreaSecrets, EVENT_SECRET, fitsPurposes, forgetNamedSecret, isAKey, type KeptKey, isWritable, keyPurposesOf, lookAtEventSecret, type Looks, type ModelKeys, nameOfSecretActor, type NamedRefused, type NamedSecrets, type NamedValue, namedOfRow, nextOfRow, openSecret, opensFiles, type OutsideLook, type PlaceOfNamed, SECRET_NAME, secretNameOf, secretOfMemoryService, secretRows, type SecretSetting, SecretUnreadable, usableAsNamed, withoutSecret, writeSecret,
} from '@nexgile/agent-runtime/secrets'
import { type AreaActor, type AreaTx, type ConnectionEventRow, getChannelSecret, getConnection, getSecret, listChannelSecrets, listNewestSettings, listSecretEvents, listSecrets, type Store } from '@nexgile/agent-runtime/store'
import type { SecretPart } from '@nexgile/agent-connectors/secrets'
import { type KeyInPackage, keysOfPackage } from '@nexgile/agent-spec/schema'
import { type AboutKey, aboutKey, type NewKeyKind, newKeyText, ProtectProblem } from '@nexgile/protect'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import type { ActiveReleases } from '../area-settings/model-users.ts'
import { type SecretUse, type SecretUses, withSecretAt } from '../area-settings/secret-uses.ts'
import { programOf } from '../channel-programs.ts'
import type { ConnectionsNow } from '../connectors-part.ts'
import type { MemoryServicePages } from '../memory-services.ts'
import type { SavedConnections } from '../saved-connections.ts'
import type { SecretTests } from './tests.ts'

export interface SecretToSee extends NamedValue {
  name: string
  setting: SecretSetting
  /** Whether the settings file names it: then it is fixed there, and a page gives only its value. */
  from: 'file' | 'page'
  /** The number of its newest change on a page. */
  change: number | null
  uses: SecretUse[]
  /** The Runtime can write the value there. */
  isWritable: boolean
}
/** A value that the Runtime still keeps, although no setting names its secret any more. */
export interface LeftBehind {
  name: string
  by: string
  at: Date
}

export interface SecretToMake {
  /** Without it, one is made out of `title`. */
  name?: string | undefined
  setting: SecretSetting
  /** Null: it lies outside, or somebody gives it later. */
  value: string | null
  reason: string
}
type Refused = SettingAnswer & { kind: 'refused' }
/** What is wrong with what somebody has asked for, before any setting is asked. */
export interface SecretRefused {
  kind: 'refused'
  code: 'no_name' | 'exists' | 'no_value' | 'no_place' | 'own' | 'wrong_value' | 'second_first'
  message: string
  field?: string
}
const no = (code: SecretRefused['code'], message: string, field?: string): SecretRefused => ({ kind: 'refused', code, message, ...(field !== undefined && { field }) })
export type AnyRefused = Refused | SecretRefused | NamedRefused
export type SecretMade = { kind: 'made'; name: string; /** Another administrator has to agree first. The value is given then. */ proposal: string | null } | AnyRefused
/** `proposal`: another administrator has to agree before the place takes it. */
export type PlaceChanged = { kind: 'changed'; proposal: string | null } | AnyRefused

/** A key that the Runtime makes. `user`, `until`: of one of OpenPGP. */
export interface KeyToMake {
  kind: NewKeyKind
  user?: string | undefined
  until?: Date | undefined
}
export interface KeyToSee {
  /** Null: nobody has given one yet, or it cannot be read, and `problem` says why. */
  key: AboutKey | null
  problem: string | null
  /** The new one that waits. */
  next: AboutKey | null
  /** Those of before that still open what was encrypted with them. */
  old: KeptKey[]
  /** The steps of the active releases that name it. */
  steps: Array<KeyInPackage & { package: string }>
}

export interface SecretDeskOptions {
  store: Pick<Store, 'inArea'>
  areaSettings: Pick<AreaSettingsNow, 'look' | 'of' | 'stored'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'changeTogether' | 'goBack' | 'wouldBe'>
  /** Of the settings file. */
  isInFile(areaId: string, name: string): boolean
  named: NamedSecrets
  secrets: Pick<AreaSecrets, 'lookAtNamedOne' | 'lookOutside'>
  uses: SecretUses
  activeReleases: ActiveReleases
  tests: Pick<SecretTests, 'lookAt'>
  /** The same with one setting as somebody wants it, which does not hold yet. */
  testsAsIf(areaId: string, setting: string, value: JsonObject): Pick<SecretTests, 'lookAt'>
  now: Pick<ConnectionsNow, 'of'>
  savedConnections: Pick<SavedConnections, 'testOf'>
  modelKeys: Pick<ModelKeys, 'partsOf' | 'list'>
  memory: Pick<MemoryServicePages, 'tryKey'>
  eventAddresses: Pick<AddressDesk, 'ownSecret'>
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
}

/** Undoes the change of a setting whose value could not be kept. */
class NotKept extends Error {
  constructor(readonly refused: NamedRefused) {
    super(refused.message)
  }
}
const settingOf = (name: string): string => `secrets.${name}`
const partOf = (place: string): [setting: string, part: string | null] => {
  const at = place.indexOf('#')
  return at === -1 ? [place, null] : [place.slice(0, at), place.slice(at + 1)]
}
const NO_PLACE = 'There is no such place in this area, or it signs in without a secret of its own.'

export class SecretDesk {
  constructor(private readonly options: SecretDeskOptions) {}

  /** All of the area, by their names. */
  async list(areaId: string): Promise<SecretToSee[]> {
    const { areaSettings, named } = this.options
    // another copy of the Runtime may have changed one a moment ago
    await areaSettings.look()
    const values = await named.list(areaId)
    const uses = Map.groupBy(this.usesOf(areaId), ({ secret }) => secret)
    return Object.keys(areaSettings.of(areaId, 'secrets')).sort().map((name) => this.shown(areaId, name, values.get(name), uses.get(name) ?? []))
  }

  /** Null: the area has none with this name. */
  async get(areaId: string, name: string): Promise<SecretToSee | null> {
    const { areaSettings, named } = this.options
    await areaSettings.look()
    if (!this.settingNow(areaId, name)) return null
    return this.shown(areaId, name, (await named.list(areaId, name)).get(name), this.usesOf(areaId, name))
  }

  /** Whether the Runtime can read it where it lies outside. Null: it keeps it itself. */
  readonly lookOutside = (areaId: string, name: string): Promise<OutsideLook | null> => this.options.secrets.lookOutside(areaId, name)

  /** Values that somebody left behind when the settings file stopped naming their secret. */
  async leftBehind(areaId: string): Promise<LeftBehind[]> {
    const all = this.options.areaSettings.of(areaId, 'secrets')
    const rows = await this.options.store.inArea(areaId, listSecrets, 'secrets.left_behind')
    return rows.flatMap(({ name: row, changedBy, changedAt }) => {
      const name = namedOfRow(row)
      return name === null || Object.hasOwn(all, name) ? [] : [{ name, by: changedBy, at: changedAt }]
    })
  }

  /** What was done with it, the newest first. Never a value. */
  history(areaId: string, name: string, page: { before?: number | null; limit?: number } = {}): Promise<ConnectionEventRow[]> {
    return this.options.store.inArea(areaId, (tx) => listSecretEvents(tx, name, page), 'secrets.history')
  }

  /** What a person fills in for its value: the parts of the first connection that signs in with several. Null: one text. */
  fieldsOf(areaId: string, uses: readonly SecretUse[]): SecretPart[] | null {
    const connection = this.connectionWithParts(areaId, uses)
    return connection && ownParts(connection)
  }

  /** Whether this place takes the value of before too, as long as that one goes on. An account often has one password alone, and a model or a bot is asked with one key. */
  takesOld(areaId: string, { of, name, part }: SecretUse): boolean {
    if (of === 'start' || of === 'event_address' || of === 'report' || part?.startsWith(EVENT_SECRET)) return true
    if (part !== null || !['connection', 'mcp', 'other_agent'].includes(of)) return false
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    return connection !== undefined && mayGoOn(connection)
  }

  // --- Making and changing one -----------------------------------------------------------------------------------------------------------------

  async make(areaId: string, { newKey, ...given }: SecretToMake & { /** In place of a value: the Runtime makes a key, and nobody ever sees it. */ newKey?: KeyToMake | undefined }, actor: AreaActor): Promise<SecretMade> {
    if (!newKey) return this.makeWith(areaId, given, actor)
    if (keyPurposesOf(given.setting.purposes).length === 0) return no('wrong_value', 'Only a key for steps that encrypt and sign is made here. Say what it is for.', 'purposes')
    const made = await this.newKeyText(newKey)
    if (typeof made !== 'string') return made
    return this.makeWith(areaId, { ...given, value: made }, actor)
  }

  private async makeWith(areaId: string, { name: wanted, setting, value, reason }: SecretToMake, actor: AreaActor): Promise<SecretMade> {
    const { areaSettings, desk, named, isInFile, secrets } = this.options
    const name = this.nameFor(wanted, setting)
    if (typeof name !== 'string') return name
    if (value !== null && setting.place !== 'stored') return no('wrong_value', 'It lies outside, so its value stands there already. Nobody gives it here.', 'value')
    await areaSettings.look()
    if (isInFile(areaId, name)) return no('exists', `The settings file has a secret "${name}" already.`, 'name')
    const { value: before, change: last } = desk.one(areaId, settingOf(name))
    const written = writeSecret(setting)
    const by = nameOfSecretActor(actor)
    if (before !== null) {
      // the answer to the first request may have been lost
      const isAgain = last?.row.by === by && Bun.deepEquals(before, written) && (value === null || (await secrets.lookAtNamedOne(areaId, name).catch(() => null))?.value === usableText(value))
      return isAgain ? { kind: 'made', name, proposal: null } : no('exists', `The area has a secret "${name}" already.`, 'name')
    }
    const answer = await this.orNotKept(() => desk.change(areaId, { name: settingOf(name), value: written, replaces: last?.row.number ?? null, reason, by }, async (tx) => {
      if (value === null) return
      const refused = (await fitsPurposes(value, setting.purposes)) ?? (await named.putFirst(tx, areaId, name, value, actor))
      if (refused) throw new NotKept(refused)
    }))
    return answer.kind === 'refused' ? answer : { kind: 'made', name, proposal: answer.kind === 'waits' ? answer.proposal : null }
  }

  private nameFor(wanted: string | undefined, { title }: SecretSetting): string | SecretRefused {
    const name = wanted ?? secretNameOf(title ?? '')
    if (name === '') return no('no_name', 'Write a name that has a letter or a digit from a to z or 0 to 9, or give it a short name of its own.', 'name')
    return SECRET_NAME.test(name) ? name : no('no_name', 'The short name has small letters, digits and "-", and at most 63 of them.', 'name')
  }

  /** What one is for, who looks after it, until when it should be renewed, and where it lies. Never its value. */
  change(areaId: string, name: string, { setting, replaces, reason }: { setting: SecretSetting; replaces: number | null; reason: string }, actor: AreaActor): Promise<SettingAnswer> {
    return this.options.desk.change(areaId, { name: settingOf(name), value: writeSecret(setting), replaces, reason, by: nameOfSecretActor(actor) })
  }

  /** The next day by which it should be renewed, together with a new value. */
  async renewBy(areaId: string, name: string, day: string, actor: AreaActor): Promise<'changed' | 'waits' | 'fixed'> {
    const { desk, isInFile } = this.options
    const setting = this.settingNow(areaId, name)
    if (!setting || isInFile(areaId, name)) return 'fixed'
    if (setting.renewBy === day) return 'changed'
    const answer = await this.change(areaId, name, { setting: { ...setting, renewBy: day }, replaces: desk.one(areaId, settingOf(name)).change?.row.number ?? null, reason: 'It was renewed.' }, actor)
    return answer.kind === 'refused' ? (answer.code === 'unchanged' ? 'changed' : 'fixed') : answer.kind
  }

  /** The settings desk refuses one that something uses, and names what. */
  async delete(areaId: string, name: string, { replaces, reason }: { replaces: number | null; reason: string }, actor: AreaActor): Promise<{ kind: 'deleted' } | { kind: 'waits'; proposal: string } | Refused> {
    const { desk } = this.options
    const last = desk.one(areaId, settingOf(name)).change?.row.number ?? null
    const answer = await desk.goBack(areaId, { name: settingOf(name), to: 0, replaces: replaces ?? last, reason, by: nameOfSecretActor(actor) })
    return answer.kind === 'changed' ? { kind: 'deleted' } : answer
  }

  /** Takes a value away that no setting names. False: there is none, or it is in use again. */
  forget(areaId: string, name: string, actor: AreaActor): Promise<boolean> {
    const { areaSettings, clock, store } = this.options
    return store.inArea(areaId, async (tx) => {
      const isThere = (await listSecrets(tx)).some((row) => namedOfRow(row.name) === name || nextOfRow(row.name) === name)
      if (!isThere || Object.hasOwn(areaSettings.of(areaId, 'secrets'), name)) return false
      await forgetNamedSecret(tx, name)
      await addAreaEvent(tx, clock, { type: 'secret.deleted', v: 1, actor, details: { named: name } })
      return true
    }, 'secrets.forget')
  }

  // --- Its value ----------------------------------------------------------------------------------------------------------------------------------

  /** A new value stands beside the one that holds until somebody takes it. `given`: one text, or what stands in the fields of `fieldsOf`. */
  async putNew(areaId: string, name: string, given: string | Readonly<Record<string, string>>, { keepHours, replaces }: { keepHours?: number | undefined; replaces: string | null }, actor: AreaActor): Promise<{ kind: 'waits'; id: string } | { kind: 'holds' } | SecretRefused | NamedRefused> {
    const setting = await this.lookUp(areaId, name)
    if (setting === null) return GONE
    const { place, purposes } = setting
    const text = typeof given === 'string' ? { text: given } : this.textOf(areaId, name, given)
    if ('kind' in text) return text
    return this.options.named.putNext(areaId, name, place, text.text, { ...(keepHours !== undefined && { keepHours }), replaces, purposes }, actor)
  }

  // --- A key for steps that encrypt and sign (STP-1) ------------------------------------------------------------------------------------------------

  /** A new key that the Runtime makes stands beside the one that holds until somebody takes it. Nobody ever sees its secret half. */
  async putNewKey(areaId: string, name: string, key: KeyToMake, about: { keepHours?: number | undefined; replaces: string | null }, actor: AreaActor): Promise<Awaited<ReturnType<SecretDesk['putNew']>>> {
    const setting = await this.lookUp(areaId, name)
    if (setting === null) return GONE
    if (keyPurposesOf(setting.purposes).length === 0) return no('wrong_value', 'This secret is no key for steps that encrypt and sign.', 'kind')
    const made = await this.newKeyText(key)
    return typeof made === 'string' ? this.putNew(areaId, name, made, about, actor) : made
  }

  private async newKeyText({ kind, user, until }: KeyToMake): Promise<string | SecretRefused> {
    try {
      return await newKeyText(kind, { user, at: this.options.clock.now(), until: until ?? null })
    } catch (error) {
      if (error instanceof ProtectProblem) return no('wrong_value', error.message, 'user')
      throw error
    }
  }

  /** What is told of a key: which one it is and the half that a partner gets, of the one that holds and of the one that waits. Null: the secret is no key. */
  async keyOf(areaId: string, name: string): Promise<KeyToSee | null> {
    const { named, secrets, activeReleases } = this.options
    if (keyPurposesOf((await this.lookUp(areaId, name))?.purposes).length === 0) return null
    const told = async (read: () => Promise<string | null>): Promise<{ key: AboutKey | null; problem: string | null }> => {
      try {
        const value = await read()
        return { key: value === null ? null : await aboutKey(value), problem: null }
      } catch (error) {
        if (error instanceof ProtectProblem || (error instanceof SecretUnreadable && error.code !== 'not_there')) return { key: null, problem: error.message }
        if (error instanceof SecretUnreadable) return { key: null, problem: null }
        throw error
      }
    }
    const [holds, next, old, releases] = await Promise.all([
      told(async () => (await secrets.lookAtNamedOne(areaId, name)).value),
      told(async () => {
        const { id, value } = await named.toTry(areaId, name)
        return id === null ? null : value
      }),
      named.keptKeys(areaId, name), activeReleases(areaId),
    ])
    const steps = releases.flatMap(({ pkg }) => keysOfPackage(pkg).filter((one) => one.key === name).map((one) => ({ ...one, package: pkg.manifest.name })))
    return { ...holds, next: next.key, old, steps }
  }

  async addOldKey(areaId: string, name: string, text: string, actor: AreaActor): Promise<{ kind: 'kept'; id: string } | AnyRefused> {
    const setting = await this.lookUp(areaId, name)
    if (setting === null) return GONE
    if (!setting.purposes?.includes('lock')) return no('wrong_value', 'Only a key that encrypts has old ones, which still open what was encrypted with them.', 'value')
    return this.options.named.addKept(areaId, name, setting.place, text, actor)
  }

  dropOldKey = (areaId: string, name: string, id: string, actor: AreaActor): Promise<boolean> => this.options.named.dropKept(areaId, name, id, actor)

  private textOf(areaId: string, name: string, given: Readonly<Record<string, string>>): { text: string } | SecretRefused {
    const connection = this.connectionWithParts(areaId, this.usesOf(areaId, name))
    if (!connection) return no('wrong_value', 'It has one value, and no parts.', 'value')
    const made = secretText(connection, given)
    return 'part' in made ? no('wrong_value', `"${made.part}" ${made.message}.`, `fields.${made.part}`) : made
  }

  /** Every place that uses the secret says what it says to the new value, or to the one that holds when none waits. */
  async test(areaId: string, name: string, actor: AreaActor): Promise<Looks & { /** Of the new one. */ isNew: boolean } | SecretRefused | NamedRefused> {
    const { clock, named, tests } = this.options
    if ((await this.lookUp(areaId, name)) === null) return GONE
    let tried: { id: string | null; value: string }
    try {
      tried = await named.toTry(areaId, name)
    } catch (error) {
      if (error instanceof SecretUnreadable) return no('no_value', error.message)
      throw error
    }
    const places = await tests.lookAt(areaId, name, tried.value, this.usesOf(areaId, name))
    const looks: Looks = { of: tried.id ?? '', at: clock.now().toISOString(), places }
    if (tried.id === null) return { ...looks, isNew: false }
    if (!(await named.putLooks(areaId, name, looks, actor))) return { kind: 'refused', code: 'nothing_waits', message: 'Another new value waits by now, and this one was tested in vain. Test again.' }
    return { ...looks, isNew: true }
  }

  async take(areaId: string, name: string, { id, anyway }: { id: string; anyway: string | null }, actor: AreaActor): Promise<{ kind: 'renewed'; oldUntil: Date | null } | NamedRefused> {
    const setting = await this.lookUp(areaId, name)
    if (setting === null) return GONE
    const { place, purposes } = setting
    const usedNow = async (tx: AreaTx): Promise<string[]> => this.options.uses.of(areaId, await listNewestSettings(tx)).flatMap((use) => (use.secret === name ? [use.id] : []))
    return this.options.named.take(areaId, name, place, { id, anyway, usedNow, purposes }, actor)
  }

  drop = (areaId: string, name: string, actor: AreaActor, seen: string | null = null): Promise<boolean | 'other'> => this.options.named.dropNext(areaId, name, actor, seen)
  endOld = (areaId: string, name: string, actor: AreaActor): Promise<boolean> => this.options.named.endOld(areaId, name, actor)

  // --- The places that use one ---------------------------------------------------------------------------------------------------------------------

  /** Lets a place sign in with a secret of the area in place of one of its own. `place`: as `SecretUse.id` has it. */
  async use(areaId: string, place: string, secret: string, { reason, by }: { reason: string; by: string }): Promise<PlaceChanged> {
    const { areaSettings, desk, secrets, store, uses } = this.options
    await areaSettings.look()
    const found = this.valueAt(areaId, place, secret)
    if ('kind' in found) return found
    const wanted = this.settingNow(areaId, secret)
    if (!wanted) return no('no_place', `The area has no secret "${secret}".`, 'secret')
    if (wanted.purposes) return no('wrong_value', isAKey(secret, opensFiles(wanted) ? 'files' : true), 'secret')
    let value: string
    try {
      value = (await secrets.lookAtNamedOne(areaId, secret)).value
    } catch (error) {
      if (error instanceof SecretUnreadable) return no('no_value', `The secret "${secret}" has no value that the Runtime can read. ${error.message}`, 'secret')
      throw error
    }
    const wrong = await this.wrongAt(areaId, found.use, value)
    if (wrong !== null) return no('wrong_value', `The secret "${secret}" does not fit here. ${wrong}`, 'secret')
    const change = { name: found.setting, value: found.value, replaces: found.replaces, reason, by }
    const would = await desk.wouldBe(areaId, change)
    if (would.kind === 'refused') return would
    // a value that goes to another system than now is sent there when a second administrator has agreed, and not before
    if (would.kind === 'changed' && !(await store.inArea(areaId, (tx) => uses.needsTwo(tx, areaId, [found.use], by), 'secrets.needs_two'))) {
      const refused = await this.refusedAt(areaId, found, value)
      if (refused !== null) return no('wrong_value', `The place refuses the secret "${secret}". ${refused}`, 'secret')
    }
    const answer = await desk.change(areaId, change)
    return answer.kind === 'refused' ? answer : { kind: 'changed', proposal: answer.kind === 'waits' ? answer.proposal : null }
  }

  /** Makes a secret of the area out of the one that a place has for itself. Nobody types it again, and the place goes on with it without a break. */
  async move(areaId: string, place: string, { name: wanted, setting, reason, by }: { name?: string | undefined; setting: SecretSetting; reason: string; by: string }): Promise<SecretMade> {
    const { areaSettings, desk, isInFile, named } = this.options
    const name = this.nameFor(wanted, setting)
    if (typeof name !== 'string') return name
    if (setting.purposes) return no('wrong_value', 'A key for steps that encrypt and sign is made for them alone, and a password of files for files. What a place signs in with is neither.', 'purposes')
    if (setting.place !== 'stored') return no('wrong_value', 'A secret that was given here stays here. It can move to another place later.', 'place')
    await areaSettings.look()
    const found = this.valueAt(areaId, place, name)
    if ('kind' in found) return found
    const made = desk.one(areaId, settingOf(name))
    if (made.value !== null && !isInFile(areaId, name)) {
      // it was done, and the answer to the first request may have been lost
      const [first, last] = [made.change?.row, desk.one(areaId, found.setting)]
      const isAgain = first?.by === by && last.change?.row.by === by && first.reason === reason && last.change.row.reason === reason && Bun.deepEquals(made.value, writeSecret(setting)) && Bun.deepEquals(last.value, found.value)
      if (isAgain) return { kind: 'made', name, proposal: null }
    }
    if (isInFile(areaId, name) || made.value !== null) return no('exists', `The area has a secret "${name}" already.`, 'name')
    let own: { value: string; by: string; at: Date } | null
    try {
      own = await this.ownAt(areaId, found.setting, found.use.part)
    } catch (error) {
      if (error instanceof SecretUnreadable) return no('no_value', `The secret of this place cannot be read. ${error.message}`)
      throw error
    }
    if (own === null) return no('own', 'This place has no secret of its own that the Runtime keeps.')
    const of = { name: settingOf(name), value: writeSecret(setting), replaces: desk.one(areaId, settingOf(name)).change?.row.number ?? null, reason, by }
    const would = await desk.wouldBe(areaId, of)
    if (would.kind === 'refused') return would
    if (would.kind === 'waits') return no('second_first', 'In this area another administrator agrees to each new secret. Make the secret first, and let this place use it then.')
    const actor: AreaActor = { kind: 'person', id: by }
    const answers = await desk.changeTogether(areaId, [
      { name: of.name, value: of.value, replaces: of.replaces, also: (tx) => named.putMoved(tx, areaId, name, { ...own, home: JSON.stringify(found.use.goesTo), from: place }, actor) },
      { name: found.setting, value: found.value, replaces: found.replaces },
    ], { reason, by })
    const refused = answers.find(({ answer }) => answer.kind === 'refused')
    if (refused) return refused.answer as Refused
    const [, ofPlace] = answers.map(({ answer }) => answer)
    return { kind: 'made', name, proposal: ofPlace?.kind === 'waits' ? ofPlace.proposal : null }
  }

  /** The setting of a place with this secret of the area in it. */
  private valueAt(areaId: string, place: string, secret: string): { setting: string; value: JsonObject; replaces: number | null; use: SecretUse } | SecretRefused {
    const { desk, uses } = this.options
    const [setting, part] = partOf(place)
    const { value: now, change, how } = desk.one(areaId, setting)
    if (how === null) return no('no_place', NO_PLACE, 'place')
    // the address of a package has no setting until somebody says something about it
    const value = (now ?? (setting.startsWith('eventAddresses.') ? { sign: { form: 'standard' } } : null)) as JsonObject | null
    const other = value && withSecretAt(setting, part, value, { named: secret })
    if (!other) return no('no_place', NO_PLACE, 'place')
    const use = uses.inValue(areaId, setting, other).find(({ id }) => id === place)
    return use ? { setting, value: other, replaces: change?.row.number ?? null, use } : no('no_place', NO_PLACE, 'place')
  }

  /** Why this value cannot be right there, by its form alone. Nothing is asked. */
  private async wrongAt(areaId: string, { of, name, part }: SecretUse, value: string): Promise<string | null> {
    const { areaSettings, clock, now } = this.options
    switch (of) {
      case 'channel': {
        const problem = programOf(name)!.secrets[part!]!.problem(value)
        return problem && `It ${problem}.`
      }
      case 'event_address': {
        const address = areaSettings.of(areaId, 'eventAddresses')[name] ?? ({ sign: { form: 'standard' } } as EventAddress)
        const wrong = secretOfForm(address.sign) === 'none' ? null : wrongSecret(value, address.sign)
        return wrong && (wrong === 'too_short' ? 'Somebody could find it out by trying: it needs at least 24 bytes.' : 'It is longer than 1,000 signs.')
      }
      case 'model': {
        const connection: ModelConnection | undefined = areaSettings.of(areaId, 'modelConnections')[name]
        const problem = connection && problemOfKey(connection, part!, { [part!]: value }, clock.now())
        return problem ? `It ${problem}.` : null
      }
      case 'memory': case 'outside_place': case 'page_service': return null
      case 'report': return keyOfSecret(value) === null ? 'Whoever sees one call could find it out by trying: it needs at least 24 bytes.' : null
      default: {
        const connection = now.of(areaId).all.find((one) => one.name === name)
        if (!connection) return NO_PLACE
        if (part !== null) return part === EVENT_SECRET ? lookAtEventSecret(value).problem : null
        const look = await lookAtSecret(connection, value, clock.now())
        return look.ok ? null : look.message
      }
    }
  }

  /**
   * Why the system behind it does not take this value. A database and a memory service are kept only when they take it, as on their own pages. Any other
   * place that gives no answer now, or that nobody can ask, takes it all the same.
   */
  private async refusedAt(areaId: string, { setting, value: wanted, use }: { setting: string; value: JsonObject; use: SecretUse }, value: string): Promise<string | null> {
    const { of, name, part } = use
    if (of === 'memory') {
      const tried = await this.options.memory.tryKey(areaId, name, value)
      return tried === null || tried.ok ? null : withoutSecret(tried.message, value)
    }
    const test = part === null && of === 'connection' ? await this.options.savedConnections.testOf(areaId, name, value) : null
    if (test !== null) return test.ok ? null : withoutSecret(test.message ?? 'It gives no answer.', value)
    const [look] = await this.options.testsAsIf(areaId, setting, wanted).lookAt(areaId, use.secret, value, [use])
    return look?.state === 'refused' ? (look.message ?? 'It does not take it.') : null
  }

  /** The secret that a place has for itself. Null: it has none, or it lies elsewhere. */
  private async ownAt(areaId: string, setting: string, part: string | null): Promise<{ value: string; by: string; at: Date } | null> {
    const { eventAddresses, keys, modelKeys, store } = this.options
    const [kind, name] = [setting.slice(0, setting.indexOf('.')), setting.slice(setting.indexOf('.') + 1)]
    const inRow = async (tx: AreaTx, row: string): Promise<{ value: string; by: string; at: Date } | null> => {
      const found = await getSecret(tx, row)
      if (!found || found.source !== 'stored') return null
      return { value: openSecret(keys, ['secret', areaId, row], { ciphertext: found.ciphertext!, keyId: found.keyId! }), by: found.changedBy, at: found.changedAt }
    }
    switch (kind) {
      case 'connections': return store.inArea(areaId, async (tx) => {
        const connection = await getConnection(tx, name)
        const row = connection && secretRows(connection).find((one) => one.part === part)
        return row ? inRow(tx, row.row) : null
      }, 'secrets.own')
      case 'memoryServices': return store.inArea(areaId, (tx) => inRow(tx, secretOfMemoryService(name)), 'secrets.own')
      case 'eventAddresses': return eventAddresses.ownSecret(areaId, name)
      case 'modelConnections': {
        const [parts, given] = [await modelKeys.partsOf(areaId, name), (await modelKeys.list(areaId)).get(name)]
        return given && parts[part!] !== undefined ? { value: parts[part!]!, by: given.changedBy, at: given.changedAt } : null
      }
      case 'channels': return store.inArea(areaId, async (tx) => {
        const row = (await listChannelSecrets(tx)).find((one) => one.kind === name && one.name === part)
        const kept = row && (await getChannelSecret(tx, name, part!))
        return kept ? { value: openSecret(keys, ['channel_secret', areaId, name, part!], kept), by: row.changedBy, at: row.changedAt } : null
      }, 'secrets.own')
      default: return null
    }
  }

  // --- What the settings say -----------------------------------------------------------------------------------------------------------------------

  private settingNow(areaId: string, name: string): SecretSetting | null {
    const all = this.options.areaSettings.of(areaId, 'secrets')
    return Object.hasOwn(all, name) ? all[name]! : null
  }
  private async lookUp(areaId: string, name: string): Promise<SecretSetting | null> {
    await this.options.areaSettings.look()
    return this.settingNow(areaId, name)
  }
  private usesOf(areaId: string, name?: string): SecretUse[] {
    const newest = [...this.options.areaSettings.stored(areaId)].map(([setting, { row }]) => ({ name: setting, value: row.value }))
    const all = this.options.uses.of(areaId, newest)
    return name === undefined ? all : all.filter(({ secret }) => secret === name)
  }
  private connectionWithParts(areaId: string, uses: readonly SecretUse[]) {
    const all = this.options.now.of(areaId).all
    for (const { of, name, part } of uses) {
      if (part !== null || of === 'model') continue
      const connection = all.find((one) => one.name === name)
      if (connection && ownParts(connection).length > 1) return connection
    }
    return null
  }

  private shown(areaId: string, name: string, value: NamedValue = NOTHING, uses: SecretUse[]): SecretToSee {
    const { desk, isInFile } = this.options
    const setting = this.settingNow(areaId, name)!
    return { ...value, name, setting, uses, from: isInFile(areaId, name) ? 'file' : 'page', change: desk.one(areaId, settingOf(name)).change?.row.number ?? null, isWritable: isWritable(setting.place) }
  }

  private async orNotKept(change: () => Promise<SettingAnswer>): Promise<SettingAnswer | NamedRefused> {
    try {
      return await change()
    } catch (error) {
      if (error instanceof NotKept) return error.refused
      throw error
    }
  }
}

const NOTHING: NamedValue = { value: null, oldUntil: null, next: null, usedAt: null }
const GONE: NamedRefused = { kind: 'refused', code: 'not_there', message: 'The area has no secret with this name.' }
const usableText = (text: string): string | null => {
  const usable = usableAsNamed(text)
  return 'kind' in usable ? null : usable.value
}
