/** Approvals on a real PostgreSQL (GTW-4): used once, bound to one request, decided by who may do it now. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type Approval, type ApprovalRequest, undoKey } from '../../contracts/index.ts'
import { addStop, type AreaTx, endStop, getApproval, getQuestion, lockInboxOfRun, putPerson } from '../../store/index.ts'
import { scopeOf } from '../deps.ts'
import { approvalDigest, SUBJECT_PARTS, type ApprovalSubject, type SubjectPart, TESTER_ROLE, TESTERS } from '../index.ts'
import { digestOfText, HOUR, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

const area = { areaId: 'finance' }
async function asked(change: Partial<ApprovalRequest> = {}): Promise<{ runId: string; request: ApprovalRequest; approval: Approval; id: string }> {
  const runId = await w.newRun()
  const request = refundRequest(w, runId, change)
  const approval = await w.approvals.ask(request)
  return { runId, request, approval, id: approval.approvalId }
}
const decide = (approvalId: string, person: string, answer: 'yes' | 'no' = 'yes', reason: string | null = null) => w.approvals.decide({ ...area, approvalId, person, answer, reason })
const use = (a: { id: string; request: ApprovalRequest }, change: Partial<{ requestKey: string; digest: string; runId: string; areaId: string }> = {}) =>
  w.approvals.use({ ...area, approvalId: a.id, runId: a.request.scope.runId, requestKey: a.request.requestKey, digest: a.request.digest, ...change })
const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind

describe('an approval is used once', () => {
  test('asked, given and used; the run is told, and every step is in the record', async () => {
    const a = await asked()
    expect(a.approval).toEqual({ approvalId: a.id, request: a.request, state: 'open', decisions: [] })
    expect(await use(a)).toEqual({ kind: 'open' })
    const given = await decide(a.id, 'ada', 'yes', ' It is right. ')
    expect(given.kind === 'taken' && [given.approval.state, given.approval.decisions]).toEqual(['given', [{ person: 'ada', answer: 'yes', reason: 'It is right.', wanted: null, at: w.clock.now().toISOString() }]])
    expect(await w.approvals.get('finance', a.id)).toEqual((given as { approval: Approval }).approval)
    expect(w.engine.told.filter(s => s.runId === a.runId)).toEqual([{ runId: a.runId, name: `approval:${a.id}`, signalId: `approval:${a.id}:given`, value: 'given' }])
    expect(await use(a)).toEqual({ kind: 'ok', people: ['ada'] })
    expect((await w.approvals.get('finance', a.id))!.state).toBe('used')
    // the same action after a restart gets the same answer, another action does not
    expect(await use(a)).toEqual({ kind: 'ok', people: ['ada'] })
    expect(codeOf(await use(a, { requestKey: 'refund/2' }))).toBe('used_before')

    const events = await w.events(a.runId)
    expect(events.map(e => e.type)).toEqual(['approval.asked', 'approval.said', 'approval.decided'])
    const [asking, said, decided] = [events[0]!, events[1]!, events[2]!]
    expect(asking.details).toMatchObject({ peopleNeeded: 1 })
    expect(said).toEqual({ type: 'approval.said', actor: { kind: 'person', id: 'ada' }, details: { approvalId: a.id, requestKey: 'refund/1', person: 'ada', answer: 'yes', role: 'finance-lead', moreNeeded: 0, reason: 'It is right.', channel: null, goesAt: null, saw: decided.details.saw! } })
    expect(decided.actor).toEqual({ kind: 'person', id: 'ada' })
    // person, time, rule and the text that was seen
    expect(decided.details).toMatchObject({ result: 'given', people: ['ada'], askedBy: 'refund-above-500', decisions: [{ person: 'ada', at: w.clock.now().toISOString() }] })
    expect(decided.details.saw).toContain('Amount: 800.00 EUR')
    const [row] = await w.sql`select saw, seen_digest, role, as_stand_in from decisions where approval_id = ${a.id}`
    expect(row).toEqual({ saw: decided.details.saw, seen_digest: digestOfText(row.saw), role: 'finance-lead', as_stand_in: false })
  })

  test('two workers that use it for different actions at the same moment: exactly one gets it', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await asked()
      await decide(a.id, 'ada')
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => use(a, { requestKey: `refund/${i}` })))
      expect(results.map(codeOf).sort()).toEqual(['ok', ...Array.from({ length: 7 }, () => 'used_before')])
    }
  })

  test('not for another run, another area, or an id that nobody gave', async () => {
    const a = await asked()
    await decide(a.id, 'ada')
    expect(codeOf(await use(a, { runId: await w.newRun() }))).toBe('not_found')
    expect(codeOf(await use(a, { areaId: 'sales' }))).toBe('not_found')
    expect(codeOf(await use({ ...a, id: 'none' }))).toBe('not_found')
    expect(await w.approvals.get('sales', a.id)).toBeNull()
    expect(codeOf(await w.approvals.decide({ areaId: 'sales', approvalId: a.id, person: 'ada', answer: 'yes', reason: null }))).toBe('not_found')
  })

  describe('one changed part of what was approved, and it does not fit any more', () => {
    const scope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'a'.repeat(64) }
    const subject: ApprovalSubject = { scope, actionId: 'book-refund', input: { invoiceId: 'INV-4711', amount: '800.00' }, amount: { value: '800.00', currency: 'EUR' }, seen: ['1'.repeat(64)] }
    const changes: Record<SubjectPart, Partial<ApprovalSubject>> = {
      action: { actionId: 'book-credit' },
      input: { input: { invoiceId: 'INV-4712', amount: '800.00' } },
      release: { scope: { ...scope, releaseDigest: 'b'.repeat(64) } },
      case: { scope: { ...scope, caseId: 'case-2' } },
      amount: { amount: { value: '800.01', currency: 'EUR' } },
      seen: { seen: ['2'.repeat(64)] },
    }
    test.each(Object.entries(changes))('%s', async (_part, change) => {
      const a = await asked({ digest: approvalDigest(subject) })
      await decide(a.id, 'ada')
      const changed = await use(a, { digest: approvalDigest({ ...subject, ...change }) })
      expect(codeOf(changed)).toBe('changed')
      expect((changed as { problem: { message: string } }).problem.message).toContain('needs a new approval')
      // it was not used up by the attempt
      expect((await use(a)).kind).toBe('ok')
    })
    test('and every part has a line above', () => {
      expect(Object.keys(changes).sort()).toEqual([...SUBJECT_PARTS].sort())
    })
  })
})

describe('a yes that was used for a call that was held back', () => {
  const giveBack = (a: { id: string; request: ApprovalRequest }, change: Partial<{ requestKey: string; runId: string; areaId: string }> = {}) =>
    w.approvals.giveBack({ ...area, approvalId: a.id, runId: a.request.scope.runId, requestKey: a.request.requestKey, ...change })
  const end = (runId: string) => w.sql`update runs set state = 'canceled', ended_at = now() where id = ${runId}`
  const usedNow = async (approvalId: string) => (await w.sql`select state, used_at, used_by from approvals where id = ${approvalId}`)[0]

  test('is there again for whoever asks next, however often it is said', async () => {
    const a = await asked()
    await decide(a.id, 'ada')
    // Nothing was used yet
    await giveBack(a)
    expect(await usedNow(a.id)).toEqual({ state: 'given', used_at: null, used_by: null })
    await use(a)
    for (let time = 0; time < 2; time++) await giveBack(a)
    expect(await usedNow(a.id)).toEqual({ state: 'given', used_at: null, used_by: null })
    expect(await use(a, { requestKey: 'refund/2' })).toEqual({ kind: 'ok', people: ['ada'] })
    // The first one has it no more, so it gives nothing back
    await giveBack(a)
    expect(await usedNow(a.id)).toMatchObject({ state: 'used', used_by: 'refund/2' })
  })

  test('is not given back by another request, another run, or after its run', async () => {
    const [a, other] = [await asked(), await asked()]
    await decide(a.id, 'ada')
    await use(a)
    await giveBack(a, { requestKey: 'refund/2' })
    await giveBack(a, { runId: other.runId })
    expect(await usedNow(a.id)).toMatchObject({ state: 'used', used_by: 'refund/1' })
    await end(a.runId)
    await giveBack(a)
    expect(await usedNow(a.id)).toMatchObject({ state: 'used', used_by: 'refund/1' })
  })

  test('of a person who takes an action back it is there again after the run too', async () => {
    const a = await asked({ requestKey: undoKey('attempt-1') })
    await decide(a.id, 'ada')
    await end(a.runId)
    await use(a)
    await giveBack(a)
    expect(await usedNow(a.id)).toEqual({ state: 'given', used_at: null, used_by: null })
    expect(await use(a)).toEqual({ kind: 'ok', people: ['ada'] })
  })

  test('stays used beside another one for the same that is open or given, so there are never two', async () => {
    const a = await asked()
    await decide(a.id, 'ada')
    await use(a)
    const later = await w.approvals.ask({ ...a.request, requestKey: 'refund/2' })
    expect(later.approvalId).not.toBe(a.id)
    await giveBack(a)
    expect((await usedNow(a.id)).state).toBe('used')
    await decide(later.approvalId, 'ada')
    await giveBack(a)
    expect((await usedNow(a.id)).state).toBe('used')
    // Behind it, nothing is in the way any more
    await use({ ...a, id: later.approvalId }, { requestKey: 'refund/2' })
    await giveBack(a)
    expect((await usedNow(a.id)).state).toBe('given')
  })
})

describe('asking', () => {
  test('again after a restart gives the same one, however it stands', async () => {
    const a = await asked()
    expect((await w.approvals.ask(a.request)).approvalId).toBe(a.id)
    await decide(a.id, 'ada')
    expect(await w.approvals.ask(a.request)).toMatchObject({ approvalId: a.id, state: 'given' })
    await use(a)
    expect(await w.approvals.ask(a.request)).toMatchObject({ approvalId: a.id, state: 'used' })
    expect(await w.sql`select count(*)::int as n from approvals where run_id = ${a.runId}`).toEqual([{ n: 1 }] as never)
    expect(await w.notices(a.id)).toEqual(['asked ada', 'asked ben'])
  })

  test('eight workers at the same moment ask one time', async () => {
    const runId = await w.newRun()
    const request = refundRequest(w, runId)
    const ids = (await Promise.all(Array.from({ length: 8 }, () => w.approvals.ask(request)))).map(a => a.approvalId)
    expect(new Set(ids).size).toBe(1)
    expect((await w.events(runId)).map(e => e.type)).toEqual(['approval.asked'])
  })

  test('for something else in the same step takes the first one back, open or given', async () => {
    for (const given of [false, true]) {
      const a = await asked()
      if (given) await decide(a.id, 'ada')
      const b = await w.approvals.ask({ ...a.request, digest: digestOfText('300.00') })
      expect(b).toMatchObject({ state: 'open' })
      expect(b.approvalId).not.toBe(a.id)
      expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'withdrawn' })
      expect(codeOf(await use(a))).toBe('withdrawn')
      expect(codeOf(await decide(a.id, 'ben'))).toBe('late')
      // and back to the first: that is a new question to the people
      const c = await w.approvals.ask(a.request)
      expect(c.approvalId).not.toBe(a.id)
      expect(c.state).toBe('open')
    }
  })

  test('for the same thing from another step gets the no of before, but never a used yes', async () => {
    const a = await asked()
    await decide(a.id, 'ada', 'no', 'The invoice is paid already.')
    const again = await w.approvals.ask({ ...a.request, requestKey: 'refund/2' })
    expect(again).toMatchObject({ approvalId: a.id, state: 'refused' })
    expect(codeOf(await use(a))).toBe('said_no')

    const b = await asked()
    await decide(b.id, 'ada')
    await use(b)
    expect(await w.approvals.ask({ ...b.request, requestKey: 'refund/2' })).toMatchObject({ state: 'open' })
  })

  test('once an operator let the step go again, a no of before does not count for it, and nor does what nobody answered or what went with the run', async () => {
    for (const ended of ['refused', 'over', 'withdrawn'] as const) {
      const a = await asked({ people: { ...refundRequest(w, 'any').people, standInRole: null } })
      if (ended === 'refused') await decide(a.id, 'ada', 'no', 'The invoice is paid already.')
      if (ended === 'over') w.clock.forward(200 * HOUR)
      if (ended === 'withdrawn') await w.approvals.withdraw('finance', a.runId, 'The run is over.')
      // looked at after its last end, it is over
      if (ended === 'over') expect(codeOf(await decide(a.id, 'ada'))).toBe('late')
      expect(await w.approvals.ask(a.request)).toMatchObject({ approvalId: a.id, state: ended })
      const again = { ...a.request, people: refundRequest(w, a.runId).people, retries: 1 }
      const b = await w.approvals.ask(again)
      expect(b).toMatchObject({ state: 'open' })
      expect(b.approvalId).not.toBe(a.id)
      // after a restart it is the same one, and for another step of the workflow too
      expect((await w.approvals.ask(again)).approvalId).toBe(b.approvalId)
      expect((await w.approvals.ask({ ...again, requestKey: 'refund/2' })).approvalId).toBe(b.approvalId)
      await decide(b.approvalId, 'ben', 'no', 'Still paid.')
      expect(await w.approvals.ask(again)).toMatchObject({ approvalId: b.approvalId, state: 'refused' })
      // an agent does not say that somebody let it go again
      expect(await w.approvals.ask({ ...a.request, requestKey: 'agent/1' })).toMatchObject({ state: 'refused' })
    }
  })

  test('what is open, given or used stays what it is, however often the step goes again', async () => {
    const a = await asked()
    const again = { ...a.request, retries: 1 }
    expect(await w.approvals.ask(again)).toMatchObject({ approvalId: a.id, state: 'open' })
    await decide(a.id, 'ada')
    expect(await w.approvals.ask(again)).toMatchObject({ approvalId: a.id, state: 'given' })
    await use(a)
    expect(await w.approvals.ask(again)).toMatchObject({ approvalId: a.id, state: 'used' })
  })

  test('the end of the run leaves the reason why nothing was done after a yes, and puts its own where there is none', async () => {
    const a = await asked()
    const b = await w.approvals.ask({ ...a.request, requestKey: 'refund/2', digest: digestOfText('2') })
    const c = await w.approvals.ask({ ...a.request, requestKey: 'refund/3', digest: digestOfText('3') })
    for (const id of [a.id, b.approvalId]) await decide(id, 'ada')
    await w.approvals.notDone({ areaId: 'finance', approvalId: a.id, runId: a.runId, requestKey: a.request.requestKey, reason: 'The limit of the day has no room.' })
    await w.approvals.withdraw('finance', a.runId, 'The run is over.')
    const reasons = (await w.sql`select id, state, ended_reason as reason from approvals where run_id = ${a.runId}`) as unknown as Array<{ id: string; state: string; reason: string }>
    expect(new Map(reasons.map(({ id, state, reason }) => [id, `${state}: ${reason}`]))).toEqual(new Map([
      [a.id, 'withdrawn: Nothing was done. The limit of the day has no room.'],
      [b.approvalId, 'withdrawn: The run is over.'],
      [c.approvalId, 'withdrawn: The run is over.'],
    ]))
  })

  test('a large input is kept beside the rows and comes back whole', async () => {
    const a = await asked({ input: { note: 'ä'.repeat(100_000) }, title: 'Refund for \u0000 and \ud83d' })
    expect(await w.approvals.get('finance', a.id)).toEqual(a.approval)
    expect((await w.sql`select request is null as is_apart from approvals where id = ${a.id}`)[0]).toEqual({ is_apart: true })
    expect((await decide(a.id, 'ada')).kind).toBe('taken')
  })

  test('nobody has the role: the operators hear it at once', async () => {
    const a = await asked({ people: { ...refundRequest(w, 'x').people, role: 'role:nobody-has-it' } })
    expect(await w.notices(a.id)).toEqual(['nobody otto'])
    // and only who started it has it: that is nobody too
    const b = await asked({ people: { ...refundRequest(w, 'x').people, role: 'role:support' } })
    expect(await w.notices(b.id)).toEqual(['nobody otto'])
    // two are needed, and there is one
    const c = await asked({ twoPeople: true, people: { ...refundRequest(w, 'x').people, role: 'role:finance-head' } })
    expect(await w.notices(c.id)).toEqual(['asked cora', 'nobody otto'])
  })

  test('a named person', async () => {
    const a = await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:Cora@acme.test', standInRole: null } })
    expect(await w.notices(a.id)).toEqual(['asked cora'])
    expect(codeOf(await decide(a.id, 'ada'))).toBe('not_asked')
    expect((await decide(a.id, 'cora')).kind).toBe('taken')
  })

  test('when the event cannot be written, nothing was asked', async () => {
    const runId = await w.newRun()
    w.record.isDown = true
    try {
      await expect(w.approvals.ask(refundRequest(w, runId))).rejects.toThrow('cannot be written')
      await w.approvals.ask(refundRequest(w, runId)).catch(() => {})
    } finally {
      w.record.isDown = false
    }
    expect((await w.sql`select (select count(*)::int from approvals where run_id = ${runId}) as approvals, (select count(*)::int from notices where about_id in (select id from approvals where run_id = ${runId})) as notices`)[0]).toEqual({ approvals: 0, notices: 0 })
  })
})

describe('who may decide', () => {
  test('a person who lost the role while it was open cannot, and one who got it can', async () => {
    const a = await asked()
    await w.take('ada', 'finance-lead')
    try {
      expect(codeOf(await decide(a.id, 'ada'))).toBe('not_asked')
      expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'open', decisions: [] })
      await w.give('nils', 'finance-lead')
      expect((await decide(a.id, 'nils')).kind).toBe('taken')
    } finally {
      await w.give('ada', 'finance-lead')
      await w.take('nils', 'finance-lead')
    }
  })

  test('who started it cannot, unless the package allows it with a reason, which is kept', async () => {
    const a = await asked()
    expect(codeOf(await decide(a.id, 'sam'))).toBe('own')
    const b = await asked({ ownAllowed: 'Only one person works in the evening.' })
    expect((await decide(b.id, 'sam')).kind).toBe('taken')
    expect((await w.sql`select own_reason from decisions where approval_id = ${b.id}`)[0]).toEqual({ own_reason: 'Only one person works in the evening.' })
  })

  test('nobody without an account, or with one that is turned off', async () => {
    const a = await asked()
    expect(codeOf(await decide(a.id, 'nobody'))).toBe('not_here')
    expect(codeOf(await decide(a.id, 'nils'))).toBe('not_asked')
    await w.sql`update people set deactivated_at = now() where id = 'ben'`
    try {
      expect(codeOf(await decide(a.id, 'ben'))).toBe('not_here')
    } finally {
      await w.sql`update people set deactivated_at = null where id = 'ben'`
    }
  })

  test('the stand-in only from the deadline on, and the first one still then', async () => {
    const a = await asked()
    expect(codeOf(await decide(a.id, 'cora'))).toBe('not_yet')
    w.clock.forward(48 * HOUR)
    expect((await decide(a.id, 'cora')).kind).toBe('taken')
    expect((await w.sql`select role, as_stand_in from decisions where approval_id = ${a.id}`)[0]).toEqual({ role: 'finance-head', as_stand_in: true })
    const b = await asked()
    w.clock.forward(50 * HOUR)
    expect((await decide(b.id, 'ada')).kind).toBe('taken')
  })

  test('after the last end it is over: no answer is a no, also when nothing looked at it in time', async () => {
    const alone = { role: 'role:finance-lead', standInRole: null, deadline: new Date(w.clock.at + 48 * HOUR).toISOString(), end: new Date(w.clock.at + 48 * HOUR).toISOString() }
    const a = await asked({ people: alone })
    const b = await asked({ people: alone })
    w.clock.forward(48 * HOUR)
    const late = await decide(a.id, 'ada')
    expect(late.kind === 'late' && late.approval.state).toBe('over')
    expect(codeOf(await use(a))).toBe('nobody_answered')
    expect(w.engine.told.filter(s => s.runId === a.runId).map(s => s.value)).toEqual(['over'])
    expect(codeOf(await use(b))).toBe('nobody_answered')
    expect((await w.events(b.runId)).at(-1)).toMatchObject({ type: 'approval.decided', actor: { kind: 'system' }, details: { result: 'over', people: [] } })
  })

  test('a stand-in who was not asked in time, because no program was there, gets the whole time from now on', async () => {
    const a = await asked()
    w.clock.forward(200 * HOUR)
    expect(await use(a)).toEqual({ kind: 'open' })
    expect(await w.notices(a.id)).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    w.clock.forward(47 * HOUR)
    expect((await decide(a.id, 'cora')).kind).toBe('taken')
    const b = await asked()
    w.clock.forward(200 * HOUR)
    await use(b)
    w.clock.forward(48 * HOUR)
    expect(codeOf(await use(b))).toBe('nobody_answered')
  })

  test('two people: the second one has to be another one', async () => {
    const a = await asked({ twoPeople: true })
    expect(await decide(a.id, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [{ person: 'ada' }] } })
    expect(await decide(a.id, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'open', decisions: [{ person: 'ada' }] } })
    expect(codeOf(await use(a))).toBe('open')
    expect(await decide(a.id, 'ben')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    expect(await use(a)).toEqual({ kind: 'ok', people: ['ada', 'ben'] })
    const b = await asked({ twoPeople: true })
    await decide(b.id, 'ada')
    expect(await decide(b.id, 'ben', 'no', 'Too much.')).toMatchObject({ kind: 'taken', approval: { state: 'refused' } })
    // nobody has said yes after them, so the first one can say no instead
    const c = await asked({ twoPeople: true })
    await decide(c.id, 'ada')
    expect(await decide(c.id, 'ada', 'no', 'Oh no.')).toMatchObject({ kind: 'taken', approval: { state: 'refused', decisions: [{ person: 'ada', answer: 'no', reason: 'Oh no.' }] } })
  })

  test('two people at the same moment give it together, and one person twice does not', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await asked({ twoPeople: true })
      await Promise.all([decide(a.id, 'ada'), decide(a.id, 'ada')])
      expect((await w.approvals.get('finance', a.id))!).toMatchObject({ state: 'open', decisions: [{ person: 'ada' }] })
      const b = await asked({ twoPeople: true })
      await Promise.all([decide(b.id, 'ada'), decide(b.id, 'ben')])
      expect((await w.approvals.get('finance', b.id))!.state).toBe('given')
    }
  })
})

describe('a no', () => {
  test('needs a reason, and can say what the person wants instead', async () => {
    const a = await asked()
    expect(codeOf(await decide(a.id, 'ada', 'no', '  '))).toBe('reason_missing')
    const no = await w.approvals.decide({ ...area, approvalId: a.id, person: 'ada', answer: 'no', reason: 'Half of it.', wanted: { invoiceId: 'INV-4711', amount: '400.00' } })
    expect(no).toMatchObject({ kind: 'taken', approval: { state: 'refused', decisions: [{ answer: 'no', reason: 'Half of it.', wanted: { amount: '400.00' } }] } })
    // the run asks anew, with another digest, and who wanted it does not approve it. Nobody has to tell the inbox who that was
    const b = await w.approvals.ask({ ...a.request, digest: digestOfText('400.00'), input: { invoiceId: 'INV-4711', amount: '400' } })
    expect(b.state).toBe('open')
    expect(codeOf(await decide(b.approvalId, 'ada'))).toBe('wanted')
    expect((await decide(b.approvalId, 'ben')).kind).toBe('taken')
    // with a reason of the package too
    const c = await asked({ wantedBy: ['ada'], excluded: ['ada'], ownAllowed: 'x' })
    expect(codeOf(await decide(c.id, 'ada'))).toBe('wanted')
  })

  describe('and a text that the person wrote instead: another person says yes to it', () => {
    const [WROTE, WANTED] = ['Our lamp of April!!! Only today!!!', 'Our lamp of April is made of brass from old ships.']
    const post = (text: string, change: Partial<ApprovalRequest> = {}): Partial<ApprovalRequest> => ({ requestKey: 'write/1', digest: digestOfText(text), actionId: 'post-on-linkedin', input: { text, picture: 'file-1' }, amount: null, ...change })
    const instead = async (person = 'ada', change: Partial<ApprovalRequest> = {}) => {
      const a = await asked(post(WROTE, change))
      const no = await w.approvals.decide({ ...area, approvalId: a.id, person, answer: 'no', reason: 'Please take my text.', wanted: { text: WANTED, picture: 'file-1' } })
      expect(no.kind).toBe('taken')
      return a
    }
    const wantedBy = async (id: string) => (await w.t.store.inArea('finance', (tx) => getApproval(tx, id)))!.wantedBy

    test('in every request of the run that has it, on another network too', async () => {
      const { runId } = await instead()
      const again = await w.approvals.ask(refundRequest(w, runId, post(`${WANTED} #lamps`, { requestKey: 'write/2' })))
      const other = await w.approvals.ask(refundRequest(w, runId, post(WANTED, { requestKey: 'write/3', actionId: 'post-on-x' })))
      for (const { approvalId } of [again, other]) {
        expect(await wantedBy(approvalId)).toEqual(['ada'])
        expect(codeOf(await decide(approvalId, 'ada'))).toBe('wanted')
        expect(await decide(approvalId, 'ben')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
      }
      // the agent wrote this one by itself
      const own = await w.approvals.ask(refundRequest(w, runId, post('Come and see our new lamp in the shop.', { requestKey: 'write/4' })))
      expect(await decide(own.approvalId, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    })

    test('in a later run of the same case, and not in another case or in another area', async () => {
      const first = await instead()
      const later = await w.newRun()
      await w.sql`update runs set case_id = (select case_id from runs where id = ${first.runId}) where id = ${later}`
      expect(await wantedBy((await w.approvals.ask(refundRequest(w, later, post(WANTED)))).approvalId)).toEqual(['ada'])
      expect(await wantedBy((await asked(post(WANTED))).id)).toEqual([])
      const elsewhere = await w.newRun('sales')
      const there = await w.approvals.ask({ ...refundRequest(w, elsewhere, post(WANTED)), scope: { areaId: 'sales', runId: elsewhere, caseId: 'case-1', releaseDigest: 'a'.repeat(64) } })
      expect((await w.t.store.inArea('sales', (tx) => getApproval(tx, there.approvalId)))!.wantedBy).toEqual([])
    })

    test('by two people, each with a text of their own that stands in it: both have to leave it to somebody else', async () => {
      const a = await instead()
      const b = await w.approvals.ask(refundRequest(w, a.runId, post('Another text of the agent', { requestKey: 'write/2' })))
      await w.approvals.decide({ ...area, approvalId: b.approvalId, person: 'ben', answer: 'no', reason: 'Rather so.', wanted: { text: 'Come and see it in the shop.' } })
      const both = await w.approvals.ask(refundRequest(w, a.runId, post(`${WANTED} Come and see it in the shop.`, { requestKey: 'write/3' })))
      expect((await wantedBy(both.approvalId)).toSorted()).toEqual(['ada', 'ben'])
      expect([codeOf(await decide(both.approvalId, 'ada')), codeOf(await decide(both.approvalId, 'ben'))]).toEqual(['wanted', 'wanted'])
      expect((await w.approvals.handOver({ ...area, approvalId: both.approvalId, person: 'ada' })).kind).toBe('taken')
      expect(await decide(both.approvalId, 'cora')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    })

    test('but what somebody is asked alone about, because it is their own, they still decide in their own words', async () => {
      const own: Partial<ApprovalRequest> = { excluded: ['ada'], ownAllowed: 'It is theirs.', people: { ...refundRequest(w, 'x').people, role: 'person:ada', ofRole: 'role:finance-lead' } }
      const { runId } = await instead('ada', own)
      const again = await w.approvals.ask(refundRequest(w, runId, post(WANTED, { ...own, requestKey: 'write/2' })))
      expect(await wantedBy(again.approvalId)).toEqual([])
      expect(await decide(again.approvalId, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    })
  })

  test('is refused with a yes that wants something else, with a text that cannot be kept, or with one that is too long', async () => {
    const a = await asked()
    expect(codeOf(await w.approvals.decide({ ...area, approvalId: a.id, person: 'ada', answer: 'yes', reason: null, wanted: { amount: '1' } }))).toBe('wanted_with_yes')
    for (const bad of ['a\u0000b', 'a\ud83d']) expect(codeOf(await decide(a.id, 'ada', 'no', bad))).toBe('bad_character')
    expect(codeOf(await decide(a.id, 'ada', 'no', 'x'.repeat(2_001)))).toBe('too_long')
    expect(codeOf(await w.approvals.decide({ ...area, approvalId: a.id, person: 'ada', answer: 'no', reason: 'x', wanted: { a: 'a\u0000' } }))).toBe('wanted_unusable')
    expect(codeOf(await w.approvals.decide({ ...area, approvalId: a.id, person: 'ada', answer: 'no', reason: 'x', wanted: { a: ['b', { 'c\ud83d': 1 }] } }))).toBe('wanted_unusable')
    expect(codeOf(await w.approvals.decide({ ...area, approvalId: a.id, person: 'ada', answer: 'no', reason: 'x', wanted: { a: 'x'.repeat(70_000) } }))).toBe('wanted_unusable')
    expect((await decide(a.id, 'ada', 'no', `${'😀'.repeat(1_990)} "'; drop`)).kind).toBe('taken')
  })

  test('and a yes at the same moment: the first counts, the other one hears it', async () => {
    const states = new Set<string>()
    for (let round = 0; round < 10; round++) {
      const a = await asked()
      const both = await Promise.all(round % 2 ? [decide(a.id, 'ada'), decide(a.id, 'ben', 'no', 'No.')] : [decide(a.id, 'ben', 'no', 'No.'), decide(a.id, 'ada')])
      expect(both.map(r => r.kind).sort()).toEqual(['late', 'taken'])
      const now = (await w.approvals.get('finance', a.id))!
      for (const r of both) expect((r as { approval: Approval }).approval.state).toBe(now.state)
      expect(now.decisions).toHaveLength(1)
      states.add(now.state)
      expect(w.engine.told.filter(s => s.runId === a.runId).map(s => s.value)).toEqual([now.state])
    }
    expect([...states].every(s => s === 'given' || s === 'refused')).toBe(true)
  })
})

describe('taken back', () => {
  test('a run that is canceled while two approvals and a question wait: all go, and nobody tells the run', async () => {
    const a = await asked()
    const b = await w.approvals.ask({ ...a.request, requestKey: 'refund/2', digest: digestOfText('other') })
    await decide(b.approvalId, 'ada')
    w.engine.told.length = 0
    await w.approvals.withdraw('finance', a.runId, 'The run was canceled.')
    for (const id of [a.id, b.approvalId]) expect(await w.approvals.get('finance', id)).toMatchObject({ state: 'withdrawn' })
    expect(codeOf(await decide(a.id, 'ada'))).toBe('late')
    expect(codeOf(await w.approvals.use({ ...area, approvalId: b.approvalId, runId: a.runId, requestKey: 'refund/2', digest: digestOfText('other') }))).toBe('withdrawn')
    expect(w.engine.told).toEqual([])
    const before = await w.events(a.runId)
    await w.approvals.withdraw('finance', a.runId, 'The run was canceled.')
    expect(await w.events(a.runId)).toEqual(before)
    expect(before.map(e => e.details.result ?? e.type)).toEqual(['approval.asked', 'approval.asked', 'approval.said', 'given', 'withdrawn', 'withdrawn'])
  })

  test('whose yes let something happen hears once that nothing was done, and nobody else hears it', async () => {
    const heard = async (id: string) => (await w.notices(id)).filter((line) => line.startsWith('not_done'))
    const [given, told, half, none] = [await asked(), await asked(), await asked({ twoPeople: true }), await asked()]
    for (const { id } of [given, told, half]) await decide(id, 'ada')
    await w.approvals.notDone({ areaId: 'finance', approvalId: told.id, runId: told.runId, requestKey: told.request.requestKey, reason: 'The limit of the day has no room.' })
    expect(await heard(told.id)).toEqual(['not_done ada'])
    // an email about it that has left does not leave again
    await w.sql`delete from notices where about_id = ${told.id}`
    for (const { runId } of [given, told, half, none]) await w.approvals.withdraw('finance', runId, 'The run was canceled.')
    expect(await Promise.all([given, told, half, none].map(({ id }) => heard(id)))).toEqual([['not_done ada'], [], [], []])
  })

  test('waits for a request of the same run that is being written, and takes it back too', async () => {
    const runId = await w.newRun()
    const [holds, written] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const asking = w.deps.store.inArea('finance', async (tx) => {
      await lockInboxOfRun(tx, runId)
      holds.resolve()
      await written.promise
    })
    await holds.promise
    let isOver = false
    const ending = w.approvals.withdraw('finance', runId, 'The run was canceled.').then(() => void (isOver = true))
    await Bun.sleep(150)
    expect(isOver).toBe(false)
    written.resolve()
    await Promise.all([asking, ending])
  })

  test('a request that comes after the end of its run is over from the beginning', async () => {
    const runId = await w.newRun()
    await w.sql`update runs set state = 'canceled', ended_at = now() where id = ${runId}`
    const a = await w.approvals.ask(refundRequest(w, runId))
    expect(a.state).toBe('withdrawn')
    expect(await w.notices(a.approvalId)).toEqual([])
    expect(codeOf(await decide(a.approvalId, 'ada'))).toBe('late')
  })

  test('what a person asks for to take an action back is asked after the run too, and does not end with it', async () => {
    const a = await asked({ requestKey: undoKey('attempt-1') })
    await w.approvals.withdraw('finance', a.runId, 'The run is over.')
    expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'open' })
    await w.sql`update runs set state = 'done', ended_at = now() where id = ${a.runId}`
    const later = await w.approvals.ask({ ...a.request, requestKey: undoKey('attempt-2'), digest: digestOfText('another refund') })
    expect(later.state).toBe('open')
    expect((await decide(later.approvalId, 'ada')).kind).toBe('taken')
    expect(await w.approvals.use({ ...area, approvalId: later.approvalId, runId: a.runId, requestKey: undoKey('attempt-2'), digest: digestOfText('another refund') })).toEqual({ kind: 'ok', people: ['ada'] })
  })
})

test('while its run is stopped, taking an action back can be approved, and nothing else; while the tool is stopped, neither', async () => {
  const [undo, action] = [await asked({ requestKey: undoKey('attempt-3') }), await asked()]
  const at = w.clock.now()
  const stop = (id: string, covers: 'run' | 'tool', target: string) => w.deps.store.inArea('finance', tx => addStop(tx, { id, covers, target, form: 'pause', reason: 'The bank is closed.', by: 'otto', at }))
  const end = (id: string) => w.deps.store.inArea('finance', tx => endStop(tx, id, { by: 'otto', reason: 'It is open.', at }))
  await stop('of-tool', 'tool', undo.request.actionId)
  expect(codeOf(await decide(undo.id, 'ada'))).toBe('stopped')
  await end('of-tool')
  await stop('of-undo-run', 'run', undo.runId)
  await stop('of-action-run', 'run', action.runId)
  expect((await decide(undo.id, 'ada')).kind).toBe('taken')
  expect(codeOf(await decide(action.id, 'ada'))).toBe('stopped')
  // a no changes nothing outside, so nobody has to wait for the end of the stop with it
  const refused = await asked()
  await stop('of-refused-run', 'run', refused.runId)
  expect(await decide(refused.id, 'ada', 'no', 'Not this one.')).toMatchObject({ kind: 'taken', approval: { state: 'refused' } })
  await end('of-undo-run')
  await end('of-action-run')
  expect((await decide(action.id, 'ada')).kind).toBe('taken')
})

test('in a try of a draft nobody real is asked, not even a stand-in, and the made-up people decide', async () => {
  const runId = await w.newRun()
  await w.sql`update cases set is_try = true where id = (select case_id from runs where id = ${runId})`
  await w.deps.store.asAdministrator((tx) => putPerson(tx, { id: TESTERS[0], issuer: 'nexgile', subject: TESTERS[0], email: null, name: 'Tester 1', at: w.clock.now() }))
  const { approvalId } = await w.approvals.ask(refundRequest(w, runId))
  const [row] = await w.sql`select role, stand_in_role from approvals where id = ${approvalId}`
  expect([row.role, row.stand_in_role, await w.notices(approvalId)]).toEqual([TESTER_ROLE, null, []])
  for (const person of ['ada', 'cora', 'sam', 'otto']) expect(codeOf(await decide(approvalId, person))).toBe('not_asked')
  expect(codeOf(await w.approvals.handOver({ ...area, approvalId, person: TESTERS[0] }))).toBe('no_stand_in')
  expect((await decide(approvalId, TESTERS[0])).kind).toBe('taken')
})

describe('given to the stand-in before the deadline', () => {
  test('by the approver, or by who started it', async () => {
    const a = await asked()
    w.clock.forward(HOUR)
    expect((await w.approvals.handOver({ ...area, approvalId: a.id, person: 'ada' })).kind).toBe('taken')
    expect(await w.notices(a.id)).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    expect((await w.approvals.handOver({ ...area, approvalId: a.id, person: 'ben' })).kind).toBe('taken')
    const [row] = await w.sql`select handed_over_by, ends_at from approvals where id = ${a.id}`
    expect([row.handed_over_by, row.ends_at.toISOString()]).toEqual(['ada', a.request.people.end])
    expect((await decide(a.id, 'cora')).kind).toBe('taken')
    const b = await asked()
    expect((await w.approvals.handOver({ ...area, approvalId: b.id, person: 'sam' })).kind).toBe('taken')
    expect(codeOf(await decide(b.id, 'sam'))).toBe('own')
  })

  test('not by others, and not without a stand-in', async () => {
    const a = await asked()
    for (const person of ['otto', 'nils']) expect(codeOf(await w.approvals.handOver({ ...area, approvalId: a.id, person }))).toBe('not_asked')
    expect(codeOf(await w.approvals.handOver({ ...area, approvalId: a.id, person: 'cora' }))).toBe('not_yet')
    const b = await asked({ people: { ...a.request.people, standInRole: null } })
    expect(codeOf(await w.approvals.handOver({ ...area, approvalId: b.id, person: 'ada' }))).toBe('no_stand_in')
  })
})

describe('the run hears how it ended', () => {
  test('later, when the engine did not answer; the decision holds', async () => {
    const a = await asked()
    w.engine.isDown = true
    try {
      expect(await decide(a.id, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    } finally {
      w.engine.isDown = false
    }
    expect(w.warnings.at(-1)).toEqual({ event: 'people.signal_failed', details: { about: 'approval', id: a.id, error: 'Error' } })
    expect((await w.sql`select signal_due from approvals where id = ${a.id}`)[0]).toEqual({ signal_due: true })
    // the next touch sends it
    expect((await decide(a.id, 'ben')).kind).toBe('late')
    expect(w.engine.told.filter(s => s.runId === a.runId)).toHaveLength(1)
    expect((await w.sql`select signal_due from approvals where id = ${a.id}`)[0]).toEqual({ signal_due: false })
  })

  test('an action without a run of the engine has nobody to tell', async () => {
    const a = await asked()
    w.engine.unknown = true
    try {
      expect((await decide(a.id, 'ada')).kind).toBe('taken')
    } finally {
      w.engine.unknown = false
    }
    expect((await w.sql`select signal_due from approvals where id = ${a.id}`)[0]).toEqual({ signal_due: false })
  })
})

describe('each word of a person has an event of its own', () => {
  const saidIn = async (runId: string) => (await w.events(runId)).filter(e => e.type === 'approval.said').map(({ actor, details: { person, answer, role, moreNeeded, reason } }) => [actor, person, answer, role, moreNeeded, reason])
  const by = (id: string) => ({ kind: 'person' as const, id })

  test('of two people the first one too, at that moment, with what they saw', async () => {
    const a = await asked({ twoPeople: true })
    await decide(a.id, 'ada', 'yes', 'I know her.')
    const first = await w.events(a.runId)
    expect(first.map(e => e.type)).toEqual(['approval.asked', 'approval.said'])
    expect(first[0]!.details).toMatchObject({ peopleNeeded: 2 })
    // what somebody asks about it stands on the page of the second person, and did not on that of the first one
    expect((await w.approvals.askBack({ ...area, approvalId: a.id, person: 'ben', question: 'Which order?' })).kind).toBe('taken')
    await decide(a.id, 'ben')
    expect(await saidIn(a.runId)).toEqual([[by('ada'), 'ada', 'yes', 'finance-lead', 1, 'I know her.'], [by('ben'), 'ben', 'yes', 'finance-lead', 0, null]])
    const events = await w.events(a.runId)
    expect(events.map(e => e.type)).toEqual(['approval.asked', 'approval.said', 'approval.said', 'approval.decided'])
    expect(events[1]!.details.saw).not.toContain('Which order?')
    expect(events[2]!.details.saw).toContain('Which order?')
    // word for word what the rows say
    expect((await w.sql`select saw from decisions where approval_id = ${a.id} and answer = 'yes' order by at, person_id`).map((row: { saw: string }) => row.saw).sort()).toEqual([events[1]!.details.saw, events[2]!.details.saw].sort() as string[])
  })

  test('a no after a yes, a no alone, and one of the stand-in', async () => {
    const a = await asked({ twoPeople: true })
    await decide(a.id, 'ada')
    await decide(a.id, 'ben', 'no', 'Too much.')
    expect(await saidIn(a.runId)).toEqual([[by('ada'), 'ada', 'yes', 'finance-lead', 1, null], [by('ben'), 'ben', 'no', 'finance-lead', 0, 'Too much.']])
    // the first of two people says no: nobody else is needed any more
    const b = await asked({ twoPeople: true })
    await decide(b.id, 'ada', 'no', 'No.')
    expect(await saidIn(b.runId)).toEqual([[by('ada'), 'ada', 'no', 'finance-lead', 0, 'No.']])
    const c = await asked()
    await w.approvals.handOver({ ...area, approvalId: c.id, person: 'ada' })
    await decide(c.id, 'cora')
    expect(await saidIn(c.runId)).toEqual([[by('cora'), 'cora', 'yes', 'finance-head', 0, null]])
  })

  test('and nobody else has one: not who said it twice, came late, may not decide, only asked back, or never answered', async () => {
    const a = await asked({ twoPeople: true })
    await Promise.all([decide(a.id, 'ada'), decide(a.id, 'ada'), decide(a.id, 'ada')])
    await decide(a.id, 'sam')
    await w.approvals.askBack({ ...area, approvalId: a.id, person: 'ben', question: 'Which order?' })
    expect((await saidIn(a.runId)).map(([, person]) => person)).toEqual(['ada'])
    await w.approvals.withdraw('finance', a.runId, 'The run was canceled.')
    await decide(a.id, 'ben')
    expect((await saidIn(a.runId)).map(([, person]) => person)).toEqual(['ada'])
    const over = await asked()
    w.clock.forward(200 * HOUR)
    await use(over)
    expect(await saidIn(over.runId)).toEqual([])
  })

  test('two people at the same moment: one of them ended it', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await asked({ twoPeople: true })
      await Promise.all([decide(a.id, 'ada'), decide(a.id, 'ben')])
      const said = await saidIn(a.runId)
      expect([said.map(([, person]) => person).sort(), said.map(([, , , , moreNeeded]) => moreNeeded)]).toEqual([['ada', 'ben'], [1, 0]])
    }
  })

  test('the first yes of two that the record cannot take is no yes, and can be said again', async () => {
    const a = await asked({ twoPeople: true })
    w.record.isDown = true
    const failed = await decide(a.id, 'ada').then(() => null, (err: Error) => err.message)
    w.record.isDown = false
    expect(failed).toBe('the record cannot be written')
    expect((await w.approvals.get('finance', a.id))!.decisions).toEqual([])
    expect(await saidIn(a.runId)).toEqual([])
    expect((await decide(a.id, 'ada')).kind).toBe('taken')
    expect(await saidIn(a.runId)).toHaveLength(1)
  })
})

test('a decision that the record cannot take is no decision', async () => {
  const a = await asked()
  w.record.isDown = true
  try {
    await expect(decide(a.id, 'ada')).rejects.toThrow('cannot be written')
    await decide(a.id, 'ada').catch(() => {})
  } finally {
    w.record.isDown = false
  }
  expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'open', decisions: [] })
  expect((await decide(a.id, 'ada')).kind).toBe('taken')
})

describe('two at the same moment do not wait for each other', () => {
  /**
   * Somebody holds a row, and writes into the record of the run once `other` has come as far as it can without them: as each decision does.
   * When `other` holds the record by then, the database has to end one of the two.
   */
  async function besides(approvalId: string, hold: (tx: AreaTx) => Promise<unknown>, other: () => Promise<unknown>): Promise<void> {
    const begun = Promise.withResolvers<void>()
    const waits = async () => ((await w.sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as unknown[]).length > 0
    const first = w.t.store.inArea('finance', async tx => {
      await hold(tx)
      begun.resolve()
      while (!(await waits())) await Bun.sleep(5)
      await w.record.appendIn(tx, { scope: scopeOf(tx, (await getApproval(tx, approvalId))!), eventKey: 'test:first', actor: { kind: 'system' }, event: { type: 'step.retried', v: 1, step: 'pay', person: 'otto', reason: 'So.' } })
    }, 'test.first')
    await begun.promise
    await Promise.all([first, other()])
  }

  test('the run ends while people are at two of its approvals and at a question', async () => {
    const a = await asked()
    const more = [await w.approvals.ask({ ...a.request, requestKey: 'refund/2', digest: digestOfText('2') }), await w.approvals.ask({ ...a.request, requestKey: 'refund/3', digest: digestOfText('3') })]
    const { questionId } = await w.questions.ask(reasonQuestion(w, a.runId))
    await besides(a.id, tx => getApproval(tx, more[1]!.approvalId, 'wait'), () => w.approvals.withdraw('finance', a.runId, 'The run was stopped.'))
    const states = (await w.sql`select state from approvals where run_id = ${a.runId} union all select state from questions where id = ${questionId}`) as Array<{ state: string }>
    expect(states.map(({ state }) => state)).toEqual(Array.from({ length: 4 }, () => 'withdrawn'))

    const b = await asked()
    const second = await w.questions.ask(reasonQuestion(w, b.runId))
    await besides(b.id, tx => getQuestion(tx, { id: second.questionId }, 'wait'), () => w.approvals.withdraw('finance', b.runId, 'The run was stopped.'))
    expect((await w.approvals.get('finance', b.id))!.state).toBe('withdrawn')
  })

  test('an approver decides while somebody answers what was asked back', async () => {
    const a = await asked()
    await w.approvals.askBack({ ...area, approvalId: a.id, person: 'ada', question: 'Is there a photo?' })
    const [question] = (await w.sql`select id from questions where about_approval = ${a.id}`) as [{ id: string }]
    await besides(a.id, tx => getQuestion(tx, question, 'wait'), () => decide(a.id, 'ada'))
    expect((await w.approvals.get('finance', a.id))!.state).toBe('given')
  })
})
