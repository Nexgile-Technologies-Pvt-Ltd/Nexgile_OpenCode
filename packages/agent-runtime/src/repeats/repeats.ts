/**
 * Repeats a run from one of its steps (FLW-10): a run of its own, in the same case, with the results of the steps before. docs/agents/repeat.md
 * is the page.
 *
 * - It is the same work as before. An action whose key was used is not done a second time, whoever repeats it and however often: the ledger gives
 *   what was done then.
 * - It is a new run in everything else: it stands in the line of its start and in the budgets, it asks for each approval, and it stops where a
 *   person has stopped something. Whoever started one of the runs before cannot approve what it does, and neither can whoever repeats it.
 * - Of the runs that do the same work, one is open at a time.
 */
import { checkData, type DataProblem, type ObjectData, plainData, withFilesAs } from '@nexgile/agent-spec/schema'
import { inputOfStep } from '@nexgile/agent-spec/step-shapes'
import { type AskerOfBudget, type BudgetStopTold, isOwnOf, OverBudget, toldOf } from '../budgets/index.ts'
import { heldHarms, wordsForHarms } from '../content-checks/harm/held.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import type { Json, JsonObject, RunScope } from '../contracts/index.ts'
import { fileIdsIn, filePlaces } from '../files/index.ts'
import { type CheckedWorkflow, differsBefore, keyOfPlace, placeOfKey, takenOver } from '../interpreter/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { innerRunId } from '../runs/inner-runs.ts'
import {
  addRun, addRunWebhook, addStart, type AreaTx, FINAL_RUN_STATES, findActiveDigest, findReleaseByDigest, getRelease, getRun, giveCaseTo, holdRelease, holdRun, holdRunsBefore, isRunDeleted, type Kept, listRuns, listRunWebhooks, listSameWork, listTriggers, releaseForNewRun, type ReleaseRow,
  type LetterBefore, type RepeatOf, type RunRow, type RunState, RUNTIME_FULL, startOfRun, stepsThatLeft,
} from '../store/index.ts'
import { classByWorkflow } from '../triggers/checked-start.ts'
import { hasLimit } from '../triggers/rows.ts'
import { runStart } from '../triggers/starts.ts'
import type { StartsOptions } from '../triggers/types.ts'
import { beginningOf, eventOf, wayDown, workflowOf } from './before.ts'
import { type DoneAgain, type LevelBefore, lookAhead, readLevel, type TakenBefore } from './look.ts'

/** The words are part of the API, so they never change. */
export type RepeatRefusal =
  | 'no_such_run'
  /** The run has no such step, or did not come to its end. */
  | 'no_such_step'
  /** It is still at work. */
  | 'run_open'
  /** Another run does the same work, because somebody repeats it already. */
  | 'repeat_open'
  /** The try of a draft, a conversation, or a run of an outside agent. */
  | 'not_repeatable'
  /** Of a run that a step has started: that step was done again since, and has started another one. */
  | 'done_anew'
  /** The step was done because another one failed, and nobody knows any more which one that was. */
  | 'begins_unknown'
  | 'data_deleted'
  /** The terms of a system do not allow to keep what a step before this one has found, so it left the record after the run. */
  | 'results_left'
  /** Retired, not trusted any more, or it cannot be read any more. */
  | 'release_retired'
  | 'release_revoked'
  | 'release_unusable'
  /** The other release does something else before this step, so what the run before has found says nothing about it. */
  | 'steps_differ'
  /** The input of the run before does not fit the other release. */
  | 'input_differs'
  /** The run works in the name of a person, who has asked for exactly this. */
  | 'in_their_name'
  /** Another release is active than when somebody looked. */
  | 'release_changed'
  /** The step takes no values that a person could change. */
  | 'no_values'
  | 'input_wrong'
  | 'content_refused'
  | 'other_input'
  | 'budget_over'
  | 'runtime_full'

export interface RepeatRefused {
  kind: 'refused'
  reason: RepeatRefusal
  message: string
  /** The run that is at work, or that came after. */
  runId?: string
  /** The step that is another one in the other release. */
  step?: string
  fields?: Array<{ field: string; message: string }>
  stop?: BudgetStopTold
}

export interface RepeatRelease {
  digest: string
  version: string
  /** The release of the run before. Else it is the one that new runs take. */
  isSame: boolean
  /** Null: the new run can begin with it. */
  whyNot: Pick<RepeatRefused, 'reason' | 'message' | 'step'> | null
}

