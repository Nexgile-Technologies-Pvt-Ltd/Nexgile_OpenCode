/**
 * For each line of a table a run begins (#2215; docs/agents/start-lists.md). A person gives a table, sees before anything begins which lines do not fit, and lets the list go. A program
 * begins its lines one after the other in the background, each of them as if this person had pressed the button for it: with their roles of that moment, through `Starts`, so that every
 * budget, limit, check and approval is the same as for one start.
 *
 * - Once: a line and its run are written in one transaction (`alsoWrite`), so a line has one run, wherever a program stops in between, and a list that somebody stops begins nothing after it.
 * - Not too many: so many runs of a list work at the same time. Whoever stops it has the rest still before them.
 * - Something is wrong: when the last ones were all refused or have all failed, the list waits for a person, and does not do the same three hundred times.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { startOf } from '@nexgile/agent-spec/cut'
import type { Writing } from '@nexgile/agent-spec/make-tests'
import type { Clock, JsonObject } from '../contracts/index.ts'
import type { StartLine } from '../documents/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import type { SealedSecret } from '../secrets/stored.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import {
  addNotices, addStartList, type AreaTx, asRuntime, type ColumnOfField, deleteOldStartLists, endStartLine, endStartList, getPersonInArea, getRecordTime, getStartList, holdStartList, letStartListGoOn, listOldStartLists, lookAtStartList, putStartListBack, type StartListRow,
  type StartListWhy, type Store, takeStartList, type TakenStartList, usualCostOf,
} from '../store/index.ts'
import type { LookedAt, StartRefusal, StartRefused, Starts } from '../triggers/index.ts'
import { checkFields, type FieldsProblem, fieldsOfTable, inputsOf, type LineProblem, proposeFields, type TableField, type TakenFields, writingOf } from './lines.ts'
import { newListKey, openLine, openListKey, sealLine } from './sealed.ts'

const SECOND = 1_000
const DAY = 24 * 60 * 60 * SECOND
/** So many runs of one list work at the same time. Those that wait for a person do not count. */
export const AT_ONCE = 20
/** So many lines begin in one turn, one after the other. */
const IN_ONE_TURN = 5
/** So many that go wrong one after the other are enough to know that the next ones will too. */
export const IN_A_ROW = 10
const LEASE_MS = 60 * SECOND
/** For so long a list waits for somebody. Then it is over, and what stands in its lines is deleted. */
export const KEPT_MS = 30 * DAY
/** After a refusal that is over by itself in a moment. */
const LATER_MS = 15 * SECOND
/** What a run costs is said out of the runs of so many days, when there were enough of them. */
const COST = { days: 90, least: 5, most: 200 } as const

/** What is wrong with this one line. After any other refusal every line would be refused too, so the list waits. */
const OF_ONE_LINE: readonly StartRefusal[] = ['input_wrong', 'no_case_key', 'case_key_hidden', 'content_refused', 'case_taken', 'other_choice', 'other_input']
/** Over in a moment, and nobody has to do anything. */
const IN_A_MOMENT: readonly StartRefusal[] = ['busy', 'files_wait', 'runtime_full']

export interface StartListDeskOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'start' | 'lookAt'>
  /** The number of this program, so that another one does not take what it works on. */
  program: string
  /** The roles that may use every start. Others use those that are open to a role of theirs. */
  mayStart: readonly string[]
  /** Whoever has one of these sees every run of the area. */
  seesAll: readonly string[]
  onError(error: unknown, at: { areaId: string; list: string; line?: number }): void
  /** So many work at the same time. For tests. */
  atOnce?: number
  leaseMs?: number
}

export interface GivenTable {
  columns: readonly string[]
  lines: readonly StartLine[]
}
export interface TableAsked extends GivenTable {
  /** `refunds.refund.by-hand` */
  start: string
  /** Null: whatever the headings say. */
  taken: TakenFields | null
  /** Null: as far as the table shows it. */
  writing: Writing | null
  /** The roles of somebody who may only use the starts that are open to one of them. */
  openTo?: readonly string[]
}
export interface WrongLine {
  line: number
  problems: LineProblem[]
}
export interface TableChecked {
  fields: TableField[]
  taken: TakenFields
  writing: Writing & { isSure: { decimal: boolean; days: boolean } }
  /** What does not go together in the form, the table and what somebody has chosen. With one of them no line can be read. */
  problems: FieldsProblem[]
  /** So many can begin. */
  fits: number
  wrong: WrongLine[]
  /** The lines of each case that is there more than once. It begins once. */
  twice: number[][]
  /** The lines whose case has its run already. Nothing begins for them. */
  there: number[]
  /** The input of the first lines that fit, as their runs would get it. */
  first: Array<{ line: number; input: JsonObject }>
}

