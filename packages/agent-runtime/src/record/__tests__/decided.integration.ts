/**
 * A yes that nobody gave (RTM-8, #1456), or only one of two people (#1469): somebody writes the rest into the database, and the action is done.
 * The check of the record names that action, and it has nothing to say about any way in which people give a yes. With the real gateway, ledger,
 * approvals and record.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ActionRequest, RunEvent, RunScope } from '../../contracts/index.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { InboxClockwork, OutsideRules } from '../../people/index.ts'
import { addDecision, listOutside, sha256 } from '../../store/index.ts'
import { deletePersonalData } from '../deletion.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'

const signer = createRecordSigner(new Uint8Array(32).fill(3))
let w: GatewayWorld
let lists: RecordLists
let options: CheckOptions
beforeAll(async () => {
  w = await gatewayWorld()
  w.people.deps.outside = { isOn: () => true, sends: true, keys: w.keys }
  await new OutsideRules(w.people.deps).allowDomain('finance', { domain: 'weber.test', packages: null, seen: null, reason: 'A test.', actor: { kind: 'person', id: 'otto' } })
  Object.assign(w.package.actions['book-refund']!.approval, {
    mail: { texts: { en: { subject: 'Refund ${input.invoiceId}', text: 'It is ${input.amount} until ${deadline.day}.' } }, allow: ['amount', 'text'] },
    outside: { people: [{ email: 'jonas@weber.test' }, { email: 'eva@weber.test' }] },
  })
  lists = new RecordLists({ store: w.people.t.store, clock: w.people.clock, signer })
  options = { store: w.people.t.store, verifier: createRecordVerifier([signer.publicKey]) }
})
afterAll(() => w?.drop())
afterEach(() => {
  const approval = w.package.actions['book-refund']!.approval as { people?: 2; outside: { enough?: number } }
  delete approval.people
  delete approval.outside.enough
  w.finance.readsFail = null
  w.restart()
  // each test has its own day, and so its own limit
  w.people.clock.forward(5 * 24 * 3_600_000)
})
const forTwo = () => {
  Object.assign(w.package.actions['book-refund']!.approval, { people: 2 })
  w.restart()
}

/** Of those outside, so many have to say yes. Together they are one of those who the approval needs. */
const forEnough = (enough: number) => {
  Object.assign((w.package.actions['book-refund']!.approval as unknown as { outside: object }).outside, { enough })
  w.restart()
}

/** The package asks two customers too, and one of them says yes behind their link. */
async function sayOutside({ approvalId }: { approvalId: string }, place = 0): Promise<string> {
  const people = await w.people.t.store.inArea('finance', (tx) => listOutside(tx, 'approval', approvalId), 'test')
  return (await w.people.approvals.decideOutside({ areaId: 'finance', approvalId, outsideId: people[place]!.id, answer: 'yes', reason: null, saw: 'It' })).kind
}

const act = async (request: ActionRequest): Promise<string> => codeOf(await w.gateway.act(request))
async function asked(scope: RunScope, requestKey = 'pay'): Promise<ActionRequest & { approvalId: string }> {
  const request = book(scope, { amount: '600.00', requestKey })
  const waiting = await w.gateway.act(request)
  if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
  return { ...request, approvalId: waiting.approvalId }
}
const say = async ({ approvalId }: { approvalId: string }, person: string, answer: 'yes' | 'no' = 'yes'): Promise<string> =>
  (await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer, reason: answer === 'no' ? 'Not this one.' : null })).kind
const checked = async ({ runId }: RunScope) => (await verifyRecord(options, { areaId: 'finance', runId })).problem
const inArea = async ({ runId }: RunScope) => (await verifyArea(options, 'finance')).problems.filter((problem) => problem.runId === runId)

