/** How long the models take (SEE-1, #2194): the row of each call, what a run used, when the person saw the first word, and the numbers for the page of the models. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ModelMeasured, RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { randomFrom } from '../../testing/random.ts'
import * as store from '../index.ts'
import type { AreaTx } from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const CALLS = Number(process.env.MODEL_CALLS ?? 100_000)
const HOUR = 3_600_000

let t: TestStore
let owner: SQL
let releases: Record<string, string>
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releases = { finance: await addTestRelease(t.store, 'finance'), sales: await addTestRelease(t.store, 'sales') }
}, 30_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inArea = <T>(work: (tx: AreaTx) => Promise<T>, area = 'finance'): Promise<T> => t.store.inArea(area, work)

async function addRun(id: string, at: string | Date, { area = 'finance', workflow = 'refund', parentRunId }: { area?: string; workflow?: string; parentRunId?: string } = {}): Promise<string> {
  const made = new Date(at)
  await inArea(async (tx) => {
    const { caseId } = await store.takeCase(tx, { package: 'refunds', workflow, key: id, caseId: `case-${id}`, runId: id, until: made, at: made })
    await store.addRun(tx, { id, caseId, releaseId: releases[area]!, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'event', id: 'letters' }, input: { inline: {} }, at: made, ...(parentRunId && { parentRunId }) })
  }, area)
  return id
}
async function tell(runId: string, eventKey: string, at: string | Date, event: RunEvent, area = 'finance'): Promise<void> {
  const { caseId, releaseDigest } = await inArea(async (tx) => {
    const run = (await store.getRun(tx, runId))!
    return { caseId: run.caseId, releaseDigest: (await store.getRelease(tx, run.releaseId))!.digest }
  }, area)
  await new StoredRunRecord({ store: t.store, clock: { now: () => new Date(at) }, keys: KEYS }).append({ scope: { areaId: area, runId, caseId, releaseDigest }, eventKey, actor: { kind: 'agent', id: 'clerk' }, event })
}
const end = (id: string, at: string, area = 'finance') => inArea((tx) => store.moveRun(tx, id, { from: ['running'], to: 'done', at: new Date(at), output: { inline: {} } }), area)

type Usage = Extract<RunEvent, { type: 'model.called' }>['usage']
const USAGE: Usage = { input: 100, output: 40, cacheRead: 0, cacheWrite: 0, estimated: false }
const measured = (beganAt: string, more: Partial<ModelMeasured> = {}): ModelMeasured => ({
  beganAt: beganAt as ModelMeasured['beganAt'], ms: 2000, sentMs: 10, firstPieceMs: 400, firstWordMs: 500, writingMs: 1000, words: 30, thinking: 12, thinkingUsd: '0.0001', cached: 0, savedUsd: null, stopped: 'end_turn', tries: [{ connection: 'house', model: 'big', failure: null }], ...more,
})
const called = (times: ModelMeasured, { model = 'big', usage = {}, failure = null }: { model?: string; usage?: Partial<Usage>; failure?: string | null } = {}): RunEvent =>
  ({ type: 'model.called', v: 5, step: 'read', role: 'main', model: { connection: 'house', model, version: null }, usage: { ...USAGE, ...usage }, costUsd: '0.001', failure, measured: times }) as RunEvent
/** As the versions before wrote it. */
const old = (usage: Partial<Usage> = {}): RunEvent => ({ type: 'model.called', v: 1, step: 'read', role: 'main', model: { connection: 'house', model: 'big', version: null }, usage: { ...USAGE, ...usage }, costUsd: '0.001', failure: null })