export interface NewStartListAsked {
  id: string
  name: string
  by: string
  /** So many begin first. Null: all of them. */
  first: number | null
  /** The lines that do not fit are left out. Without it, a table with such lines begins nothing. */
  leavesOut: boolean
  inTheirName: boolean
  class?: InformationClass | undefined
  connections?: Record<string, string> | undefined
  package: string
  workflow: string
}
export type BegunList = { kind: 'begun' | 'was_there'; list: StartListRow } | { kind: 'taken' } | { kind: 'fields'; problems: FieldsProblem[] } | { kind: 'wrong_lines'; wrong: WrongLine[] } | { kind: 'nothing' } | StartRefused

/** A line with what its run would get. */
interface MadeLine {
  line: number
  /** Null: it does not fit, and `fields` say why. */
  input: JsonObject | null
  fields: LineProblem[]
}

/** The line has begun somewhere else, or somebody has stopped the list. */
class NotWaiting extends Error {
  override readonly name = 'NotWaiting'
}

export class StartListDesk {
  private readonly wakes = new Map<string, Set<() => void>>()

  constructor(private readonly options: StartListDeskOptions) {}

  // --- Before it begins ---------------------------------------------------------------------------------------------------------------------

  /** What a run for each of these lines would come to. Nothing is written down. */
  async check(areaId: string, asked: TableAsked): Promise<TableChecked | StartRefused> {
    const done = await this.read(areaId, asked)
    if ('reason' in done) return done
    const { made, looked, ...checked } = done
    return checked
  }

  private async read(areaId: string, { start, columns, lines, taken: given, writing: said, openTo }: TableAsked): Promise<(TableChecked & { made: MadeLine[]; looked: LookedAt[] }) | StartRefused> {
    let of: Pick<TableChecked, 'fields' | 'taken' | 'writing' | 'problems'> | undefined
    let inputs: ReturnType<typeof inputsOf> = []
    const found = await this.options.starts.lookAt(areaId, start, ({ input, timeZone }) => {
      const fields = fieldsOfTable(input)
      const taken = given ?? proposeFields(fields, columns)
      const problems = checkFields(fields, columns, taken)
      const guessed = problems.length > 0 ? writingOf(columns, [], fields, {}) : writingOf(columns, lines, fields, taken)
      const writing = said ? { ...said, isSure: { decimal: true, days: true } } : guessed
      of = { fields, taken, writing, problems }
      // a field that nobody has filled yet is said once, and not three hundred times
      if (problems.some(({ why }) => why !== 'missing')) return []
      inputs = inputsOf(input, { columns, lines, taken, writing, timeZone })
      return inputs.map((one) => one.input)
    }, openTo)
    if ('kind' in found) return found
    const open = new Set(of!.problems.map(({ field }) => field))
    const wrong: WrongLine[] = []
    const made: MadeLine[] = []
    const byKey = new Map<string, number[]>()
    const there: number[] = []
    for (const [at, { line, input, problems: unread }] of inputs.entries()) {
      const { problems, key, isThere } = found.looked[at]!
      // a cell that cannot be read is said as that, and not as a field that is missing
      const known = new Set(unread.map(({ field }) => field))
      const all = [...unread, ...problems.filter(({ field }) => !known.has(field) && !open.has(field))]
      made.push({ line, input: all.length > 0 || open.size > 0 ? null : input, fields: all })
      if (all.length > 0) wrong.push({ line, problems: all })
      else if (key !== null) {
        byKey.set(key, [...(byKey.get(key) ?? []), line])
        if (isThere) there.push(line)
      }
    }
    const first = made.flatMap(({ line, input }) => (input === null ? [] : [{ line, input }])).slice(0, 3)
    return { ...of!, fits: made.filter(({ input }) => input !== null).length, wrong, twice: [...byKey.values()].filter((all) => all.length > 1), there, first, made, looked: found.looked }
  }

