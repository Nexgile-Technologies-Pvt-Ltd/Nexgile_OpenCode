/** A yes that says when it goes out (APP-2): nothing before its time, and until then the people who may decide can stop it or name another time. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Approval, ApprovalRequest, ShownBefore } from '../../contracts/index.ts'
import { undoKey } from '../../contracts/index.ts'
import { addStop, countInbox, endStop, listApprovalsAlike, listInbox, listOpenAsked, listVotes, listWaitingApprovals } from '../../store/index.ts'
import { InboxClockwork } from '../index.ts'
import { heldFor, takeBack } from '../taken-back.ts'
import { HOUR, MINUTE, peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

const DAY = 24 * HOUR
let w: PeopleWorld
let clockwork: InboxClockwork
beforeAll(async () => {
  w = await peopleWorld()
  clockwork = new InboxClockwork({ ...w.deps, clock: { ...w.clock, now: w.clock.now, waitUntil: () => Promise.reject(new Error('no test waits')) } }, { mail: null })
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
const POST: ShownBefore = { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }
interface Asked {
  id: string
  runId: string
  request: ApprovalRequest
}
async function asked(change: Partial<ApprovalRequest> = {}): Promise<Asked> {
  const runId = await w.newRun()
  const given = refundRequest(w, runId, { effect: 'compensated', shows: POST, waitsUntil: null, ...change })
  const request = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) as unknown as ApprovalRequest
  return { id: (await w.approvals.ask(request)).approvalId, runId, request }
}
/** So long from now. */
const inMs = (ms: number): string => new Date(w.clock.at + ms).toISOString()
const yes = (a: Asked, person: string, goesAt?: string | null) => w.approvals.decide({ ...area, approvalId: a.id, person, answer: 'yes', reason: null, ...(goesAt !== undefined && { goesAt }) })
const no = (a: Asked, person: string, reason = 'The lamp is sold out.') => w.approvals.decide({ ...area, approvalId: a.id, person, answer: 'no', reason })
const use = (a: Asked) => w.approvals.use({ ...area, approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey, digest: a.request.digest })
const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind
const now = async (a: Asked): Promise<Approval> => (await w.approvals.get('finance', a.id))!
const told = (a: Asked) => w.engine.told.filter((one) => one.runId === a.runId).map(({ value }) => value)
const inbox = (person: string, roles: string[], goesOut = false) => w.t.store.inArea('finance', (tx) => listInbox(tx, { personId: person, who: roles, goesOut, limit: 100 }))
const LEADS = ['finance-lead']

test('nothing gets it before its time, and then it is given: the run is told once, and the record has the time', async () => {
  const a = await asked()
  const at = inMs(20 * HOUR)
  const said = await yes(a, 'ada', at)
  expect(said).toMatchObject({ kind: 'taken', approval: { state: 'open', goesAt: at, decisions: [{ person: 'ada', answer: 'yes' }] } })
  // whoever asks for it hears that it is open: the gateway, a program of an older version, and the clockwork
  for (const wait of [0, 10 * HOUR, 10 * HOUR - 1]) {
    w.clock.forward(wait)
    await clockwork.lookAt('finance')
    expect([await use(a), (await now(a)).state, told(a)]).toEqual([{ kind: 'open' }, 'open', []])
  }
  expect((await w.notices(a.id)).filter((one) => !one.startsWith('asked'))).toEqual([])
  w.clock.forward(1)
  await clockwork.lookAt('finance')
  expect([(await now(a)).state, told(a)]).toEqual(['given', ['given']])
  await clockwork.lookAt('finance')
  expect(told(a)).toEqual(['given'])
  expect(await use(a)).toEqual({ kind: 'ok', people: ['ada'] })

  const events = await w.events(a.runId)
  expect(events.map(({ type }) => type)).toEqual(['approval.asked', 'approval.said', 'approval.decided'])
  expect(events[1]!.details).toMatchObject({ person: 'ada', answer: 'yes', moreNeeded: 0, goesAt: at })
  expect(events[2]).toMatchObject({ actor: { kind: 'person', id: 'ada' }, details: { result: 'given', people: ['ada'] } })
})