/** What a person reads before they say that a run is repeated. */
export interface RepeatLook {
  kind: 'look'
  /** The run that is repeated as a whole, and its workflow. Another one than the one that was asked about, when a step of it has started that one. */
  run: Pick<RunRow, 'id' | 'package' | 'workflow' | 'caseKey' | 'subject'>
  /** From the step in that run down to the one with which the new run begins, by their keys. */
  from: string[]
  begins: { step: string; title: string; kind: string }
  /** It begins earlier than asked: the step was done only because this one failed. */
  isEarlier: boolean
  whyNot: RepeatRefused | null
  releases: RepeatRelease[]
  taken: TakenBefore[]
  /** How many of them there are. */
  takenCount: number
  again: DoneAgain[]
  /** What the step with which it begins got before. `whyNot`: nobody can change it. `form`: null when it takes none. */
  values: { form: ObjectData | null; input: JsonObject | null; whyNot: 'in_their_name' | 'no_values' | null }
}

export interface RepeatRequest {
  areaId: string
  runId: string
  /** The key of the step in this run. */
  step: string
  /** The digest of one of `RepeatLook.releases`. Left out: that of the run before. */
  release?: string
  reason: string
  /** What the step gets in place of what it got before. */
  input?: JsonObject
  /** The person who wants it. */
  by: string
  idempotencyKey?: string
}

export type RepeatResult =
  | { kind: 'started'; runId: string; isNew: boolean; waitsFor?: BudgetStopTold }
  | RepeatRefused

export interface RepeatsOptions extends Pick<StartsOptions, 'store' | 'releases' | 'content' | 'clock' | 'budgets' | 'onReady' | 'onWaits' | 'isTest' | 'room' | 'classes'> {
  record: Pick<StoredRunRecord, 'read' | 'appendIn'>
  /** A person repeats the run `from` as `to`: in the same transaction. */
  onRepeated?(tx: AreaTx, runs: { from: string; to: string; by: string }): Promise<void>
}

const isOver = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)
/** What is larger is not shown in a form, and stays as it was. */
const LARGEST_FORM = 256 * 1024

/** What a look has found, for the start that comes after it. */
interface Found {
  outer: RunRow
  release: ReleaseRow
  start: { triggerId: string; forPerson: string | null; happenedAt: Date | null; letterBefore: LetterBefore | null }
  levels: LevelBefore[]
  look: RepeatLook
  /** With which the first one was started. */
  accessKey: string | null
}

/** A try of a run that failed, by itself (`../series`): as whoever began the first one, on the same release and with the same input. */
export interface TryRequest {
  areaId: string
  /** The try before. */
  runId: string
  /** The key of the step with which it goes on. Null: it begins at the beginning. */
  step: string | null
  /** Which one it is: 2 for the first one after the first run. */
  number: number
  /** Who did not want to wait for it. Null: the clock. */
  by: { kind: 'person' | 'access_key'; id: string } | null
  /** Written with the new run, in the same transaction. False: another program was faster, and nothing is written. */
  alsoWrite(tx: AreaTx, runId: string): Promise<boolean>
}
/** `taken`: another program has begun it, or somebody has stopped it. */
export type TryResult = Extract<RepeatResult, { kind: 'started' }> | RepeatRefused | { kind: 'taken' }

/** A case that waits at a stop, or whose time was over there, goes on with another release, or with its whole time again (`../stops/moves.ts`). As whoever began it. */
export interface TakeOverRequest {
  areaId: string
  /** The outermost run, or one that a step of it has started. */
  runId: string
  /** Where it waits in this run: the key of a step. Null: it has not come to one, and begins at the beginning. */
  step: string | null
  /** `today`: the release that new runs take. When that is the one that it has, `same`. */
  release: 'today' | 'same'
  /** The person who wants it, and why. */
  by: string
  reason: string
  /** Ends the run that waits, when all else is clear. */
  end(outer: { runId: string }): Promise<unknown>
  /** Written with the new run, in the same transaction. False: another program was faster, and nothing is written. */
  alsoWrite(tx: AreaTx, runs: { from: string; to: string }): Promise<boolean>
}

/** What is not the same for a person who repeats a run and for a try that comes by itself. */
interface Beginner {
  runId: string
  /** What the new run begins with. Null: at the beginning. */
  from: string[] | null
  startedBy: RunRow['startedBy']
  /** Whose budgets it counts for, beside those of the area. */
  personId: string | null
  accessKey: string | null
  /** Since when it stands in the line of its start: a try has the place of the first run. */
  askedAt: Date | null
  /** What the rules have let in already. Left out: nobody has looked yet. */
  input?: ContentNote & { value: JsonObject }
  /** Somebody asked for the same one before. */
  isThere(tx: AreaTx): Promise<boolean>
  /** Its first events, and what stands beside the run. False: another program was faster. */
  note(tx: AreaTx, scope: RunScope, before: RunScope): Promise<boolean>
}

