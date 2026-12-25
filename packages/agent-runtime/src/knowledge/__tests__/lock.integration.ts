/**
 * What an action needs when it rests on documents (KDL-5): that the answer behind it was held to what approved pages say, and that these pages
 * are still the same at the moment of the action. Without the first a person decides, and without the second nothing happens.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { closeDocuments } from '../../connectors/sharepoint/__tests__/world.ts'
import type { ActionRequest, ActionResult, RunScope } from '../../contracts/index.ts'
import { book, codeOf } from '../../gateway/__tests__/world.ts'
import { deleteApprovedPage, listApprovedPages } from '../../store/index.ts'
import { StoredSourceAnswers } from '../index.ts'
import { type Company, company } from './company.ts'

let w: Company
let scope: RunScope
beforeAll(async () => {
  w = await company()
})
afterAll(async () => {
  await w.drop()
  await closeDocuments()
})
beforeEach(async () => {
  await w.open()
  w.people.clock.forward(24 * 3_600_000)
  w.broken.clear()
  w.finance.writes.length = 0
  scope = await w.newRun()
  w.handbook.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
})

const inFinance = <T>(work: Parameters<typeof w.people.t.store.inArea<T>>[1]) => w.people.t.store.inArea('finance', work)
const find = async (use: 'decide' | 'explain' = 'decide', more: Parameters<Company['find']>[1] = {}): Promise<string> => {
  const result = await w.find(scope, { use, ...more })
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
/** What an agent step does once its answer was held to the sources. */
const decided = (...ids: string[]) => new StoredSourceAnswers({ store: w.people.t.store, clock: w.people.clock }).decided(scope, 'decide', ids)
/** Books something that needs no person by itself. */
const small = (observationIds: string[], more: Partial<ActionRequest> = {}): ActionRequest => book(scope, { tool: { kind: 'action', id: 'book-small-refund' }, observationIds, ...more })
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
async function waiting(request: ActionRequest): Promise<string> {
  const result = await act(request)
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return result.approvalId
}
const approval = async (id: string) => (await w.people.approvals.get('finance', id))!.request
const yes = async (approvalId: string, person: string) => expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })).kind).toBe('taken')
const nothingWasDone = () => expect(w.finance.writes).toEqual([])

describe('an action behind which no clear decision stands', () => {
  test('waits for the owner of the action, who can say yes', async () => {
    const request = small([await find('explain')])
    request.approvalId = await waiting(request)
    nothingWasDone()
    expect(await approval(request.approvalId)).toMatchObject({ askedBy: 'documents-check', hasOpenDocuments: true, together: null, because: null, people: { role: 'role:finance-head', standInRole: 'operator' } })
    await yes(request.approvalId, 'cora')
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test.each([['approved pages, and nobody has held the answer to them', true], ['nothing approved', false]])('waits after a search for a decision that found %s', async (_, isApproved) => {
    if (isApproved) await w.approve('Rules.txt')
    await waiting(small([await find()]))
    nothingWasDone()
  })

  test('waits when only one of its searches is decided', async () => {
    await w.approve('Rules.txt')
    const [first, second] = [await find(), await find('explain')]
    await decided(first)
    await waiting(small([first, second]))
    expect((await act(small([first], { requestKey: 'pay/2', input: { invoiceId: 'inv-one-search', amount: '10.00' } }))).kind).toBe('done')
  })

  test('is not made easier by the rules of the package: the one that is asked anyway hears it, and cannot say yes to many at once', async () => {
    const request = book(scope, { amount: '600.00', observationIds: [await find('explain')] })
    expect(await approval(await waiting(request))).toMatchObject({ askedBy: 'action:book-refund', hasOpenDocuments: true, together: null })
    const other = book(scope, { amount: '600.00', input: { invoiceId: 'inv-without', amount: '600.00' }, requestKey: 'pay/without' })
    expect(await approval(await waiting(other))).not.toHaveProperty('hasOpenDocuments')
  })

  test('is not done after the yes, when the page has changed since the person looked', async () => {
    const request = small([await find('explain')])
    request.approvalId = await waiting(request)
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId: request.approvalId })).toEqual({ kind: 'same' })
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 90 days.')
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId: request.approvalId })).toMatchObject({ kind: 'changed', changes: [{ observationId: request.observationIds[0]!, isGone: false }] })
    await yes(request.approvalId, 'cora')
    expect(await act(request)).toMatchObject({ kind: 'refused', code: 'data_changed', changed: request.observationIds })
    nothingWasDone()
  })
})

