/**
 * "A colleague will call you on Friday", and on Friday nobody knows of it (#2215, docs/agents/promises.md): what is written down when something leaves, who
 * has it, and what a person says, on PostgreSQL.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { AREA, PETRA, type RequestsWorld, requestsWorld } from '../../person-requests/__tests__/world.ts'
import { deletePersonalData } from '../../record/index.ts'
import { deleteOldPromises, listPromisesDue, type PromiseList } from '../../store/index.ts'
import { type LeavingAction, PromiseDesk, Promises, type PromisesOptions } from '../index.ts'

let x: RequestsWorld
let desk: PromiseDesk
let ledger: PostgresLedger
/** A Monday, ten o'clock in Berlin. */
let at: Date
beforeEach(async () => {
  x = await requestsWorld()
  at = new Date('2027-01-04T09:00:00Z')
  ledger = new PostgresLedger({ store: x.w.t.store, now: () => at, keys: KEYS })
  desk = new PromiseDesk(options())
})
afterEach(() => x?.drop())

const options = (more: Partial<PromisesOptions> = {}): PromisesOptions => ({
  store: x.w.t.store, clock: { now: () => at }, keys: KEYS, content: { reveal: async ({ value }) => ({ value }) as never }, isOn: () => true, timeZoneOf: () => 'Europe/Berlin',
  worksOn: (_, day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()), ...more,
})
const TEXT = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } } }
const CALL = 'Thank you for your letter. A colleague will call you on Friday. Kind regards'
let count = 0
/** An action of a run: it leaves, and comes to this end. */
async function does(scope: RunScope, id: string, input: JsonObject, { end = 'done', promises = new Promises(options()), schema = TEXT, ...more }: { end?: 'done' | 'failed' | 'unknown' | null; promises?: Promises } & Partial<LeavingAction> = {}): Promise<string> {
  const also = await promises.ofAction(scope, { id, title: id, schema, input, shown: input, ...more })
  const key = `a/${++count}`
  const taken = await ledger.claim({ scope, requestKey: key, actionId: id, key: [key], input, keyIsSent: false, limits: [] }, also ? { also } : {})
  if (taken.kind !== 'claimed') throw new Error(taken.kind)
  const { attemptId } = taken.attempt
  if (end === null) return attemptId
  await ledger.send(AREA, attemptId)
  const problem = { code: 'no', message: 'no' } as never
  await ledger.settle(AREA, attemptId, end === 'done' ? { state: 'done', output: {} } : { state: end, problem })
  return attemptId
}
const mails = (scope: RunScope, text = CALL, more: Parameters<typeof does>[3] = {}) => does(scope, 'send-mail', { to: 'anna@example.test', text }, more)
const ends = async ({ runId }: RunScope) => void (await x.w.sql`update runs set state = 'done', ended_at = now() where id = ${runId}`)
/** Another run in the same case. */
async function again(scope: RunScope): Promise<RunScope> {
  const next = await x.addCase({ text: 'again' }, true)
  await x.w.sql`update runs set case_id = ${scope.caseId} where id = ${next.runId}`
  return { ...next, caseId: scope.caseId }
}
const list = async (which: PromiseList = 'nobody') => (await desk.list(AREA, { list: which, after: null, limit: 50 })).promises
const inShort = async (which: PromiseList = 'nobody') => (await list(which)).map(({ what, dueOn }) => `${what} ${dueOn}`)
const later = (hours: number) => void (at = new Date(at.getTime() + hours * 3_600_000))

