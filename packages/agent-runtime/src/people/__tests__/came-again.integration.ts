/** Something else came for the case before somebody said yes, or after it (#2215): nobody says yes without having read it, and a yes from before it does not count any more. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { lookAtNews, NEWS_KEEPER, NEWS_WAITS, newsOf } from '../../came-again/index.ts'
import type { ApprovalRequest, JsonObject, ShownBefore } from '../../contracts/index.ts'
import { setStopIn } from '../../stops/switches.ts'
import { cameAgainOf, countCameAgain, getRun, listDecisions, listOpenStops, lookAtYesOfCase, releaseOfRun } from '../../store/index.ts'
import { InboxClockwork } from '../index.ts'
import { MINUTE, HOUR, peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
let clockwork: InboxClockwork
beforeAll(async () => {
  w = await peopleWorld()
  clockwork = new InboxClockwork({ ...w.deps, clock: { ...w.clock, now: w.clock.now, waitUntil: () => Promise.reject(new Error('no test waits')) } }, { mail: null })
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
const inFinance: PeopleWorld['t']['store']['inArea'] = (_area, work) => w.t.store.inArea('finance', work)
interface Asked {
  id: string
  runId: string
  request: ApprovalRequest
}
async function asked(change: Partial<ApprovalRequest> = {}, runId?: string): Promise<Asked> {
  const run = runId ?? (await w.newRun())
  const request = refundRequest(w, run, change)
  return { id: (await w.approvals.ask(request)).approvalId, runId: run, request }
}
/** As a start writes it (`triggers/starts.ts`). */
async function comes(runId: string, input: JsonObject, { waits = false, isThanks = false }: { waits?: boolean; isThanks?: boolean } = {}): Promise<number> {
  return inFinance('finance', async (tx) => {
    const { caseId } = (await getRun(tx, runId))!
    if (!isThanks) await lookAtYesOfCase(tx, caseId, w.clock.now())
    const number = (await countCameAgain(tx, caseId, isThanks))!
    if (waits) await setStopIn(tx, w.clock, { covers: 'run', id: runId, form: 'pause', reason: NEWS_WAITS }, { kind: 'server', name: NEWS_KEEPER })
    await w.record.appendIn(tx, {
      scope: { areaId: 'finance', runId, caseId, releaseDigest: (await releaseOfRun(tx, runId))! }, eventKey: `case.came_again:${number}`, actor: { kind: 'system' },
      event: { type: 'case.came_again', ...(isThanks ? { v: 2, waits: false } : { v: 1, waits }), number, start: 'refunds.refund.by-mail', startedBy: { kind: 'event', id: 'refunds.refund.by-mail' }, input, changed: Object.keys(input) },
    })
    return number
  })
}
const say = (a: Asked, person: string, answer: 'yes' | 'no', cameAgain?: number, more: { goesAt?: string } = {}) =>
  w.approvals.decide({ ...area, approvalId: a.id, person, answer, reason: answer === 'no' ? 'It is another amount now.' : null, ...(cameAgain !== undefined && { cameAgain }), ...more })
const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind
const stand = (a: Asked) => inFinance('finance', async (tx) => { const { came, read } = (await cameAgainOf(tx, a.runId))!; return [came, read] })
const typesOf = async (runId: string): Promise<string[]> => (await w.events(runId)).map(({ type }) => type)
const told = (a: Asked) => w.engine.told.filter((one) => one.runId === a.runId).map(({ value }) => value)
const openStops = async (runId: string): Promise<number> => (await inFinance('finance', listOpenStops)).filter(({ target }) => target === runId).length

