/**
 * What the terms of a system do not allow to keep leaves the record after the run (APP-1). The answers go, and what the steps of the run have copied
 * from them word for word: the results of steps, the questions to the next system, the thoughts of a model that quote them. The files that came with
 * them go, and what the engine keeps of the run.
 *
 * What stays: what the run was asked for and what it gave as its result, what people decided, what it changed outside, and the values that may be
 * kept, such as the numbers of places. A day after the end an answer that the run handed on as it was leaves its result too. What an agent wrote
 * itself stays, also when it quotes an answer: whoever asked for it has it.
 *
 * The events stay and the chain of the run holds, as when the personal data of a case is deleted (`deletion.ts`). A run of a legal case keeps
 * everything until the hold is over.
 */
import type { Clock, Json, JsonObject, KeptEvent, LeavesRecord } from '../contracts/index.ts'
import { type SignPlace, signsIn } from '../content-checks/signs.ts'
import {
  addLeaving, type AreaTx, dropFilesOfCase, dropHiddenValues, emptyQuestions, endLeaving, forgetLeaving, forgetObservation, getRun, type Kept, keepsAllAfterRestore, type LeavingRow, letEngineForget, letResultsLeave, listLeaving, listRunsOfCase, listSteps, lookLater,
  type RunOfWork, type Store, takeWorkOf, toColumns, type ValueColumns,
} from '../store/index.ts'
import { isKnownForm, personalFieldsOf } from './event-schemas.ts'
import { emptiedAt, isBefore, Pieces, type PlaceInTime, valuesOf } from './pieces.ts'
import type { StoredRunRecord } from './run-record.ts'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** So long somebody can let a failed step go again, with what the steps before have found. */
const FAILED_STAYS_MS = 24 * HOUR_MS
/** So long whoever asked for the run can fetch an answer that it handed on. */
const OUTPUT_STAYS_MS = 24 * HOUR_MS
/** How long nobody looks at a run that is not over: a minute at first, and never more than this. */
const LONGEST_WAIT_MS = 10 * MINUTE_MS

/** The kinds of events in which a copy can stand that goes. The database takes no other ones (0194_results_leave.sql). */
const WITH_COPIES: ReadonlySet<string> = new Set([
  'step.finished', 'rule.decided', 'helper.asked', 'answer.scored', 'plan.made', 'plan.ended', 'job.asked', 'sentences.checked', 'sources.compared', 'code.asked', 'code.ended', 'model.thought', 'content.checked',
])
/** Of a run that another one has started. */
const OF_INNER: ReadonlySet<string> = new Set(['run.started', 'run.finished'])

export interface LeavingOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  record: Pick<StoredRunRecord, 'each' | 'appendIn'>
}

export interface Left {
  /** From so many runs something left. */
  runs: number
  /** So many answers of systems. */
  answers: number
}

/** Lets everything leave whose time is over. After a stop the next call goes on. */
export async function letLeave(options: LeavingOptions, areaId: string, ending?: AbortSignal): Promise<Left> {
  const { store, clock } = options
  const left: Left = { runs: 0, answers: 0 }
  const seen = new Set<string>()
  while (!ending?.aborted) {
    const due = await store.inArea(areaId, async (tx) => ((await keepsAllAfterRestore(tx)) ? [] : await listLeaving(tx, clock.now())), 'leaving.due')
    const next = due.filter((run) => !seen.has(run))
    if (next.length === 0) break
    for (const run of next) {
      if (ending?.aborted) break
      if (seen.has(run)) continue
      const { runs, one } = await ofWork(options, areaId, run)
      for (const id of [run, ...runs]) seen.add(id)
      left.runs += one.runs
      left.answers += one.answers
    }
  }
  return left
}

type DoneThatLeaves = JsonObject & { requestKey: string; receipt: string; output: Json; leaves: LeavesRecord }
interface Answer {
  row: LeavingRow
  place: PlaceInTime
  requestKey: string
  receipt: string
  leaves: LeavesRecord
  stays: string[]
  /** Those of the values in it that the case hides. */
  signs: SignPlace[]
}
const nameOfSign = ({ kind, number }: SignPlace): string => `${kind} ${number}`

