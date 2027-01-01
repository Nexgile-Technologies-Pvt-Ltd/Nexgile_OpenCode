/**
 * Where administrators change a setting of their area, agree to the change of somebody else, and go back to a value of before (BAS-2, #1981). Each
 * change names the one that it replaces: whoever has not seen the newest one is told, and nothing is written over in silence.
 */
import { type Clock, isNoDeeperThan, type Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { hideSecrets } from '../record/hide-secrets.ts'
import { addAreaEvent } from '../record/index.ts'
import { nameIn } from '../secrets/places.ts'
import {
  addSetting, addSettingProposal, type AreaTx, endSettingProposal, getNewestSetting, getSetting, getSettingProposal, holdSettings, listOlderSettings, type SettingProposal, type SettingRow, sha256, type Store, unsaveableIn,
} from '../store/index.ts'
import { inFile, isInstead, isOfFileAlone, kindOf, limitOf, type NamedKind, type SettingDoubt, type SettingKinds, type SettingProblem, type SettingUsers, withChange, withoutChange } from './kinds.ts'
import type { LiveSettings, SettingsThen, StoredSetting } from './live.ts'
import { checkSeal, sealSetting } from './seal.ts'

/** The largest value, as JSON. */
export const MOST_SETTING_BYTES = 100_000
/** Deeper than any setting is. */
const MOST_LEVELS = 20

export interface SettingsDeskOptions {
  store: Pick<Store, 'inArea'>
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  kinds: SettingKinds
  live: LiveSettings<SettingKinds>
  isLocked(areaId: string, name: string): boolean
  /** Names that stand in the settings file alone, such as `roles`. */
  isOnlyInFile(name: string): boolean
  /** Whether the settings file asks for a second administrator for this name, or its kind. */
  needsTwo(areaId: string, name: string): boolean
}

export type SettingRefusal =
  /** No such setting. */
  | 'unknown'
  | 'only_in_file'
  /** The settings file locks it. */
  | 'locked'
  | 'too_large'
  /** `problems` say what is wrong with it. */
  | 'not_usable'
  /** It allows more than the settings file. */
  | 'looser'
  /** It holds already. */
  | 'unchanged'
  /** Somebody else has changed it since. */
  | 'behind'
  /** A change of this name waits for a second administrator. */
  | 'waits_already'
  /** There is no such change, or no such proposal that waits. */
  | 'not_there'
  /** Nobody agrees to their own change. */
  | 'own'
  /** The proposal is not the one that the person has looked at. */
  | 'other_value'
  /** Something works with it and could not go on, such as a release. The message names it. */
  | 'in_use'
  /** This change needs a role that whoever makes it does not have. */
  | 'not_allowed'
  /** Something speaks against it, and it is allowed all the same: `doubts` say what, and the person says that they know (`knows`). */
  | 'to_confirm'

export type SettingAnswer =
  | { kind: 'changed'; number: number }
  /** It holds when a second administrator has agreed. */
  | { kind: 'waits'; proposal: string }
  | { kind: 'refused'; code: SettingRefusal; message: string; problems?: SettingProblem[]; /** Of `to_confirm`. */ doubts?: SettingDoubt[]; /** Of `behind`: the change that holds now. */ now?: number | null }

export interface SettingChange {
  name: string
  /** The number of the newest change of this name that the person has seen. Null: there was none. */
  replaces: number | null
  reason: string
  by: string
  /** The codes of the doubts that the person has read, and wants the change all the same. */
  knows?: readonly string[]
}

const refuse = (code: SettingRefusal, message: string, more: { problems?: SettingProblem[]; doubts?: SettingDoubt[]; now?: number | null } = {}): SettingAnswer & { kind: 'refused' } => ({ kind: 'refused', code, message, ...more })
const same = (a: Json | null, b: Json | null): boolean => canonicalJson(a) === canonicalJson(b)
/** Whoever has made a change, as its row has it: a person by their id, and an access key as `key:` and its id. */
export const actorOfChange = (by: string): { kind: 'person' | 'access_key'; id: string } => (by.startsWith('key:') ? { kind: 'access_key', id: by.slice('key:'.length) } : { kind: 'person', id: by })
export const settingDigest = (value: Json | null): string => sha256(canonicalJson(value))

/** A setting as it stands now, for whoever looks after it. Values are as the settings file writes them. */
export interface SettingNow {
  name: string
  /** Null: this version of the program does not know it. */
  how: 'free' | 'stricter' | null
  /** The settings file locks it, or names the same itself. */
  isLocked: boolean
  second: 'never' | 'looser' | 'always'
  forRuns: 'kept' | 'at_once'
  /** What the program works with. Null: nothing. */
  value: Json | null
  /** What the settings file says. Null: nothing. */
  file: Json | null
  /** The newest change from the Console, also one that does not hold or that went back to the file. Null: there was none. */
  change: StoredSetting | null
}

export class SettingsDesk {
  constructor(private readonly options: SettingsDeskOptions) {}

  /** Every setting that has a value in the file or by itself, or was changed here, by its name. */
  list(areaId: string): SettingNow[] {
    const { kinds, live } = this.options
    const stored = live.stored(areaId)
    const names = Object.entries(kinds).flatMap(([id, kind]) => (kind.console.how === 'beside' || kind.isThere?.(areaId) === false ? [] : kind.keyed ? Object.keys(kind.ofFile(areaId)).map((key) => `${id}.${key}`) : [id]))
    return [...new Set([...names, ...stored.keys()])].toSorted().map((name) => this.one(areaId, name))
  }

  one(areaId: string, name: string): SettingNow {
    const { kinds, live, isLocked } = this.options
    const [named, change] = [kindOf(kinds, name), live.stored(areaId).get(name) ?? null]
    if (!named) return { name, how: null, isLocked: isLocked(areaId, name), second: 'never', forRuns: 'at_once', value: null, file: null, change }
    const { kind, key } = named
    const isFiles = isOfFileAlone(named, areaId, change?.row.value ?? null)
    // what stands above every area is not a value of this one, and a change of it would take that into it
    const now = live.ownOf(areaId, named.id) as Readonly<Record<string, unknown>>
    const has = !isFiles && (!kind.keyed || Object.hasOwn(now, key!))
    const file = kind.console.how === 'beside' ? undefined : inFile(named, areaId)
    return {
      name, how: limitOf(named, areaId) ? 'stricter' : 'free', isLocked: isFiles || isLocked(areaId, name), second: this.asksTwo(areaId, named) ? 'always' : kind.second, forRuns: kind.forRuns,
      value: has ? kind.write(kind.keyed ? now[key!] : now) : null, file: file ? kind.write(file.value) : null, change,
    }
  }

  /** What would hold with this value beside the file of today, as the settings file writes it. Null as a value: without a change. Undefined: nothing would, or this program cannot read it. */
  holding(areaId: string, name: string, value: Json | null): Json | undefined {
    const named = kindOf(this.options.kinds, name)
    if (!named || (value !== null && isOfFileAlone(named, areaId, value))) return undefined
    if (value === null) {
      if (named.kind.console.how === 'beside') return undefined
      const file = withoutChange(named, areaId)
      return file && named.kind.write(file.value)
    }
    const reading = named.kind.read(areaId, value, named.key)
    return reading.ok ? named.kind.write(withChange(named, areaId, reading.value)) : undefined
  }

  private asksTwo = (areaId: string, { id, key, kind }: NamedKind): boolean => kind.second === 'always' || this.options.needsTwo(areaId, key === null ? id : `${id}.${key}`)

  /**
   * Sets a new value, or proposes it where a second person is needed. The same request twice makes one change. `also`: what is done together with
   * the change or not at all, such as its secret. A proposal does not do it, and what it throws leaves everything as it was.
   */
  change(areaId: string, input: SettingChange & { value: Json }, also?: (tx: AreaTx) => Promise<void>): Promise<SettingAnswer> {
    return this.make(areaId, { ...input, backTo: null }, { also })
  }

  /**
   * What would become of this change: it is looked at as `change` does, and nothing is written. For whoever has to do something outside first that
   * nobody can take back. `proposal` and `number` say nothing here.
   */
  wouldBe(areaId: string, input: SettingChange & { value: Json }): Promise<SettingAnswer> {
    return this.make(areaId, { ...input, backTo: null }, { isTried: true })
  }

  /** Why this value could not be saved, as far as it can be said at once: nobody outside is asked, and who else changes it does not count. Null: nothing speaks against it. */
  problemOf(areaId: string, name: string, value: Json): (SettingAnswer & { kind: 'refused' }) | null {
    const checked = this.check(areaId, name, value)
    return 'refused' in checked ? checked.refused : null
  }

  /** Goes back to the value of an older change of this name, or with 0 to what the settings file says. That is a new change: nothing goes. */
  async goBack(areaId: string, input: SettingChange & { to: number }): Promise<SettingAnswer> {
    const { to, ...change } = input
    if (to === 0) return this.make(areaId, { ...change, value: null, backTo: 0 })
    const row = await this.options.store.inArea(areaId, (tx) => getSetting(tx, to), 'settings.back')
    if (!row || row.name !== input.name) return refuse('not_there', 'There is no such change of this setting.')
    if (checkSeal(this.options.keys, areaId, row) !== 'right') return refuse('not_usable', 'This change was not made by the Runtime, or the key of its seal is gone. Its value is not taken again.')
    return this.make(areaId, { ...change, value: row.value, backTo: to })
  }

  /**
   * Several changes of one keyed kind that stand on each other, in their order: all of them, or none. `answers` has one for each change; after a
   * refusal it is the only one, with the name that it is about.
   */
  async changeTogether(areaId: string, changes: ReadonlyArray<{ name: string; value: Json; replaces: number | null; /** As with `change`. */ also?(tx: AreaTx): Promise<void> }>, input: Pick<SettingChange, 'by' | 'reason' | 'knows'>): Promise<Array<{ name: string; answer: SettingAnswer }>> {
    await this.hear()
    const beside = new Map(changes.map(({ name, value }) => [name, value]))
    const ready: Array<{ change: Change; checked: Checked; users: SettingUsers<unknown> | null; also: HowMade['also'] }> = []
    for (const { also, ...change } of changes) {
      const checked = await this.checkAll(areaId, change.name, change.value, beside)
      if ('refused' in checked) return [{ name: change.name, answer: checked.refused }]
      ready.push({ change: { ...input, ...change, backTo: null }, checked, users: await usersOf(checked.named, areaId), also })
    }
    const answers = await this.options.store.inArea(areaId, async (tx) => {
      const done: Array<{ name: string; answer: SettingAnswer }> = []
      const together = { made: 0 }
      // all of them before the first change holds the area: who installs a release holds the releases first, and then the area
      for (const { users } of ready) await users?.hold(tx)
      for (const { change, checked, users, also } of ready) {
        const answer = await this.makeIn(tx, areaId, change, checked, users, { also, together })
        // what holds already is what somebody wants, and is no reason to leave out the others
        if (answer.kind === 'refused' && answer.code !== 'unchanged') throw new NotTogether({ name: change.name, answer })
        done.push({ name: change.name, answer })
      }
      return done
    }, 'settings.change_together').catch((err: unknown) => {
      if (err instanceof NotTogether) return [err.first]
      throw err
    })
    await this.hear()
    return answers
  }

  private async make(areaId: string, input: Change, { isTried = false, also }: HowMade = {}): Promise<SettingAnswer> {
    // another copy of the program may have heard of a change that is not known here yet
    await this.hear()
    const checked = await this.checkAll(areaId, input.name, input.value)
    if ('refused' in checked) return checked.refused
    const users = await usersOf(checked.named, areaId)
    const answer = await this.options.store.inArea(areaId, (tx) => this.makeIn(tx, areaId, input, checked, users, { isTried, also }), 'settings.change')
    if (answer.kind === 'changed' && !isTried) await this.hear()
    return answer
  }

  private async makeIn(tx: AreaTx, areaId: string, input: Change, checked: Checked, users: SettingUsers<unknown> | null, { isTried = false, also, together = { made: 0 } }: HowMade = {}): Promise<SettingAnswer> {
    const { clock } = this.options
    await users?.hold(tx)
    const place = await holdSettings(tx)
    if (!place) return refuse('unknown', 'There is no such area.')
    const newest = await getNewestSetting(tx, input.name)
    // the first of two equal requests has done it already. Who asks for a new one and has seen none may have replaced one that was taken away
    const isOnTopOf = async ({ replaces }: SettingRow): Promise<boolean> => replaces === input.replaces || (input.replaces === null && (await getSetting(tx, replaces!))?.value === null)
    if (newest && newest.number !== input.replaces && newest.by === input.by && newest.backTo === input.backTo && same(newest.value, input.value) && (await isOnTopOf(newest))) return { kind: 'changed', number: newest.number }
    const waits = await getSettingProposal(tx, { waitsFor: input.name })
    if (waits && waits.replaces === input.replaces && waits.by === input.by && waits.backTo === input.backTo && same(waits.value, input.value)) return { kind: 'waits', proposal: waits.id }
    if ((newest?.number ?? null) !== input.replaces) return behind(newest)
    if (waits) return refuse('waits_already', 'A change of this setting waits for a second administrator. Agree to it or refuse it first.')
    // a row that the Runtime has not written holds nowhere, whatever it says
    if (newest ? same(newest.value, input.value) && checkSeal(this.options.keys, areaId, newest) === 'right' : input.value === null) return refuse('unchanged', 'This value holds already.')
    const then = await this.lookAgain(tx, areaId, input, checked, place.next - 1 - together.made)
    if ('refused' in then) return then.refused
    const needed = await this.neededBy(tx, areaId, checked.named, users, newest, input)
    if (needed) return needed
    const { unknown, knew } = await this.doubtsOf(tx, areaId, checked.named, users, newest, input.value, then, input.knows)
    if (unknown) return unknown
    const at = clock.now()
    const change = { key: checked.named.key!, before: this.before(areaId, checked.named, newest), after: this.held(areaId, checked.named, { value: input.value }) }
    const isForTwo = (await this.needsSecond(tx, areaId, checked.named, newest, input.value)) || (users?.asksTwo?.(change) ?? false)
    if (isTried) return isForTwo ? { kind: 'waits', proposal: '' } : { kind: 'changed', number: place.next }
    if (isForTwo) {
      const id = Bun.randomUUIDv7()
      await addSettingProposal(tx, { id, name: input.name, value: input.value, replaces: input.replaces, backTo: input.backTo, by: input.by, at, reason: input.reason })
      await addAreaEvent(tx, clock, { type: 'setting.proposed', v: 1, actor: actorOfChange(input.by), details: { proposal: id, name: input.name, value: settingDigest(input.value), ...asSwitch(input.value), replaces: input.replaces, reason: input.reason, ...(knew.length === 0 ? {} : { knew }) } })
      return { kind: 'waits', proposal: id }
    }
    await this.add(tx, areaId, checked, newest, { number: place.next, name: input.name, value: input.value, replaces: input.replaces, backTo: input.backTo, by: input.by, approvedBy: null, at, reason: input.reason }, knew)
    await also?.(tx)
    together.made++
    return { kind: 'changed', number: place.next }
  }

  /** A second administrator agrees. `digest`: of the value that this person has looked at. */
  async agree(areaId: string, id: string, by: string, digest: string, knows: readonly string[] = []): Promise<SettingAnswer> {
    const { store, clock } = this.options
    const found = await store.inArea(areaId, (tx) => getSettingProposal(tx, { id }), 'settings.proposal')
    if (!found) return refuse('not_there', 'There is no such proposal.')
    await this.hear()
    const checked = await this.checkAll(areaId, found.name, found.value)
    const users = 'refused' in checked ? null : await usersOf(checked.named, areaId)
    const answer = await store.inArea(areaId, async (tx): Promise<SettingAnswer> => {
      await users?.hold(tx)
      const place = await holdSettings(tx)
      const proposal = place && (await getSettingProposal(tx, { id }))
      if (!place || !proposal) return refuse('not_there', 'There is no such proposal.')
      if (proposal.state === 'approved' && proposal.decidedBy === by) return { kind: 'changed', number: proposal.number! }
      if (proposal.state !== 'waits') return refuse('not_there', `This proposal does not wait any more: ${ENDED[proposal.state]}.`)
      if (proposal.by === by) return refuse('own', 'Nobody agrees to their own change: another administrator does.')
      if (settingDigest(proposal.value) !== digest || !same(proposal.value, found.value)) return refuse('other_value', 'The proposal is not the one that you have looked at. Look at it again.')
      const newest = await getNewestSetting(tx, proposal.name)
      const at = clock.now()
      if ((newest?.number ?? null) !== proposal.replaces) {
        await endSettingProposal(tx, id, { state: 'outdated', by: null, at, reason: null, number: null })
        return behind(newest)
      }
      if ('refused' in checked) return checked.refused
      const then = await this.lookAgain(tx, areaId, proposal, checked, place.next - 1)
      if ('refused' in then) return then.refused
      const needed = await this.neededBy(tx, areaId, checked.named, users, newest, proposal)
      if (needed) return needed
      const { unknown, knew } = await this.doubtsOf(tx, areaId, checked.named, users, newest, proposal.value, then, knows)
      if (unknown) return unknown
      await this.add(tx, areaId, checked, newest, { number: place.next, name: proposal.name, value: proposal.value, replaces: proposal.replaces, backTo: proposal.backTo, by: proposal.by, approvedBy: by, at, reason: proposal.reason }, knew)
      await endSettingProposal(tx, id, { state: 'approved', by, at, reason: null, number: place.next })
      return { kind: 'changed', number: place.next }
    }, 'settings.agree')
    if (answer.kind === 'changed') await this.hear()
    return answer
  }

  /** Another administrator refuses a proposal, or whoever made it takes it back. */
  async refuse(areaId: string, id: string, by: string, reason: string): Promise<{ kind: 'ended'; state: 'refused' | 'withdrawn' } | (SettingAnswer & { kind: 'refused' })> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      // first the area, as everywhere: else this one and somebody who agrees would wait for each other
      const proposal = (await holdSettings(tx)) && (await getSettingProposal(tx, { id }))
      if (!proposal) return refuse('not_there', 'There is no such proposal.')
      const state = proposal.by === by ? 'withdrawn' : 'refused'
      if (proposal.state === state && proposal.decidedBy === by) return { kind: 'ended', state }
      if (proposal.state !== 'waits' || !(await endSettingProposal(tx, id, { state, by, at: clock.now(), reason, number: null }))) return refuse('not_there', 'This proposal does not wait any more.')
      await addAreaEvent(tx, clock, { type: `setting.proposal_${state}`, v: 1, actor: actorOfChange(by), details: { proposal: id, name: proposal.name, reason } })
      return { kind: 'ended', state }
    }, 'settings.refuse')
  }

  /** `check`, and then what somebody outside has to say about the value. `write`: what it brings along from the file, whose place it takes. */
  private async checkAll(areaId: string, name: string, value: Json | null, beside?: ReadonlyMap<string, Json>): Promise<Checked | { refused: SettingAnswer & { kind: 'refused' } }> {
    const at = this.options.live.numberOf(areaId)
    const first = this.check(areaId, name, value, beside)
    if ('refused' in first) return first
    const checked = { ...first, at, beside }
    if (value === null) return checked
    const { named } = checked
    const { kind, key } = named
    const notUsable = (problems: SettingProblem[]) => ({ refused: refuse('not_usable', 'The value cannot be used.', { problems }) })
    const reading = kind.read(areaId, value, key)
    if (!reading.ok) return notUsable(reading.problems)
    const problems = (await kind.look?.(areaId, reading.value, key)) ?? []
    if (problems.length > 0) return notUsable(problems)
    const newest = this.options.live.stored(areaId).get(name)?.row.value ?? null
    if (!kind.keyed || !kind.bring || !isInstead(named, value) || isInstead(named, newest) || !inFile(named, areaId)) return checked
    const brought = await kind.bring(areaId, key!, reading.value)
    return 'problems' in brought ? notUsable(brought.problems) : { ...checked, write: brought.write }
  }

  /**
   * `check` once more, when another change has come since: the two can be right alone and not together, such as the last connection that an area may have, or a secret
   * that goes while something begins to name it. The area is held, so no other one comes any more. `last`: the newest change, without those that are made together with this one.
   */
  private async lookAgain(tx: AreaTx, areaId: string, { name, value }: { name: string; value: Json | null }, { at, beside }: Checked, last: number): Promise<SettingsThen | { refused: SettingAnswer & { kind: 'refused' } }> {
    if (last === at) return this.now(areaId)
    const then = await this.options.live.within(tx, areaId)
    const checked = this.check(areaId, name, value, beside, then)
    return 'refused' in checked ? checked : then
  }

  private now = (areaId: string): SettingsThen => ({ stored: this.options.live.stored(areaId), ownOf: (name) => this.options.live.ownOf(areaId, name) })

  /** What can be said without the database: whether the name may change here, and whether the program can use the value. `beside`: what is changed together with it. `then`: what else holds. */
  private check(areaId: string, name: string, value: Json | null, beside: ReadonlyMap<string, Json> = new Map(), then = this.now(areaId)): { named: NamedKind } | { refused: SettingAnswer & { kind: 'refused' } } {
    const { kinds, isLocked, isOnlyInFile } = this.options
    if (isOnlyInFile(name.split('.')[0]!)) return { refused: refuse('only_in_file', `"${name.split('.')[0]!}" stands in the settings file of the installation alone. No page changes it.`) }
    const named = kindOf(kinds, name)
    if (!named || named.kind.isThere?.(areaId) === false) return { refused: refuse('unknown', 'There is no such setting.') }
    // whoever gives back what a page has taken over changes a value of the page
    if (isOfFileAlone(named, areaId, value ?? then.stored.get(name)?.row.value ?? null)) return { refused: refuse('locked', `The settings file of the installation names "${name}": what stands there holds, and no page changes it.`) }
    if (isLocked(areaId, name)) return { refused: refuse('locked', `The settings file of the installation locks "${name}": what stands there holds, and no page changes it.`) }
    const { kind, key } = named
    const now = then.ownOf
    let own: unknown
    if (value !== null) {
      if (!isNoDeeperThan(value, MOST_LEVELS)) return { refused: refuse('not_usable', 'The value cannot be used.', { problems: [{ path: [], message: `has more than ${MOST_LEVELS} levels` }] }) }
      if (Buffer.byteLength(canonicalJson(value)) > MOST_SETTING_BYTES) return { refused: refuse('too_large', `The value has more than ${MOST_SETTING_BYTES / 1000} KB.`) }
      const unkept = unsaveableIn(value)
      if (unkept) return { refused: refuse('not_usable', 'The value cannot be used.', { problems: [{ path: unkept, message: 'has a sign in it that nobody can see, or half of a character' }] }) }
      const secrets = secretsIn(value, (path) => kind.isNoSecret?.(path) ?? false)
      if (secrets.length > 0) return { refused: refuse('not_usable', 'A key or a password stands in the value. A secret is stored with its connection and never here.', { problems: secrets }) }
      const reading = kind.read(areaId, value, key)
      if (!reading.ok) return { refused: refuse('not_usable', 'The value cannot be used.', { problems: reading.problems }) }
      const problems = kind.fits?.(areaId, reading.value, now, key) ?? []
      if (problems.length > 0) return { refused: refuse('not_usable', 'The value cannot be used.', { problems }) }
      const limit = limitOf(named, areaId)
      const looser = limit && kind.looser ? kind.looser(limit.value, reading.value) : []
      if (looser.length > 0) return { refused: refuse('looser', 'A page can make this setting stricter than the settings file of the installation and the rules of the organisation in Studio, and not looser.', { problems: looser }) }
      own = reading.value
    }
    const after = value === null ? withoutChange(named, areaId)?.value : withChange(named, areaId, own)
    let needs: SettingProblem[] | undefined
    if (kind.keyed) {
      const { [key!]: _, ...others } = { ...(now(named.id) as Readonly<Record<string, unknown>>), ...this.valuesOf(areaId, named.id, beside) }
      needs = kind.needs?.(areaId, after === undefined ? others : { ...others, [key!]: after }, now, key!)
    } else needs = kind.needs?.(areaId, after, now)
    if (needs && needs.length > 0) return { refused: refuse('not_usable', value === null ? 'Without this value, something else could not work.' : 'The value cannot be used.', { problems: needs }) }
    return { named }
  }

  private valuesOf(areaId: string, id: string, beside: ReadonlyMap<string, Json>): Record<string, unknown> {
    return Object.fromEntries([...beside].flatMap(([name, value]) => {
      const named = kindOf(this.options.kinds, name)
      const reading = named?.id === id && named.key !== null ? named.kind.read(areaId, value, named.key) : null
      return reading?.ok ? [[named!.key!, withChange(named!, areaId, reading.value)]] : []
    }))
  }

  private async needsSecond(tx: AreaTx, areaId: string, named: NamedKind, newest: SettingRow | null, value: Json | null): Promise<boolean> {
    const { kind } = named
    if (this.asksTwo(areaId, named)) return true
    if (kind.second === 'never' || !kind.looser) return false
    // nobody knows what held before a row that the Runtime has not written
    if (newest && checkSeal(this.options.keys, areaId, newest) !== 'right') return true
    let last = newest
    if (kind.remembers && newest?.value === null && !withoutChange(named, areaId)) {
      ;[last = null] = await listOlderSettings(tx, newest.name, newest.number)
      if (last && checkSeal(this.options.keys, areaId, last) !== 'right') return true
    }
    const [now, then] = [this.held(areaId, named, last), this.held(areaId, named, value === null ? null : { value })]
    return now !== undefined && then !== undefined && kind.looser(now, then).length > 0
  }

  /** Why nobody can make this change now: something needs what it takes away. */
  private async neededBy(tx: AreaTx, areaId: string, named: NamedKind, users: SettingUsers<unknown> | null, newest: SettingRow | null, { value, by }: { value: Json | null; by: string }): Promise<(SettingAnswer & { kind: 'refused' }) | null> {
    const change = { key: named.key!, before: this.before(areaId, named, newest), after: this.held(areaId, named, { value }), by }
    const mayNot = (await users?.mayNot?.(tx, change)) ?? null
    if (mayNot !== null) return refuse('not_allowed', mayNot)
    const problems = (await users?.problems(tx, change)) ?? []
    return problems.length > 0 ? refuse('in_use', problems.map(({ message }) => message).join(' ')) : null
  }

  /** What speaks against it and does not forbid it. `unknown`: the person has not said yet that they know all of it. `knew`: what they knew, for the record. */
  private async doubtsOf(tx: AreaTx, areaId: string, named: NamedKind, users: SettingUsers<unknown> | null, newest: SettingRow | null, value: Json | null, then: SettingsThen, knows: readonly string[] = []): Promise<{ unknown: (SettingAnswer & { kind: 'refused' }) | null; knew: string[] }> {
    const change = { key: named.key!, before: this.before(areaId, named, newest), after: this.held(areaId, named, { value }) }
    const doubts = (await users?.doubts?.(tx, change, then.ownOf)) ?? []
    const isAllKnown = doubts.every(({ code }) => knows.includes(code))
    return { unknown: isAllKnown ? null : refuse('to_confirm', doubts.map(({ message }) => message).join(' '), { doubts }), knew: [...new Set(doubts.map(({ code }) => code))] }
  }

  /** What held until now. Undefined: nothing, or nobody knows it, because the Runtime has not written the newest row. */
  private before = (areaId: string, named: NamedKind, newest: SettingRow | null): unknown =>
    newest && checkSeal(this.options.keys, areaId, newest) !== 'right' ? undefined : this.held(areaId, named, newest)

  /** What holds with this change as the newest one. Undefined: nothing. */
  private held(areaId: string, named: NamedKind, row: Pick<SettingRow, 'value'> | null): unknown {
    const reading = row === null || row.value === null ? null : named.kind.read(areaId, row.value, named.key)
    return reading?.ok ? withChange(named, areaId, reading.value) : withoutChange(named, areaId)?.value
  }

  private async add(tx: AreaTx, areaId: string, { named, write }: Checked, newest: SettingRow | null, row: Omit<SettingRow, 'keyId' | 'seal'>, knew: readonly string[]): Promise<void> {
    await addSetting(tx, { ...row, ...sealSetting(this.options.keys, areaId, row) })
    const { kind, key } = named
    const [before, after] = [this.before(areaId, named, newest), this.held(areaId, named, row)]
    if (kind.keyed && kind.apply) await kind.apply(tx, { areaId, key: key!, before, after, number: row.number, by: row.approvedBy ?? row.by, at: row.at })
    const allowsMore = kind.looser !== undefined && before !== undefined && after !== undefined && kind.looser(before, after).length > 0
    // another copy of the program can have done it a moment ago, and what stands there since then is newer
    if (!isInstead(named, newest?.value ?? null)) await write?.(tx, row.approvedBy ?? row.by)
    await addAreaEvent(tx, this.options.clock, {
      type: 'setting.changed',
      v: 1,
      actor: actorOfChange(row.approvedBy ?? row.by),
      details: { number: row.number, name: row.name, value: settingDigest(row.value), ...asSwitch(row.value), replaces: row.replaces, reason: row.reason, ...(allowsMore && { allowsMore }), ...(row.backTo === null ? {} : { backTo: row.backTo }), ...(row.approvedBy === null ? {} : { proposedBy: row.by }), ...(knew.length === 0 ? {} : { knew: [...knew] }) },
    })
  }

  /** This copy of the program works with the new value before the person gets an answer. When it cannot look now, it does so in two seconds. */
  private hear = (): Promise<void> => this.options.live.look().catch(() => {})
}