describe('a yes of people', () => {
  const ways: Record<string, (scope: RunScope) => Promise<void>> = {
    'of one person': async (scope) => {
      const request = await asked(scope)
      expect(await say(request, 'ben')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of two people': async (scope) => {
      forTwo()
      const request = await asked(scope)
      expect(await say(request, 'ben')).toBe('taken')
      expect(await act(request)).toBe('waiting')
      expect(await say(request, 'ada')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of two people at the same moment': async (scope) => {
      forTwo()
      const request = await asked(scope)
      expect(await Promise.all([say(request, 'ben'), say(request, 'ada')])).toEqual(['taken', 'taken'])
      expect(await act(request)).toBe('done')
    },
    'of a person and the stand-in': async (scope) => {
      forTwo()
      const request = await asked(scope)
      expect(await say(request, 'ben')).toBe('taken')
      expect((await w.people.approvals.handOver({ areaId: 'finance', approvalId: request.approvalId, person: 'ada' })).kind).toBe('taken')
      expect(await say(request, 'cora')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of the stand-in': async (scope) => {
      const request = await asked(scope)
      w.people.clock.forward(48 * 3_600_000 + 1)
      const clockwork = new InboxClockwork({ ...w.people.deps, clock: w.parts.clock }, { mail: null })
      while ((await clockwork.round()).steps > 0);
      expect(await say(request, 'cora')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'after a no, when the same payment was asked for again with less': async (scope) => {
      const first = await asked(scope, 'pay/1')
      expect(await say(first, 'ben', 'no')).toBe('taken')
      expect(await act(first)).toBe('refused approval_refused')
      const { approvalId, ...rest } = first
      const again = { ...rest, requestKey: 'pay/2', input: { ...rest.input, amount: '550.00' } }
      const second = await w.gateway.act(again)
      if (second.kind !== 'waiting') throw new Error(codeOf(second))
      expect(second.approvalId).not.toBe(approvalId)
      expect(await say(second, 'ben')).toBe('taken')
      expect(await act({ ...again, approvalId: second.approvalId })).toBe('done')
    },
    'after a yes and a no of two people, when the same payment was asked for again with less': async (scope) => {
      forTwo()
      const { approvalId: _first, ...first } = await asked(scope, 'pay/1').then(async (request) => {
        expect([await say(request, 'ben'), await say(request, 'ada', 'no')]).toEqual(['taken', 'taken'])
        return request
      })
      const again = { ...first, requestKey: 'pay/2', input: { ...first.input, amount: '550.00' } }
      const second = await w.gateway.act(again)
      if (second.kind !== 'waiting') throw new Error(codeOf(second))
      expect([await say(second, 'ben'), await say(second, 'ada')]).toEqual(['taken', 'taken'])
      expect(await act({ ...again, approvalId: second.approvalId })).toBe('done')
    },
    'of somebody outside the company, where one yes is enough': async (scope) => {
      const request = await asked(scope)
      expect(await sayOutside(request)).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of somebody outside and one of us, for two people': async (scope) => {
      forTwo()
      const request = await asked(scope)
      expect(await sayOutside(request)).toBe('taken')
      expect(await act(request)).toBe('waiting')
      expect(await say(request, 'ada')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of two people outside, as many as the rule asks': async (scope) => {
      forEnough(2)
      const request = await asked(scope)
      expect(await sayOutside(request)).toBe('taken')
      expect(await act(request)).toBe('waiting')
      expect(await sayOutside(request, 1)).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'of somebody of the area, before enough of those outside have said it': async (scope) => {
      forEnough(2)
      const request = await asked(scope)
      expect(await sayOutside(request)).toBe('taken')
      expect(await say(request, 'ada')).toBe('taken')
      expect(await act(request)).toBe('done')
    },
    'that nobody had to give': async (scope) => {
      expect(await act(book(scope, { amount: '1.00' }))).toBe('done')
    },
    'to an action whose end nobody knows': async (scope) => {
      const request = await asked(scope)
      expect(await say(request, 'ben')).toBe('taken')
      Object.assign(w.finance, { next: ['loses_call'], readsFail: { kind: 'not_known', code: 'timeout', message: 'No answer.' } })
      expect(await act(request)).toStartWith('unknown')
    },
  }
  for (const [what, way] of Object.entries(ways))
    test(`${what} is no problem`, async () => {
      const scope = await w.newRun()
      await way(scope)
      expect(await checked(scope)).toBeNull()
      expect(await inArea(scope)).toEqual([])
      expect((await lists.sign('finance')).problems).toEqual([])
    })
})

describe('a second run that asks for what the first one did with a yes', () => {
  const again = async ({ approvalId: _, ...request }: ActionRequest & { approvalId: string }): Promise<ActionRequest> => ({ ...request, scope: await w.newRun(), requestKey: 'pay-again' })
  async function isRight(...scopes: RunScope[]): Promise<void> {
    for (const scope of scopes) {
      expect(await checked(scope)).toBeNull()
      expect(await inArea(scope)).toEqual([])
    }
    expect((await lists.sign('finance')).problems).toEqual([])
  }

  test('is no problem, also after the end and the deletion of the first one', async () => {
    const first = await asked(await w.newRun())
    expect(await say(first, 'ben')).toBe('taken')
    expect(await act(first)).toBe('done')
    const second = await again(first)
    expect(await act(second)).toBe('done')
    expect((await w.events(second.scope.runId)).at(-1)).toMatchObject({ type: 'action.done', allowedBy: ['refunds-may', first.approvalId] })
    await isRight(first.scope, second.scope)

    const { t, clock, sql } = w.people
    const keys = { store: t.store, clock, keys: w.keys }
    await sql`update runs set state = 'done', ended_at = now() - interval '40 days' where id = ${first.scope.runId}`
    await deletePersonalData(keys, 'finance', first.scope.caseId, { actor: { kind: 'person', id: 'otto' }, reason: 'The customer asked for it.' })
    await isRight(first.scope, second.scope)
    await sql`update runs set record_deleted_by = 1 where id = ${first.scope.runId}`
    await sql`delete from decisions where approval_id = ${first.approvalId}`
    await sql`delete from approvals where id = ${first.approvalId}`
    expect(await checked(second.scope)).toBeNull()
    await sql`update runs set record_deleted_by = null where id = ${first.scope.runId}`
  })

  test('nor when both ask at the same moment, or while nobody knows the end', async () => {
    const first = await asked(await w.newRun())
    expect(await say(first, 'ben')).toBe('taken')
    const [second, third] = [await again(first), await again(first)]
    Object.assign(w.finance, { next: ['loses_answer'], readsFail: { kind: 'not_known', code: 'timeout', message: 'No answer.' } })
    expect(await act(first)).toStartWith('unknown')
    expect(await act(second)).toStartWith('unknown')
    await isRight(first.scope, second.scope)
    w.finance.readsFail = null
    const [{ id }] = (await w.people.sql`select id from action_attempts where run_id = ${first.scope.runId}`) as [{ id: string }]
    await w.ledger.answer('finance', id, { person: 'otto', saw: 'happened', where: 'Ledgerly', words: 'It is there.' })
    expect(await Promise.all([act(second), act(third)])).toEqual(['done', 'done'])
    await isRight(first.scope, second.scope, third.scope)
  })

  test('nor when both had a yes of their own, and the one call that left failed', async () => {
    const first = await asked(await w.newRun())
    const { approvalId: _, ...rest } = first
    const other = { ...rest, scope: await w.newRun() }
    const waiting = await w.gateway.act(other)
    if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
    const second = { ...other, approvalId: waiting.approvalId }
    expect([await say(first, 'ben'), await say(second, 'ada')]).toEqual(['taken', 'taken'])
    w.finance.next = ['refuses', 'refuses']
    const held = Promise.withResolvers<void>()
    w.finance.onWrite = () => held.promise
    const answers = Promise.all([act(first), act(second)])
    await Bun.sleep(5)
    held.resolve()
    for (const said of await answers) expect(said).not.toBe('done')
    w.finance.onWrite = () => {}
    await isRight(first.scope, second.scope)
  })
})

describe('a yes that somebody wrote into the database', () => {
  const yesOf = (person: string, approvalId: string, answer: 'yes' | 'no' = 'yes') =>
    w.people.t.store.inArea('finance', (tx) => addDecision(tx, { id: crypto.randomUUID(), approvalId, person, answer, reason: answer === 'no' ? 'No.' : null, wanted: null, role: 'finance-lead', ownReason: null, saw: 'It', seenDigest: sha256('It'), asStandIn: false, at: w.people.clock.now() } as never))
  const forge = (approvalId: string) => w.people.sql`update approvals set state = 'given', ended_at = now(), next_at = null where id = ${approvalId}`
  const givenBy = ({ approvalId, requestKey }: { approvalId: string; requestKey: string }, people: string[]): RunEvent => ({ type: 'approval.decided', v: 1, approvalId, requestKey, result: 'given', people, reason: null, askedBy: 'x', decisions: [], saw: '' })
  const numberOf = async ({ runId }: RunScope, type: string): Promise<number> => ((await w.people.sql`select number from run_events where run_id = ${runId} and type = ${type}`) as [{ number: number }])[0].number

  const ways: Record<string, (request: ActionRequest & { approvalId: string }) => Promise<unknown>> = {
    'for one person': ({ approvalId }) => forge(approvalId),
    'with a decision that looks like one of a person': async ({ approvalId }) => {
      await forge(approvalId)
      await yesOf('ben', approvalId)
    },
  }
  /** It stands in the check of the run and of the area, and in the log at the next signed list. */
  async function isFound({ scope, approvalId }: ActionRequest & { approvalId: string }, missing: string): Promise<void> {
    const number = await numberOf(scope, 'action.done')
    const problem = { code: 'not_decided', areaId: 'finance', runId: scope.runId, number, message: `Run ${scope.runId}, event ${number}: the action was sent with the approval ${approvalId}, and no event before it says that ${missing}.` } as const
    expect(await checked(scope)).toEqual(problem)
    expect(await inArea(scope)).toEqual([problem])
    // the record tells what happened, so it is signed, and the operator hears it once
    const signed = await lists.sign('finance')
    expect(signed.problems).toEqual([problem])
    expect(signed.lists).toHaveLength(1)
    expect(await lists.sign('finance')).toEqual({ lists: [], problems: [] })
    expect(await inArea(scope)).toEqual([problem])
  }

  for (const [what, way] of Object.entries(ways))
    test(`${what}: the action is a problem, for the run, for the area and at the next signed list`, async () => {
      const request = await asked(await w.newRun())
      await way(request)
      expect(await act(request)).toBe('done')
      await isFound(request, 'a person gave it')
    })

  describe('where two people have to say yes and one of them is real', () => {
    /** What the attacker does before the real yes of Ada, who ends the approval. */
    const ways: Record<string, [way: (approvalId: string) => Promise<unknown>, missing: string]> = {
      'a first yes in the name of a colleague': [(approvalId) => yesOf('ben', approvalId), 'the person ben said yes, whom it names'],
      'a first yes of somebody who is nobody here': [(approvalId) => yesOf('sam', approvalId), 'the person sam said yes, whom it names'],
      'one yes that is enough now': [(approvalId) => w.people.sql`update approvals set people_needed = 1 where id = ${approvalId}`, '2 people said yes, as many as it needs'],
    }
    for (const [what, [way, missing]] of Object.entries(ways))
      test(`${what} is found, for the run, for the area and at the next signed list`, async () => {
        forTwo()
        const request = await asked(await w.newRun())
        await way(request.approvalId)
        expect(await say(request, 'ada')).toBe('taken')
        expect(await act(request)).toBe('done')
        await isFound(request, missing)
      })

    // the record of an older program, which took this yes, is found too: 'one of two who said no' below
    test('a first word that is a no counts for nobody: the yes after it is too late, and nothing is done', async () => {
      forTwo()
      const request = await asked(await w.newRun())
      await yesOf('ben', request.approvalId, 'no')
      expect(await say(request, 'ada')).toBe('late')
      expect(await act(request)).toBe('waiting')
      expect(await checked(request.scope)).toBeNull()
    })

    test('two customers, and nobody of us: somebody opens the link of the second one again', async () => {
      forTwo()
      const request = await asked(await w.newRun())
      expect(await sayOutside(request)).toBe('taken')
      expect(await sayOutside(request, 1)).toBe('late')
      await w.people.sql`update outside_people set state = 'asked', ended_at = null, next_at = ends_at where approval_id = ${request.approvalId} and place = 1`
      await w.people.sql`delete from decisions where approval_id = ${request.approvalId}`
      await w.people.sql`update approvals set people_needed = 1 where id = ${request.approvalId}`
      expect(await sayOutside(request, 1)).toBe('taken')
      expect(await act(request)).toBe('done')
      await isFound(request, 'somebody of the area said yes, as it needs')
    })

    test('two customers have to say yes, and somebody changes the rule so that one is enough', async () => {
      forEnough(2)
      const request = await asked(await w.newRun())
      await w.people.sql`update outside_people set enough = '1' where approval_id = ${request.approvalId}`
      expect(await sayOutside(request)).toBe('taken')
      expect(await act(request)).toBe('done')
      await isFound(request, '2 people outside the company said yes, as many as it needs')
    })

    test('a first yes that is forged after a real one, in place of the second', async () => {
      forTwo()
      const request = await asked(await w.newRun())
      expect(await say(request, 'ben')).toBe('taken')
      await yesOf('ada', request.approvalId)
      // the real second person hears that they said it already, so somebody else has to end it
      expect(await say(request, 'ada')).toBe('taken')
      expect(await act(request)).toBe('waiting')
      await forge(request.approvalId)
      expect(await act(request)).toBe('done')
      await isFound(request, 'a person gave it')
    })
  })

  for (const [what, ms] of [['before its time, and somebody lets it go out now', 3_600_000], ['at its time, which is right', 0]] as const)
    test(`for a later time: ${what}`, async () => {
      const goesAt = new Date(w.people.clock.now().getTime() + ms).toISOString()
      const request = await asked(await w.newRun())
      const { scope, approvalId, requestKey } = request
      const said = { type: 'approval.said', v: 3, approvalId, requestKey, person: 'ada', answer: 'yes', role: 'finance-lead', moreNeeded: 0, reason: null, saw: 'It', channel: null, goesAt } as const
      await w.record.append({ scope, eventKey: 'said', actor: { kind: 'person', id: 'ada' }, event: said })
      await w.record.append({ scope, eventKey: 'given', actor: { kind: 'person', id: 'ada' }, event: { ...givenBy(request, ['ada']), v: 2 } as RunEvent })
      await forge(approvalId)
      expect(await act(request)).toBe('done')
      if (ms > 0) await isFound(request, `the time had come for which the person ada said yes, ${goesAt}`)
      else expect(await checked(scope)).toBeNull()
    })

  test('after a person said no', async () => {
    const scope = await w.newRun()
    const request = await asked(scope)
    expect(await say(request, 'ben', 'no')).toBe('taken')
    await forge(request.approvalId)
    expect(await act(request)).toBe('done')
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: await numberOf(scope, 'action.done') })
  })

  test('with an event that names nobody', async () => {
    const scope = await w.newRun()
    const request = await asked(scope)
    await forge(request.approvalId)
    await w.record.append({ scope, eventKey: 'forged', actor: { kind: 'system' }, event: givenBy(request, []) })
    expect(await act(request)).toBe('done')
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: await numberOf(scope, 'action.done') })
  })

  test('in place of the second of two people', async () => {
    forTwo()
    const scope = await w.newRun()
    const request = await asked(scope)
    expect(await say(request, 'ben')).toBe('taken')
    await forge(request.approvalId)
    expect(await act(request)).toBe('done')
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: await numberOf(scope, 'action.done') })
  })

  test('and the action is given to another run, so that this one looks as if it had only asked again', async () => {
    const [scope, other] = [await w.newRun(), await w.newRun()]
    const request = await asked(scope)
    await forge(request.approvalId)
    expect(await act(request)).toBe('done')
    await w.people.sql`update action_attempts set run_id = ${other.runId} where run_id = ${scope.runId}`
    await w.people.sql`update approvals set run_id = ${other.runId} where id = ${request.approvalId}`
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: await numberOf(scope, 'action.done') })
  })

  test('for an action that a second run asks for as well: the first one is named, whose people it was', async () => {
    const scope = await w.newRun()
    const { approvalId, ...request } = await asked(scope)
    await forge(approvalId)
    expect(await act({ ...request, approvalId })).toBe('done')
    const second = await w.newRun()
    expect(await act({ ...request, scope: second })).toBe('done')
    expect(await checked(scope)).toMatchObject({ code: 'not_decided' })
    expect(await checked(second)).toBeNull()
  })

  test('for an action that failed, that was refused by the system, or whose end nobody knows', async () => {
    const ends = {
      'action.unknown': { next: ['loses_call'], readsFail: { kind: 'not_known', code: 'timeout', message: 'No answer.' } },
      'action.failed': { next: ['not_reached'] },
      'action.refused': { next: ['refuses'] },
    }
    for (const [type, end] of Object.entries(ends)) {
      const scope = await w.newRun()
      const request = await asked(scope)
      await forge(request.approvalId)
      Object.assign(w.finance, { readsFail: null }, structuredClone(end))
      expect(await act(request)).not.toBe('done')
      expect([type, await checked(scope)]).toMatchObject([type, { code: 'not_decided', number: await numberOf(scope, type) }])
      w.people.clock.forward(24 * 3_600_000)
    }
  })

  test('is found too when the lists had the question for a long time, and a yes that comes afterwards changes nothing', async () => {
    const scope = await w.newRun()
    const request = await asked(scope)
    const ofIt = async () => (await lists.sign('finance')).problems.filter((problem) => problem.runId === scope.runId)
    expect(await ofIt()).toEqual([])
    await forge(request.approvalId)
    expect(await act(request)).toBe('done')
    expect(await ofIt()).toMatchObject([{ code: 'not_decided' }])
    await w.record.append({ scope, eventKey: 'late', actor: { kind: 'person', id: 'ben' }, event: givenBy(request, ['ben']) })
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: await numberOf(scope, 'action.done') })
  })
})