export class Repeats {
  constructor(private readonly options: RepeatsOptions) {}

  /** What would happen. Nothing is changed. */
  async look(asked: Pick<RepeatRequest, 'areaId' | 'runId' | 'step'>): Promise<RepeatLook | RepeatRefused> {
    const found = await this.find(asked)
    return 'kind' in found ? found : found.look
  }

  /** A person has read what would happen, and wants it. */
  async start(asked: RepeatRequest): Promise<RepeatResult> {
    const { record, onRepeated } = this.options
    const { areaId, by, reason } = asked
    const found = await this.find(asked)
    if ('kind' in found) return found
    const { outer, start, look } = found
    const runId = asked.idempotencyKey === undefined ? Bun.randomUUIDv7() : innerRunId(outer.id, `repeated by ${by}: ${asked.idempotencyKey}`)
    const again = await this.sameAgain(areaId, runId, asked, look)
    if (again) return again
    if (look.whyNot) return look.whyNot
    if (this.options.room?.hasRoom() === false) return RUNTIME_FULL
    const wanted = look.releases.find(({ digest, isSame }) => (asked.release === undefined ? isSame : digest === asked.release))
    if (!wanted) return refused('release_changed', 'Another release is active now than when you looked. Look again.')
    if (wanted.whyNot) return { kind: 'refused', ...wanted.whyNot }

    const change = asked.input === undefined ? null : await this.changed(areaId, found, asked.input, wanted.digest)
    if (change && 'kind' in change) return change
    const actor = { kind: 'person', id: by } as const
    const result = await this.begin(areaId, found, wanted, {
      runId, from: look.from, startedBy: actor, personId: start.forPerson ?? by, accessKey: null, askedAt: null,
      isThere: async (tx) => asked.idempotencyKey !== undefined && (await getRun(tx, runId)) !== null,
      async note(tx, scope, before) {
        const event = { type: 'run.repeated', v: 1, run: outer.id, as: runId, from: look.from, person: by, reason, changed: change?.changed ?? [], input: null } as const
        await record.appendIn(tx, { scope: before, eventKey: `run.repeated:${runId}`, actor, event })
        await record.appendIn(tx, { scope, eventKey: `run.repeated:${runId}`, actor, event: { ...event, input: change?.input ?? null } })
        if (change && saysSomething(change.note)) await record.appendIn(tx, { scope, actor: { kind: 'workflow', id: outer.workflow }, ...noteEvent(look.from.at(-1)!, 'input', change.note) })
        await onRepeated?.(tx, { from: outer.id, to: runId, by })
        return true
      },
    })
    return result.kind === 'taken' ? (await this.sameAgain(areaId, runId, asked, look))! : result
  }

  /** The run is tried again by itself. Whoever asks for it has looked whether that is safe. */
  async again(asked: TryRequest): Promise<TryResult> {
    const { record } = this.options
    const { areaId, step, number, by } = asked
    if (this.options.room?.hasRoom() === false) return RUNTIME_FULL
    const found = step === null ? await this.whole(asked) : await this.find({ ...asked, step })
    if ('kind' in found) return found
    const { outer, start, release, accessKey, look } = found
    if (look?.whyNot) return look.whyNot
    const from = look && look.from
    const runId = Bun.randomUUIDv7()
    return this.begin(areaId, found, sameRelease(release), {
      runId, from, startedBy: outer.startedBy, personId: start.forPerson ?? (outer.startedBy.kind === 'person' ? outer.startedBy.id : null), accessKey, askedAt: outer.repeats?.origin.at ?? outer.createdAt, isThere: () => Promise.resolve(false),
      async note(tx, scope, before) {
        if (!(await asked.alsoWrite(tx, runId))) return false
        const actor = by?.kind === 'person' ? ({ kind: 'person', id: by.id } as const) : ({ kind: 'system' } as const)
        const event = { type: 'run.tried_again', v: 1, run: outer.id, as: runId, from: from ?? [], number } as const
        await record.appendIn(tx, { scope: before, eventKey: `run.tried_again:${runId}`, actor, event })
        await record.appendIn(tx, { scope, eventKey: `run.tried_again:${runId}`, actor, event })
        return true
      },
    })
  }

