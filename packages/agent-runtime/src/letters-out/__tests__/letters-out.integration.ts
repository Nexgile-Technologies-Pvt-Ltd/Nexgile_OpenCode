/**
 * An answer came back as undeliverable, and the case said done (#2215, docs/agents/came-back.md): what is written down when a letter leaves, when its system is asked, what stands there when
 * it came back, and what a person says, on PostgreSQL. What the systems say is tested in `packages/agent-connectors`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { type LedgerAttempt, PostgresLedger } from '../../ledger/index.ts'
import { AREA, PETRA, type RequestsWorld, requestsWorld } from '../../person-requests/__tests__/world.ts'
import { deletePersonalData, StoredRunRecord } from '../../record/index.ts'
import { deleteOldLetters, type LetterList, listLettersBackOfDays } from '../../store/index.ts'
import { type LetterBack, LettersDesk, type LettersLooked, LettersOut, type LettersOutOptions, LettersRound } from '../index.ts'

let x: RequestsWorld
let desk: LettersDesk
let ledger: PostgresLedger
let at: Date
/** What the system says when it is asked, and which were asked about together. */
let says: (attempts: readonly LedgerAttempt[]) => LettersLooked | Promise<LettersLooked>
let asked: string[][]
let errors: unknown[]
beforeEach(async () => {
  x = await requestsWorld()
  at = new Date('2027-01-04T09:00:00Z')
  ledger = new PostgresLedger({ store: x.w.t.store, now: () => at, keys: KEYS })
  desk = new LettersDesk({ store: x.w.t.store, clock: { now: () => at }, keys: KEYS })
  ;[says, asked, errors] = [nothing, [], []]
})
afterEach(() => x?.drop())

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const later = (ms: number) => void (at = new Date(at.getTime() + ms))
const idsOf = (attempts: readonly LedgerAttempt[]) => attempts.map(({ attemptId }) => attemptId)
const nothing = (attempts: readonly LedgerAttempt[]): LettersLooked => ({ kind: 'done', asked: idsOf(attempts), back: [] })
const back = (attemptId: string, more: Partial<LetterBack> = {}): LetterBack => ({
  attemptId, at: at.toISOString(), isLate: false, why: 'no_address', who: ['anna@example.test'], said: '550 5.1.1 no such user', shown: { who: ['[EMAIL_1]'], said: '550 5.1.1 no such user' }, ...more,
})
const finds = (...all: LetterBack[]) => void (says = (attempts) => ({ kind: 'done', asked: idsOf(attempts), back: all.filter(({ attemptId }) => idsOf(attempts).includes(attemptId)) }))
const options = (more: Partial<LettersOutOptions> = {}): LettersOutOptions => ({ store: x.w.t.store, clock: { now: () => at }, keys: KEYS, isOn: () => true, ...more })
const record = () => new StoredRunRecord({ store: x.w.t.store, clock: { ...x.w.clock, now: () => at }, keys: KEYS })
const round = () => new LettersRound({
  store: x.w.t.store, clock: { now: () => at }, keys: KEYS, ledger, record: record(), onError: (error) => void errors.push(error),
  look: async (attempts) => (asked.push(idsOf(attempts)), says(attempts)),
}).work(AREA, new AbortController().signal)

let count = 0
/** A mail of a run: it leaves, and comes to this end. */
async function mails(scope: RunScope, to: string | string[] = 'anna@example.test', { end = 'done', place = 'support@acme.test', letters = new LettersOut(options()) }: { end?: 'done' | 'failed' | 'unknown' | null; place?: string; letters?: LettersOut } = {}): Promise<string> {
  const input: JsonObject = { to, text: 'Your parcel is on its way.' }
  const also = letters.ofAction({ scope, connection: 'mail', place, input })
  const key = `a/${++count}`
  const taken = await ledger.claim({ scope, requestKey: key, actionId: 'send-mail', key: [key], input, keyIsSent: false, limits: [] }, also ? { also } : {})
  if (taken.kind !== 'claimed') throw new Error(taken.kind)
  const { attemptId } = taken.attempt
  if (end === null) return attemptId
  await ledger.send(AREA, attemptId)
  await ledger.settle(AREA, attemptId, end === 'done' ? { state: 'done', output: { mail: `m-${count}` } } : { state: end, problem: { code: 'no', message: 'no' } as never })
  return attemptId
}
const aCase = () => x.addCase({ text: 'x' })
const rows = (): Promise<Array<Record<string, unknown>>> => x.w.sql`select * from letters_out order by sent_at, attempt_id`
const list = async (which: LetterList = 'open') => (await desk.list(AREA, { list: which, after: null, limit: 50 })).letters
const known = (to = 'anna@example.test') => new LettersOut(options()).noSuchAddress(AREA, { to })

