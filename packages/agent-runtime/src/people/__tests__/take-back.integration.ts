/** "I have pressed Yes, and it was the wrong one" (#2215), on a real PostgreSQL: a decision counts after some seconds, and until something has come of it whoever said it can take it back. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Approval, ApprovalRequest } from '../../contracts/index.ts'
import { countInbox, listInbox } from '../../store/index.ts'
import { InboxClockwork } from '../index.ts'
import { asks, outsideWorld, type OutsideWorld, suppliers } from './outside-world.ts'
import { HOUR, MINUTE, type PeopleWorld, refundRequest } from './world.ts'

const SECONDS = 5_000
let o: OutsideWorld
let w: PeopleWorld
let clockwork: InboxClockwork
beforeAll(async () => {
  o = await outsideWorld()
  w = o.w
  w.deps.takeBackMs = () => SECONDS
  clockwork = new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: () => Promise.reject(new Error('no test waits')) } }, { mail: null })
})
afterAll(() => o?.drop())
afterEach(async () => {
  await o.clean()
})

const area = { areaId: 'finance' }
interface Asked {
  id: string
  runId: string
  request: ApprovalRequest
}
async function asked(change: Partial<ApprovalRequest> = {}): Promise<Asked> {
  const runId = await w.newRun()
  const request = refundRequest(w, runId, change)
  return { id: (await w.approvals.ask(request)).approvalId, runId, request }
}
/** As the page of the Console does it. */
const decide = (a: Asked, person: string, answer: 'yes' | 'no' = 'yes', change: { mayTakeBack?: boolean; sameAgain?: boolean; goesAt?: string | null } = {}) =>
  w.approvals.decide({ ...area, approvalId: a.id, person, answer, reason: answer === 'no' ? `${person} says no.` : null, mayTakeBack: true, ...change })
const back = (a: Asked, person: string) => w.approvals.takeBack({ ...area, approvalId: a.id, person })
const use = async (a: Asked): Promise<string> => codeOf(await w.approvals.use({ ...area, approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey, digest: a.request.digest }))
const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind
const now = async (a: Asked): Promise<Approval> => (await w.approvals.get('finance', a.id))!
const told = (a: Asked) => w.engine.told.filter((one) => one.runId === a.runId).map(({ value }) => value)
const inMs = (ms: number): string => new Date(w.clock.at + ms).toISOString()
const LEADS = ['finance-lead']
/** What of this stands in the list of a person, as what waits and as what goes out later. */
const listed = (a: Asked, person: string, who = LEADS) =>
  w.t.store.inArea('finance', async (tx) => {
    const of = async (goesOut: boolean) => (await listInbox(tx, { personId: person, who, goesOut, limit: 100 })).filter(({ id }) => id === a.id).map(({ hasSaidYes, countsAt }) => ({ hasSaidYes, countsAt: countsAt?.toISOString() ?? null }))
    return { waits: await of(false), later: await of(true), count: await countInbox(tx, { personId: person, who, forThem: true }) }
  })
const words = async (a: Asked) =>
  (await w.events(a.runId)).filter(({ type }) => type.startsWith('approval.') && type !== 'approval.asked').map(({ type, details }) => `${type.slice('approval.'.length)} ${String(details.person ?? details.result)}${details.said ? ` ${String(details.said)}` : ''}`)