const rowsOf = (runId: string) => owner`select number, at, role, connection, model, failure, ms, first_word_ms as word, writing_ms as writing, words, thinking::int as thinking, cached::int as cached from model_calls where run_id = ${runId} order by number`
const usedBy = async (runId: string) => (await owner`select tokens_in::int as input, tokens_cached::int as cached, tokens_out::int as output, tokens_thinking::int as thinking, first_word_ms::int as word from run_facts where run_id = ${runId}`)[0]
/** As the update finds an installation: the run has no facts, and nobody has counted it. */
async function countAgain(...ids: string[]): Promise<void> {
  for (const id of ids) {
    await owner`delete from model_calls where run_id = ${id}`
    await owner`delete from run_uses where run_id = ${id}`
    await owner`delete from run_facts where run_id = ${id}`
  }
  await inArea((tx) => store.countOldRuns(tx, ids))
}

describe('the row of a call', () => {
  test('has what was measured, once, also when the same event comes again', async () => {
    const id = await addRun('one', '2026-03-02T09:00:00Z')
    for (let time = 0; time < 2; time++) await tell(id, 'model/1', '2026-03-02T09:00:03Z', called(measured('2026-03-02T09:00:01Z', { cached: 60 }), { usage: { cacheRead: 60 } }))
    expect([...(await rowsOf(id))]).toEqual([{ number: 1, at: new Date('2026-03-02T09:00:03Z'), role: 'main', connection: 'house', model: 'big', failure: null, ms: 2000, word: 500, writing: 1000, words: 30, thinking: 12, cached: 60 }])
    expect(await usedBy(id)).toEqual({ input: 160, cached: 60, output: 40, thinking: 12, word: 1510 })
  })

  test('is there once when two programs write at the same moment, and no sum loses a call', async () => {
    const id = await addRun('together', '2026-03-02T09:00:00Z')
    // 10 calls, and each of them from two programs
    await Promise.all(Array.from({ length: 20 }, (_, n) => tell(id, `model/${n % 10}`, '2026-03-02T09:00:03Z', called(measured('2026-03-02T09:00:01Z', { cached: 5 }), { usage: { cacheRead: 5 } }))))
    expect([...(await rowsOf(id))].map((row) => (row as unknown as { number: number }).number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(await usedBy(id)).toEqual({ input: 1050, cached: 50, output: 400, thinking: 120, word: 1510 })
  })

  test('says of what the vendor does not tell that nobody knows it, and never 0', async () => {
    const id = await addRun('silent', '2026-03-02T09:00:00Z')
    await tell(id, 'model/1', '2026-03-02T09:00:03Z', called(measured('2026-03-02T09:00:01Z', { thinking: null, thinkingUsd: null, cached: null, firstWordMs: null, writingMs: null, words: 0 })))
    expect([...(await rowsOf(id))]).toMatchObject([{ word: null, writing: null, words: 0, thinking: null, cached: null }])
    expect(await usedBy(id)).toEqual({ input: 100, cached: null, output: 40, thinking: null, word: null })
    // one that tells it makes a sum of what was told
    await tell(id, 'model/2', '2026-03-02T09:00:06Z', called(measured('2026-03-02T09:00:04Z', { thinking: 0 })))
    expect(await usedBy(id)).toEqual({ input: 200, cached: 0, output: 80, thinking: 0, word: 4510 })
  })

  test('is not there for a call that was not measured, and the tokens count all the same', async () => {
    const id = await addRun('before', '2026-03-02T09:00:00Z')
    await tell(id, 'model/1', '2026-03-02T09:00:03Z', old({ cacheRead: 7, cacheWrite: 5 }))
    expect([...(await rowsOf(id))]).toEqual([])
    // 0 from a cache could mean before that nobody told it, and more than 0 was told
    expect(await usedBy(id)).toEqual({ input: 112, cached: 7, output: 40, thinking: null, word: null })
  })

  test('is there for a call that failed, also when no model was asked', async () => {
    const id = await addRun('failing', '2026-03-02T09:00:00Z')
    await tell(id, 'model/1', '2026-03-02T09:00:03Z', called(measured('2026-03-02T09:00:01Z', { firstWordMs: null, writingMs: null, words: 0, stopped: null }), { failure: 'unavailable' }))
    await tell(id, 'model/2', '2026-03-02T09:00:04Z', { ...called(measured('2026-03-02T09:00:04Z', { ms: 0, sentMs: null, firstPieceMs: null, firstWordMs: null, writingMs: null, words: 0, thinking: null, cached: null, tries: [] }), { failure: 'not_set_up' }), model: null } as RunEvent)
    expect([...(await rowsOf(id))]).toMatchObject([{ failure: 'unavailable', model: 'big' }, { failure: 'not_set_up', connection: '', model: '', ms: 0 }])
  })

  test('goes back with the event, when what the program did in the same moment fails', async () => {
    const id = await addRun('back', '2026-03-02T09:00:00Z')
    const before = await usedBy(id)
    const { caseId, digest } = await inArea(async (tx) => ({ caseId: (await store.getRun(tx, id))!.caseId, digest: (await store.getRelease(tx, releases.finance!))!.digest }))
    const record = new StoredRunRecord({ store: t.store, clock: { now: () => new Date('2026-03-02T09:00:03Z') }, keys: KEYS })
    await inArea(async (tx) => {
      await record.appendIn(tx, { scope: { areaId: 'finance', runId: id, caseId, releaseDigest: digest }, eventKey: 'model/1', actor: { kind: 'agent', id: 'clerk' }, event: called(measured('2026-03-02T09:00:01Z')) })
      throw new Error('killed')
    }).catch(() => {})
    expect([[...(await rowsOf(id))], await usedBy(id)]).toEqual([[], before])
  })

  test('puts the first word of a run where it was first, whatever the clock of the machine says', async () => {
    const id = await addRun('clock', '2026-03-02T09:00:00Z')
    await tell(id, 'model/1', '2026-03-02T09:00:30Z', called(measured('2026-03-02T09:00:20Z')))
    expect((await usedBy(id)).word).toBe(20_510)
    // a second one of another branch was faster
    await tell(id, 'model/2', '2026-03-02T09:00:31Z', called(measured('2026-03-02T09:00:05Z')))
    expect((await usedBy(id)).word).toBe(5_510)
    // the clock was set back in the middle: not before the run began
    await tell(id, 'model/3', '2026-03-02T08:00:00Z', called(measured('2026-03-02T07:59:58Z')))
    expect((await usedBy(id)).word).toBe(0)
    const ahead = await addRun('ahead', '2026-03-02T09:00:00Z')
    // and forward: not after the call was over
    await tell(ahead, 'model/1', '2026-03-02T09:00:04Z', called(measured('2026-03-02T11:00:00Z')))
    expect((await usedBy(ahead)).word).toBe(4_000)
  })
})

describe('a run from before', () => {
  test('gets the sums of all of its calls with its next one', async () => {
    const id = await addRun('goes-on', '2026-03-02T09:00:00Z')
    for (const n of [1, 2]) await tell(id, `model/${n}`, '2026-03-02T09:00:03Z', old({ cacheRead: n }))
    // as the migration leaves it
    await owner`update run_facts set tokens_in = null, tokens_out = null, tokens_cached = null where run_id = ${id}`
    await tell(id, 'model/3', '2026-03-02T09:00:09Z', called(measured('2026-03-02T09:00:07Z')))
    expect(await usedBy(id)).toEqual({ input: 303, cached: 3, output: 120, thinking: 12, word: 7510 })
  })

  test('is counted as if the tables had been there', async () => {
    const random = randomFrom(20261230)
    const ids: string[] = []
    for (let n = 0; n < 12; n++) {
      const id = await addRun(`count-${n}`, '2026-03-02T09:00:00Z', n % 3 === 0 ? { workflow: 'chat:clerk' } : {})
      ids.push(id)
      const calls = 1 + random.below(5)
      for (let call = 1; call <= calls; call++) {
        const told = random.below(2) === 0
        const word = random.below(10) < 7 ? random.below(900) : null
        await tell(id, `model/${call}`, `2026-03-02T09:0${call}:03Z`, random.below(10) < 3 ? old({ cacheRead: random.below(3) }) : called(
          measured(`2026-03-02T09:0${call}:00Z`, { thinking: told ? random.below(50) : null, cached: told ? random.below(50) : null, firstWordMs: word, writingMs: word === null ? null : 100 }),
          { model: random.pick(['big', 'small']), failure: random.below(5) === 0 ? 'unavailable' : null }))
      }
      if (n % 2 === 0) await end(id, '2026-03-02T10:00:00Z')
    }
    const before = [await Promise.all(ids.map(async (id) => [...(await rowsOf(id))])), await Promise.all(ids.map(usedBy))]
    expect(before[0]!.flat().length).toBeGreaterThan(5)
    await countAgain(...ids)
    expect([await Promise.all(ids.map(async (id) => [...(await rowsOf(id))])), await Promise.all(ids.map(usedBy))]).toEqual(before)
  })

  test('whose record was deleted says of its tokens that nobody knows them', async () => {
    const id = await addRun('forgotten', '2026-03-02T09:00:00Z')
    await tell(id, 'model/1', '2026-03-02T09:00:03Z', old())
    await end(id, '2026-03-02T09:00:04Z')
    await owner`delete from run_uses where run_id = ${id}`
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`delete from run_events where run_id = ${id}`
      await sql`update runs set record_deleted_by = 1 where id = ${id}`
    })
    await countAgain(id)
    expect(await usedBy(id)).toEqual({ input: null, cached: null, output: null, thinking: null, word: null })
  })
})