describe('what is written down', () => {
  test('the sentence, its day and the run, once the letter went out and its run is over', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await mails(scope)
    // the run can still do it itself
    expect([await inShort(), await inShort('held')]).toEqual([[], ['answer 2027-01-08']])
    await ends(scope)
    const [one, ...more] = await list()
    expect(more).toEqual([])
    expect(one).toMatchObject({ what: 'answer', dueOn: '2027-01-08', saysDay: true, caseId: scope.caseId, runId: scope.runId, action: 'send-mail', said: 'A colleague will call you on Friday.', done: null, openRun: null, state: 'open', isLate: false })
    expect(one!.madeAt).toEqual(at)
    // no word of it in the database, and none of who got it
    const rows = JSON.stringify(await x.w.sql`select * from promises`)
    for (const word of ['colleague', 'anna', Buffer.from('colleague').toString('hex')]) expect(rows).not.toContain(word)
  })

  test('days that are counted have the working days of the area, and "we will get back to you" the third of them', async () => {
    const scope = await x.addCase({ text: 'x' })
    await mails(scope, 'We will get back to you. We will refund you within five working days.', { promises: new Promises(options({ worksOn: (_, day) => day !== '2027-01-06' && options().worksOn(AREA, day) })) })
    expect(await list()).toMatchObject([{ what: 'answer', dueOn: '2027-01-08', saysDay: false }, { what: 'money', dueOn: '2027-01-12', saysDay: true }])
  })

  test('the day is the one where the area is', async () => {
    at = new Date('2027-01-04T23:30:00Z')
    await mails(await x.addCase({ text: 'x' }), 'We will call you tomorrow.')
    expect(await inShort()).toEqual(['answer 2027-01-06'])
  })

  test('nothing of a letter that did not go out, of one without a promise, of a test, or in an area without the page', async () => {
    const scope = await x.addCase({ text: 'x' })
    await mails(scope, CALL, { end: 'failed' })
    await mails(scope, CALL, { end: null })
    await mails(scope, 'Your parcel comes on Friday.')
    await does(scope, 'create-ticket', { text: CALL })
    expect(await new Promises(options({ isOn: () => false })).ofAction(scope, { id: 'send-mail', title: '', schema: TEXT, input: { text: CALL }, shown: { text: CALL } })).toBeNull()
    const test = await x.addCase({ text: 'x' })
    await x.w.sql`update runs set is_test = true where id = ${test.runId}`
    await mails(test)
    expect([await inShort(), await inShort('held')]).toEqual([[], []])
    await mails(test, CALL, { promises: new Promises(options({ countsTests: true })) })
    expect(await inShort()).toEqual(['answer 2027-01-08'])
  })

  test('a letter of which nobody knows whether it went out counts, and one that somebody saw arrive after all too', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
    await mails(a, CALL, { end: 'unknown' })
    const failed = await mails(b, CALL, { end: 'failed' })
    expect(await list()).toHaveLength(1)
    await x.w.sql`update action_attempts set contradiction = ${{ kind: 'happened_after_all' }} where id = ${failed}`
    expect(await list()).toHaveLength(2)
  })

  test('the same one twice in a run is one, and the next letter of the same day is another one', async () => {
    const scope = await x.addCase({ text: 'x' })
    await mails(scope)
    await mails(scope)
    expect(await list()).toHaveLength(1)
    const next = await again(scope)
    await mails(next)
    await ends(next)
    // the first one is in the hands of the second letter, and nobody has the second one
    expect([(await list()).map(({ runId }) => runId), (await list('held')).map(({ runId, done }) => [runId, done?.runId])]).toEqual([[next.runId], [[scope.runId, next.runId]]])
  })

  test('after a letter that failed, the one that went out counts', async () => {
    const scope = await x.addCase({ text: 'x' })
    await mails(scope, CALL, { end: 'failed' })
    await mails(scope)
    expect(await list()).toHaveLength(1)
  })

  test('the answer of a conversation, which goes out without an action', async () => {
    const scope = await x.addCase({ text: 'x' })
    const promises = new Promises(options())
    const found = promises.ofAnswer(AREA, 'I have passed this on. Somebody will call you tomorrow.')
    await x.w.t.store.inArea(AREA, (tx) => promises.writeAnswer(tx, scope, found, []))
    expect(await list()).toMatchObject([{ what: 'answer', dueOn: '2027-01-05', action: null, said: 'Somebody will call you tomorrow.' }])
    expect(new Promises(options({ isOn: () => false })).ofAnswer(AREA, CALL)).toEqual([])
  })
})