describe('when its system is asked', () => {
  test('six times in five and a half days, and then it has arrived and nothing of it is left', async () => {
    await mails(await aCase())
    const looked: number[] = []
    const began = at.getTime()
    for (let hour = 0; hour <= 24 * 7; hour += 0.05) {
      at = new Date(began + hour * HOUR)
      if ((await rows()).length === 0) break
      const [{ look_at: due }] = (await rows()) as [{ look_at: Date }]
      // the database says when it is due, so nobody has to wait for each minute
      if (due > at) hour = Math.max(hour, (due.getTime() - began) / HOUR - 0.05)
      at = new Date(began + hour * HOUR)
      const { asked: one } = await round()
      if (one > 0) looked.push(Math.round((at.getTime() - began) / MINUTE))
    }
    expect(looked.map((minutes) => Math.round(minutes / 30) * 30)).toEqual([0, 30, 300, 1440, 4320, 7920])
    expect([await rows(), errors]).toEqual([[], []])
  })

  test('all of one mailbox in one question, and those of another one in another', async () => {
    const [a, b, c] = [await mails(await aCase()), await mails(await aCase(), 'ben@example.test'), await mails(await aCase(), 'cleo@example.test', { place: 'sales@acme.test' })]
    expect(await round()).toMatchObject({ asked: 0 })
    later(4 * MINUTE)
    expect(await round()).toEqual({ asked: 3, back: 0, late: 0, notAsked: 0 })
    expect(asked.map((one) => one.toSorted()).toSorted((one, other) => other.length - one.length)).toEqual([[a, b].toSorted(), [c]])
    // and not again in the next minute
    later(MINUTE)
    expect(await round()).toMatchObject({ asked: 0 })
  })

  test('two programs never ask about the same one, and one that dies leaves it to the others after ten minutes', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, async (_, i) => mails(await aCase(), 'anna@example.test', { place: `box-${i}@acme.test` })))
    later(4 * MINUTE)
    await Promise.all([round(), round(), round()])
    expect(asked.flat().toSorted()).toEqual(all.toSorted())
    asked = []
    later(HOUR)
    says = () => { throw new Error('the program is gone') }
    await round()
    expect([asked.length, errors.length]).toEqual([6, 6])
    says = nothing
    await round()
    expect(asked).toHaveLength(6)
    later(11 * MINUTE)
    expect(await round()).toMatchObject({ asked: 6 })
  })

  test('not for what never left, for a test, or in an area without the page', async () => {
    const scope = await aCase()
    await mails(scope, 'anna@example.test', { end: 'failed' })
    await mails(scope, 'anna@example.test', { letters: new LettersOut(options({ isOn: () => false })) })
    const test = await aCase()
    await x.w.sql`update runs set is_test = true where id = ${test.runId}`
    await mails(test)
    expect(await rows()).toHaveLength(1)
    later(4 * MINUTE)
    expect(await round()).toEqual({ asked: 0, back: 0, late: 0, notAsked: 0 })
    expect([await rows(), asked]).toEqual([[], []])
    await mails(test, 'anna@example.test', { letters: new LettersOut(options({ countsTests: true })) })
    expect(await rows()).toHaveLength(1)
  })

  test('one of which nobody knows whether it went out is asked about like the others', async () => {
    const id = await mails(await aCase(), 'anna@example.test', { end: 'unknown' })
    later(4 * MINUTE)
    finds(back(id))
    expect(await round()).toMatchObject({ back: 1 })
  })

  test('a system that is away is asked again soon, and one that does not let us look at its next time: the page says where', async () => {
    await mails(await aCase())
    later(4 * MINUTE)
    says = () => ({ kind: 'not_seen', code: 'system_away' })
    expect(await round()).toMatchObject({ asked: 0, notAsked: 1 })
    later(16 * MINUTE)
    says = () => ({ kind: 'not_seen', code: 'not_allowed' })
    expect(await round()).toMatchObject({ notAsked: 1 })
    expect((await desk.list(AREA, { list: 'open', after: null, limit: 50 })).notAsked).toEqual([{ connection: 'mail', why: 'not_allowed', count: 1 }])
    later(5 * MINUTE)
    expect(await round()).toMatchObject({ notAsked: 0 })
    later(10 * MINUTE)
    says = nothing
    expect(await round()).toMatchObject({ asked: 1 })
    expect((await desk.list(AREA, { list: 'open', after: null, limit: 50 })).notAsked).toEqual([])
  })

  test('nobody waits for ever for a system that is gone, and that it has arrived nobody says', async () => {
    const first = await mails(await aCase())
    later(4 * MINUTE)
    finds(back(first))
    await round()
    await mails(await aCase())
    says = () => ({ kind: 'not_seen', code: 'not_reachable' })
    for (let hours = 0; hours < 24 * 8 && (await rows()).length > 1; hours += 6) {
      later(6 * HOUR)
      await round()
    }
    expect(await rows()).toHaveLength(1)
    expect(await known()).not.toBeNull()
  })

  test('one whose release is not there any more is asked about no more, and the others of its mailbox are', async () => {
    const [a, b] = [await mails(await aCase()), await mails(await aCase())]
    later(4 * MINUTE)
    says = () => ({ kind: 'done', asked: [b], back: [] })
    expect(await round()).toMatchObject({ asked: 1, notAsked: 1 })
    expect((await rows()).map(({ attempt_id }) => attempt_id)).toEqual([b])
    expect(a).not.toBe(b)
  })
})