  /** What a run of this workflow has cost lately. Null: there were too few of them. */
  cost(areaId: string, of: { package: string; workflow: string }): ReturnType<typeof usualCostOf> {
    const { store, clock } = this.options
    return store.inArea(areaId, (tx) => usualCostOf(tx, { ...of, since: new Date(clock.now().getTime() - COST.days * DAY), least: COST.least, most: COST.most }), 'start_lists.cost')
  }

  /** Reads the table once more, with the workflow of now, and writes the list down. A program begins its lines. */
  async begin(areaId: string, table: TableAsked, { id, name, by, first, leavesOut, inTheirName, class: stated, connections, package: of, workflow }: NewStartListAsked): Promise<BegunList> {
    const { store, clock } = this.options
    const same = (list: StartListRow): BegunList => (list.madeBy === by ? { kind: 'was_there', list } : { kind: 'taken' })
    const there = await store.inArea(areaId, (tx) => getStartList(tx, id), 'start_lists.get')
    if (there) return same(there)
    const read = await this.read(areaId, table)
    if ('reason' in read) return read
    if (read.problems.length > 0) return { kind: 'fields', problems: read.problems }
    if (read.wrong.length > 0 && !leavesOut) return { kind: 'wrong_lines', wrong: read.wrong }
    if (read.fits === 0) return { kind: 'nothing' }
    const columns: ColumnOfField[] = Object.entries(read.taken).flatMap(([field, from]) => ('column' in from ? [{ field, column: from.column }] : []))
    // what stands in the table is as personal as what a run gets, and it waits here until its run is there
    const { key: listKey, sealed: key } = newListKey(this.options.keys, areaId, id)
    const lines = read.made.map(({ input, ...rest }) => ({ ...rest, input: input && sealLine(listKey, areaId, id, rest.line, input) }))
    const isNew = await store.inArea(areaId, async (tx) => {
      const isNew = await addStartList(tx, {
        id, name, start: table.start, package: of, workflow, madeBy: by, madeAt: clock.now(), inTheirName, class: stated ?? null, connections: connections && Object.keys(connections).length > 0 ? connections : null, columns,
        // one that is as long as the table looks at nothing first
        first: first !== null && first < read.fits ? first : null, lines, key,
      })
      if (isNew) await addAreaEvent(tx, clock, { type: 'start_list.begun', v: 1, actor: { kind: 'person', id: by }, details: { list: id, name, start: table.start, lines: lines.length, refused: read.wrong.length, ...(first !== null && { first }) } })
      return isNew
    }, 'start_lists.begin')
    const list = (await store.inArea(areaId, (tx) => getStartList(tx, id), 'start_lists.get'))!
    if (!isNew) return same(list)
    this.wake(areaId)
    return { kind: 'begun', list }
  }

  // --- What somebody does with it -----------------------------------------------------------------------------------------------------------