describe('an answer in a conversation', () => {
  const PERSON = 'ada'
  beforeAll(async () => {
    const at = new Date('2026-03-01T08:00:00Z')
    await t.store.asAdministrator((tx) => store.putPerson(tx, { id: PERSON, issuer: 'https://id.example.com', subject: PERSON, email: 'ada@acme.test', name: PERSON, at }))
  })
  async function talk(id: string, said: string): Promise<void> {
    await addRun(id, said, { workflow: 'chat:clerk' })
    await inArea(async (tx) => {
      const at = new Date(said)
      await store.addConversation(tx, { id: `talk-${id}`, personId: PERSON, package: 'refunds', agent: 'clerk', releaseId: releases.finance!, title: null, caseId: `case-${id}`, firstRunId: id, beginKey: id, keepMs: HOUR, at })
      await store.addTurn(tx, { conversationId: `talk-${id}`, number: 1, runId: id, key: 'first', body: 'digest', said: new Uint8Array([1]), at, isNewer: false })
    })
  }
  const shownAt = async (id: string) => (await owner`select first_shown_at as at from conversation_turns where run_id = ${id}`)[0].at as Date | null
  const show = (id: string, at: string) => inArea(async (tx) => store.noteFirstShown(tx, (await store.holdTurnOfRun(tx, id))!, new Date(at)))
  const answer = (id: string, at: string) => inArea((tx) => store.answerTurn(tx, { runId: id, answered: new Uint8Array([2]), tokens: 1, at: new Date(at) }))

  test('says when the person saw its first words, and the end of the run takes that and not when the model had them', async () => {
    await talk('shown', '2026-03-02T09:00:00Z')
    await tell('shown', 'model/1', '2026-03-02T09:00:03Z', called(measured('2026-03-02T09:00:01Z')))
    expect((await usedBy('shown')).word).toBe(1510)
    await show('shown', '2026-03-02T09:00:02Z')
    await show('shown', '2026-03-02T09:00:05Z')
    await answer('shown', '2026-03-02T09:00:06Z')
    expect(await shownAt('shown')).toEqual(new Date('2026-03-02T09:00:02Z'))
    await end('shown', '2026-03-02T09:00:06Z')
    expect((await usedBy('shown')).word).toBe(2000)
    await countAgain('shown')
    expect((await usedBy('shown')).word).toBe(2000)
    expect((await inArea((tx) => store.readTimesOfRun(tx, 'shown')))!.shownMs).toBe(2000)
  })

  test('was seen at once when nobody wrote it in pieces, and never before the message', async () => {
    await talk('whole', '2026-03-02T09:00:00Z')
    await answer('whole', '2026-03-02T09:00:06Z')
    await end('whole', '2026-03-02T09:00:06Z')
    expect([await shownAt('whole'), (await usedBy('whole')).word]).toEqual([new Date('2026-03-02T09:00:06Z'), 6000])
    await talk('early', '2026-03-02T09:00:00Z')
    await show('early', '2026-03-02T08:00:00Z')
    expect(await shownAt('early')).toEqual(new Date('2026-03-02T09:00:00Z'))
  })

  test('that never came has no first word', async () => {
    await talk('never', '2026-03-02T09:00:00Z')
    await end('never', '2026-03-02T09:00:06Z')
    expect([await shownAt('never'), (await usedBy('never')).word, (await inArea((tx) => store.readTimesOfRun(tx, 'never')))!.shownMs]).toEqual([null, null, null])
  })
})