describe('what the events of an approval say', () => {
  const by = (person: string) => ({ kind: 'person', id: person }) as const
  const id = '01980000-0000-7000-8000-000000000001'
  const other = '01980000-0000-7000-8000-000000000002'
  type Of = 'approval.asked' | 'approval.said' | 'approval.decided'
  const askedFor = (v: 2 | 3, peopleNeeded = 2, approvalId = id) => ({ type: 'approval.asked', v, approvalId, requestKey: 'pay', title: 'It', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2027-01-04T09:00:00.000Z', askedBy: 'x', ...(v === 3 && { peopleNeeded }) }) as Extract<RunEvent, { type: Of }>
  const said = (person: string, answer: 'yes' | 'no' = 'yes', approvalId = id) => ({ type: 'approval.said', v: 1, approvalId, requestKey: 'pay', person, answer, role: 'finance-lead', moreNeeded: 0, reason: null, saw: '' }) as Extract<RunEvent, { type: Of }>
  const decided = (v: 1 | 2, people: string[], result: 'given' | 'refused' | 'withdrawn' = 'given', approvalId = id) => ({ type: 'approval.decided', v, approvalId, requestKey: 'pay', result, people, reason: null, askedBy: 'x', decisions: [], saw: '' }) as Extract<RunEvent, { type: Of }>
  const done: RunEvent = { type: 'action.done', v: 4, requestKey: 'pay', receipt: 'R-1', output: null, allowedBy: ['small-refund', id], saw: null, notes: [], documents: [], used: null }

  const back = (person: string, what: 'yes' | 'no' = 'yes'): RunEvent => ({ type: 'approval.taken_back', v: 1, approvalId: id, requestKey: 'pay', person, said: what, channel: null })
  const NO_YES = 'a person gave it'
  const cases: Array<[what: string, events: RunEvent[], missing: string | null]> = [
    // written by a program from before, whole or in part: it wrote no event for the word of a person
    ['a run from before, with one person', [askedFor(2), decided(1, ['ben']), done], null],
    ['a run from before, with two people', [askedFor(2), decided(1, ['ben', 'ada']), done], null],
    ['asked before the update and decided after it', [askedFor(2), said('ada'), decided(2, ['ben', 'ada']), done], null],
    ['asked by the new program and decided by the old one, to which somebody stepped back', [askedFor(3), decided(1, ['ben', 'ada']), done], null],
    ['a run from before that nobody decided', [askedFor(2), done], NO_YES],
    // and by this one
    ['two people', [askedFor(3), said('ben'), said('ada'), decided(2, ['ben', 'ada']), done], null],
    ['one person who had to', [askedFor(3, 1), said('ben'), decided(2, ['ben']), done], null],
    ['nobody', [askedFor(3, 1), decided(2, ['ben']), done], 'the person ben said yes, whom it names'],
    ['one of two who said no', [askedFor(3), said('ben', 'no'), said('ada'), decided(2, ['ben', 'ada']), done], 'the person ben said yes, whom it names'],
    ['a word about another approval', [askedFor(3), said('ben', 'yes', other), said('ada'), decided(2, ['ben', 'ada']), done], 'the person ben said yes, whom it names'],
    ['a word after the decision', [askedFor(3), said('ada'), decided(2, ['ben', 'ada']), said('ben'), done], 'the person ben said yes, whom it names'],
    ['a decision after the action', [askedFor(3, 1), said('ben'), done, decided(2, ['ben'])], NO_YES],
    ['one person twice', [askedFor(3), said('ada'), said('ada'), decided(2, ['ada', 'ada']), done], '2 people said yes, as many as it needs'],
    ['fewer than it needs', [askedFor(3), said('ada'), decided(2, ['ada']), done], '2 people said yes, as many as it needs'],
    ['a no', [askedFor(3, 1), said('ben', 'no'), decided(2, ['ben'], 'refused'), done], NO_YES],
    ['the decision about another approval', [askedFor(3, 1), said('ben'), decided(2, ['ben'], 'given', other), done], NO_YES],
    // what somebody has taken back they have not said
    ['a yes that was taken back and said again', [askedFor(3, 1), said('ben'), back('ben'), said('ben'), decided(2, ['ben']), done], null],
    ['a no that was taken back before the yes', [askedFor(3, 1), said('ben', 'no'), back('ben', 'no'), said('ben'), decided(2, ['ben']), done], null],
    ['a yes that was taken back', [askedFor(3, 1), said('ben'), back('ben'), decided(2, ['ben']), done], 'the person ben said yes, whom it names'],
    ['a yes of two that was taken back', [askedFor(3), said('ben'), back('ben'), said('ada'), decided(2, ['ben', 'ada']), done], 'the person ben said yes, whom it names'],
    ['a yes that was taken back after everybody had decided', [askedFor(3, 1), said('ben'), decided(2, ['ben']), back('ben'), decided(2, [], 'withdrawn'), done], NO_YES],
    ['a yes that is taken back after the action, which is too late', [askedFor(3, 1), said('ben'), decided(2, ['ben']), done, back('ben')], null],
  ]
  for (const [what, events, missing] of cases)
    test(`${what}: ${missing === null ? 'no problem' : `nothing says that ${missing}`}`, async () => {
      const scope = await w.newRun()
      let number = 0
      for (const event of events) await w.record.append({ scope, eventKey: `made-up:${number++}`, actor: event.type === 'approval.said' ? by(event.person) : { kind: 'system' }, event })
      const problem = await checked(scope)
      expect(problem?.message ?? null).toBe(missing && `Run ${scope.runId}, event ${events.indexOf(done) + 1}: the action was sent with the approval ${id}, and no event before it says that ${missing}.`)
    })

  test('of two actions in one run, the one is named whose own approval nobody gave', async () => {
    const scope = await w.newRun()
    const events: RunEvent[] = [askedFor(3, 1), said('ben'), decided(2, ['ben']), done, askedFor(3, 1, other), { ...done, requestKey: 'pay/2', receipt: 'R-2', allowedBy: [other] } as RunEvent]
    for (const [at, event] of events.entries()) await w.record.append({ scope, eventKey: `made-up:${at}`, actor: { kind: 'system' }, event })
    expect(await checked(scope)).toMatchObject({ code: 'not_decided', number: 6, message: expect.stringContaining(`with the approval ${other}, and no event before it says that a person gave it`) })
  })
})
