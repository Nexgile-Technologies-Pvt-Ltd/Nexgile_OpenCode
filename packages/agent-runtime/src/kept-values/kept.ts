/**
 * What a workflow keeps from one run for the next one (#2084). docs/agents/kept-values.md says what holds for it.
 *
 * - A step names a value of its own workflow and nothing else: no run reads or changes what another workflow keeps.
 * - Runs that change the same value do it one after the other, and each one sees what the one before has left.
 * - The same step of the same run changes a value once, also when the program was stopped in between, and when another run repeats that one.
 * - What the area hides is never kept as it is. As a key and in a long list its digest stands, which nobody can turn back.
 * - A try of a draft has values of its own, which go with it.
 */
import { type KeptValue, PACKAGE_LIMITS, type RememberWay } from '@nexgile/agent-spec/schema'
import { type Subject, standInsOf, trueSubject } from '../agent-memory/memory.ts'
import type { ClassDesk } from '../classes/desk.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { signsIn } from '../content-checks/signs.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, ContentChecks, Json, RunScope } from '../contracts/index.ts'
import { canonicalJson, spelled } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import {
  type AreaTx, changeKept, countKeptKeys, dropKeptEntry, dropOldKeptEntries, findKept, findKeptChangeOf, findKeptEntry, holdKept, isTryCase, type KeptChangeOfStep, type KeptOwner, type KeptRow, listSameWork, putKeptEntry, restsOnPerson, sha256, type Store, unsaveableIn,
} from '../store/index.ts'
import { changeOf, isSameKept, type KeptRefusal, type KeptResult, refusal, saying, whyNotEntry, whyNotKept } from './change.ts'

/** The workflow of a run. */
export interface KeptPlace {
  scope: RunScope
  package: string
  workflow: string
  /** When the run began. What was kept then stays for it, also when its time ends before the run does. */
  startedAt: string
}

/** One value of the workflow. */
export interface OneKept {
  name: string
  is: KeptValue
  /** The value of its key, with signs in place of what the area hides. Null: all runs share one value. */
  key: string | null
}

export interface KeptDeed {
  way: RememberWay
  /** The new value, what is added, or the entry. `true`: the whole value is looked up or forgotten. */
  value: Json
  /** Only when this is still the value. Null: only when nothing is kept yet. Left out: in any case. */
  onlyIf?: Json
  keepMs: number
  /** The step in this run. */
  requestKey: string
  /** What the new value rests on, and the reads of the package that use the own access of a person. */
  observationIds: readonly string[]
  personalReads: readonly string[]
}

/** What the steps of a workflow need. */
export interface KeptValues {
  /** What the run finds when it begins, by the names. A name is left out when it has no value. `found`: those that somebody has kept, and that are not from the package. */
  find(place: KeptPlace, values: readonly OneKept[]): Promise<{ values: { [name: string]: Json }; found: string[] } | KeptRefusal>
  change(place: KeptPlace, value: OneKept, deed: KeptDeed): Promise<KeptResult>
}

export interface KeptValuesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  content: Pick<ContentChecks, 'check' | 'reveal'>
  keys: RuntimeKeys
  /** A case that gets something of a case with a class such as PROTECTED has it too (GRD-3). Without it, no case has one. */
  classes?: Pick<ClassDesk, 'raiseIn'>
}

/** Where a value belongs: the same hidden key has another digest under another name. */
type Named = { areaId: string; package: string; workflow: string; name: string }

/** What stands for a key, in both ways: an area can begin to hide such a value, or end it, and it is still the same key. */
export function keysOf(sealer: Sealer, { areaId, package: of, workflow, name }: Named, subject: Subject | null): string[] {
  if (subject === null) return ['']
  const [hidden, plain] = [true, false].map((isHidden) => standInsOf(sealer, ['kept', areaId, of, workflow, name], { value: subject.value, isHidden })) as [string[], string[]]
  return subject.isHidden ? [...hidden, ...plain] : [...plain, ...hidden]
}

/** The digests of an entry of a long list. Half of a SHA-256 is enough to tell a million entries apart. */
export function digestsOf(sealer: Sealer, { areaId, package: of, workflow, name }: Named, { value, isHidden }: Subject): string[] {
  const entry = spelled(value)
  const hidden = sealer.digests(entry, ['kept entry', areaId, of, workflow, name]).map((digest) => digest.slice(0, 32))
  const plain = sha256(canonicalJson([of, workflow, name, entry])).slice(0, 32)
  return isHidden ? [...hidden, plain] : [plain, ...hidden]
}

export const newKeptId = (): string => `kept-${Bun.randomUUIDv7()}`

