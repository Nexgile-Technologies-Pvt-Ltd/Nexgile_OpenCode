/**
 * Made-up workflows behind the real gateway, repeated from each of their steps (FLW-10): people say yes or no again, and what an action rests on is
 * read again before it. The books of the finance system say what was really done: whatever is repeated, and however often, nothing is booked twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { expected } from '../../interpreter/__tests__/random-workflows.ts'
import { placeOfKey } from '../../interpreter/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { MadeUpFinance, paidBy } from '../../runs/__tests__/made-up-finance.ts'
import { fatesOf, MadeUpPlay, type Playing, stepsOf } from '../../runs/__tests__/made-up-play.ts'
import { innerRunId } from '../../runs/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import type { StepRow } from '../../store/index.ts'
import { lastSteps } from '../before.ts'

let w: RunsWorld
let finance: MadeUpFinance
let p: MadeUpPlay
beforeAll(async () => {
  w = await RunsWorld.open()
  finance = new MadeUpFinance(w)
  p = new MadeUpPlay(w, finance)
}, 30_000)
afterAll(() => w?.drop())

const statesOf = (rows: readonly StepRow[]) => Object.fromEntries([...lastSteps(rows)].map(([key, { state }]) => [key, state]))
const booksOf = async (runIds: readonly string[], run: Playing) =>
  Object.fromEntries(stepsOf(run.made).filter(({ kind }) => kind === 'action').map(({ id }) => [id, runIds.reduce((sum, runId) => sum + finance.timesBooked(runId, id), 0)]))

let [repeated, taken, asked] = [0, 0, 0]

/** Repeats each of these runs from its step with this number, and waits until all are over. Null: the run has no more steps. */
async function repeatAll(runs: readonly Playing[], nth: number, all: Map<string, string[]>, meanwhile?: () => Promise<void>): Promise<number> {
  const again: Array<{ run: Playing; rows: StepRow[]; key: string; before: Record<string, string>; next: Playing }> = []
  for (const run of runs) {
    // what was done because of a failure keeps its row when that was repaired, and belongs to the run no more
    const before = expected(run.made, fatesOf(run), paidBy(run.made)).steps
    const rows = await w.steps(run.runId)
    const key = Object.keys(before).toSorted()[nth]
    if (key === undefined) continue
    const look = await w.repeats.look({ areaId: 'finance', runId: run.runId, step: key })
    if (look.kind === 'refused') throw new Error(`${run.made.seed} ${key}: ${look.message}`)
    expect({ seed: run.made.seed, key, whyNot: look.whyNot }).toEqual({ seed: run.made.seed, key, whyNot: null })
    // the names of the new run and of those inside of it are known before anything of it is asked for
    const next = p.again(run, innerRunId(run.runId, `repeated by otto: ${key}`))
    const started = await w.repeats.start({ areaId: 'finance', runId: run.runId, step: key, reason: 'Once more.', by: 'otto', idempotencyKey: key })
    expect({ seed: run.made.seed, key, started }).toEqual({ seed: run.made.seed, key, started: { kind: 'started', runId: next.runId, isNew: true } })
    all.get(run.runId)!.push(next.runId)
    again.push({ run, rows, key, before, next })
    taken += look.takenCount
    if (look.again.some(({ asks }) => asks)) asked++
  }
  await p.accompany(again.map(({ next }) => next), meanwhile ?? (async () => {}))
  for (const { run, rows: first, key, before, next } of again) {
    const about = { seed: run.made.seed, key }
    const rows = await w.steps(next.runId)
    const now = statesOf(rows)
    expect({ ...about, result: (await w.over(next.runId)).result }).toEqual({ ...about, result: (await w.over(run.runId)).result })
    // what is not told stands inside of a loop that was taken over as one
    const over = new Set(rows.filter(({ takenFrom }) => takenFrom !== null).map((row) => row.key))
    expect({ ...about, now: { ...before, ...now } }).toEqual({ ...about, now: before })
    for (const missing of Object.keys(before).filter((one) => !(one in now))) expect({ ...about, missing, isInLoop: placeOfKey(missing)!.loops.length > 0 && over.size > 0 }).toEqual({ ...about, missing, isInLoop: true })
    expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId: next.runId })).problem).toBeNull()
    // in the books it stands once, in whichever of the runs it was done
    const books = await booksOf(all.get(run.runId)!, run)
    expect({ ...about, twice: Object.entries(books).filter(([, times]) => times > 1) }).toEqual({ ...about, twice: [] })
    const isDone = (id: string) => first.some(({ key, state }) => key.split('/')[0] === id && state === 'done')
    expect({ ...about, books }).toEqual({ ...about, books: Object.fromEntries(Object.keys(books).map((id) => [id, isDone(id) ? 1 : 0])) })
  }
  repeated += again.length
  return again.length
}

test('100 of them, each repeated from every one of its steps: the same end, and in the books everything stands once', async () => {
  const runs = await p.play(Array.from({ length: 100 }, (_, at) => 25_000 + at))
  const all = new Map(runs.map(({ runId }) => [runId, [runId]]))
  for (let nth = 0; (await repeatAll(runs, nth, all)) > 0; ) nth++
  console.log({ repeated, taken, asked })
  expect(repeated).toBeGreaterThan(500)
}, 600_000)