describe('before the yes', () => {
  test('a yes of somebody who has not read it is refused, and with what they have read it counts', async () => {
    const a = await asked()
    expect(await comes(a.runId, { amount: '80.00' })).toBe(1)
    expect([codeOf(await say(a, 'ada', 'yes')), codeOf(await say(a, 'ada', 'yes', 0))]).toEqual(['came_again', 'came_again'])
    expect([await stand(a), await inFinance('finance', (tx) => listDecisions(tx, a.id))]).toEqual([[1, 0], []])
    // another one comes while they read the first
    expect(await comes(a.runId, { amount: '81.00', note: 'Once more' })).toBe(2)
    expect(codeOf(await say(a, 'ada', 'yes', 1))).toBe('came_again')
    expect(await say(a, 'ada', 'yes', 2)).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    expect([await stand(a), told(a)]).toEqual([[2, 2], ['given']])
    expect((await typesOf(a.runId)).filter((type) => type !== 'case.came_again')).toEqual(['approval.asked', 'case.looked_at', 'approval.said', 'approval.decided'])
    const [decision] = await inFinance('finance', (tx) => listDecisions(tx, a.id))
    expect(decision!.cameAgain).toBe(2)
    // what they had before them stands with the decision, word for word
    expect(decision!.saw).toContain('2 more things came for this case, the last one at ')
    expect(decision!.saw).toContain('  amount: 81.00 (the run has: ')
  })

  test('a no needs nothing of it, and nobody has read it because of that', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' })
    expect(await say(a, 'ada', 'no')).toMatchObject({ kind: 'taken', approval: { state: 'refused' } })
    expect(await stand(a)).toEqual([1, 0])
  })

  test('whoever may not decide hears nothing of it', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' })
    // who has started it, and somebody with another role
    expect([codeOf(await say(a, 'sam', 'yes', 1)), codeOf(await say(a, 'otto', 'yes', 1)), await stand(a)]).toEqual(['own', 'not_asked', [1, 0]])
  })

  test('a number that is larger than what there is says no more than that all of it was read', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' })
    expect(codeOf(await say(a, 'ada', 'yes', 99))).toBe('taken')
    expect(await stand(a)).toEqual([1, 1])
  })

  test('it is the case that counts: an approval of a run that this one has started knows it too', async () => {
    const a = await asked()
    const inner = await w.newRun()
    await inFinance('finance', async (tx) => void (await w.sql`update runs set case_id = (select case_id from runs where id = ${a.runId}), parent_run_id = ${a.runId}, parent_step = 'pay' where id = ${inner}`, tx))
    const b = await asked({}, inner)
    await comes(a.runId, { amount: '80.00' })
    expect([codeOf(await say(b, 'ada', 'yes')), codeOf(await say(b, 'ada', 'yes', 1))]).toEqual(['came_again', 'taken'])
    expect((await typesOf(a.runId)).at(-1)).toBe('case.looked_at')
  })
})

describe('a run that waits for a look', () => {
  test('goes on with the yes of whoever has read it, and with no other one', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' }, { waits: true })
    expect([await openStops(a.runId), codeOf(await say(a, 'ada', 'yes')), await openStops(a.runId)]).toEqual([1, 'came_again', 1])
    expect(codeOf(await say(a, 'ada', 'yes', 1))).toBe('taken')
    expect([await openStops(a.runId), told(a)]).toEqual([0, ['given']])
  })

  test('goes on when somebody says on its page that they have read it: once, and not when more has come meanwhile', async () => {
    const runId = await w.newRun()
    const look = (person: string, upTo: number) => inFinance('finance', (tx) => lookAtNews(tx, w.deps, { runId, person, upTo }))
    expect(await look('sam', 0)).toEqual({ kind: 'known' })
    await comes(runId, { amount: '80.00' }, { waits: true })
    await comes(runId, { amount: '81.00' }, { waits: true })
    expect([await look('sam', 1), await openStops(runId)]).toEqual([{ kind: 'more', came: 2 }, 1])
    expect([await look('sam', 2), await openStops(runId)]).toEqual([{ kind: 'read' }, 0])
    expect(await look('ben', 2)).toEqual({ kind: 'known' })
    expect((await w.events(runId)).filter(({ type }) => type === 'case.looked_at').map(({ actor, details }) => [actor, details])).toEqual([[{ kind: 'person', id: 'sam' }, { person: 'sam', upTo: 2 }]])
    expect(await inFinance('finance', (tx) => lookAtNews(tx, w.deps, { runId: 'no-such-run', person: 'sam', upTo: 1 }))).toEqual({ kind: 'not_found' })
  })

  test('ten who say so at once: one of them is the first', async () => {
    const runId = await w.newRun()
    await comes(runId, { amount: '80.00' }, { waits: true })
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => inFinance('finance', (tx) => lookAtNews(tx, w.deps, { runId, person: i % 2 ? 'sam' : 'ben', upTo: 1 }))))
    expect(results.map(({ kind }) => kind).toSorted()).toEqual([...Array.from({ length: 9 }, () => 'known' as const), 'read'])
  })
})