type Change = SettingChange & { value: Json | null; backTo: number | null }
interface Checked {
  named: NamedKind
  /** The newest change of the area that it was looked at with, and what is changed together with it. */
  at: number
  beside: ReadonlyMap<string, Json> | undefined
  /** What the value brings along from the file, whose place it takes. */
  write?(tx: AreaTx, by: string): Promise<void>
}
interface HowMade {
  isTried?: boolean
  /** How many changes were made in the same transaction until now. */
  together?: { made: number }
  also?: ((tx: AreaTx) => Promise<void>) | undefined
}

/** Takes back what was done before it, because one of several changes was refused. */
class NotTogether extends Error {
  constructor(readonly first: { name: string; answer: SettingAnswer }) {
    super('One of several changes was refused.')
  }
}

/** The record says of a switch how it was turned: that is no text of anybody. */
const asSwitch = (value: Json | null): { on?: boolean } => (typeof value === 'boolean' ? { on: value } : {})

const usersOf = async ({ kind }: NamedKind, areaId: string): Promise<SettingUsers<unknown> | null> => (kind.keyed && kind.users ? kind.users(areaId) : null)

const ENDED = { approved: 'somebody has agreed to it', refused: 'somebody has refused it', withdrawn: 'it was taken back', outdated: 'the setting was changed in the meantime' } satisfies Record<Exclude<SettingProposal['state'], 'waits'>, string>

const behind = (newest: SettingRow | null): SettingAnswer => refuse('behind', 'Somebody else has changed this setting in the meantime. Look at their change, and make yours on top of it.', { now: newest?.number ?? null })

/** Where something with the shape of a key or a password stands, or a field whose name says that it holds one. */
function secretsIn(value: Json, isNoSecret: (path: SettingProblem['path']) => boolean): SettingProblem[] {
  const problems: SettingProblem[] = []
  const look = (path: Array<string | number>, before: Json, hidden: Json): void => {
    // the name of the field alone made it a secret. What stands in it is looked at as if the field had another name, and `read` says what belongs there. So it is with the name of a secret of the area (TOL-1)
    const after = isNoSecret(path) || nameIn(before) !== null ? hideSecrets(before) : hidden
    if (problems.length >= 20 || before === after) return
    if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) return void problems.push({ path, message: 'looks like a key or a password' })
    for (const [name, inner] of Object.entries(before)) look([...path, Array.isArray(before) ? Number(name) : name], inner, (after as { [name: string]: Json })[name] ?? null)
  }
  look([], value, hideSecrets(value))
  return problems
}