test('whoever asks for it at its time gets it, also when no round of the clockwork has been there', async () => {
  const a = await asked()
  await yes(a, 'ada', inMs(HOUR))
  w.clock.forward(HOUR)
  expect([codeOf(await use(a)), (await now(a)).state]).toEqual(['ok', 'used'])
})

test('a yes without a time is what it always was', async () => {
  for (const goesAt of [undefined, null] as const) {
    const a = await asked()
    expect(await yes(a, 'ada', goesAt)).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    expect((await w.events(a.runId))[1]!.details).toMatchObject({ answer: 'yes', goesAt: null })
    expect(Object.keys((await now(a)))).not.toContain('goesAt')
  }
})

describe('until it goes out', () => {
  test('whoever may decide can stop it with a reason: also the one who said yes, and another one', async () => {
    for (const person of ['ada', 'ben']) {
      const a = await asked()
      await yes(a, 'ada', inMs(5 * HOUR))
      expect(codeOf(await w.approvals.decide({ ...area, approvalId: a.id, person, answer: 'no', reason: ' ' }))).toBe('reason_missing')
      expect(await no(a, person)).toMatchObject({ kind: 'taken', approval: { state: 'refused', decisions: person === 'ada' ? [{ person: 'ada', answer: 'no' }] : [{ person: 'ada', answer: 'yes' }, { person: 'ben', answer: 'no' }] } })
      expect(told(a)).toEqual(['refused'])
      w.clock.forward(6 * HOUR)
      await clockwork.lookAt('finance')
      expect([codeOf(await use(a)), told(a)]).toEqual(['said_no', ['refused']])
      // both words stay, in the table and in the record
      expect((await w.sql`select person_id, answer from decisions where approval_id = ${a.id} order by at, turn`).map((row: { person_id: string; answer: string }) => `${row.person_id} ${row.answer}`)).toEqual(['ada yes', `${person} no`])
      expect((await w.events(a.runId)).filter(({ type }) => type === 'approval.said').map(({ details }) => `${details.person} ${details.answer}`)).toEqual(['ada yes', `${person} no`])
      expect((await w.t.store.inArea('finance', (tx) => listVotes(tx, [a.id]))).map((vote) => `${vote.person} ${vote.answer}`)).toEqual(person === 'ada' ? ['ada no'] : ['ada yes', 'ben no'])
    }
  })

  test('whoever said yes can name another time, or say that it goes out now. Nobody else has to say yes any more', async () => {
    const a = await asked()
    const [first, second] = [inMs(5 * HOUR), inMs(9 * HOUR)]
    await yes(a, 'ada', first)
    expect(await yes(a, 'ben', second)).toMatchObject({ kind: 'late', approval: { goesAt: first } })
    expect(await yes(a, 'ben')).toMatchObject({ kind: 'late', approval: { state: 'open' } })
    expect(await yes(a, 'ada', second)).toMatchObject({ kind: 'taken', approval: { state: 'open', goesAt: second } })
    // the same once more, and a button in a chat program that knows no time, change nothing
    for (const goesAt of [second, undefined]) expect(await yes(a, 'ada', goesAt)).toMatchObject({ kind: 'taken', approval: { state: 'open', goesAt: second } })
    w.clock.forward(5 * HOUR)
    await clockwork.lookAt('finance')
    expect([codeOf(await use(a)), told(a)]).toEqual(['open', []])
    expect(await yes(a, 'ada', null)).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    expect((await now(a)).goesAt).toBeUndefined()
    expect([codeOf(await use(a)), told(a)]).toEqual(['ok', ['given']])
    expect((await w.events(a.runId)).filter(({ type }) => type === 'approval.said').map(({ details }) => details.goesAt)).toEqual([first, second, null])
  })

  test('nobody can hand it over or ask something back, and what was asked back needs no answer', async () => {
    const a = await asked()
    await w.approvals.askBack({ ...area, approvalId: a.id, person: 'ada', question: 'Which lamp is it?' })
    await yes(a, 'ada', inMs(HOUR))
    expect((await w.sql`select state from questions where about_approval = ${a.id}`).map(({ state }: { state: string }) => state)).toEqual(['withdrawn'])
    expect([codeOf(await w.approvals.handOver({ ...area, approvalId: a.id, person: 'ben' })), codeOf(await w.approvals.askBack({ ...area, approvalId: a.id, person: 'ben', question: 'Why?' }))]).toEqual(['late', 'late'])
  })

  test('it waits for nobody: not in the inbox, not in its number, not for an alert, and nobody is reminded. It stands with what goes out', async () => {
    const [a, b, open] = [await asked(), await asked(), await asked()]
    const count = () => w.t.store.inArea('finance', (tx) => countInbox(tx, { personId: 'ben', who: LEADS }))
    const waits = () => w.t.store.inArea('finance', async (tx) => (await listWaitingApprovals(tx)).find(({ role }) => role === 'finance-lead')?.waiting ?? 0)
    const before = [await count(), await waits()] as const
    await yes(a, 'ada', inMs(9 * HOUR))
    await yes(b, 'ada', inMs(3 * HOUR))
    expect([await count(), await waits()]).toEqual([before[0] - 2, before[1] - 2])
    const ids = async (goesOut: boolean) => (await inbox('ben', LEADS, goesOut)).map(({ id }) => id).filter((id) => [a.id, b.id, open.id].includes(id))
    expect([await ids(false), await ids(true)]).toEqual([[open.id], [b.id, a.id]])
    const mine = await w.t.store.inArea('finance', async (tx) => ({ asks: (await listOpenAsked(tx, 'nobody')).map(({ id }) => id), alike: (await listApprovalsAlike(tx, open.id)).map(({ id }) => id) }))
    expect([mine.asks.includes(a.id), mine.asks.includes(open.id), mine.alike.includes(a.id), mine.alike.includes(open.id)]).toEqual([false, true, false, true])
    expect(await ids(false)).toEqual([open.id])
    await no(a, 'ben')
    await no(b, 'ben')
    await no(open, 'ben')
  })

  test('the end of the run, another request of the same step, and a stopped worker take it back, and whoever said yes hears it', async () => {
    const [ended, changed, stopped] = [await asked(), await asked(), await asked({ requestKey: 'work/3/post' })]
    for (const a of [ended, changed, stopped]) await yes(a, 'ada', inMs(HOUR))
    await w.approvals.withdraw('finance', ended.runId, 'The run was canceled.')
    const next = await w.approvals.ask({ ...changed.request, digest: 'f'.repeat(64) })
    expect(next).toMatchObject({ state: 'open', decisions: [] })
    await w.t.store.inArea('finance', async (tx) => takeBack(w.deps, tx, await heldFor(tx, stopped.runId, 'work/3'), 'A person has stopped the worker.', w.clock.now()))
    w.clock.forward(2 * HOUR)
    await clockwork.lookAt('finance')
    for (const a of [ended, changed, stopped]) expect([(await now(a)).state, codeOf(await use(a)), (await w.notices(a.id)).includes('not_done ada')]).toEqual(['withdrawn', 'withdrawn', true])
  })
})

