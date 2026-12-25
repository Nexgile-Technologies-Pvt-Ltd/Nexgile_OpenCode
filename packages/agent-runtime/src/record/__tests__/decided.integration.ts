/**
 * A yes that nobody gave (RTM-8, #1456): somebody writes it into the database, and the action is done. The check of the record names that
 * action, and it has nothing to say about any way in which people give a yes. With the real gateway, ledger, approvals and record.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ActionRequest, RunEvent, RunScope } from '../../contracts/index.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from '../../gateway/__tests__/world.ts'
import { InboxClockwork } from '../../people/index.ts'
import { addDecision, sha256 } from '../../store/index.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'

const signer = createRecordSigner(new Uint8Array(32).fill(3))
let w: GatewayWorld
let lists: RecordLists
let options: CheckOptions
beforeAll(async () => {
  w = await gatewayWorld()
  lists = new RecordLists({ store: w.people.t.store, clock: w.people.clock, signer })
  options = { store: w.people.t.store, verifier: createRecordVerifier([signer.publicKey]) }
})
afterAll(() => w?.drop())
afterEach(() => {
  delete (w.package.actions['book-refund']!.approval as { people?: 2 }).people
  w.finance.readsFail = null
  w.restart()
  // each test has its own day, and so its own limit
  w.people.clock.forward(5 * 24 * 3_600_000)
})
const forTwo = () => {
  Object.assign(w.package.actions['book-refund']!.approval, { people: 2 })
  w.restart()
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

describe('a yes that somebody wrote into the database', () => {
  const forge = (approvalId: string) => w.people.sql`update approvals set state = 'given', ended_at = now(), next_at = null where id = ${approvalId}`
  const givenBy = ({ approvalId, requestKey }: { approvalId: string; requestKey: string }, people: string[]): RunEvent => ({ type: 'approval.decided', v: 1, approvalId, requestKey, result: 'given', people, reason: null, askedBy: 'x', decisions: [], saw: '' })
  const numberOf = async ({ runId }: RunScope, type: string): Promise<number> => ((await w.people.sql`select number from run_events where run_id = ${runId} and type = ${type}`) as [{ number: number }])[0].number

  const ways: Record<string, (request: ActionRequest & { approvalId: string }) => Promise<unknown>> = {
    'for one person': ({ approvalId }) => forge(approvalId),
    'with a decision that looks like one of a person': async ({ approvalId, scope }) => {
      await forge(approvalId)
      await w.people.t.store.inArea('finance', (tx) => addDecision(tx, { id: `forged-${scope.runId}`, approvalId, person: 'ben', answer: 'yes', reason: null, wanted: null, role: 'finance-lead', ownReason: null, saw: 'It', seenDigest: sha256('It'), asStandIn: false, at: w.people.clock.now() } as never))
    },
  }
  for (const [what, way] of Object.entries(ways))
    test(`${what}: the action is a problem, for the run, for the area and at the next signed list`, async () => {
      const scope = await w.newRun()
      const request = await asked(scope)
      await way(request)
      expect(await act(request)).toBe('done')
      const number = await numberOf(scope, 'action.done')
      const problem = { code: 'not_decided', areaId: 'finance', runId: scope.runId, number, message: `Run ${scope.runId}, event ${number}: the action was sent with the approval ${request.approvalId}, and no event before it says that a person gave it.` } as const
      expect(await checked(scope)).toEqual(problem)
      expect(await inArea(scope)).toEqual([problem])
      // the record tells what happened, so it is signed, and the operator hears it once
      const signed = await lists.sign('finance')
      expect(signed.problems).toEqual([problem])
      expect(signed.lists).toHaveLength(1)
      expect(await lists.sign('finance')).toEqual({ lists: [], problems: [] })
      expect(await inArea(scope)).toEqual([problem])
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