  /** `was_so`: it stood like that already. */
  async hold(areaId: string, id: string, by: string): Promise<'done' | 'was_so' | 'over'> {
    return this.change(areaId, id, 'held', (tx, at) => holdStartList(tx, id, { why: 'person', by, at }), { type: 'start_list.held', by, details: { why: 'person' } })
  }
  async goOn(areaId: string, id: string, by: string): Promise<'done' | 'was_so' | 'over'> {
    const done = await this.change(areaId, id, 'going', (tx, at) => letStartListGoOn(tx, id, { by, at }), { type: 'start_list.went_on', by, details: {} })
    if (done === 'done') this.wake(areaId)
    return done
  }
  /** Its lines that have not begun never will. The runs that are there go on. */
  stop(areaId: string, id: string, by: string): Promise<'done' | 'was_so' | 'over'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const left = await endStartList(tx, id, { why: 'stopped', by, at: clock.now() })
      if (left === null) return (await getStartList(tx, id))?.why === 'stopped' ? 'was_so' : 'over'
      await addAreaEvent(tx, clock, { type: 'start_list.stopped', v: 1, actor: { kind: 'person', id: by }, details: { list: id, left } })
      return 'done'
    }, 'start_lists.stop')
  }
  private change(areaId: string, id: string, state: StartListRow['state'], change: (tx: AreaTx, at: Date) => Promise<boolean>, { type, by, details }: { type: string; by: string; details: JsonObject }): Promise<'done' | 'was_so' | 'over'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      if (!(await change(tx, clock.now()))) return (await getStartList(tx, id))?.state === state ? 'was_so' : 'over'
      await addAreaEvent(tx, clock, { type, v: 1, actor: { kind: 'person', id: by }, details: { list: id, ...details } })
      return 'done'
    }, 'start_lists.change')
  }

  // --- The work on them ---------------------------------------------------------------------------------------------------------------------

  private wake(areaId: string): void {
    for (const wake of this.wakes.get(areaId) ?? []) wake()
  }
  /** Until somebody begins a list or lets one go on, or for so long. */
  waitFor(areaId: string, ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wakes = this.wakes.get(areaId) ?? new Set()
      this.wakes.set(areaId, wakes)
      const end = (): void => {
        clearTimeout(timer)
        wakes.delete(end)
        signal.removeEventListener('abort', end)
        resolve()
      }
      const timer = setTimeout(end, ms)
      wakes.add(end)
      signal.addEventListener('abort', end)
    })
  }

  /** One turn of one list of the area. `nothing`: none can go on now. */
  async work(areaId: string, signal: AbortSignal): Promise<'worked' | 'nothing'> {
    const { store, clock, program, leaseMs = LEASE_MS, onError } = this.options
    signal.throwIfAborted()
    const at = clock.now()
    const list = await store.inArea(areaId, (tx) => takeStartList(tx, { program, at, until: new Date(at.getTime() + leaseMs) }), 'start_lists.take')
    if (!list) return 'nothing'
    let waitMs = LATER_MS
    try {
      // as the Runtime: a run can have a class that its person may not see, and it counts all the same
      waitMs = await asRuntime(() => this.turn(areaId, list, signal))
    } catch (error) {
      if (!signal.aborted) onError(error, { areaId, list: list.id })
    }
    await store.inArea(areaId, (tx) => putStartListBack(tx, list.id, { program, nextAt: new Date(clock.now().getTime() + waitMs) }), 'start_lists.back')
    signal.throwIfAborted()
    return waitMs === 0 ? 'worked' : 'nothing'
  }

  /** Begins some lines of a list. Answers after how long its turn comes again. */
  private async turn(areaId: string, list: TakenStartList, signal: AbortSignal): Promise<number> {
    const { store, clock, atOnce = AT_ONCE, mayStart, seesAll } = this.options
    const { working, next, isRestored, isRefusedAgain, isFailedAgain } = await store.inArea(areaId, (tx) => lookAtStartList(tx, list.id, { most: IN_ONE_TURN, inARow: IN_A_ROW, since: list.wentOnAt ?? list.madeAt }), 'start_lists.look')
    if (next.length === 0) {
      if (working > 0) return 2 * SECOND
      await this.end(areaId, list, null)
      return 0
    }
    // what has begun since the copy is not in it, so a line could begin a second time
    if (isRestored) return this.holdIt(areaId, list, 'restored')
    // the last ones can have gone wrong because of them, and not because of the workflow: a person looks
    if (isFailedAgain || isRefusedAgain) return this.holdIt(areaId, list, isFailedAgain ? 'many_failed' : 'many_refused')
    const isLookedAt = list.first === null || list.wentOnAt !== null
    if (!isLookedAt && list.tried >= list.first!) return working > 0 ? SECOND : this.holdIt(areaId, list, 'first')
    const some = next.slice(0, Math.min(atOnce - working, isLookedAt ? IN_ONE_TURN : list.first! - list.tried))
    if (some.length === 0) return SECOND
    const person = await store.inArea(areaId, (tx) => getPersonInArea(tx, list.madeBy, clock.now()), 'start_lists.person')
    const roles = person?.active ? person.roles : []
    if (roles.length === 0) return this.holdIt(areaId, list, 'no_right')
    const who = { ...(!mayStart.some((role) => roles.includes(role)) && { openTo: roles }), seesOnlyOwn: !seesAll.some((role) => roles.includes(role)) }
    const listKey = this.keyOf(areaId, list.id, list.key)
    if (listKey === null) return this.holdIt(areaId, list, 'unreadable')
    for (const { line, input } of some) {
      signal.throwIfAborted()
      const refusal = await this.beginLine(areaId, list, { line, input: openLine(listKey, areaId, list.id, line, input) }, who)
      if (refusal === 'later') return LATER_MS
      if (refusal !== null) return this.holdIt(areaId, list, refusal === 'not_open' ? 'no_right' : 'refused', refusal)
    }
    return 0
  }

  /** Null: nobody has the key of the Runtime any more that it needs. One that only this program does not have is an error, for another one can have it. */
  private keyOf(areaId: string, list: string, key: SealedSecret): Uint8Array | null {
    try {
      return openListKey(this.options.keys, areaId, list, key)
    } catch (error) {
      if (error instanceof SecretUnreadable && error.code === 'not_usable') return null
      throw error
    }
  }

  /** Null: this line is done with. `later`: the same line again in a moment. Another word: no line of the list can begin. */
  private async beginLine(areaId: string, list: TakenStartList, { line, input }: { line: number; input: JsonObject }, who: { openTo?: readonly string[]; seesOnlyOwn: boolean }): Promise<StartRefusal | 'later' | null> {
    const { store, clock, starts } = this.options
    const { package: of, workflow, start, madeBy, inTheirName, class: stated, connections } = list
    const note = (done: Parameters<typeof endStartLine>[3]) => store.inArea(areaId, (tx) => endStartLine(tx, list.id, line, done), 'start_lists.line')
    const result = await starts.start({
      areaId, workflow, package: of, trigger: start.split('.').at(-1)!, input, by: { kind: 'person', id: madeBy }, inTheirName: inTheirName || who.openTo !== undefined, ...who, ...(connections && { connections }), ...(stated && { class: stated }),
      alsoWrite: async (tx, runId) => {
        if (!(await endStartLine(tx, list.id, line, { state: 'begun', runId, at: clock.now() }))) throw new NotWaiting()
      },
    }).catch((error: unknown) => {
      if (error instanceof NotWaiting) return null
      throw error
    })
    if (result === null) return null
    if (result.kind === 'started') {
      if (!result.isNew) await note({ state: 'there', runId: result.runId, at: clock.now() })
      return null
    }
    const { reason, fields, message } = result
    if (IN_A_MOMENT.includes(reason)) return 'later'
    if (!OF_ONE_LINE.includes(reason)) return reason
    await note({
      state: 'refused', reason, at: clock.now(), ...(fields && { fields: fields.map(({ field, code }) => ({ field, code })) }),
      // what a check of the area says is in the words of the area. Everything else says the word of the reason
      ...(reason === 'content_refused' && { says: startOf(message, 1_000) }),
    })
    return null
  }

  private async holdIt(areaId: string, { id, madeBy }: TakenStartList, why: StartListWhy, refusal?: StartRefusal): Promise<number> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      if (!(await holdStartList(tx, id, { why, ...(why === 'refused' && refusal && { refusal }), by: null, at }))) return
      await addAreaEvent(tx, clock, { type: 'start_list.held', v: 1, actor: { kind: 'system' }, details: { list: id, why, ...(refusal && { refusal }) } })
      await addNotices(tx, { about: 'start_list', id: `${id}:${at.getTime()}` }, 'asked', [madeBy], at)
    }, 'start_lists.hold')
    return 0
  }

  private async end(areaId: string, { id, madeBy }: Pick<TakenStartList, 'id' | 'madeBy'>, why: 'too_long' | null): Promise<void> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      const left = await endStartList(tx, id, { why, by: null, at })
      if (left === null) return
      const { counts } = (await getStartList(tx, id))!
      await addAreaEvent(tx, clock, { type: 'start_list.ended', v: 1, actor: { kind: 'system' }, details: { list: id, ...(why && { why }), left, ...counts } })
      await addNotices(tx, { about: 'start_list', id }, 'over', [madeBy], at)
    }, 'start_lists.end')
  }

  /**
   * What has an end, also in an area whose part is off or that the settings do not name any more. Nobody has said anything about a list for a month: it is over, and what stood in its lines is
   * deleted. A month after that the words of a check of the area go too, because they may name somebody, and with the records of the area whole lists.
   */
  async clean(areaId: string): Promise<void> {
    const { store, clock } = this.options
    const now = clock.now()
    const before = new Date(now.getTime() - KEPT_MS)
    const old = await store.inArea(areaId, async (tx) => Promise.all((await listOldStartLists(tx, before)).map(async (id) => (await getStartList(tx, id))!)), 'start_lists.old')
    for (const one of old) await this.end(areaId, one, 'too_long')
    await store.inArea(areaId, async (tx) => deleteOldStartLists(tx, { words: before, lists: (await getRecordTime(tx, now))?.before ?? null }), 'start_lists.clean')
  }
}