/** One run with all that belong together with it. */
async function ofWork(options: LeavingOptions, areaId: string, runId: string): Promise<{ runs: string[]; one: Left }> {
  const { store, clock } = options
  const nothing: Left = { runs: 0, answers: 0 }
  const { runs, leaving } = await store.inArea(areaId, async (tx) => {
    const work = await takeWorkOf(tx, runId)
    const gone = work.runs.filter(({ isGone }) => isGone).map(({ id }) => id)
    // what a deletion left in the object store goes with its own clean-up
    if (gone.length > 0) await forgetLeaving(tx, gone)
    return { runs: work.runs, leaving: work.leaving.filter((row) => !gone.includes(row.runId)) }
  }, 'leaving.work')
  const ids = runs.map(({ id }) => id)
  const now = clock.now()
  await deleteBytes(store, areaId, leaving.filter(({ what }) => what === 'bytes'))
  const rows = leaving.filter(({ what }) => what !== 'bytes')
  if (rows.length === 0) return { runs: ids, one: nothing }
  const later = (some: readonly LeavingRow[], at: Date) => store.inArea(areaId, (tx) => lookLater(tx, some, at), 'leaving.later')

  if (runs.some(({ endedAt }) => endedAt === null)) {
    const began = Math.min(...runs.map(({ createdAt }) => createdAt.getTime()))
    await later(rows, new Date(now.getTime() + Math.min(LONGEST_WAIT_MS, Math.max(MINUTE_MS, (now.getTime() - began) / 10))))
    return { runs: ids, one: nothing }
  }
  if (runs.some(({ isHeld }) => isHeld)) {
    await later(rows, new Date(now.getTime() + HOUR_MS))
    return { runs: ids, one: nothing }
  }
  // of the runs that people see, the one that ended last says how the work ended
  const last = runs.filter(({ isInner }) => !isInner).reduce((one, other) => (other.endedAt! > one.endedAt! ? other : one))
  const over = Math.max(...runs.map(({ endedAt }) => endedAt!.getTime())) + (last.state === 'failed' ? FAILED_STAYS_MS : 0)

  let one = nothing
  const outputs = rows.filter(({ what, lookAt }) => what === 'output' && lookAt <= now)
  if (outputs.length > 0) one = add(one, await leaveOutputs(options, areaId, runs, outputs))
  const answers = rows.filter(({ what }) => what === 'answer')
  if (answers.length > 0) one = add(one, await leaveAnswers(options, areaId, runs, answers, over, later))
  return { runs: ids, one }
}

const add = (one: Left, other: Left): Left => ({ runs: one.runs + other.runs, answers: one.answers + other.answers })