describe('who has it', () => {
  test('whoever made the order before the letter, or behind it in the same run', async () => {
    const SEND = 'We will send you a new lamp on Friday.'
    const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
    await does(a, 'create-order', { article: 'LAMP-2' })
    await mails(a, SEND)
    await mails(b, SEND)
    await does(b, 'create-order', { article: 'LAMP-2' })
    await does(c, 'label-mail', { label: 'done' })
    await mails(c, SEND)
    await does(c, 'archive-mail', {})
    expect((await list()).map(({ runId }) => runId)).toEqual([c.runId])
    expect((await list('held')).map(({ runId, done }) => [runId, done?.action])).toEqual([[a.runId, 'create-order'], [b.runId, 'create-order']])
  })

  test('not when that failed, was taken back, or was done long before', async () => {
    const SEND = 'We will send you a new lamp on Friday.'
    const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
    await mails(a, SEND)
    await does(a, 'create-order', {}, { end: 'failed' })
    await mails(b, SEND)
    const order = await does(b, 'create-order', {})
    expect(await inShort('held')).toEqual(['send 2027-01-08'])
    const undo = await does(b, 'cancel-order', {})
    await x.w.sql`update action_attempts set undoes = ${order} where id = ${undo}`
    await does(c, 'create-order', {})
    later(2)
    const next = await again(c)
    await mails(next, SEND)
    await ends(next)
    expect((await list()).map(({ runId }) => runId).sort()).toEqual([a.runId, b.runId, next.runId].sort())
    // what did not work is done once more
    await does(a, 'create-order', {})
    expect((await list('held')).map(({ runId }) => runId)).toEqual([a.runId])
  })

  test('of a call, the ticket that names the day; any other one when it comes later', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
    await does(a, 'create-task', { text: 'Call Anna', due: '2027-01-08' })
    await mails(a)
    await does(b, 'create-task', { text: 'Anna waits' })
    await mails(b)
    expect((await list()).map(({ runId }) => runId)).toEqual([b.runId])
    later(1)
    await does(b, 'create-task', { text: 'Anna waits' })
    expect(await list()).toEqual([])
  })

  test('what was done is gone from the list when its day is over, and a run that is still open then has not done it', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }, true)]
    await does(a, 'create-task', { due: '2027-01-08' })
    await mails(a)
    await mails(b)
    expect(await list('held')).toHaveLength(2)
    later(5 * 24)
    expect(await list('held')).toEqual([])
    expect(await list()).toMatchObject([{ runId: b.runId, openRun: b.runId, isLate: true }])
  })

  test('all in pages, the nearest day first, with how many are over', async () => {
    for (let n = 0; n < 5; n++) await mails(await x.addCase({ text: `${n}` }), `We will call you on ${['Friday', 'Thursday', 'Wednesday', 'Friday', 'Wednesday'][n]!}.`)
    later(3 * 24)
    const seen: string[] = []
    for (let after: { at: string; id: string } | null = null; ; ) {
      const { promises, nobody, late } = await desk.list(AREA, { list: 'nobody', after, limit: 2 })
      expect([nobody, late]).toEqual([5, 2])
      for (const { dueOn } of promises.slice(0, 2)) seen.push(dueOn)
      if (promises.length <= 2) break
      after = { at: promises[1]!.dueOn, id: promises[1]!.id }
    }
    expect(seen).toEqual(['2027-01-06', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-08'])
    expect(await x.w.t.store.inArea(AREA, (tx) => listPromisesDue(tx, { from: '2027-01-07', until: '2027-01-08', today: '2027-01-04' }))).toEqual([{ dueOn: '2027-01-07', fromThem: false, count: 1 }, { dueOn: '2027-01-08', fromThem: false, count: 2 }])
  })
})

describe('what a person says', () => {
  test('that it is kept, or none, and takes it back; the record has the day and no word of it', async () => {
    await mails(await x.addCase({ text: 'x' }))
    const [{ id } = { id: '' }] = await list()
    expect([await desk.decide(AREA, id, 'kept', PETRA), await desk.decide(AREA, id, 'kept', PETRA)]).toEqual(['done', 'same'])
    expect([await list(), (await list('over')).map(({ state, decidedBy, isLate }) => [state, decidedBy, isLate])]).toEqual([[], [['kept', 'petra', false]]])
    expect(await desk.decide(AREA, id, 'open', PETRA)).toBe('done')
    expect([await list(), await list('over')]).toMatchObject([[{ id, decidedBy: null }], []])
    expect(await desk.decide(AREA, id, 'none', PETRA)).toBe('done')
    expect(await desk.decide(AREA, Bun.randomUUIDv7(), 'none', PETRA)).toBe('not_there')
    const events = (await x.events()).filter(({ type }) => type.startsWith('promise.'))
    expect(events.map(({ type }) => type)).toEqual(['promise.kept', 'promise.opened', 'promise.none'])
    expect(events[0]!.details).toMatchObject({ promise: id, what: 'answer', due: '2027-01-08' })
    expect(JSON.stringify(events)).not.toContain('colleague')
  })

  test('that another system sees to it: then nothing of its kind from this workflow is there, until it is taken back', async () => {
    const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
    await mails(a)
    await mails(b)
    const mine = (await list()).find(({ runId }) => runId === a.runId)!
    await desk.decide(AREA, mine.id, 'elsewhere', PETRA)
    await mails(c)
    await mails(c, 'We will refund you by Thursday.')
    expect([await inShort(), await inShort('over')]).toEqual([['money 2027-01-07'], ['answer 2027-01-08']])
    await desk.decide(AREA, mine.id, 'open', PETRA)
    expect((await list()).filter(({ what }) => what === 'answer').map(({ runId }) => runId).sort()).toEqual([a.runId, b.runId].sort())
  })
})

