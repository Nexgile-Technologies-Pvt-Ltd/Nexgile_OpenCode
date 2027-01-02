/** What a run that ended in the middle has left in other systems: what the page says, and what the filter of the runs finds, against the same counted by hand. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type AttemptState, GOES_ON_AS_NEW } from '../../contracts/index.ts'
import * as store from '../index.ts'
import type { RunState } from '../runs.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const COUNT = 140
const AT = Date.parse('2027-01-02T08:00:00Z')

interface Run {
  id: string
  parent: string | null
  repeats: string | null
  state: RunState
  /** It is tried again by itself. */
  waits: boolean
}
interface Attempt {
  id: string
  run: string
  state: AttemptState
  contradiction: string | null
  /** An undo of a person. */
  undoes: string | null
  /** The run has taken it back itself. */
  makesUpFor: string | null
  at: number
}
let t: TestStore
let owner: SQL
const runs: Run[] = []
const attempts: Attempt[] = []
const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

let seed = 11
const any = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
const oneOf = <T>(all: readonly T[]): T => all[any(all.length)]!

async function addAttempt(one: Omit<Attempt, 'id' | 'at'>): Promise<Attempt> {
  const number = attempts.length
  const made = { ...one, id: `a-${String(number).padStart(4, '0')}`, at: AT + number * 1000 }
  const [claimed, over] = [new Date(made.at - 500), ['done', 'failed'].includes(one.state) ? new Date(made.at) : null]
  await owner`
    insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_digest, input_canonical, is_repeatable, state, sends, settled_by, error, contradiction, undoes, makes_up_for, note, claimed_at, changed_at, sent_at, ended_at)
    values ('finance', ${made.id}, ${one.run}, (select case_id from runs where id = ${one.run}), 'r', ${made.id}, ${one.undoes ?? one.makesUpFor ? 'cancel' : 'book'}, ${made.id}, ${JSON.stringify([one.run, `INV-${number}`])}::text::jsonb, '{}'::jsonb, 'd', 'c', false, ${one.state},
      ${one.state === 'claimed' ? 0 : 1}, ${over && 'answer'}, ${one.state === 'failed' ? '{"code":"no","message":"no"}' : null}::text::jsonb, ${one.contradiction && JSON.stringify({ kind: one.contradiction })}::text::jsonb, ${one.undoes}, ${one.makesUpFor},
      ${JSON.stringify({ forPerson: one.undoes ? 'otto' : null })}::text::jsonb, ${claimed}, ${over ?? claimed}, ${one.state === 'claimed' ? null : claimed}, ${over})`
  attempts.push(made)
  return made
}

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  const releaseId = await addTestRelease(t.store, 'finance')
  await owner`alter table action_attempts disable trigger user`
  await owner`alter table run_series drop constraint run_series_area_id_trigger_id_fkey`
  for (let i = 0; i < COUNT; i++) {
    const before = runs[any(Math.max(1, runs.length))]
    const way = before ? any(4) : 0
    const run: Run = { id: await addTestRun(t.store, 'finance', { releaseId, at: new Date(AT) }), parent: way === 1 || way === 2 ? before!.id : null, repeats: way === 3 ? before!.id : null, state: oneOf(['running', 'done', 'failed', 'canceled', 'overdue'] as const), waits: any(12) === 0 }
    await owner`update runs set parent_run_id = ${run.parent}, repeats_run_id = ${run.repeats}, origin_run_id = ${run.repeats}, origin_at = ${run.repeats && new Date(AT)}, state = ${run.state}, ended_at = ${run.state === 'running' ? null : new Date(AT)},
      error = ${run.state === 'failed' ? '{"code":"x","message":"x"}' : null}::text::jsonb where id = ${run.id}`
    if (run.waits) await owner`insert into run_series (area_id, id, run_id, trigger_id, planned_at, setting, state, next_at, changed_at) values ('finance', ${run.id}, ${run.id}, 'by-hand', ${new Date(AT)}, '{}'::jsonb, 'waits', ${new Date(AT + 3_600_000)}, ${new Date(AT)})`
    runs.push(run)
    for (let j = any(3); j > 0; j--) {
      const first = await addAttempt({ run: run.id, state: oneOf(['claimed', 'sent', 'done', 'done', 'done', 'failed', 'unknown'] as const), contradiction: null, undoes: null, makesUpFor: null })
      if (any(6) === 0 && (first.state === 'done' || first.state === 'failed')) {
        first.contradiction = first.state === 'done' ? oneOf(['did_not_happen', 'more_than_once']) : 'happened_after_all'
        await owner`update action_attempts set contradiction = ${JSON.stringify({ kind: first.contradiction })}::text::jsonb where id = ${first.id}`
      }
      if (any(4) === 0) await addAttempt({ run: run.id, state: oneOf(['done', 'done', 'failed', 'unknown'] as const), contradiction: null, undoes: first.id, makesUpFor: null })
      // by the run itself, or by the one around it: its steps of `on_failure` clean up what the inner run has done
      if (any(3) === 0) {
        const back = await addAttempt({ run: run.parent !== null && any(2) === 0 ? run.parent : run.id, state: oneOf(['done', 'done', 'failed', 'unknown'] as const), contradiction: null, undoes: null, makesUpFor: first.id })
        // and a person took that back: then the first one stands there again
        if (back.state === 'done' && any(4) === 0) await addAttempt({ run: back.run, state: oneOf(['done', 'done', 'unknown'] as const), contradiction: null, undoes: back.id, makesUpFor: null })
      }
    }
  }
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const runOf = (id: string): Run => runs.find((one) => one.id === id)!
/** The run, what it has started and what it repeats, with what those have started. */
function below(id: string): Set<string> {
  const found = new Set([id])
  for (let before = 0; before !== found.size; ) {
    before = found.size
    for (const run of runs) {
      if (run.parent !== null && found.has(run.parent)) found.add(run.id)
      if (found.has(run.id) && run.repeats !== null) found.add(run.repeats)
    }
  }
  return found
}
const above = (id: string): string[] => [id, ...(runOf(id).parent === null ? [] : above(runOf(id).parent!))]
const isThere = ({ state, contradiction }: Attempt): boolean => contradiction === 'happened_after_all' || (contradiction !== 'did_not_happen' && ['done', 'sent', 'unknown'].includes(state))
const ofRun = (id: string): Attempt[] => attempts.filter((one) => below(id).has(one.run) && one.undoes === null && one.makesUpFor === null && isThere(one)).reverse()
const isUndone = ({ id }: Attempt): boolean => attempts.some(({ undoes, state }) => undoes === id && state === 'done')
const backsOf = ({ id }: Attempt): Attempt[] => attempts.filter((one) => one.state !== 'failed' && (one.undoes === id || (one.makesUpFor === id && !isUndone(one))))
const isBack = (one: Attempt): boolean => backsOf(one).some(({ state }) => state === 'done')