describe('an action behind which a clear decision stands', () => {
  let request: ActionRequest
  beforeEach(async () => {
    await w.approve('Rules.txt', { holdsFor: { country: ['DE'] } })
    const read = await find('decide', { about: { country: 'DE' } })
    await decided(read)
    request = small([read])
  })
  const isRefused = async () => {
    expect(await act(request)).toMatchObject({ kind: 'refused', code: 'data_changed', changed: request.observationIds })
    nothingWasDone()
  }

  test('is done, and nobody is asked', async () => {
    expect((await act(request)).kind).toBe('done')
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('is not done when the page has a new version that nobody has seen yet, and from then on no search uses the page', async () => {
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 90 days.')
    await isRefused()
    expect(await inFinance((tx) => listApprovedPages(tx))).toMatchObject([{ version: '1.0', newerVersion: '2.0' }])
  })

  test.each<[string, () => Promise<unknown>]>([
    ['its owner has taken the yes back', async () => inFinance((tx) => deleteApprovedPage(tx, (awaitPage())))],
    ['its owner has approved it for other cases since', () => w.approve('Rules.txt', { holdsFor: { country: ['AT'] } })],
    ['its last day is over', () => w.approve('Rules.txt', { holdsFor: { country: ['DE'] }, until: '2026-12-31' })],
    ['it was deleted', async () => w.handbook.library.remove('Rules.txt')],
    ['the person of the run may not read it any more', async () => w.handbook.library.permissions('Rules.txt', [{ person: w.handbook.victor, role: 'read' }])],
  ])('is not done when %s', async (_, happens) => {
    pageOf = (await inFinance((tx) => listApprovedPages(tx)))[0]!
    await happens()
    await isRefused()
  })
  let pageOf: { connection: string; page: string }
  const awaitPage = () => pageOf

  test('is not done while nobody can look at the page, and is done afterwards', async () => {
    const { connector } = w.handbook
    w.handbook.connector = (...args) => ({ ...connector.apply(w.handbook, args), document: async () => ({ kind: 'not_known', code: 'timeout', message: 'No answer.' }) })
    expect(codeOf(await act(request))).toBe('refused unavailable')
    nothingWasDone()
    w.handbook.connector = connector
    expect((await act(request)).kind).toBe('done')
  })

  test('is not done while nobody knows what is approved', async () => {
    const { pages } = w.parts
    w.parts.pages = { ...pages!, of: async () => Promise.reject(new Error('the database is away')) }
    try {
      expect(codeOf(await act(request))).toBe('refused unavailable')
      nothingWasDone()
    } finally {
      w.parts.pages = pages
    }
  })

  test('is done although the page has another name and another place', async () => {
    w.handbook.library.rename('Rules.txt', 'New name.txt')
    expect((await act(request)).kind).toBe('done')
  })
})

test('an action that rests on no document is as before', async () => {
  w.finance.invoices.set('inv-plain', { invoiceId: 'inv-plain', amount: '10.00' })
  const seen = await act({ scope, requestKey: 'read/plain', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-plain' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  expect((await act(small([seen.kind === 'done' ? seen.receipt : ''], { input: { invoiceId: 'inv-plain', amount: '10.00' } }))).kind).toBe('done')
})