  /**
   * The work of a run that has not come to its end goes on as a new run, from the step at which it waits. Its systems and its people see one case: what was
   * done stays done, and whoever began it stays the one who did. A program that stops between the end of the one and the beginning of the other begins it
   * with the next call.
   */
  async takeOver(asked: TakeOverRequest): Promise<TryResult> {
    const { record } = this.options
    const { areaId, runId: waiting, step, by, reason } = asked
    if (this.options.room?.hasRoom() === false) return RUNTIME_FULL
    const found = step === null ? await this.whole({ areaId, runId: waiting }, { isOpen: true }) : await this.find({ areaId, runId: waiting, step }, { isOpen: true })
    if ('kind' in found) return found
    const { outer, start, release, accessKey, look, levels } = found
    if (look?.whyNot && look.whyNot.reason !== 'run_open') return look.whyNot
    const releases = look?.releases ?? (await this.releasesFor(areaId, outer, release, start.forPerson !== null, levels))
    const wanted = (asked.release === 'today' ? releases.find(({ isSame }) => !isSame) : undefined) ?? releases.find(({ isSame }) => isSame)!
    if (wanted.whyNot) return { kind: 'refused', ...wanted.whyNot }
    const from = look && look.from
    const workflow = (await this.workflow(areaId, wanted.digest, outer.workflow))?.workflow
    const first = workflow?.steps[0]?.id
    if (first === undefined) return refused('release_unusable', 'The release of this run cannot be read any more.')
    // before its run ends: a case that the rules do not let in any more waits for a person
    const input = await this.inputFor(areaId, outer, workflow!.input, wanted.digest)
    if ('kind' in input) return input
    const runId = Bun.randomUUIDv7()
    if (!isOver(outer.state)) await asked.end({ runId: outer.id })
    return this.begin(areaId, found, wanted, {
      runId, from, input, startedBy: outer.startedBy, personId: start.forPerson ?? (outer.startedBy.kind === 'person' ? outer.startedBy.id : null), accessKey, askedAt: outer.repeats?.origin.at ?? outer.createdAt, isThere: () => Promise.resolve(false),
      note: async (tx, scope, before) => {
        if (!(await asked.alsoWrite(tx, { from: outer.id, to: runId }))) return false
        const actor = { kind: 'person', id: by } as const
        const event = { type: 'run.repeated' as const, v: 1 as const, run: outer.id, as: runId, from: from ?? [first], person: by, reason, changed: [], input: null }
        await record.appendIn(tx, { scope: before, eventKey: `run.repeated:${runId}`, actor, event })
        await record.appendIn(tx, { scope, eventKey: `run.repeated:${runId}`, actor, event })
        await this.options.onRepeated?.(tx, { from: outer.id, to: runId, by })
        return true
      },
    })
  }