describe('what came back', () => {
  test('stands there with its reason, in the record of its run, and never in plain words in the database', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    const id = await mails(scope)
    later(4 * MINUTE)
    finds(back(id))
    expect(await round()).toEqual({ asked: 1, back: 1, late: 0, notAsked: 0 })
    expect(await list()).toMatchObject([{ id, state: 'back', why: 'no_address', runId: scope.runId, action: 'send-mail', connection: 'mail', said: { who: ['[EMAIL_1]'], said: '550 5.1.1 no such user' }, decision: null }])
    expect((await desk.get(AREA, id))!.cameAt).toEqual(at)
    for (const word of ['anna', 'no such user', Buffer.from('no such user').toString('hex')]) expect(JSON.stringify(await rows())).not.toContain(word)
    const events = (await record().read({ areaId: AREA, runId: scope.runId, after: 0, limit: 100 })) as unknown as Array<{ event: { type: string } }>
    expect(events.map(({ event }) => event).filter(({ type }) => type === 'action.came_back')).toEqual([
      { type: 'action.came_back', v: 1, requestKey: expect.any(String), attemptId: id, isLate: false, why: 'no_address', at: at.toISOString(), who: ['[EMAIL_1]'], said: '550 5.1.1 no such user' },
    ] as never)
    // nobody looks for it once more
    later(6 * DAY)
    expect(await round()).toMatchObject({ asked: 0 })
    expect(await listLettersBackOfDaysNow()).toEqual([expect.objectContaining({ day: '2027-01-04', count: 1 })])
  })

  test('one that is late can still arrive, or come back after all', async () => {
    const [a, b] = [await mails(await aCase()), await mails(await aCase(), 'ben@example.test')]
    later(5 * HOUR)
    finds(back(a, { isLate: true, why: 'not_reached' }), back(b, { isLate: true, why: 'not_reached' }))
    expect(await round()).toMatchObject({ late: 2, back: 0 })
    expect([(await list('late')).length, await list()]).toEqual([2, []])
    // the same report again is no news
    later(DAY)
    expect(await round()).toMatchObject({ late: 0 })
    later(2 * DAY)
    finds(back(b, { why: 'not_reached', who: ['ben@example.test'] }))
    expect(await round()).toMatchObject({ back: 1 })
    later(3 * DAY)
    says = nothing
    await round()
    expect([await list('late'), (await list()).map(({ id }) => id)]).toEqual([[], [b]])
    // the address is there: nobody has answered
    expect(await known('ben@example.test')).toBeNull()
  })

  test('of two who get it, each is told: the second one hours later', async () => {
    const id = await mails(await aCase(), ['anna@example.test', 'ben@example.test'])
    later(4 * MINUTE)
    finds(back(id))
    expect(await round()).toMatchObject({ back: 1 })
    expect(await desk.decide(AREA, id, 'done', PETRA)).toBe('done')
    later(HOUR)
    expect(await round()).toMatchObject({ back: 0, asked: 1 })
    later(5 * HOUR)
    finds(back(id, { who: ['anna@example.test', 'ben@example.test'], shown: { who: ['[EMAIL_1]', '[EMAIL_2]'], said: 'no' } }))
    expect(await round()).toMatchObject({ back: 1 })
    // whoever has seen to the first one has not seen to this one
    expect(await list()).toMatchObject([{ id, decision: null, said: { who: ['[EMAIL_1]', '[EMAIL_2]'] } }])
    later(6 * DAY)
    expect(await round()).toMatchObject({ asked: 0 })
  })

  test('nobody is named by the system: then it is the one who got it', async () => {
    const id = await mails(await aCase())
    later(4 * MINUTE)
    finds(back(id, { who: [], shown: { who: [], said: '' } }))
    await round()
    expect(await known()).toEqual(at)
  })

  test('goes with the data of its case, also when the report comes after that', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
    const [one, other] = [await mails(a), await mails(b, 'ben@example.test')]
    later(4 * MINUTE)
    finds(back(one))
    await round()
    await forget(a)
    expect((await rows()).map(({ attempt_id }) => attempt_id)).toEqual([other])
    await forget(b)
    later(HOUR)
    finds(back(other))
    expect(await round()).toMatchObject({ back: 0 })
    expect([await rows(), errors]).toEqual([[], []])
  })

  test('goes after half a year', async () => {
    const id = await mails(await aCase())
    later(4 * MINUTE)
    finds(back(id))
    await round()
    const gone = (before: Date) => x.w.t.store.inArea(AREA, (tx) => deleteOldLetters(tx, { before }))
    expect([await gone(at), await gone(new Date(at.getTime() + 1)), await rows()]).toEqual([0, 1, []])
  })
})