describe('after the yes', () => {
  const POST: ShownBefore = { as: { name: 'Lamps', handle: '@acme-lamps' }, parts: [{ text: 'New lamps for small rooms.' }] }

  test('a yes for a later time does not count any more: the same is asked anew, and whoever said it hears that nothing was done', async () => {
    const a = await asked({ effect: 'compensated', shows: POST, waitsUntil: null })
    expect(await say(a, 'ada', 'yes', undefined, { goesAt: new Date(w.clock.at + 5 * HOUR).toISOString() })).toMatchObject({ kind: 'taken', approval: { state: 'open' } })
    w.clock.forward(MINUTE)
    await comes(a.runId, { amount: '80.00' })
    await clockwork.lookAt('finance')
    const ended = (await w.approvals.get('finance', a.id))!
    expect([ended.state, ended.asksAgain, told(a)]).toEqual(['withdrawn', true, ['withdrawn']])
    expect(await w.notices(a.id)).toContain('not_done ada')
    const again = await w.approvals.ask(a.request)
    expect([again.state, again.approvalId === a.id]).toEqual(['open', false])
    expect(codeOf(await say({ ...a, id: again.approvalId }, 'ada', 'yes'))).toBe('came_again')
    expect(codeOf(await say({ ...a, id: again.approvalId }, 'ada', 'yes', 1))).toBe('taken')
  })

  test('the first yes of two does not count any more, and the second person is not the one who finishes it', async () => {
    const a = await asked({ twoPeople: true })
    expect(await say(a, 'ada', 'yes')).toMatchObject({ kind: 'taken', approval: { state: 'open' } })
    await comes(a.runId, { amount: '80.00' })
    // before any round of the clockwork
    expect(codeOf(await say(a, 'ben', 'yes', 1))).toBe('late')
    expect((await w.approvals.get('finance', a.id))!.state).toBe('withdrawn')
    const again = { ...a, id: (await w.approvals.ask(a.request)).approvalId }
    expect([codeOf(await say(again, 'ben', 'yes', 1)), (await w.approvals.get('finance', again.id))!.state]).toEqual(['taken', 'open'])
    expect(await say(again, 'ada', 'yes', 1)).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
  })

  test('an approval that nobody has answered stays as it is, with its time and its reminders', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' })
    await clockwork.lookAt('finance')
    expect([(await w.approvals.get('finance', a.id))!.state, told(a)]).toEqual(['open', []])
  })

  test('a yes that is given and on its way is not taken back', async () => {
    const a = await asked()
    await say(a, 'ada', 'yes')
    await comes(a.runId, { amount: '80.00' })
    await clockwork.lookAt('finance')
    expect(codeOf(await w.approvals.use({ ...area, approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey, digest: a.request.digest }))).toBe('ok')
  })

  test('a yes and a second letter in the same moment: either it was read, or the yes was before it. Nobody waits for the other for ever', async () => {
    for (let round = 0; round < 15; round++) {
      const a = await asked()
      const [said] = await Promise.all([say(a, 'ada', 'yes'), comes(a.runId, { amount: '80.00' })])
      const events = await typesOf(a.runId)
      if (said.kind === 'taken') expect(events.indexOf('approval.said')).toBeLessThan(events.indexOf('case.came_again'))
      else expect(codeOf(said)).toBe('came_again')
    }
  })
})

describe('nothing but thanks', () => {
  const thanks = (runId: string) => comes(runId, { note: 'Thank you very much!' }, { isThanks: true })

  test('holds back no yes, and nobody says that they have read it', async () => {
    const a = await asked()
    expect(await thanks(a.runId)).toBe(1)
    expect([codeOf(await say(a, 'ada', 'yes')), told(a), await stand(a)]).toEqual(['taken', ['given'], [1, 0]])
    expect(await typesOf(a.runId)).not.toContain('case.looked_at')
  })

  test('takes no yes back that waits for its time, and none that waits for a second person', async () => {
    const later = await asked({ effect: 'compensated', waitsUntil: null })
    await say(later, 'ada', 'yes', undefined, { goesAt: new Date(w.clock.at + 5 * HOUR).toISOString() })
    const two = await asked({ twoPeople: true })
    await say(two, 'ada', 'yes')
    await thanks(later.runId)
    await thanks(two.runId)
    await clockwork.lookAt('finance')
    expect((await w.approvals.get('finance', later.id))!.state).toBe('open')
    expect(await say(two, 'ben', 'yes')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
  })

  test('hides nothing that came before it: that one has to be read, and who has read it needs no more', async () => {
    const a = await asked()
    await comes(a.runId, { amount: '80.00' }, { waits: true })
    await thanks(a.runId)
    expect(await inFinance('finance', (tx) => newsOf(w.deps, tx, a.runId))).toMatchObject({ came: 1, read: 0, last: { number: 1, input: { amount: '80.00' }, isThanks: false } })
    expect([codeOf(await say(a, 'ada', 'yes')), await openStops(a.runId)]).toEqual(['came_again', 1])
    expect([codeOf(await say(a, 'ada', 'yes', 1)), await openStops(a.runId), await stand(a)]).toEqual(['taken', 0, [2, 1]])
  })

  test('on the page of the run, too: what they have read counts, and the thanks after it do not', async () => {
    const runId = await w.newRun()
    await comes(runId, { amount: '80.00' }, { waits: true })
    const look = (upTo: number) => inFinance('finance', (tx) => lookAtNews(tx, w.deps, { runId, person: 'sam', upTo }))
    await thanks(runId)
    expect([await look(1), await openStops(runId), await look(2)]).toEqual([{ kind: 'read' }, 0, { kind: 'known' }])
    await comes(runId, { amount: '90.00' })
    expect(await look(2)).toEqual({ kind: 'more', came: 3 })
  })
})