test('each run says what it has done outside, the last first, what of it was taken back and by whom', async () => {
  let taken = 0
  for (const { id } of runs) {
    const mine = ofRun(id)
    const found = await inFinance((tx) => store.listActionsOfRun(tx, id))
    expect(found.actions.map((one) => one.id)).toEqual(mine.map((one) => one.id).slice(0, 50))
    // which work it was, without our own number of the run
    expect(found.actions.map(({ about }) => about)).toEqual(mine.map((one) => [`INV-${attempts.indexOf(one)}`]).slice(0, 50))
    expect(found.numbers).toEqual({
      stand: mine.filter((one) => (one.state === 'done' || one.contradiction !== null) && !isBack(one)).length, unknown: mine.filter((one) => one.state === 'unknown' && !isBack(one)).length,
      atWork: mine.filter(({ state }) => state === 'sent').length, takenBack: mine.filter(isBack).length,
    })
    for (const [index, { takenBack }] of found.actions.entries()) {
      const backs = backsOf(mine[index]!)
      if (backs.length === 0) expect(takenBack).toBeNull()
      else {
        const back = backs.find(({ id: one }) => one === takenBack?.id)!
        expect({ state: takenBack!.state === 'done', by: takenBack!.by, person: takenBack!.person, action: takenBack!.action }).toEqual({ state: backs.some(({ state }) => state === 'done'), by: back.undoes === null ? 'run' : 'person', person: back.undoes === null ? null : 'otto', action: 'cancel' })
        taken++
      }
    }
  }
  expect(taken).toBeGreaterThan(20)
})