describe('what the record says about the time of a run', () => {
  test('is of the run and everything that it has started, the oldest first', async () => {
    await addRun('outer', '2026-03-02T09:00:00Z')
    await addRun('inner', '2026-03-02T09:00:01Z', { parentRunId: 'outer' })
    await addRun('innermost', '2026-03-02T09:00:02Z', { parentRunId: 'inner' })
    await tell('outer', 'step.started:read', '2026-03-02T09:00:01Z', { type: 'step.started', v: 1, step: 'read', kind: 'read' })
    await tell('innermost', 'model/1', '2026-03-02T09:00:05Z', called(measured('2026-03-02T09:00:03Z')))
    await tell('inner', 'model/1', '2026-03-02T09:00:04Z', old())
    // what says nothing about the time is not read
    await tell('outer', 'noted', '2026-03-02T09:00:06Z', { type: 'model.level', v: 1, step: 'read', role: 'main', level: 'hard', by: 'rule', why: 'long', sure: null, lostUsd: null } as RunEvent)
    const read = (await inArea((tx) => store.readTimesOfRun(tx, 'outer')))!
    expect(read.runs.map(({ id, parentId }) => [id, parentId])).toEqual([['outer', null], ['inner', 'outer'], ['innermost', 'inner']])
    expect(read.events.map(({ runId, type }) => [runId, type])).toEqual([['outer', 'step.started'], ['inner', 'model.called'], ['innermost', 'model.called']])
    expect(read.events[2]!.details).toMatchObject({ measured: { ms: 2000, firstWordMs: 500 } })
    expect([read.isCut, read.shownMs]).toEqual([false, null])
    // asked about an inner one, it is a run of its own
    expect((await inArea((tx) => store.readTimesOfRun(tx, 'inner')))!.runs.map(({ id, parentId }) => [id, parentId])).toEqual([['inner', null], ['innermost', 'inner']])
    expect(await inArea((tx) => store.readTimesOfRun(tx, 'outer', { mostRuns: 2 }))).toMatchObject({ isCut: true, runs: [{ id: 'outer' }, { id: 'inner' }], events: [{ runId: 'outer' }, { runId: 'inner' }] })
    expect(await inArea((tx) => store.readTimesOfRun(tx, 'outer', { mostEvents: 1 }))).toMatchObject({ isCut: true, events: [{ runId: 'outer' }] })
    expect(await inArea((tx) => store.readTimesOfRun(tx, 'nobody'))).toBeNull()
    expect(await inArea((tx) => store.readTimesOfRun(tx, 'outer'), 'sales')).toBeNull()
  })
})