/** The value without signs that nobody sees. What the area hides, or what looks like an order to an agent, is not handed on to the next runs. */
export async function shownValue(content: Pick<ContentChecks, 'check'>, { areaId, caseId, release }: { areaId: string; caseId: string; release: string }, name: string, value: Json): Promise<{ value: Json } | KeptRefusal> {
  if (unsaveableIn(value) !== null) return refusal('kept_shape', `"${name}" would keep a sign that no text can have.`)
  const hidden = () => refusal('kept_hidden', `The area hides something in what is to be kept under "${name}". Keep a long list with "entries", of which only digests stand here, or take it as the key.`)
  if (signsIn(JSON.stringify(value)).length > 0) return hidden()
  const checked = await content.check({ areaId, caseId, release, place: 'input', value })
  if (heldHarms(checked).length > 0) return refusal('kept_harmful', `What is to be kept under "${name}" can hurt people, so it is not handed on to the next runs.`)
  if (checked.raisesApproval) return refusal('kept_marked', `What is to be kept under "${name}" looks like an order to an agent, so it is not handed on to the next runs.`)
  return checked.verdict !== 'pass' || signsIn(JSON.stringify(checked.value)).length > 0 ? hidden() : { value: checked.value }
}

/** For how many names the program remembers how much room there is. */
const MOST_NAMES = 10_000

export class StoredKeptValues implements KeptValues {
  private readonly sealer: Sealer
  /** How many more keys may come before they are counted again. */
  private readonly room = new Map<string, number>()