describe('what an agent hears', () => {
  const before = (scope: RunScope, isTalk = false) => new Promises(options()).before(scope, { isTalk })

  /** A run that begins with a letter of this person. */
  const wrote = async (from: string): Promise<RunScope> => {
    const scope = await x.addCase({ text: 'x' }, true)
    await x.w.sql`update runs set input = ${{ from, text: 'Hello' }} where id = ${scope.runId}`
    return scope
  }

  test('in the same case, and for the same person in another one, until something was done', async () => {
    const first = await x.addCase({ text: 'x' })
    await mails(first)
    const [next, other, stranger] = [await again(first), await wrote('Anna@Example.test'), await wrote('ben@example.test')]
    expect(await before(next)).toEqual({ today: '2027-01-04', promised: [{ what: 'answer', dueOn: '2027-01-08', saysDay: true, isHere: true }] })
    expect(await before(first)).toBeNull()
    expect([await before(stranger), await before(other)]).toMatchObject([null, null])
    await ends(next)
    expect(await before(other)).toMatchObject({ promised: [{ isHere: false }] })
    // an agent reads the whole conversation itself, so there it hears what is due
    expect(await before(next, true)).toBeNull()
    later(4 * 24)
    expect(await before(next, true)).toMatchObject({ today: '2027-01-08', promised: [{ isHere: true }] })
    await does(next, 'create-task', {})
    expect([await before(other), await before(next, true)]).toEqual([null, null])
  })

  test('with a letter that it reads, by who has sent it', async () => {
    const [first, reader] = [await x.addCase({ text: 'x' }), await x.addCase({ text: 'mail 7' }, true)]
    await mails(first)
    const promises = new Promises(options())
    expect(await promises.inLetters(reader, ['anna@example.test'])).toMatchObject({ promised: [{ what: 'answer', isHere: false }] })
    for (const senders of [[], ['ben@example.test'], ['7'], ['anna@example.test', 'ben@example.test']]) expect(await promises.inLetters(reader, senders)).toBeNull()
  })
})

test('with the data of the case the sentence goes, and what stands for all cases stays without it', async () => {
  const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
  await mails(a)
  await mails(b, 'We will refund you by Thursday.')
  await desk.decide(AREA, (await list()).find(({ what }) => what === 'money')!.id, 'elsewhere', PETRA)
  for (const scope of [a, b]) await deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, scope.caseId, { actor: PETRA, reason: 'asked for it' })
  expect([await list(), await list('over')]).toMatchObject([[], [{ what: 'money', said: null, state: 'elsewhere' }]])
  // nothing is left of it that anybody could keep
  expect(await desk.decide(AREA, (await list('over'))[0]!.id, 'open', PETRA)).toBe('done')
  expect(await list('over')).toEqual([])
})

test('what has stayed of cases whose data went, while nothing took it along, goes with the migration', async () => {
  const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
  await mails(a)
  await mails(b, 'We will refund you by Thursday.')
  await desk.decide(AREA, (await list()).find(({ what }) => what === 'money')!.id, 'elsewhere', PETRA)
  await mails(c)
  await x.w.sql`update cases set data_key = null, data_key_destroyed_at = ${new Date(at.getTime() + 60_000)} where id = any(array(select jsonb_array_elements_text(${JSON.stringify([a.caseId, b.caseId])}::text::jsonb)))`
  await x.w.sql.unsafe(await Bun.file(new URL('../../../migrations/0337_promises_go_too.sql', import.meta.url)).text())
  const rows = (await x.w.sql`select case_id as "caseId", state, said is null as "isEmpty", cardinality(prints) as prints from promises`) as Array<{ caseId: string }>
  expect(rows.toSorted((one, other) => (one.caseId < other.caseId ? -1 : 1))).toEqual([
    { caseId: b.caseId, state: 'elsewhere', isEmpty: true, prints: 0 }, { caseId: c.caseId, state: 'open', isEmpty: false, prints: 1 },
  ] as never)
})

test('what is over goes after some months, and what nobody has done after a year', async () => {
  const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
  await does(a, 'create-task', { due: '2027-01-08' })
  await mails(a)
  await mails(b)
  await mails(c)
  await desk.decide(AREA, (await list()).find(({ runId }) => runId === c.runId)!.id, 'kept', PETRA)
  const clean = (decided: string, done: string, due: string) => x.w.t.store.inArea(AREA, (tx) => deleteOldPromises(tx, { decided: new Date(decided), done, due }))
  expect(await clean('2027-01-04T00:00:00Z', '2027-01-08', '2027-01-08')).toBe(0)
  expect(await clean('2027-01-05T00:00:00Z', '2027-01-08', '2027-01-08')).toBe(1)
  expect(await clean('2027-01-05T00:00:00Z', '2027-01-09', '2027-01-08')).toBe(1)
  expect(await clean('2027-01-05T00:00:00Z', '2027-01-09', '2027-01-09')).toBe(1)
})