describe('the time', () => {
  test('is a real one, later than now, before the run gives up, before the system does, and at most 90 days away', async () => {
    const until = inMs(23 * HOUR)
    const plain = await asked()
    const short = await asked({ waitsUntil: inMs(10 * HOUR) })
    const shown = await asked({ shows: { ...POST, facts: [{ kind: 'until', value: until }] } })
    const cases: Array<[Asked, string, string]> = [
      [plain, 'tomorrow', 'time_wrong'], [plain, inMs(0), 'time_over'], [plain, inMs(-MINUTE), 'time_over'], [plain, inMs(90 * DAY), 'time_too_late'],
      [short, inMs(10 * HOUR), 'time_too_late'], [shown, until, 'time_too_late'],
    ]
    for (const [a, goesAt, code] of cases) expect([goesAt, codeOf(await yes(a, 'ada', goesAt)), (await now(a)).decisions]).toEqual([goesAt, code, []])
    for (const [a, ms] of [[plain, 90 * DAY - 1], [short, 10 * HOUR - 1], [shown, 23 * HOUR - 1]] as const) expect(codeOf(await yes(a, 'ada', inMs(ms)))).toBe('taken')
    expect(codeOf(await w.approvals.decide({ ...area, approvalId: plain.id, person: 'ben', answer: 'no', reason: 'No.', goesAt: inMs(HOUR) }))).toBe('time_wrong')
    for (const a of [plain, short, shown]) await no(a, 'ada')
  })

  test('is not for what shows nothing, for whoever does not wait so long, for a page or a package, and not for taking something back', async () => {
    const without: Array<Partial<ApprovalRequest>> = [
      { shows: undefined }, { waitsUntil: undefined }, { computer: { step: 'buy', picture: null } }, { workbench: { step: 'count', from: 'npm', name: 'left-pad', why: 'To count.' } }, { requestKey: undoKey('attempt-9') },
    ]
    for (const change of without) {
      const a = await asked(change)
      expect([Object.keys(change), codeOf(await yes(a, 'ada', inMs(HOUR))), codeOf(await yes(a, 'ada'))]).toEqual([Object.keys(change), 'no_later', 'taken'])
      expect((await now(a)).state).toBe('given')
    }
  })

  test('of two people: it goes out when the later of their times has come, and each can change their own', async () => {
    const a = await asked({ twoPeople: true })
    const [early, late] = [inMs(4 * HOUR), inMs(8 * HOUR)]
    expect(await yes(a, 'ada', late)).toMatchObject({ kind: 'taken', approval: { state: 'open' } })
    // it still waits for the second one: in the inbox, and with its reminders
    expect((await now(a)).goesAt).toBeUndefined()
    expect((await inbox('ben', LEADS)).some(({ id }) => id === a.id)).toBe(true)
    expect(codeOf(await no(a, 'ada'))).toBe('said_before')
    expect(await yes(a, 'ben', early)).toMatchObject({ kind: 'taken', approval: { state: 'open', goesAt: late } })
    // the first of them has no wish of their own any more
    expect(await yes(a, 'ada', null)).toMatchObject({ kind: 'taken', approval: { state: 'open', goesAt: early } })
    w.clock.forward(4 * HOUR)
    await clockwork.lookAt('finance')
    expect(await use(a)).toEqual({ kind: 'ok', people: ['ben', 'ada'] })

    const b = await asked({ twoPeople: true })
    await yes(b, 'ada', inMs(HOUR))
    expect(await yes(b, 'ben')).toMatchObject({ approval: { state: 'open', goesAt: inMs(HOUR) } })
    expect(await no(b, 'ben')).toMatchObject({ kind: 'taken', approval: { state: 'refused' } })
  })
})