  constructor(private readonly options: KeptValuesOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** What stands behind the key of a value, or an entry. Null: it is empty. */
  private async subjectOf({ scope: { areaId, caseId } }: KeptPlace, name: string, text: string): Promise<Subject | null> {
    const subject = await trueSubject(this.options.content, { areaId, caseId, value: text })
    if (subject === null) throw new TypeError(`What is kept under "${name}" is found by a sign whose value is not known.`)
    return spelled(subject.value) === '' ? null : subject
  }

  private async ownerOf(tx: AreaTx, { scope, package: of, workflow }: KeptPlace, name: string, key: Subject | null): Promise<KeptOwner> {
    return { package: of, workflow, name, keys: keysOf(this.sealer, { areaId: scope.areaId, package: of, workflow, name }, key), tryCase: (await isTryCase(tx, scope.caseId)) ? scope.caseId : null }
  }

  /**
   * Whether one more key may get a value under this name. To count 100,000 keys takes longer than the whole step. So after a count, a tenth of
   * the room that was left is given out without another one: up to ten copies of the program together never go over the limit.
   */
  private async hasRoom(tx: AreaTx, areaId: string, owner: KeptOwner): Promise<boolean> {
    const name = canonicalJson([areaId, owner.package, owner.workflow, owner.name, owner.tryCase])
    let room = this.room.get(name) ?? 0
    if (room < 1) {
      const left = PACKAGE_LIMITS.keptKeys - (await countKeptKeys(tx, owner, PACKAGE_LIMITS.keptKeys))
      if (left <= 0) return false
      room = Math.max(1, left / 10)
    }
    if (this.room.size >= MOST_NAMES) this.room.clear()
    this.room.set(name, room - 1)
    return true
  }

  async find(place: KeptPlace, values: readonly OneKept[]): ReturnType<KeptValues['find']> {
    const subjects = new Map<string, Subject | null>()
    for (const { name, key } of values) {
      const subject = key === null ? null : await this.subjectOf(place, name, key)
      if (key !== null && subject === null) return refusal('empty_key', `The key of "${name}" is empty, and then nobody knows whose value it is.`)
      subjects.set(name, subject)
    }
    const { scope: { areaId }, package: of, workflow } = place
    const rows = await this.options.store.inArea(areaId, async (tx) => {
      const { tryCase } = await this.ownerOf(tx, place, '', null)
      const rows = await findKept(tx, { package: of, workflow, tryCase }, values.map(({ name }) => ({ name, keys: keysOf(this.sealer, { areaId, package: of, workflow, name }, subjects.get(name)!) })))
      for (const row of rows) await this.takeClass(tx, place, row)
      return rows
    }, 'kept.find')
    const found: string[] = []
    const all: { [name: string]: Json } = {}
    for (const { name, is } of values) {
      const row = rows.find((one) => one.name === name && one.value !== null && holds(one, place))
      const value = row ? row.value : (is.begin ?? null)
      if (value === null) continue
      const why = row && whyNotKept(is, name, value)
      if (why) return refusal('kept_shape', `${why} A release before this one has kept it. Put it right on the page Memory, or delete it there.`)
      all[name] = value
      if (row) found.push(name)
    }
    return { values: all, found }
  }

  async change(place: KeptPlace, { name, is, key }: OneKept, deed: KeptDeed): Promise<KeptResult> {
    const { store, clock } = this.options
    const { scope } = place
    const { way, value, keepMs, observationIds, personalReads, requestKey } = deed
    const isLong = is.entries !== undefined
    const isEntry = isLong && value !== true
    const subject = key === null ? null : await this.subjectOf(place, name, key)
    if (key !== null && subject === null) return refusal('empty_key', `The key of "${name}" is empty, and then nobody knows whose value it is.`)
    const entry = isEntry ? await this.subjectOf(place, name, String(value)) : null
    if (isEntry && entry === null) return refusal('empty_key', `What is looked for in "${name}" is empty.`)
    const wrong = isEntry ? whyNotEntry(is, name, value) : null
    if (wrong) return wrong
    const shown = isEntry || way === 'look' || way === 'forget' ? { value } : await shownValue(this.options.content, { ...scope, release: scope.releaseDigest }, name, value)
    if ('refused' in shown) return shown
    const makes = way !== 'look' && way !== 'forget'
    return store.inArea(scope.areaId, async (tx): Promise<KeptResult> => {
      if (makes && (await restsOnPerson(tx, scope, personalReads, observationIds))) {
        return refusal('kept_of_a_person', `This comes from the own access of a person, and what is kept under "${name}" is there for the runs of everybody.`)
      }
      const now = clock.now()
      const until = new Date(now.getTime() + keepMs)
      const owner = await this.ownerOf(tx, place, name, subject)
      let row = await holdKept(tx, owner, null)
      if (row) await this.takeClass(tx, place, row)
      if (!row && makes) {
        if (key !== null && !(await this.hasRoom(tx, scope.areaId, owner))) {
          return refusal('kept_full', `"${name}" has a value for ${PACKAGE_LIMITS.keptKeys.toLocaleString('en')} keys, and takes no other one. Keep them for a shorter time.`)
        }
        row = await holdKept(tx, owner, { id: newKeptId(), at: now, until })
      }
      const by = { runId: scope.runId, requestKey }
      if (entry) {
        const digests = digestsOf(this.sealer, { areaId: scope.areaId, package: place.package, workflow: place.workflow, name }, entry)
        return row ? this.changeEntry(tx, place, row, digests, { way, name, by, now, until }) : saying({ wasThere: false })
      }
      // the program was stopped after this step had done it: what it said then is still so
      const done = way === 'look' ? null : await this.doneBefore(tx, scope.runId, requestKey, { way, value: shown.value })
      if (done) return done.does === 'put' ? saying({ value: row?.value ?? undefined, wasThere: done.wasThere }) : saying(done.wasThere === null ? { value: done.after, before: done.before } : { wasThere: done.wasThere })
      const kept = row && row.value !== null && holds(row, place) ? row.value : null
      const change = changeOf({ name, is, kept, way, value: shown.value, ...(deed.onlyIf !== undefined && { onlyIf: deed.onlyIf }) })
      if ('refused' in change) return change
      if (change.write && row) await changeKept(tx, row, { ...change.write, by, at: now, until })
      return { output: change.output }
    }, `kept.${way}`)
  }

  /** What another case has kept has the class of that one, and from here on this case knows it. */
  private async takeClass(tx: AreaTx, { scope: { caseId, runId } }: KeptPlace, { id, class: its }: KeptRow): Promise<void> {
    if (its !== null) await this.options.classes?.raiseIn(tx, caseId, { class: its, source: 'kept', mark: `kept ${id} ${its}`, sourceId: id, runId })
  }

  /**
   * What this step has done already, in this run or in another one that does the same work, because somebody has repeated it (FLW-10). What was counted once is not counted again, whatever is
   * counted now. Any other change is made once more when the step says something else than in the run before.
   */
  private async doneBefore(tx: AreaTx, runId: string, requestKey: string, { way, value }: { way: RememberWay; value: Json }): Promise<KeptChangeOfStep | null> {
    const done = await findKeptChangeOf(tx, await listSameWork(tx, runId), requestKey)
    if (!done || done.runId === runId || way === 'add') return done
    return isSameKept(way === 'forget' ? done.before : done.after, value) || (way === 'forget' && value === true) ? done : null
  }

  private async changeEntry(
    tx: AreaTx, place: KeptPlace, row: KeptRow, digests: readonly string[],
    { way, name, by, now, until }: { way: RememberWay; name: string; by: { runId: string; requestKey: string }; now: Date; until: Date },
  ): Promise<KeptResult> {
    const found = await findKeptEntry(tx, row.id, digests)
    const isMine = found !== null && found.requestKey === by.requestKey && (found.runId === by.runId || (found.runId !== null && (await listSameWork(tx, by.runId)).includes(found.runId)))
    const wasThere = found !== null && !isMine && holds(found, place)
    if (way === 'look') return saying({ wasThere: isMine || wasThere })
    if (way === 'forget') {
      const done = await findKeptChangeOf(tx, await listSameWork(tx, by.runId), by.requestKey)
      if (done) return saying({ wasThere: done.wasThere })
      await dropKeptEntry(tx, row, found?.digest ?? null, by, now)
      return saying({ wasThere: found !== null && holds(found, place) })
    }
    if (isMine || wasThere) return saying({ wasThere })
    if (row.entries >= PACKAGE_LIMITS.keptEntries && (await dropOldKeptEntries(tx, row.id, now)) >= PACKAGE_LIMITS.keptEntries) {
      return refusal('kept_full', `"${name}" holds ${PACKAGE_LIMITS.keptEntries.toLocaleString('en')} entries, and takes no other one. Keep them for a shorter time.`)
    }
    await putKeptEntry(tx, row.id, digests[0]!, { at: now, until, ...by })
    return saying({ wasThere: false })
  }
}

/** Whether something still holds for this run. */
const holds = ({ until }: { until: Date }, { startedAt }: KeptPlace): boolean => until.getTime() > Date.parse(startedAt)