  /** The run with its input is written down, and begins or waits in its line. `taken`: `Beginner.isThere`, or another program was faster. */
  private async begin(areaId: string, { outer, start, levels }: Pick<Found, 'outer' | 'start' | 'levels'>, wanted: RepeatRelease, beginner: Beginner): Promise<TryResult> {
    const { store, clock, budgets } = this.options
    const { runId, from, startedBy, personId, accessKey } = beginner
    if (wanted.whyNot) return { kind: 'refused', ...wanted.whyNot }
    const pkg = await this.options.releases.load(areaId, wanted.digest)
    const checked = await this.workflow(areaId, wanted.digest, outer.workflow)
    if (!pkg || !checked) return refused('release_unusable', 'The release of this run cannot be read any more.')
    const taken = beginner.input ?? (await this.inputFor(areaId, outer, checked.workflow.input, wanted.digest))
    if ('kind' in taken) return taken
    const { value: input, ...note } = taken

    const at = clock.now()
    const deadlineAt = new Date(at.getTime() + checked.deadlineMs)
    const kept = await store.keep(areaId, `runs/${runId}`, input)
    const repeats: RepeatOf = { runId: outer.id, from, origin: outer.repeats?.origin ?? { runId: outer.id, at: outer.createdAt } }
    const forget = async (): Promise<void> => {
      if (!('inline' in kept)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
    }
    const budgetsNow = await budgets?.ready(areaId)
    const other = await budgets?.othersOf(areaId, pkg, outer.workflow)
    const asker: AskerOfBudget = personId !== null ? { personId } : accessKey !== null ? { accessKey } : null
    let waits = false
    const result = await store.inArea(areaId, async (tx): Promise<RepeatResult> => {
      // the new run names the first one of them too
      await holdRunsBefore(tx, outer.id)
      const held = await holdRun(tx, outer.id)
      // twice at the same moment, from two tabs or through two programs: the other one has it
      if (await beginner.isThere(tx)) throw new Taken()
      const why = !held || !isOver(held.state) ? refused('run_open', RUN_OPEN) : (await isRunDeleted(tx, outer.id)) ? refused('data_deleted', DATA_DELETED) : ((await openSameWork(tx, outer)) ?? (await resultsLeft(tx, levels)))
      if (why) return why
      const release = await this.hold(tx, outer, wanted)
      if (!release) return refused('release_changed', 'The releases of this package have changed since you looked. Look again.')
      const trigger = (await listTriggers(tx, outer.package)).find(({ id }) => id === start.triggerId)
      const isInLine = trigger !== undefined && hasLimit(trigger)
      waits = isInLine
      await addRun(tx, {
        id: runId, caseId: outer.caseId, releaseId: release.id, package: outer.package, workflow: outer.workflow, state: 'queued', startedBy, isTest: outer.isTest, input: kept, whole: input, forPerson: start.forPerson,
        ...(outer.passOn && { passOn: outer.passOn }), connections: outer.connections, at, deadlineAt, repeats,
      })
      await addStart(tx, {
        runId, triggerId: start.triggerId, forPerson: start.forPerson, accessKey, content: (saysSomething(note) ? note : null) as unknown as Json, at: beginner.askedAt ?? at, begunAt: at, waits: isInLine || (budgets?.stops(areaId) ?? false), ...(start.happenedAt && { happenedAt: start.happenedAt }), letterBefore: start.letterBefore,
      })
      // whoever asked with the start to be called for the run before is called for this one too
      for (const webhook of await listRunWebhooks(tx, [outer.id])) await addRunWebhook(tx, { ...webhook, runId })
      await classByWorkflow(tx, this.options.classes, pkg, { runId, caseId: outer.caseId, workflow: outer.workflow, input, at })
      await giveCaseTo(tx, outer.caseId, { from: await listSameWork(tx, outer.id), to: runId })
      const scope: RunScope = { areaId, runId, caseId: outer.caseId, releaseDigest: release.digest }
      if (!(await beginner.note(tx, scope, { ...scope, runId: outer.id, releaseDigest: held!.releaseDigest }))) throw new Taken()
      // the last thing, as for every start: all starts of the area come through here one after the other
      if (budgetsNow) {
        const may = await budgets!.enter(tx, { runId, pkg, other, workflow: outer.workflow, personId, accessKey, at, until: deadlineAt }, { isInLine })
        if (may.kind === 'refused') throw new OverBudget(may.stop)
        waits = may.kind === 'waits'
        if (may.kind === 'waits' && may.stop) return { kind: 'started', runId, isNew: true, waitsFor: toldOf(may.stop, { timeZone: budgetsNow.timeZone, does: 'waits', isTheirs: isOwnOf(may.stop, asker) }) }
      }
      return { kind: 'started', runId, isNew: true }
    }, 'repeats.start').catch(async (error: unknown) => {
      if (error instanceof OverBudget || error instanceof Taken) return error
      await forget()
      throw error
    })

    if (result instanceof Taken) {
      await forget()
      return { kind: 'taken' }
    }
    if (result instanceof OverBudget) {
      await forget()
      await budgets!.noteRefused(areaId, result.stop)
      const told = toldOf(result.stop, { timeZone: budgetsNow!.timeZone, does: 'refused', isTheirs: isOwnOf(result.stop, asker) })
      return { ...refused('budget_over', told.message), stop: told }
    }
    if (result.kind === 'refused') {
      await forget()
      return result
    }
    if (waits) this.options.onWaits()
    else {
      this.options.onReady(runStart({
        areaId, runId, caseId: outer.caseId, workflow: outer.workflow, releaseDigest: wanted.digest, startedBy, forPerson: start.forPerson, input, content: saysSomething(note) ? note : null, createdAt: at, happenedAt: start.happenedAt, mailInCopy: outer.mailInCopy, letterBefore: start.letterBefore,
        passOn: outer.passOn, connections: outer.connections, repeats,
      }))
    }
    return result
  }

  /** For a try from the beginning: the run itself, which no step has started, and nothing that it has found. */
  private async whole({ areaId, runId }: Pick<TryRequest, 'areaId' | 'runId'>, { isOpen = false } = {}): Promise<(Pick<Found, 'outer' | 'release' | 'start' | 'accessKey' | 'levels'> & { look: null }) | RepeatRefused> {
    const there = await this.options.store.inArea(areaId, async (tx) => {
      const outer = await getRun(tx, runId)
      if (!outer) return refused('no_such_run', 'There is no such run in this area.')
      return { outer, start: await startOfRun(tx, runId), release: (await getRelease(tx, outer.releaseId))!, isDeleted: await isRunDeleted(tx, runId), open: await openSameWork(tx, outer) }
    }, 'repeats.whole')
    if ('kind' in there) return there
    const { outer, start, release, isDeleted, open } = there
    if (outer.isTry || outer.parentRunId !== null || !start || start.triggerId === null) return refused('not_repeatable', 'Only a run of a workflow can be repeated, and no try of a draft.')
    if (isDeleted) return refused('data_deleted', DATA_DELETED)
    if (!isOpen && !isOver(outer.state)) return refused('run_open', RUN_OPEN)
    return open ?? { outer, release, start: { triggerId: start.triggerId, forPerson: start.forPerson, happenedAt: start.happenedAt, letterBefore: start.letterBefore }, accessKey: start.accessKey, levels: [], look: null }
  }

  // --- The look ---------------------------------------------------------------------------------------------------------------------------

  /** `isOpen`: also a run that is still at work, and the step at which it stands. */
  private async find({ areaId, runId, step }: Pick<RepeatRequest, 'areaId' | 'runId' | 'step'>, { isOpen = false } = {}): Promise<Found | RepeatRefused> {
    const { store } = this.options
    const place = placeOfKey(step)
    const there = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run) return refused('no_such_run', 'There is no such run in this area.')
      const levels = place && (await wayDown(tx, run, keyOfPlace(place)))
      if (!place) return refused('no_such_step', NO_SUCH_STEP)
      if (!levels) return refused('done_anew', 'The step that has started this run was done again since, and has started another run. Repeat from that one, or from the run above.')
      const outer = levels[0]!.run
      return { levels, outer, start: await startOfRun(tx, outer.id), release: (await getRelease(tx, outer.releaseId))!, isDeleted: await isRunDeleted(tx, outer.id), open: await openSameWork(tx, outer) }
    }, 'repeats.find')
    if ('kind' in there) return there
    const { outer, start, release, isDeleted, open } = there
    if (outer.isTry || start === null || start.triggerId === null) return refused('not_repeatable', 'Only a run of a workflow can be repeated, and no try of a draft.')
    if (isDeleted) return refused('data_deleted', DATA_DELETED)

    const levels: LevelBefore[] = []
    // a step of another package, or of an agent of it: the one that has called it is the first that can be done anew
    let isEarlier = there.levels.at(-1)!.run.id !== runId
    for (const level of there.levels) {
      const checked = await this.workflow(areaId, release.digest, level.run.workflow)
      if (!checked) return refused('release_unusable', 'The release of this run cannot be read any more, so nobody can say what comes before this step.')
      const one = await store.inArea(areaId, (tx) => readLevel(tx, level, checked), 'repeats.steps')
      const row = one.last.get(level.key)
      // a stop can hold a step back before it begins: nothing is written about it then
      const isNone = row ? row.endedAt === null && !isOpen : !isOpen || checked.stepOf(placeOfKey(level.key)!.id) === null
      if (level.run === there.levels.at(-1)!.run && isNone) return refused('no_such_step', NO_SUCH_STEP)
      const begins = beginningOf(checked, level.run, one.last, level.key)
      if (begins === null) return refused('begins_unknown', 'This was done because another step failed, and nobody can say any more which one that was. Repeat from an earlier step.')
      levels.push({ ...one, key: begins })
      if (begins === level.key) continue
      isEarlier = true
      break
    }

    const last = levels.at(-1)!
    const first = last.checked.stepOf(placeOfKey(last.key)!.id)!
    const { taken, takenCount, again, left } = await store.inArea(areaId, async (tx) => ({ ...(await lookAhead(tx, levels)), left: await resultsLeft(tx, levels) }), 'repeats.look')
    const look: RepeatLook = {
      kind: 'look', run: outer, from: levels.map(({ key }) => key), begins: { step: first.id, title: first.title, kind: first.kind }, isEarlier,
      whyNot: isOver(outer.state) ? (open ?? left) : refused('run_open', RUN_OPEN, { runId: outer.id }),
      releases: await this.releasesFor(areaId, outer, release, start.forPerson !== null, levels), taken, takenCount, again,
      values: await this.valuesOf(areaId, last, first.id, start.forPerson !== null),
    }
    return { outer, release, start: { triggerId: start.triggerId, forPerson: start.forPerson, happenedAt: start.happenedAt, letterBefore: start.letterBefore }, accessKey: start.accessKey, levels, look }
  }

  private async releasesFor(areaId: string, outer: RunRow, same: ReleaseRow, isForPerson: boolean, levels: readonly LevelBefore[]): Promise<RepeatRelease[]> {
    const { store } = this.options
    const active = await store.inArea(areaId, async (tx) => {
      const digest = await findActiveDigest(tx, outer.package)
      return digest === null || digest === same.digest ? null : findReleaseByDigest(tx, digest)
    }, 'repeats.active')
    const found: RepeatRelease[] = [sameRelease(same)]
    if (!active) return found
    const whyNot = async (): Promise<RepeatRelease['whyNot']> => {
      const state = whyNoRelease(active)
      if (state) return state
      if (isForPerson) return why('in_their_name', 'The run works in the name of a person, who has asked for what this release does.')
      for (const { run, key, checked } of levels) {
        const now = await this.workflow(areaId, active.digest, run.workflow)
        if (!now) return why('steps_differ', `The active release has no workflow "${run.workflow}" that can be run.`)
        const other = differsBefore(checked, now, placeOfKey(key)!)
        if (!other) continue
        return 'field' in other
          ? why('steps_differ', 'The active release has another time zone, so its days are other ones.')
          : { ...why('steps_differ', `The active release does something else at the step "${other.step}", so what this run has found before does not hold for it.`), step: other.step }
      }
      const now = await this.workflow(areaId, active.digest, outer.workflow)
      if (!now) return why('steps_differ', `The active release has no workflow "${outer.workflow}" that can be run.`)
      const { workflow } = now
      const input = (await store.load(areaId, outer.input)) as JsonObject
      return checkData(workflow.input, input).length === 0 ? null : why('input_differs', 'The active release wants another input than this run had.')
    }
    return [...found, { digest: active.digest, version: active.version, isSame: false, whyNot: await whyNot() }]
  }

  private async valuesOf(areaId: string, { checked, last, key }: LevelBefore, step: string, isForPerson: boolean): Promise<RepeatLook['values']> {
    const form = inputOfStep(checked.pkg, checked.stepOf(step)!)
    if (!form || Object.keys(form.properties).length === 0) return { form: null, input: null, whyNot: 'no_values' }
    // what somebody reads with their own access is theirs
    if (isForPerson) return { form, input: null, whyNot: 'in_their_name' }
    const kept: Kept | undefined = last.get(key)?.input
    if (kept && 'size' in kept && kept.size > LARGEST_FORM) return { form, input: null, whyNot: 'no_values' }
    return { form, input: kept ? ((await this.options.store.load(areaId, kept)) as JsonObject | null) : null, whyNot: null }
  }

  // --- Small parts ------------------------------------------------------------------------------------------------------------------------

  private workflow(areaId: string, digest: string, workflow: string): Promise<CheckedWorkflow | null> {
    return workflowOf(this.options.releases, areaId, digest, workflow)
  }

  /** What a person wrote in place of what the step got before. Null: it is the same. */
  private async changed(areaId: string, { outer, look: { values: { form, input: before, whyNot } } }: Found, given: JsonObject, release: string): Promise<{ input: JsonObject; changed: string[]; note: ContentNote } | RepeatRefused | null> {
    if (whyNot === 'in_their_name') return refused('in_their_name', 'This run works in the name of a person, so nobody else changes what it asks for.')
    if (!form || whyNot) return refused('no_values', 'This step has no values that can be changed.')
    const input = plainData(form, given)
    const changed = Object.keys({ ...before, ...input }).filter((name) => !Bun.deepEquals(before?.[name], input[name], true)).toSorted()
    if (changed.length === 0) return null
    const wrong = checkData(form, input)
    if (wrong.length > 0) return { ...refused('input_wrong', 'These values do not fit the step.'), fields: fieldsOf(wrong) }
    const known = new Set(fileIdsIn(before))
    if (fileIdsIn(input).some((id) => !known.has(id))) return refused('input_wrong', 'A step can only get files that it had before.')
    const { value, ...note } = await this.check(areaId, outer, form, input, release)
    const harms = heldHarms(note)
    if (note.verdict === 'refuse' || harms.length > 0) return refused('content_refused', `The rules of the area do not let these values in${harms.length > 0 ? `, because they have ${wordsForHarms(harms)}` : ''}.`)
    const left = checkData(form, value)
    if (left.length > 0) return { ...refused('input_wrong', 'The area hides some of these values, and what is left does not fit the step any more.'), fields: fieldsOf(left) }
    return { input: value, changed, note }
  }

  /** As every input that comes in. The number of a file says nothing about anybody. */
  /** The input of the run before, as the rules let it in now: those of the area may be others by now, and another release has its own. */
  private async inputFor(areaId: string, outer: RunRow, form: ObjectData, release: string): Promise<(ContentNote & { value: JsonObject }) | RepeatRefused> {
    const taken = await this.check(areaId, outer, form, (await this.options.store.load(areaId, outer.input)) as JsonObject, release)
    return taken.verdict === 'refuse' ? refused('content_refused', 'The rules of the area do not let the input of this run in any more.') : taken
  }

  private async check(areaId: string, { caseId, workflow }: RunRow, form: ObjectData, input: JsonObject, release: string): Promise<ContentNote & { value: JsonObject }> {
    const ids = new Map(filePlaces(form, input).map(({ path, id }) => [JSON.stringify(path), id]))
    const { value, ...note } = await this.options.content.check({ areaId, caseId, release, place: 'input', value: ids.size === 0 ? input : withFilesAs(form, input, () => 'file'), about: { workflow } })
    return { ...note, value: (ids.size === 0 ? value : withFilesAs(form, value, (word, path) => ids.get(JSON.stringify(path)) ?? word)) as JsonObject }
  }

  /** The same request came before. Null: it did not. */
  private async sameAgain(areaId: string, runId: string, asked: RepeatRequest, look: RepeatLook): Promise<RepeatResult | null> {
    if (asked.idempotencyKey === undefined) return null
    const { store, record } = this.options
    const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'repeats.again')
    if (!run) return null
    const kept = await eventOf({ store, record }, areaId, runId, `run.repeated:${runId}`)
    const event = kept?.event.type === 'run.repeated' ? kept.event : null
    const isSame = event !== null && event.reason === asked.reason && Bun.deepEquals(event.from, look.from) && (asked.release === undefined || (await this.isOf(areaId, run, asked.release)))
    return isSame ? { kind: 'started', runId, isNew: false } : refused('other_input', 'This Idempotency-Key came with another request before. A new request needs a new one.')
  }

  private async isOf(areaId: string, run: RunRow, digest: string): Promise<boolean> {
    return (await this.options.store.inArea(areaId, (tx) => getRelease(tx, run.releaseId), 'repeats.release'))?.digest === digest
  }

  /** The release stays as it is until the transaction ends. Null: it is not the one any more that somebody has looked at. */
  private async hold(tx: AreaTx, outer: RunRow, wanted: RepeatRelease): Promise<ReleaseRow | null> {
    if (!wanted.isSame) {
      const release = await releaseForNewRun(tx, outer.package)
      return release.kind === 'ready' && release.release.digest === wanted.digest ? release.release : null
    }
    const release = await holdRelease(tx, outer.releaseId)
    return release?.state === 'installed' ? release : null
  }
}