describe('a time that went by', () => {
  test('in the night, when nothing may go out: the yes holds until the morning, and only for the request that it belongs to', async () => {
    const [held, other] = [await asked(), await asked()]
    for (const a of [held, other]) await yes(a, 'ada', inMs(HOUR))
    w.clock.forward(HOUR)
    await clockwork.lookAt('finance')
    const said = (await now(held)).decisions
    const rests = (of: Asked, until: string, more: object = {}) => w.approvals.restsUntil({ ...area, approvalId: of.id, runId: of.runId, requestKey: of.request.requestKey, until: new Date(until), ...more })
    const morning = inMs(9 * HOUR)
    for (const more of [{ requestKey: 'another' }, { runId: 'another' }]) await rests(other, morning, more)
    await rests(held, morning)
    // an earlier time changes nothing any more
    await rests(held, inMs(HOUR))
    w.clock.forward(9 * HOUR)
    await clockwork.lookAt('finance')
    expect([(await now(held)).asksAgain, (await now(other)).asksAgain]).toEqual([undefined, true])
    expect((await now(held)).decisions).toEqual(said)
    expect(codeOf(await use(held))).toBe('ok')
  })

  test('is made up for within an hour. After that somebody is asked anew, and whoever said yes hears that nothing was done', async () => {
    const [soon, late] = [await asked(), await asked()]
    for (const a of [soon, late]) await yes(a, 'ada', inMs(HOUR))
    w.clock.forward(2 * HOUR)
    expect(codeOf(await use(soon))).toBe('ok')
    w.clock.forward(1)
    await clockwork.lookAt('finance')
    expect([await now(late), told(late), codeOf(await use(late))]).toEqual([expect.objectContaining({ state: 'withdrawn', asksAgain: true }), ['withdrawn'], 'withdrawn'])
    expect(await w.notices(late.id)).toContain('not_done ada')
    const again = await w.approvals.ask(late.request)
    expect([again.approvalId === late.id, again.state, again.decisions]).toEqual([false, 'open', []])
    // a program that was killed before it heard that gets the new one
    expect((await w.approvals.ask(late.request)).approvalId).toBe(again.approvalId)
  })

  test('of one that was given and held up by something else: it is no yes for the day after', async () => {
    const a = await asked()
    await yes(a, 'ada', inMs(HOUR))
    w.clock.forward(HOUR)
    await clockwork.lookAt('finance')
    expect((await w.approvals.ask(a.request)).approvalId).toBe(a.id)
    w.clock.forward(HOUR + 1)
    expect(await now(a)).toMatchObject({ state: 'given', asksAgain: true })
    const again = await w.approvals.ask(a.request)
    expect([again.approvalId === a.id, again.state, (await now(a)).state]).toEqual([false, 'open', 'withdrawn'])
    // one without a time waits as long as it has to
    const plain = await asked()
    await yes(plain, 'ada')
    w.clock.forward(3 * DAY)
    expect([(await w.approvals.ask(plain.request)).approvalId === plain.id, codeOf(await use(plain))]).toEqual([true, 'ok'])
  })

  test('is no yes when whoever said it may not decide any more', async () => {
    await w.give('cora', 'finance-lead')
    const a = await asked()
    await yes(a, 'cora', inMs(HOUR))
    await w.take('cora', 'finance-lead')
    w.clock.forward(HOUR)
    await clockwork.lookAt('finance')
    expect([await now(a), codeOf(await use(a))]).toEqual([expect.objectContaining({ state: 'withdrawn', asksAgain: true }), 'withdrawn'])
    expect((await w.approvals.ask(a.request)).state).toBe('open')
  })
})