describe('a yes counts after some seconds', () => {
  test('until then nothing gets it, the run hears nothing, and it stands in nobody\'s list of what waits', async () => {
    const a = await asked()
    const countsAt = inMs(SECONDS)
    expect(await decide(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', countsAt, decisions: [{ person: 'ada', answer: 'yes' }] } })
    for (const ms of [0, SECONDS - 1]) {
      w.clock.forward(ms)
      await clockwork.lookAt('finance')
      expect([await use(a), told(a), (await now(a)).countsAt]).toEqual(['open', [], countsAt])
      expect(await listed(a, 'ben')).toEqual({ waits: [], later: [{ hasSaidYes: false, countsAt }], count: 0 })
    }
    w.clock.forward(1)
    await clockwork.lookAt('finance')
    expect(await now(a)).toMatchObject({ state: 'given' })
    expect((await now(a)).countsAt).toBeUndefined()
    expect([told(a), await use(a)]).toEqual([['given'], 'ok'])
    expect(await words(a)).toEqual(['said ada', 'decided given'])
  })

  test('the step that asks for it at its time gets it, also when no round of the clockwork has been there', async () => {
    const a = await asked()
    await decide(a, 'ada')
    w.clock.forward(SECONDS)
    expect(await use(a)).toBe('ok')
  })

  test('this program does it at its time, and not in the next round', async () => {
    const soon: Array<{ at: number; work: () => Promise<unknown> }> = []
    w.deps.soon = (at, work) => void soon.push({ at: at.getTime(), work })
    try {
      const a = await asked()
      await decide(a, 'ada')
      expect(soon.map(({ at }) => at)).toEqual([w.clock.at + SECONDS])
      // a timer that comes a little too early waits for the rest of it
      w.clock.forward(SECONDS - 1)
      await soon.shift()!.work()
      expect([(await now(a)).state, told(a), soon.length]).toEqual(['open', [], 1])
      w.clock.forward(1)
      await soon.shift()!.work()
      expect([told(a), soon.length]).toEqual([['given'], 0])
    } finally {
      delete w.deps.soon
    }
  })

  test('a no too: nobody is told before, and the run hears the reason after it', async () => {
    const a = await asked()
    expect(await decide(a, 'ada', 'no')).toMatchObject({ kind: 'taken', approval: { state: 'open', countsAt: inMs(SECONDS), decisions: [{ person: 'ada', answer: 'no', reason: 'ada says no.' }] } })
    expect([await use(a), told(a)]).toEqual(['open', []])
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    expect((await now(a)).state).toBe('refused')
    expect([told(a), await use(a)]).toEqual([['refused'], 'said_no'])
  })

  test('a program of somebody who does not ask for it says yes at once, as before, and so does an area that wants it so', async () => {
    const a = await asked()
    expect(await decide(a, 'ada', 'yes', { mayTakeBack: false })).toMatchObject({ approval: { state: 'given' } })
    w.deps.takeBackMs = () => 0
    const b = await asked()
    expect(await decide(b, 'ada')).toMatchObject({ approval: { state: 'given' } })
    w.deps.takeBackMs = () => SECONDS
    expect([told(a), told(b)]).toEqual([['given'], ['given']])
  })

  test('whoever does not want to wait presses once more, and the same answer that comes twice is no such wish', async () => {
    const a = await asked()
    await decide(a, 'ada')
    expect(await decide(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', countsAt: inMs(SECONDS) } })
    expect(await decide(a, 'ada', 'yes', { mayTakeBack: false })).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    expect([told(a), codeOf(await back(a, 'ada'))]).toEqual([['given'], 'taken'])
    const b = await asked()
    await decide(b, 'ada', 'no')
    expect(await decide(b, 'ada', 'no', { mayTakeBack: false })).toMatchObject({ kind: 'taken', approval: { state: 'refused' } })
  })

  test('not to wait is no new answer: what was taken back, or said otherwise meanwhile, in another window, does not come to life with it', async () => {
    const atOnce = { mayTakeBack: false, sameAgain: true }
    const a = await asked()
    expect(codeOf(await decide(a, 'ada', 'yes', atOnce))).toBe('not_said')
    await decide(a, 'ada')
    await back(a, 'ada')
    expect([codeOf(await decide(a, 'ada', 'yes', atOnce)), (await now(a)).state, await words(a)]).toEqual(['not_said', 'open', ['said ada', 'taken_back ada yes']])
    await decide(a, 'ada', 'no')
    expect([codeOf(await decide(a, 'ada', 'yes', atOnce)), (await now(a)).countsAt]).toEqual(['not_said', inMs(SECONDS)])
    // nobody says with it that they do not want to wait for the word of somebody else
    expect(codeOf(await decide(a, 'ben', 'no', atOnce))).toBe('not_said')
    expect([codeOf(await decide(a, 'ada', 'no', atOnce)), (await now(a)).state, told(a)]).toEqual(['taken', 'refused', ['refused']])
    expect(codeOf(await decide(a, 'ada', 'no', atOnce))).toBe('late')
  })

  test('it ends some seconds before the work cannot use it any more, and a yes in the last moment counts at once', async () => {
    const a = await asked({ waitsUntil: inMs(8_000) })
    expect(await decide(a, 'ada')).toMatchObject({ approval: { countsAt: inMs(3_000) } })
    const b = await asked({ waitsUntil: inMs(5_000) })
    expect(await decide(b, 'ada')).toMatchObject({ approval: { state: 'given' } })
  })
})

describe('what was said is taken back', () => {
  test('and then it waits for everybody again, with the deadline that it had', async () => {
    const a = await asked()
    w.clock.forward(HOUR)
    const before = await listed(a, 'ben')
    await decide(a, 'ada')
    w.clock.forward(2_000)
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [] } })
    expect((await now(a)).countsAt).toBeUndefined()
    expect([await listed(a, 'ben'), await listed(a, 'ada')]).toEqual([before, before])
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    expect([await use(a), told(a)]).toEqual(['open', []])
    // the answer to the first time got lost
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open' } })
    // half of its time goes by: people are reminded, as if nothing had been
    w.clock.forward(24 * HOUR)
    await clockwork.lookAt('finance')
    expect((await w.notices(a.id)).filter((one) => one.startsWith('remind'))).toEqual(['remind ada', 'remind ben'])
    expect(await decide(a, 'ben', 'no')).toMatchObject({ kind: 'taken' })
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    expect(told(a)).toEqual(['refused'])
    expect(await words(a)).toEqual(['said ada', 'taken_back ada yes', 'said ben', 'decided refused'])
  })

  test('the same person says something else after it, as often as they like, and each word stands in the record', async () => {
    const a = await asked()
    await decide(a, 'ada')
    await back(a, 'ada')
    await decide(a, 'ada', 'no')
    await back(a, 'ada')
    // and without taking it back first: it is their word, and the last one counts
    await decide(a, 'ada')
    await decide(a, 'ada', 'no')
    expect(await decide(a, 'ada')).toMatchObject({ approval: { countsAt: inMs(SECONDS), decisions: [{ person: 'ada', answer: 'yes' }] } })
    w.clock.forward(SECONDS)
    expect(await use(a)).toBe('ok')
    expect(await words(a)).toEqual(['said ada', 'taken_back ada yes', 'said ada', 'taken_back ada no', 'said ada', 'said ada', 'said ada', 'decided given'])
    expect((await w.events(a.runId)).at(-1)!.details).toMatchObject({ people: ['ada'], decisions: [{ person: 'ada', answer: 'yes' }] })
  })

  test('only by whoever said it: everybody else hears why not', async () => {
    const a = await asked()
    await decide(a, 'ada')
    expect([codeOf(await back(a, 'ben')), codeOf(await back(a, 'sam')), codeOf(await back(a, 'nobody'))]).toEqual(['not_said', 'not_said', 'not_here'])
    // while it can be taken back, nobody else decides it
    expect([codeOf(await decide(a, 'ben', 'no')), codeOf(await decide(a, 'ben'))]).toEqual(['late', 'late'])
    expect((await now(a)).countsAt).toBe(inMs(SECONDS))
  })

  test('not once the action has begun', async () => {
    const a = await asked()
    await decide(a, 'ada')
    w.clock.forward(SECONDS)
    expect(await use(a)).toBe('ok')
    expect(codeOf(await back(a, 'ada'))).toBe('late')
    const b = await asked()
    await decide(b, 'ada', 'no')
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    expect(codeOf(await back(b, 'ada'))).toBe('late')
    const c = await asked()
    await decide(c, 'ada')
    await w.approvals.withdraw('finance', c.runId, 'The run was stopped.')
    expect(codeOf(await back(c, 'ada'))).toBe('late')
    expect(await w.notices(c.id)).toContain('not_done ada')
  })

  test('a yes that was given and not used, because its system is away or the work is paused: the run asks anew', async () => {
    const a = await asked()
    await decide(a, 'ada')
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    w.clock.forward(3 * HOUR)
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'withdrawn', asksAgain: true } })
    expect([await use(a), told(a)]).toEqual(['again', ['given', 'withdrawn']])
    const again = await w.approvals.ask(a.request)
    expect([again.approvalId === a.id, again.state, again.decisions]).toEqual([false, 'open', []])
    expect((await w.approvals.ask(a.request)).approvalId).toBe(again.approvalId)
  })

  test('of two people the first one can until the second one has spoken and that counts, and the word of the other one stays', async () => {
    const a = await asked({ twoPeople: true })
    await decide(a, 'ada')
    // nobody waits for a first yes: it says nothing alone
    expect((await now(a)).countsAt).toBeUndefined()
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [] } })
    await decide(a, 'ada')
    await decide(a, 'ben')
    expect((await now(a)).countsAt).toBe(inMs(SECONDS))
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [{ person: 'ben', answer: 'yes' }] } })
    expect([(await now(a)).countsAt, (await listed(a, 'ben')).waits, await use(a)]).toEqual([undefined, [{ hasSaidYes: true, countsAt: null }], 'open'])
    // the other one is enough again with the first one
    await decide(a, 'ada')
    w.clock.forward(SECONDS)
    expect(await use(a)).toBe('ok')
  })

  test('the no of the second one counts, whatever the first one does with their yes', async () => {
    const a = await asked({ twoPeople: true })
    await decide(a, 'ada')
    await decide(a, 'ben', 'no')
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', countsAt: inMs(SECONDS), decisions: [{ person: 'ben', answer: 'no' }] } })
    expect(codeOf(await decide(a, 'ada', 'yes'))).toBe('late')
    w.clock.forward(SECONDS)
    expect(await use(a)).toBe('said_no')
  })

  test('a yes for tomorrow can be taken back until then, and waits for no seconds', async () => {
    const a = await asked({ effect: 'compensated', shows: { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }, waitsUntil: null })
    const at = inMs(20 * HOUR)
    const said = await decide(a, 'ada', 'yes', { goesAt: at })
    expect([said, (await now(a)).countsAt]).toEqual([expect.objectContaining({ approval: expect.objectContaining({ goesAt: at }) }), undefined])
    w.clock.forward(19 * HOUR)
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [] } })
    expect((await now(a)).goesAt).toBeUndefined()
    w.clock.forward(2 * HOUR)
    await clockwork.lookAt('finance')
    expect([await use(a), told(a)]).toEqual(['open', []])
    // a no to one that was for later can be taken back too, and then the yes before it is none any more
    const b = await asked({ effect: 'compensated', shows: { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }, waitsUntil: null })
    await decide(b, 'ada', 'yes', { goesAt: inMs(HOUR) })
    await decide(b, 'ada', 'no')
    expect([(await now(b)).goesAt, (await now(b)).countsAt]).toEqual([undefined, inMs(SECONDS)])
    await back(b, 'ada')
    w.clock.forward(2 * HOUR)
    expect([await use(b), (await now(b)).decisions]).toEqual(['open', []])
  })

  test('a yes for a time in the night, which waits for the morning then, can be taken back all night', async () => {
    const a = await asked({ effect: 'compensated', shows: { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }, waitsUntil: null })
    await decide(a, 'ada', 'yes', { goesAt: inMs(HOUR) })
    w.clock.forward(HOUR)
    expect(await use(a)).toBe('ok')
    await w.approvals.giveBack({ ...area, approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey })
    await w.approvals.restsUntil({ ...area, approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey, until: new Date(w.clock.at + 8 * HOUR) })
    w.clock.forward(3 * HOUR)
    expect((await now(a)).state).toBe('given')
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'withdrawn', asksAgain: true } })
    w.clock.forward(6 * HOUR)
    expect(await use(a)).toBe('again')
  })

  test('when its deadline went by meanwhile, the run asks anew instead of hearing that nobody answered', async () => {
    const people = () => ({ role: 'role:finance-lead', standInRole: null, deadline: inMs(96 * HOUR), end: inMs(96 * HOUR) })
    const a = await asked({ people: people() })
    w.clock.forward(96 * HOUR - 1_000)
    await decide(a, 'ada')
    w.clock.forward(2_000)
    await clockwork.lookAt('finance')
    expect((await now(a)).state).toBe('open')
    expect(await back(a, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'withdrawn', asksAgain: true } })
    const b = await asked({ people: people() })
    w.clock.forward(96 * HOUR - 1_000)
    await decide(b, 'ada')
    w.clock.forward(SECONDS)
    expect(await use(b)).toBe('ok')
  })

  test('a yes of somebody who lost the role in these seconds is none, and the run asks anew', async () => {
    await w.give('cora', 'finance-lead')
    const a = await asked()
    await decide(a, 'cora')
    await w.take('cora', 'finance-lead')
    w.clock.forward(SECONDS)
    await clockwork.lookAt('finance')
    expect([(await now(a)).state, (await now(a)).asksAgain, await use(a), (await w.approvals.ask(a.request)).state]).toEqual(['withdrawn', true, 'again', 'open'])
  })

  test('while the Runtime is updated, a program of the version before, which knows nothing of it, gives nothing for which too few stand any more', async () => {
    /** As that program does it: the yes of the next person, and with it the last one that is missing. */
    const asBefore = (a: Asked, person: string) =>
      w.sql.begin(async (tx) => {
        await tx`insert into decisions (area_id, id, approval_id, person_id, answer, role, saw, seen_digest, at) values ('finance', ${crypto.randomUUID()}, ${a.id}, ${person}, 'yes', 'finance-lead', '', '', now())`
        await tx`update approvals set state = 'given', ended_at = now(), next_at = null, signal_due = true where id = ${a.id}`
      }).then(() => 'given', (err: Error) => /The approval .* is not given: (.*)\. Somebody/.exec(err.message)?.[1] ?? err.message)
    const two = { twoPeople: true }
    const a = await asked(two)
    await decide(a, 'ada')
    await back(a, 'ada')
    expect(await asBefore(a, 'ben')).toBe('1 of 2 people say yes, and 0 say no')
    await decide(a, 'ada')
    expect(await asBefore(a, 'ben')).toBe('given')
    // a no that does not count yet
    const b = await asked(two)
    await decide(b, 'ada', 'no')
    expect(await asBefore(b, 'ben')).toBe('1 of 2 people say yes, and 1 say no')
    const c = await asked()
    await decide(c, 'ada', 'no')
    expect([await asBefore(c, 'ben'), (await now(c)).state, told(c)]).toEqual(['1 of 1 people say yes, and 1 say no', 'open', []])
    // nobody took anything back: as it always was
    const d = await asked(two)
    await decide(d, 'ada')
    expect(await asBefore(d, 'ben')).toBe('given')
  })

  test('at the same moment as the action: one of the two, and never an action with a yes that was taken back', async () => {
    const seen = new Set<string>()
    for (let round = 0; round < 40; round++) {
      const a = await asked()
      await decide(a, 'ada')
      w.clock.forward(SECONDS)
      const [used, said] = await Promise.all([use(a), back(a, 'ada').then(codeOf)])
      seen.add(`${used} ${said}`)
      const { state } = await now(a)
      expect([`${used} ${said}`, state]).toBeOneOf([['ok late', 'used'], ['again taken', 'withdrawn']])
    }
    expect([...seen].every((one) => one === 'ok late' || one === 'again taken')).toBe(true)
  })

  test('when the record cannot be written, it is not taken back', async () => {
    const a = await asked()
    await decide(a, 'ada')
    w.record.isDown = true
    await expect(back(a, 'ada')).rejects.toThrow('the record cannot be written')
    w.record.isDown = false
    expect((await now(a)).decisions).toMatchObject([{ person: 'ada', answer: 'yes' }])
    expect(codeOf(await back(a, 'ada'))).toBe('taken')
  })
})