/** Of them, one is open at a time. More than so many repeats of one run are not looked at. */
const MOST_REPEATS = 200
const RUN_OPEN = 'This run is not over yet. Wait for its end, or cancel it first.'
const DATA_DELETED = 'The data of this run was deleted, so nobody knows any more what it has found. Start a new run.'
const NO_SUCH_STEP = 'The run has not done this step.'

const refused = (reason: RepeatRefusal, message: string, more: Partial<RepeatRefused> = {}): RepeatRefused => ({ kind: 'refused', reason, message, ...more })
const why = (reason: RepeatRefusal, message: string): { reason: RepeatRefusal; message: string } => ({ reason, message })
const fieldsOf = (problems: readonly DataProblem[]): Array<{ field: string; message: string }> => problems.map(({ path, message }) => ({ field: path.join('.') || 'input', message }))

/** Another program has begun the same one. */
class Taken extends Error {}

const sameRelease = (same: ReleaseRow): RepeatRelease => ({ digest: same.digest, version: same.version, isSame: true, whyNot: whyNoRelease(same) })

function whyNoRelease({ state }: ReleaseRow): RepeatRelease['whyNot'] {
  if (state === 'retired') return why('release_retired', 'This release was retired, so no new run begins with it.')
  return state === 'revoked' ? why('release_revoked', 'Nobody trusts the key any more that signed this release.') : null
}