test('the filter finds the runs that ended in the middle, that nobody goes on with, and that have left something', async () => {
  const goesOn = (id: string): boolean => above(id).some((one) => runOf(one).waits || runs.some(({ repeats }) => repeats === one))
  const isMiddle = ({ state }: Run): boolean => ['failed', 'canceled', 'overdue'].includes(state)
  // one inside of another run that is open or has ended in the middle is a part of that one
  const isWhole = ({ parent }: Run): boolean => parent === null || runOf(parent).state === 'done'
  const stands = runs.filter((run) => isWhole(run) && ofRun(run.id).some((one) => !isBack(one)))
  const left = stands.filter((run) => isMiddle(run) && !goesOn(run.id)).map(({ id }) => id)
  const ids = (ask: object): Promise<string[]> => inFinance((tx) => store.findRuns(tx, { limit: 200, ...ask }))
  expect((await ids({ has: 'left' })).sort()).toEqual([...left].sort())
  expect((await ids({ asks: [{ by: 'has', any: ['left'], not: true }] })).sort()).toEqual(runs.map(({ id }) => id).filter((id) => !left.includes(id)).sort())
  expect((await ids({ has: 'half_done' })).sort()).toEqual(stands.filter(({ state }) => state === 'running').map(({ id }) => id).sort())
  for (const { id } of runs) expect(await inFinance((tx) => store.isWorkTakenOn(tx, id))).toBe(goesOn(id))
  // the mixture has something of each kind
  const middle = runs.filter(isMiddle)
  expect([left.length > 8, middle.some((run) => !isWhole(run) && !goesOn(run.id) && ofRun(run.id).some((one) => !isBack(one))), middle.some(({ id }) => goesOn(id) && ofRun(id).some((one) => !isBack(one))), middle.some(({ id }) => ofRun(id).length > 0 && ofRun(id).every(isBack)), middle.some(({ id }) => ofRun(id).length === 0)]).toEqual([true, true, true, true, true])
})

test('of more actions than somebody asks for, the numbers still count all', async () => {
  const { id } = runs.reduce((most, one) => (ofRun(one.id).length > ofRun(most.id).length ? one : most))
  const all = ofRun(id)
  const { actions, numbers } = await inFinance((tx) => store.listActionsOfRun(tx, id, 2))
  expect(actions.map((one) => one.id)).toEqual(all.slice(0, 2).map((one) => one.id))
  expect(numbers.stand + numbers.unknown + numbers.atWork + numbers.takenBack).toBe(all.length)
  expect(all.length).toBeGreaterThan(3)
  expect(await inFinance((tx) => store.listActionsOfRun(tx, 'nobody'))).toEqual({ actions: [], numbers: { stand: 0, unknown: 0, atWork: 0, takenBack: 0 } })
})

test('before a stop ends runs: how many it covers, and how many of them have done something already', async () => {
  await owner`update runs set workflow = 'letters' where id in (select jsonb_array_elements_text(${JSON.stringify(runs.filter((_, index) => index % 3 === 0).map(({ id }) => id))}::text::jsonb))`
  const inLetters = (id: string): boolean => runs.findIndex((one) => one.id === id) % 3 === 0
  const byHand = (isCovered: (id: string) => boolean) => {
    const isEnded = ({ id, state }: Run): boolean => state === 'running' && isCovered(id)
    // an inner one ends with the one around it
    const ended = runs.filter((run) => isEnded(run) && (run.parent === null || !isEnded(runOf(run.parent))))
    return { runs: ended.length, begun: ended.filter(({ id }) => ofRun(id).some((one) => !isBack(one))).length }
  }
  const count = (covers: store.CoversRuns, target = '') => inFinance((tx) => store.countHalfDone(tx, { covers, target }))
  const [{ release_id: release }] = (await owner`select release_id from runs limit 1`) as [{ release_id: string }]
  const all = byHand(() => true)
  expect([await count('area'), await count('release', release), await count('workflow', 'letters')]).toEqual([all, all, byHand(inLetters)])
  for (const { id } of runs.slice(0, 30)) expect(await count('run', id)).toEqual(byHand((one) => one === id))
  expect([await count('run', 'nobody'), await count('workflow', 'nothing'), await count('release', 'none')]).toEqual(Array(3).fill({ runs: 0, begun: 0 }))
  expect(all.begun > 3 && all.runs - all.begun > 3).toBe(true)
  await owner`update runs set workflow = 'refund'`
})

test('after it: those that it has ended, and how many of them have left something', async () => {
  const setAt = new Date(AT + 1_000_000)
  const canceled = runs.filter(({ state }) => state === 'canceled')
  const [mine, others] = [canceled.filter((_, index) => index % 2 === 0), canceled.filter((_, index) => index % 2 === 1)]
  for (const [stop, ended] of [['stop-1', mine], ['stop-2', others]] as const)
    for (const { id } of ended)
      await owner`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${id}, 1, ${`run.stopped:${stop}`}, ${new Date(AT + 2_000_000)}, 'run.stopped', 1, 'system', 'r', '{}'::jsonb, ${'d'.repeat(64)})`
  const goesOn = (id: string): boolean => above(id).some((one) => runOf(one).waits || runs.some(({ repeats }) => repeats === one))
  const left = mine.filter(({ id }) => !goesOn(id) && ofRun(id).some((one) => !isBack(one)))
  expect(await inFinance((tx) => store.countEndedBy(tx, { id: 'stop-1', setAt }))).toEqual({ runs: mine.length, left: left.length })
  expect(await inFinance((tx) => store.countEndedBy(tx, { id: 'stop-3', setAt }))).toEqual({ runs: 0, left: 0 })
  expect(left.length).toBeGreaterThan(0)
})