async function leaveAnswers(options: LeavingOptions, areaId: string, runs: readonly RunOfWork[], rows: readonly LeavingRow[], over: number, later: (rows: readonly LeavingRow[], at: Date) => Promise<void>): Promise<Left> {
  const { store, clock, record } = options
  const now = clock.now()
  const pieces = new Pieces()
  const due: Answer[] = []
  const without: LeavingRow[] = []
  for (const run of new Set(rows.map(({ runId }) => runId))) {
    const wanted = new Map(rows.filter(({ runId }) => runId === run).map((row) => [row.number, row]))
    for await (const kept of record.each({ areaId, runId: run, after: Math.min(...wanted.keys()) - 1 })) {
      const row = wanted.get(kept.number)
      if (!row) continue
      wanted.delete(kept.number)
      const done = answerIn(kept)
      if (done === null) without.push(row)
      else {
        const at = over + done.leaves.hours * HOUR_MS
        if (at > now.getTime()) await later([row], new Date(at))
        else {
          const place = placeOf(kept)
          const stays = valuesOf(done.output, done.leaves.stays)
          pieces.addAnswer(done.output, new Set(stays), place)
          due.push({ row, place, requestKey: done.requestKey, receipt: done.receipt, leaves: done.leaves, stays, signs: signsIn(JSON.stringify(done.output)) })
        }
      }
      if (wanted.size === 0) break
    }
    without.push(...wanted.values())
  }
  if (without.length > 0) await store.inArea(areaId, (tx) => endLeaving(tx, without), 'leaving.nothing')
  if (due.length === 0) return { runs: 0, answers: 0 }

  const found = await copiesIn(options, areaId, runs, pieces, due)
  const result = await store.inArea(areaId, async (tx) => {
    const { runs: still, leaving } = await takeWorkOf(tx, due[0]!.row.runId)
    // another program was faster, or somebody repeats one of the runs
    if (still.length !== runs.length || due.some(({ row }) => !leaving.some((one) => one.what === 'answer' && one.runId === row.runId && one.number === row.number))) return null
    const ids = runs.map(({ id }) => id)
    const gone = await letResultsLeave(tx, ids, { events: Object.fromEntries([...found.events].map(([run, numbers]) => [run, [...numbers]])), steps: found.steps, values: found.values })
    if (gone === null) return null
    const folders: string[] = []
    for (const { row, receipt } of due) {
      folders.push(`runs/${row.runId}/observations/${receipt}/`)
      await forgetObservation(tx, receipt, now)
    }
    await emptyQuestions(tx, found.questions)
    // another run of the case, such as the next message of a conversation, can have such a sign too
    for (const caseId of new Set(runs.map((run) => run.caseId))) if (found.hidden.length > 0 && (await listRunsOfCase(tx, caseId)).every(({ runId }) => ids.includes(runId))) await dropHiddenValues(tx, caseId, found.hidden)
    for (const { id, caseId } of runs) {
      const files = found.files.get(id)
      if (files) await dropFilesOfCase(tx, caseId, files)
      const handedOn = found.handedOn.get(id)
      if (handedOn) await addLeaving(tx, { runId: id, what: 'output', number: 0, about: handedOn as unknown as JsonObject }, new Date(Math.max(now.getTime(), over + OUTPUT_STAYS_MS)))
    }
    await letEngineForget(tx, ids)
    // the names stay until the bytes are gone, so that a stop leaves nothing behind
    await addLeaving(tx, { runId: due[0]!.row.runId, what: 'bytes', number: due[0]!.row.number, about: [...gone, ...folders] }, now)
    await endLeaving(tx, due.map(({ row }) => row))
    return tellRuns(tx, options, runs, `${due[0]!.row.runId}/${due[0]!.row.number}`, { events: found.events, steps: found.steps, files: found.files, systems: systemsOf(due), answers: due })
  }, 'leaving.answers')
  if (result === null) return { runs: 0, answers: 0 }
  await bytesOf(store, areaId, due[0]!.row.runId)
  return { runs: result, answers: due.length }
}

/** The event of an answer that has to leave. Null: there is nothing in it any more. */
function answerIn({ event, personalDataDeleted }: KeptEvent): DoneThatLeaves | null {
  return event.type === 'action.done' && 'leaves' in event && event.leaves !== null && !personalDataDeleted ? (event as unknown as DoneThatLeaves) : null
}
const systemsOf = (answers: readonly Answer[]): HandedOn['systems'] => [...new Map(answers.map(({ leaves: { system, docs } }) => [system, { name: system, docs }])).values()]
const placeOf = ({ at, runId, number }: KeptEvent): PlaceInTime => ({ at, runId, number })

interface Copies {
  events: Map<string, Set<number>>
  steps: Array<{ run: string; key: string; attempt: number; input?: ValueColumns; output?: ValueColumns }>
  values: Array<{ run: string; input?: ValueColumns; output?: ValueColumns }>
  /** The reads whose question held a copy. */
  questions: string[]
  /** What stood in the answers and is kept for the case beside its sign, such as a phone number, and nowhere in what stays. */
  hidden: SignPlace[]
  /** By run: files that came with the answers. */
  files: Map<string, string[]>
  /** By run: what stands in its result as it came from a system. */
  handedOn: Map<string, HandedOn>
}
interface HandedOn {
  systems: Array<{ name: string; docs: string }>
  places: Array<Array<string | number>>
  files: string[]
}