/** Another run does the same work just now, because somebody repeats this one or has let the first one go on. */
async function openSameWork(tx: AreaTx, run: RunRow): Promise<RepeatRefused | null> {
  const open = (await listRuns(tx, { ids: (await listSameWork(tx, run.id)).slice(1), limit: MOST_REPEATS })).find(({ state }) => !isOver(state))
  return open ? refused('repeat_open', 'Somebody repeats this run already, and that one is not over yet.', { runId: open.id }) : null
}

/** A step before the one with which the new run would begin has no result any more, because a system does not allow to keep it. Null: all of them have theirs. */
async function resultsLeft(tx: AreaTx, levels: readonly LevelBefore[]): Promise<RepeatRefused | null> {
  const left = await stepsThatLeft(tx, levels.map(({ run }) => run.id))
  if (left.size === 0) return null
  for (const { run, key, checked, last } of levels) {
    for (const row of takenOver(checked, placeOfKey(key)!, last.values()).steps.values()) {
      if (!left.has(`${run.id} ${row.key}`)) continue
      const { title } = checked.stepOf(row.step)!
      return refused('results_left', `What the step "${title}" has found left the record after the run, because its system does not allow to keep it. Repeat from that step, or start a new run.`, { step: row.step })
    }
  }
  return null
}