describe('the next mail to the same address', () => {
  test('is known, however somebody writes it, until a later one has arrived', async () => {
    const id = await mails(await aCase(), 'Anna <ANNA+news@example.test>')
    expect(await known()).toBeNull()
    later(4 * MINUTE)
    finds(back(id))
    await round()
    const came = at
    expect([await known(), await known('Anna@Example.test'), await known('ben@example.test')]).toEqual([came, came, null])
    later(DAY)
    await mails(await aCase())
    says = nothing
    for (let days = 0; days < 5; days += 1) {
      later(DAY)
      await round()
      expect(await known()).toEqual(came)
    }
    later(DAY)
    await round()
    expect(await known()).toBeNull()
    expect(await list('over')).toMatchObject([{ id, decision: 'right', decidedBy: null }])
  })

  test('a mailbox that is full is there, and so is one that did not want the mail', async () => {
    for (const why of ['full', 'refused', 'too_large', 'not_reached', 'other'] as const) {
      const id = await mails(await aCase())
      later(4 * MINUTE)
      finds(back(id, { why }))
      expect(await round()).toMatchObject({ back: 1 })
    }
    expect([(await list()).length, await known()]).toEqual([5, null])
  })
})

describe('a person', () => {
  test('has seen to it, takes that back, and says that the address is right', async () => {
    const id = await mails(await aCase())
    later(4 * MINUTE)
    finds(back(id))
    await round()
    expect([await desk.decide(AREA, id, 'done', PETRA), await desk.decide(AREA, id, 'done', PETRA)]).toEqual(['done', 'same'])
    expect([await list(), await list('over')]).toMatchObject([[], [{ id, decision: 'done', decidedBy: PETRA.id }]])
    // whoever has telephoned with them has not made the address a right one
    expect(await known()).not.toBeNull()
    expect(await desk.decide(AREA, id, 'open', PETRA)).toBe('done')
    expect(await list()).toMatchObject([{ decision: null, decidedBy: null, decidedAt: null }])
    expect(await desk.decide(AREA, id, 'right', PETRA)).toBe('done')
    expect(await known()).toBeNull()
    const events = (await x.events()).filter(({ type }) => type.startsWith('letter.'))
    expect(events.map(({ type }) => type)).toEqual(['letter.seen_to', 'letter.opened', 'letter.address_is_right'])
    expect(JSON.stringify(events)).not.toContain('EMAIL')
  })

  test('has nothing to see to while the system still tries, and nothing at all of one that is out', async () => {
    const [a, b] = [await mails(await aCase()), await mails(await aCase(), 'ben@example.test')]
    later(4 * MINUTE)
    finds(back(a, { isLate: true }))
    await round()
    expect([await desk.decide(AREA, a, 'done', PETRA), await desk.decide(AREA, b, 'done', PETRA), await desk.get(AREA, b), await desk.decide(AREA, crypto.randomUUID(), 'done', PETRA)]).toEqual(['is_late', 'not_there', null, 'not_there'])
  })

  test('reads them in pages, the newest first', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) ids.push(await mails(await aCase(), `a${i}@example.test`))
    later(4 * MINUTE)
    finds(...ids.map((id, i) => back(id, { at: new Date(at.getTime() - (i % 3) * MINUTE).toISOString() })))
    await round()
    const seen: string[] = []
    for (let after: { at: string; id: string } | null = null; ;) {
      const { letters, open } = await desk.list(AREA, { list: 'open', after, limit: 2 })
      expect(open).toBe(5)
      seen.push(...letters.slice(0, 2).map(({ id }) => id))
      if (letters.length <= 2) break
      after = { at: letters[1]!.cameAt!.toISOString(), id: letters[1]!.id }
    }
    expect([seen.length, new Set(seen).size, seen.toSorted()]).toEqual([5, 5, ids.toSorted()])
  })
})

const listLettersBackOfDaysNow = () => x.w.t.store.inArea(AREA, (tx) => listLettersBackOfDays(tx, { since: new Date(at.getTime() - 14 * DAY), timeZone: 'Europe/Berlin' }))
const forget = ({ caseId }: RunScope) => deletePersonalData({ store: x.w.t.store, clock: x.w.clock, keys: KEYS }, AREA, caseId, { actor: PETRA, reason: 'asked for it' } as never)