async function copiesIn({ store, record }: LeavingOptions, areaId: string, runs: readonly RunOfWork[], pieces: Pieces, due: readonly Answer[]): Promise<Copies> {
  const copies: Copies = { events: new Map(), steps: [], values: [], questions: [], hidden: [], files: new Map(), handedOn: new Map() }
  const hits: Array<{ runId: string; number: number; found: Set<number>; observation: string | null }> = []
  const asked = new Set(due.map(({ row, requestKey }) => `${row.runId} ${requestKey}`))
  const numbers = new Set(due.map(({ row }) => `${row.runId} ${row.number}`))
  const cameWith = new Map<string, string[]>()
  const hidden = new Map(due.flatMap(({ signs }) => signs.map((sign) => [nameOfSign(sign), sign])))
  /** The signs of the answers in each other event. */
  const signs: Array<{ runId: string; number: number; names: string[] }> = []
  for (const { id, isInner } of runs) {
    const receipts = new Map<string, string>()
    const asks: Array<{ number: number; requestKey: string; found: Set<number> }> = []
    for await (const kept of record.each({ areaId, runId: id })) {
      const { event, number } = kept
      if (event.type === 'action.done') receipts.set(event.requestKey, event.receipt)
      if (numbers.has(`${id} ${number}`)) {
        ;(copies.events.get(id) ?? copies.events.set(id, new Set()).get(id)!).add(number)
        continue
      }
      if (event.type === 'file.came' && asked.has(`${id} ${event.requestKey}`)) cameWith.set(id, [...(cameWith.get(id) ?? []), event.file])
      if (kept.personalDataDeleted || !isKnownForm({ type: event.type, v: event.v }) || personalFieldsOf(event.type, event.v).length === 0) continue
      if (hidden.size > 0) signs.push({ runId: id, number, names: signsIn(JSON.stringify(event)).map(nameOfSign) })
      const found = pieces.in(event as unknown as JsonObject)
      if (found.size === 0) continue
      pieces.known(found, placeOf(kept))
      if (WITH_COPIES.has(event.type) || (isInner && OF_INNER.has(event.type))) hits.push({ runId: id, number, found, observation: null })
      // a question to a system changes nothing over there, so nobody has to see later what it was
      else if (event.type === 'action.asked' && event.tool.kind === 'read') asks.push({ number, requestKey: event.requestKey, found })
    }
    for (const { number, requestKey, found } of asks) hits.push({ runId: id, number, found, observation: receipts.get(requestKey) ?? null })
  }
  for (const { runId, number, found, observation } of hits) {
    if (!pieces.counts(found)) continue
    ;(copies.events.get(runId) ?? copies.events.set(runId, new Set()).get(runId)!).add(number)
    if (observation !== null) copies.questions.push(observation)
  }

  for (const { runId, number, names } of signs) if (!copies.events.get(runId)?.has(number)) for (const one of names) hidden.delete(one)
  copies.hidden = [...hidden.values()]

  const load = async (kept: Kept | undefined): Promise<Json | undefined> => (kept === undefined ? undefined : ((await store.load(areaId, kept)) as Json))
  const columns = async (run: string, value: Json): Promise<ValueColumns> => toColumns(await store.keep(areaId, `runs/${run}`, value), `runs/${run}`)
  for (const { id, isInner } of runs) {
    const { steps, run } = await store.inArea(areaId, async (tx) => ({ steps: await listSteps(tx, id), run: (await getRun(tx, id))! }), 'leaving.steps')
    for (const step of steps) {
      const [input, output] = [await load(step.input), await load(step.output)]
      const [cleanInput, cleanOutput] = [input === undefined ? null : pieces.without(input), output === undefined ? null : asked.has(`${id} ${step.key}`) ? { value: null, hasLeft: output !== null } : pieces.without(output)]
      if (!cleanInput?.hasLeft && !cleanOutput?.hasLeft) continue
      copies.steps.push({ run: id, key: step.key, attempt: step.attempt, ...(cleanInput?.hasLeft && { input: await columns(id, cleanInput.value) }), ...(cleanOutput?.hasLeft && { output: await columns(id, cleanOutput.value) }) })
    }
    const output = await load(run.output)
    const came = cameWith.get(id) ?? []
    if (isInner) {
      const [cleanInput, cleanOutput] = [pieces.without((await load(run.input))!), output === undefined ? null : pieces.without(output)]
      if (cleanInput.hasLeft || cleanOutput?.hasLeft) copies.values.push({ run: id, ...(cleanInput.hasLeft && { input: await columns(id, cleanInput.value) }), ...(cleanOutput?.hasLeft && { output: await columns(id, cleanOutput.value) }) })
    }
    const places = isInner || output === undefined ? [] : pieces.copiesIn(output)
    // whoever asked for the run finds the file for as long as the rest of its result
    const inResult = came.filter((file) => runs.some((one) => !one.isInner) && output !== undefined && JSON.stringify(output).includes(JSON.stringify(file)))
    if (places.length > 0 || inResult.length > 0) copies.handedOn.set(id, { systems: systemsOf(due), places, files: inResult })
    const now = came.filter((file) => !inResult.includes(file))
    if (now.length > 0) copies.files.set(id, now)
  }
  return copies
}