test('while it is stopped nobody can say yes for later either, and a no is always possible', async () => {
  const a = await asked()
  await yes(a, 'ada', inMs(HOUR))
  await w.t.store.inArea('finance', (tx) => addStop(tx, { id: 'stop-later', covers: 'run', target: a.runId, form: 'pause', reason: 'Wait.', by: 'otto', at: w.clock.now() }))
  expect(codeOf(await yes(a, 'ada', inMs(2 * HOUR)))).toBe('stopped')
  await w.t.store.inArea('finance', (tx) => endStop(tx, 'stop-later', { by: 'otto', at: w.clock.now(), reason: 'Go on.' }))
  expect(codeOf(await yes(a, 'ada', inMs(2 * HOUR)))).toBe('taken')
  expect(codeOf(await no(a, 'ada'))).toBe('taken')
})

test('twenty people press at once: one of the words counts, and it goes out once', async () => {
  for (let round = 0; round < 5; round++) {
    const a = await asked()
    const times = [HOUR, 2 * HOUR, 3 * HOUR].map(inMs)
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 5 === 4 ? yes(a, 'ben', times[i % 3]) : yes(a, 'ada', times[i % 3]))))
    expect(new Set(answers.map(codeOf))).toEqual(new Set(['taken', 'late']))
    const { goesAt } = await now(a)
    expect(times).toContain(goesAt!)
    w.clock.forward(Date.parse(goesAt!) - w.clock.at)
    await Promise.all([clockwork.lookAt('finance'), clockwork.lookAt('finance'), use(a), use(a)])
    expect([(await now(a)).state, told(a)]).toEqual([expect.stringMatching(/^(given|used)$/), told(a).length === 0 ? [] : ['given']])
  }
})