describe('an email', () => {
  test('does not say in these seconds that it still waits, and comes when it was taken back', async () => {
    const a = await asked()
    await decide(a, 'ada')
    await o.round()
    expect(o.mails).toEqual([])
    await back(a, 'ada')
    await o.round()
    expect(o.mails.map(({ to }) => to).sort()).toEqual(['ada@acme.test', 'ben@acme.test'])
  })

  test('comes when a yes for tomorrow was taken back, and nobody had got one because of it', async () => {
    const a = await asked({ effect: 'compensated', shows: { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }, waitsUntil: null })
    await decide(a, 'ada', 'yes', { goesAt: inMs(20 * HOUR) })
    await o.round()
    expect(o.mails).toEqual([])
    w.clock.forward(HOUR)
    await back(a, 'ada')
    await o.round()
    expect(o.mails.map(({ to }) => to).sort()).toEqual(['ada@acme.test', 'ben@acme.test'])
  })

  test('nobody gets one once it counts', async () => {
    const a = await asked()
    await decide(a, 'ada')
    w.clock.forward(SECONDS)
    await o.round()
    expect([o.mails, told(a)]).toEqual([[], ['given']])
  })
})

describe('somebody outside the company', () => {
  test('takes back their no on the page behind the email, and answers anew with the same link', async () => {
    const a = await o.approval(asks(suppliers(1)))
    await o.round()
    const page = await o.enter('offers-1@supplier.test')
    expect(codeOf(await o.desk.takeBackAnswer(page))).toBe('not_said')
    expect(codeOf(await o.desk.answer(page, { answer: 'no', reason: 'Wrong price.' }))).toBe('taken')
    expect(await o.desk.page(page)).toMatchObject({ standing: 'answered', answered: { answer: 'no', reason: 'Wrong price.' }, takeBack: { until: new Date(w.clock.at + SECONDS) } })
    expect((await now(a as unknown as Asked)).countsAt).toBe(inMs(SECONDS))
    expect(codeOf(await o.desk.takeBackAnswer(page))).toBe('taken')
    expect(codeOf(await o.desk.takeBackAnswer(page))).toBe('taken')
    const open = (await o.desk.page(page))!
    expect([open.standing, open.answered, open.takeBack, open.text.length > 0]).toEqual(['open', null, null, true])
    w.clock.forward(MINUTE)
    await o.round()
    expect((await now(a as unknown as Asked)).state).toBe('open')
    expect(codeOf(await o.desk.answer(page, { answer: 'yes', reason: null }))).toBe('taken')
    w.clock.forward(SECONDS)
    await o.round()
    expect(await o.desk.page(page)).toMatchObject({ standing: 'answered', answered: { answer: 'yes' }, takeBack: null })
    expect(codeOf(await o.desk.takeBackAnswer(page))).toBe('late')
    expect((await now(a as unknown as Asked)).state).toBe('given')
    const types = (await w.events(a.runId)).map(({ type }) => type).filter((type) => type === 'outside.answered' || (type.startsWith('approval.') && type !== 'approval.asked'))
    expect(types).toEqual(['approval.said', 'outside.answered', 'approval.taken_back', 'approval.said', 'outside.answered', 'approval.decided'])
  })

  test('one of several takes back the word that settled nothing alone, and it is not counted', async () => {
    const a = await o.approval(asks(suppliers(2), { enough: 'all' }))
    await o.round()
    const [one, two] = [await o.enter('offers-1@supplier.test'), await o.enter('offers-2@supplier.test')]
    await o.desk.answer(one, { answer: 'yes', reason: null })
    // nobody knows when the other one answers
    expect(await o.desk.page(one)).toMatchObject({ standing: 'answered', answered: { answer: 'yes' }, takeBack: { until: null } })
    expect(codeOf(await o.desk.takeBackAnswer(one))).toBe('taken')
    await o.desk.answer(two, { answer: 'yes', reason: null })
    expect([(await now(a as unknown as Asked)).state, (await now(a as unknown as Asked)).countsAt, await o.states(a)]).toEqual(['open', undefined, expect.arrayContaining(['asked', 'answered'])])
    await o.desk.answer(one, { answer: 'yes', reason: null })
    expect((await now(a as unknown as Asked)).countsAt).toBe(inMs(SECONDS))
    w.clock.forward(SECONDS)
    await o.round()
    expect((await now(a as unknown as Asked)).state).toBe('given')
  })

  test('a question is answered with its answer, and cannot be taken back', async () => {
    await o.question(asks(suppliers(1)))
    await o.round()
    const page = await o.enter('offers-1@supplier.test')
    expect(codeOf(await o.desk.answer(page, { form: { reason: 'broken' } }))).toBe('taken')
    expect((await o.desk.page(page))!.takeBack).toBeNull()
    expect(codeOf(await o.desk.takeBackAnswer(page))).toBe('late')
  })
})