/** A day after the end: the answers that a run has handed on as they were. */
async function leaveOutputs(options: LeavingOptions, areaId: string, runs: readonly RunOfWork[], rows: readonly LeavingRow[]): Promise<Left> {
  const { store, clock } = options
  const now = clock.now()
  let count = 0
  for (const { runId } of rows) {
    const run = await store.inArea(areaId, async (tx) => (await getRun(tx, runId))!, 'leaving.output')
    const about = rows.find((row) => row.runId === runId)!.about as unknown as HandedOn
    const output = run.output === undefined ? undefined : ((await store.load(areaId, run.output)) as Json)
    const clean = output === undefined || about.places.length === 0 ? null : toColumns(await store.keep(areaId, `runs/${runId}`, emptiedAt(output, about.places)), `runs/${runId}`)
    const events: number[] = []
    if (clean) for await (const { event, number, personalDataDeleted } of options.record.each({ areaId, runId })) if (event.type === 'run.finished' && !personalDataDeleted) events.push(number)
    const isDone = await store.inArea(areaId, async (tx) => {
      const { runs: still, leaving } = await takeWorkOf(tx, runId)
      if (still.length !== runs.length || !leaving.some((one) => one.what === 'output' && one.runId === runId)) return false
      const gone = await letResultsLeave(tx, runs.map(({ id }) => id), { events: { [runId]: events }, steps: [], values: clean ? [{ run: runId, output: clean }] : [] })
      if (gone === null) return false
      if (about.files.length > 0) await dropFilesOfCase(tx, runs.find(({ id }) => id === runId)!.caseId, about.files)
      await letEngineForget(tx, [runId])
      await addLeaving(tx, { runId, what: 'bytes', number: 0, about: gone }, now)
      await endLeaving(tx, [{ runId, what: 'output', number: 0 }])
      await tellRuns(tx, options, runs, 'output', { events: new Map([[runId, new Set(events)]]), steps: [], files: new Map(about.files.length > 0 ? [[runId, about.files]] : []), systems: about.systems, answers: [] })
      return true
    }, 'leaving.output')
    if (!isDone) continue
    count++
    await bytesOf(store, areaId, runId)
  }
  return { runs: count, answers: 0 }
}

/** Each run whose record lost something says so, with an event of its own. The last thing in the transaction: it holds the rows of the runs. */
async function tellRuns(
  tx: AreaTx, { record }: LeavingOptions, runs: readonly RunOfWork[], eventName: string, { events, steps, files, systems, answers }: Pick<Copies, 'events' | 'files' | 'steps'> & { systems: HandedOn['systems']; answers: readonly Answer[] },
): Promise<number> {
  let count = 0
  for (const { id, caseId, releaseDigest } of runs) {
    const numbers = [...(events.get(id) ?? [])].sort((a, b) => a - b)
    const own = steps.filter(({ run }) => run === id)
    const lost = files.get(id) ?? []
    if (numbers.length === 0 && own.length === 0 && lost.length === 0) continue
    count++
    const mine = answers.filter(({ row }) => row.runId === id)
    await record.appendIn(tx, {
      scope: { areaId: tx.area, runId: id, caseId, releaseDigest }, eventKey: `results.left/${eventName}`, actor: { kind: 'system' },
      event: {
        type: 'results.left', v: 1, systems, answers: mine.length, events: numbers, steps: [...new Set(own.filter(({ output }) => output).map(({ key }) => key))], files: lost,
        stays: mine.filter(({ stays }) => stays.length > 0).map(({ receipt, stays }) => ({ receipt, values: stays })),
      },
    })
  }
  return count
}

async function bytesOf(store: Store, areaId: string, runId: string): Promise<void> {
  const { leaving } = await store.inArea(areaId, (tx) => takeWorkOf(tx, runId), 'leaving.bytes')
  await deleteBytes(store, areaId, leaving.filter(({ what }) => what === 'bytes'))
}

async function deleteBytes(store: Store, areaId: string, rows: readonly LeavingRow[]): Promise<void> {
  for (const row of rows) {
    for (const name of row.about as string[]) {
      if (name.endsWith('/')) await store.objects.deleteUnder(`${areaId}/${name}`)
      else await store.objects.delete(`${areaId}/${name}`)
    }
    await store.inArea(areaId, (tx) => endLeaving(tx, [row]), 'leaving.bytes')
  }
}