test('of each step: where it began, what is over, and what failed, by its last attempt', async () => {
  const at = new Date(AT)
  const id = await addTestRun(t.store, 'finance', { releaseId: await addTestRelease(t.store, 'finance', '2.0.0'), at })
  const step = (key: string, state: 'running' | 'done' | 'failed' | 'skipped' | 'canceled', more: { attempt?: number; input?: store.Kept; kind?: string } = {}) =>
    inFinance(async (tx) => {
      const { attempt = 1, input, kind = 'action' } = more
      await store.startStep(tx, { runId: id, key, step: key.split('/')[0]!, kind, attempt, at: new Date(AT + attempt), ...(input && { input }) })
      if (state !== 'running') await store.endStep(tx, { runId: id, key, attempt, state, at, ...(state === 'failed' && { error: { code: 'x', message: 'x' } }) })
    })
  // a list of four, of which three have begun: one is done at the second try, one has failed, and one goes on
  await step('all', 'running', { kind: 'each', input: { inline: { items: 4 } } })
  await step('book/1', 'failed')
  await step('book/1', 'done', { attempt: 2 })
  await step('book/2', 'failed')
  await step('book/3', 'running')
  // one that failed after its action was sent: nobody knows whether it happened, and it is not one that was never done
  await step('mail/1', 'failed')
  await addAttempt({ run: id, state: 'unknown', contradiction: null, undoes: null, makesUpFor: null })
  await owner`update action_attempts set request_key = 'mail/1' where run_id = ${id}`
  // done, and once more with other data, which went on when the run ended
  await step('pay', 'done')
  await step('pay/back-1', 'canceled', { attempt: 2 })
  await step('tell', 'skipped')
  await step('size/1', 'done', { kind: 'choose', input: { inline: { branch: 'small' } } })
  await step('size/2', 'done', { kind: 'choose', input: { inline: { branch: 'otherwise' } } })
  await step('size/3', 'done', { kind: 'choose', input: { inline: { branch: 'small' } } })
  const places = await inFinance((tx) => store.placesOfSteps(tx, id, ['all', 'book', 'mail', 'pay', 'tell', 'size', 'never']))
  const none = { failed: 0, items: 0, branches: [] }
  expect(places.sort((a, b) => a.step.localeCompare(b.step))).toEqual([
    { ...none, step: 'all', begun: 1, over: 0, items: 4 },
    { ...none, step: 'book', begun: 3, over: 1, failed: 1 },
    { ...none, step: 'mail', begun: 1, over: 1 },
    { ...none, step: 'pay', begun: 1, over: 0 },
    { ...none, step: 'size', begun: 3, over: 3, branches: ['otherwise', 'small'] },
    { ...none, step: 'tell', begun: 1, over: 1 },
  ])
  expect(await inFinance((tx) => store.placesOfSteps(tx, id, []))).toEqual([])
})

test('a run that ended only for a new one to go on with its work is not left behind, as long as somebody can still begin that one', async () => {
  // the filter above has looked at all runs: these come after it
  const add = async (workflow: string, parent: string | null = null): Promise<string> => {
    const id = await addTestRun(t.store, 'finance', { at: new Date(AT) })
    await owner`update runs set state = 'canceled', ended_at = ${new Date(AT + 60_000)}, error = ${JSON.stringify({ code: GOES_ON_AS_NEW, message: 'A new one goes on' })}::text::jsonb, workflow = ${workflow}, parent_run_id = ${parent} where id = ${id}`
    await addAttempt({ run: id, state: 'done', contradiction: null, undoes: null, makesUpFor: null })
    return id
  }
  const [between, over, answered, outer] = [await add('refund'), await add('refund'), await add('chat:clerk'), await add('refund')]
  for (const [id, doneAt] of [[between, null], [over, new Date(AT + 90_000)]] as const) {
    await owner`insert into held_runs (area_id, stop_id, run_id, release, passes, by_id, reason, asked_at, next_at, done_at) values ('finance', 'stop-1', ${id}, 'today', true, 'otto', 'It is repaired', ${new Date(AT + 50_000)}, null, ${doneAt})`
  }
  // a step that is done has started its run anew
  await owner`update runs set state = 'done', error = null where id = ${outer}`
  const inner = await add('refund', outer)
  const found = await inFinance((tx) => store.findRuns(tx, { limit: 200, has: 'left' }))
  expect([between, over, answered, inner].map((id) => found.includes(id))).toEqual([false, true, false, false])
  expect(await Promise.all([between, over, answered, inner].map((id) => inFinance((tx) => store.isWorkTakenOn(tx, id))))).toEqual([true, false, true, true])
})