/** Rows as the trigger writes them, without the way there. */
async function addCalls(area: string, runId: string, calls: Array<{ at: string; ms?: number; word?: number | null; thinking?: number | null; model?: string; failure?: string | null; words?: number; writing?: number | null }>): Promise<void> {
  const [{ last }] = (await owner`select coalesce(max(number), 1000) as last from model_calls where run_id = ${runId}`) as [{ last: number }]
  for (const [i, { at, ms = 1000, word = 200, thinking = null, model = 'big', failure = null, words = 10, writing = 500 }] of calls.entries())
    await owner`insert into model_calls (area_id, run_id, number, at, role, connection, model, failure, ms, first_word_ms, writing_ms, words, thinking) values (${area}, ${runId}, ${last + 1 + i}, ${new Date(at)}, 'main', 'house', ${model}, ${failure}, ${ms}, ${word}, ${writing}, ${words}, ${thinking})`
}

describe('how long the models of an area take', () => {
  const times = (days: number, now: string, area = 'finance') => inArea((tx) => store.timesOfModels(tx, { days, now: new Date(now) }), area)

  test('is the half, 95 and 99 of 100, for all days and for each one', async () => {
    const id = await addRun('spread', '2026-04-10T09:00:00Z')
    // 1 to 100, in no order
    await addCalls('finance', id, Array.from({ length: 100 }, (_, n) => ({ at: '2026-04-10T10:00:00Z', word: ((n * 37) % 100) + 1, ms: 10 * (((n * 37) % 100) + 1), thinking: n < 10 ? n : null, words: 20, writing: 1000 })))
    await addCalls('finance', id, [{ at: '2026-04-09T10:00:00Z', word: null, ms: 7, writing: null, words: 0, failure: 'unavailable' }, { at: '2026-04-10T11:00:00Z', model: 'small', word: 3 }])
    const all = await times(7, '2026-04-10T12:00:00Z')
    expect(all.map(({ model, day }) => [model, day])).toEqual([['big', null], ['big', '2026-04-09'], ['big', '2026-04-10'], ['small', null], ['small', '2026-04-10']])
    expect(all[0]).toEqual({ connection: 'house', model: 'big', day: null, calls: 101, failed: 1, firstWord: { of: 100, half: 50, p95: 95, p99: 99 }, whole: { of: 101, half: 500, p95: 950, p99: 990 }, thinking: { of: 10, half: 4, p95: 9, p99: 9 }, wordsInSecond: 20 })
    // a day on which it wrote no word says so, and not 0
    expect(all[1]).toEqual({ connection: 'house', model: 'big', day: '2026-04-09', calls: 1, failed: 1, firstWord: null, whole: { of: 1, half: 7, p95: 7, p99: 7 }, thinking: null, wordsInSecond: null })
  })

  test('is by the days of the area, also on the day with 25 hours', async () => {
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'sales'`
    const id = await addRun('autumn', '2026-10-20T09:00:00Z', { area: 'sales' })
    // on 2026-10-25 the clocks go from 3 to 2: that day begins at 22:00 UTC and is over at 23:00 UTC
    await addCalls('sales', id, [{ at: '2026-10-24T21:59:59Z' }, { at: '2026-10-24T22:00:00Z' }, { at: '2026-10-25T00:30:00Z' }, { at: '2026-10-25T01:30:00Z' }, { at: '2026-10-25T22:59:59Z' }, { at: '2026-10-25T23:00:00Z' }])
    expect((await times(3, '2026-10-26T10:00:00Z', 'sales')).map(({ day, calls }) => [day, calls])).toEqual([[null, 6], ['2026-10-24', 1], ['2026-10-25', 4], ['2026-10-26', 1]])
  })

  test('is by the days of the area, also on the day with 23 hours', async () => {
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'sales'`
    const id = await addRun('days', '2026-03-20T09:00:00Z', { area: 'sales' })
    // on 2026-03-29 the clocks go from 2 to 3: that day begins at 23:00 UTC and is over at 22:00 UTC
    await addCalls('sales', id, [{ at: '2026-03-28T22:59:59Z' }, { at: '2026-03-28T23:00:00Z' }, { at: '2026-03-29T21:59:59Z' }, { at: '2026-03-29T22:00:00Z' }])
    const perDay = async (days: number, now: string) => (await times(days, now, 'sales')).map(({ day, calls }) => [day, calls])
    expect(await perDay(3, '2026-03-30T10:00:00Z')).toEqual([[null, 4], ['2026-03-28', 1], ['2026-03-29', 2], ['2026-03-30', 1]])
    expect(await perDay(2, '2026-03-30T10:00:00Z')).toEqual([[null, 3], ['2026-03-29', 2], ['2026-03-30', 1]])
    expect(await perDay(1, '2026-03-30T10:00:00Z')).toEqual([[null, 1], ['2026-03-30', 1]])
    expect(await perDay(1, '2026-03-31T10:00:00Z')).toEqual([])
    // what the clock of another program wrote ahead of this one comes when it is time
    expect(await perDay(1, '2026-03-29T12:00:00Z')).toEqual([[null, 1], ['2026-03-29', 1]])
  })

  test('calls that no page shows any more go, a page at a time, in their area alone, and what the run has used stays', async () => {
    await inArea(async (tx) => store.deleteOldModelCalls(tx, new Date('2100-01-01')))
    const [id, other] = [await addRun('old-calls', '2026-04-01T09:00:00Z'), await addRun('old-calls-sales', '2026-04-01T09:00:00Z', { area: 'sales' })]
    for (const hour of ['09', '10', '11', '12']) await tell(id, `call-${hour}`, `2026-04-01T${hour}:00:00Z`, called(measured(`2026-04-01T${hour}:00:00Z`)))
    await tell(other, 'call-09', '2026-04-01T09:00:00Z', called(measured('2026-04-01T09:00:00Z')), 'sales')
    const used = await usedBy(id)
    const remove = (before: string, limit?: number) => inArea((tx) => store.deleteOldModelCalls(tx, new Date(before), limit))
    const left = async () => (await rowsOf(id)).map(({ at }: { at: Date }) => at.toISOString().slice(11, 13))

    expect(await remove('2026-04-01T09:00:00Z')).toBe(0)
    expect(await remove('2026-04-01T12:00:00Z', 2)).toBe(2)
    expect(await left()).toEqual(['11', '12'])
    expect(await remove('2026-04-01T12:00:00Z', 2)).toBe(1)
    expect(await remove('2026-04-01T12:00:00Z', 2)).toBe(0)
    expect(await left()).toEqual(['12'])
    expect(await usedBy(id)).toEqual(used)
    expect(await rowsOf(other)).toHaveLength(1)

    // one that another program is deleting just now is left to it, and nobody waits
    await owner.begin(async (held) => {
      await held`select 1 from model_calls where run_id = ${id} for update`
      expect(await remove('2100-01-01')).toBe(0)
    })
    expect(await remove('2100-01-01')).toBe(1)
    // the run goes on, and its next call is counted with those that are gone
    await tell(id, 'call-13', '2026-04-01T13:00:00Z', called(measured('2026-04-01T13:00:00Z')))
    expect((await usedBy(id)).input).toBe(500)
  })

  test(`is there in under a second for ${CALLS} calls of a week`, async () => {
    const id = await addRun('many', '2026-06-01T09:00:00Z')
    await owner`insert into model_calls (area_id, run_id, number, at, role, connection, model, ms, first_word_ms, writing_ms, words, thinking)
      select 'finance', ${id}, i, ${new Date('2026-06-01T00:00:00Z')}::timestamptz + i * (interval '7 days' / ${CALLS}::int), 'main', 'house', (array['big', 'small', 'tiny'])[1 + i % 3], (i * 7919::bigint) % 20000, (i * 104729::bigint) % 3000, 900, 40, (i * 31::bigint) % 700 from generate_series(1, ${CALLS}::int) i`
    await owner`vacuum analyze model_calls`
    const took: number[] = []
    for (let time = 0; time < 5; time++) {
      const began = performance.now()
      const all = await times(7, '2026-06-07T23:59:59Z')
      took.push(performance.now() - began)
      expect(all).toHaveLength(24)
    }
    took.sort((a, b) => a - b)
    console.log(`[speed] ${CALLS} calls of a week: ${took[2]!.toFixed(0)} ms in the middle, ${took[4]!.toFixed(0)} ms at most`)
    expect(took[2]!).toBeLessThan(1000)
  }, 120_000)
})
