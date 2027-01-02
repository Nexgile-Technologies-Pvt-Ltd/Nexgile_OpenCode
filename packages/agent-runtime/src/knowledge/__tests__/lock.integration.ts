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
import { type Company, company, textsOf, whyOf } from './company.ts'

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
/** The next step of the workflow books something that needs no person by itself. */
const small = (observationIds: string[], more: Partial<ActionRequest> = {}): ActionRequest => book(scope, { tool: { kind: 'action', id: 'book-small-refund' }, agentId: null, observationIds, ...more })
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

  test('that somebody asks for themselves alone is still theirs to decide after the agent has read a page, and they hear that nobody has approved it', async () => {
    const action = w.package.actions['book-small-refund']!
    const { approval: before } = action
    await w.people.give('ada', 'employee')
    Object.assign(action, { approval: { when: 'always', by: 'role:employee', deadline: '24h', stand_in: 'role:finance-head', own: { reason: 'It is their own request.', only: true } } })
    w.restart()
    const request = small([await find('explain')], { agentId: 'refund-agent', forPerson: 'ada' })
    const asked = await waiting(request).finally(() => (Object.assign(action, { approval: before }), w.restart()))
    expect(await approval(asked)).toMatchObject({ askedBy: 'action:book-small-refund', hasOpenDocuments: true, people: { role: 'person:ada', ofRole: 'role:employee', standInRole: 'role:finance-head' } })
    nothingWasDone()
    await yes(asked, 'ada')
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

test('while the document system takes no more calls, nobody hears that a page is gone: nothing is done, and nobody can look', async () => {
  const request = small([await find('explain')])
  request.approvalId = await waiting(request)
  await yes(request.approvalId, 'cora')
  const look = () => w.gateway.lookAgain({ areaId: 'finance', approvalId: request.approvalId! })
  const { server } = w.handbook.docs
  server.fail({ path: '/items/', times: 100 }, { kind: 'status', status: 429, retryAfter: 60 })
  expect(await act(request)).toMatchObject({ kind: 'refused', code: 'unavailable' })
  expect(await look()).toMatchObject({ kind: 'refused', code: 'unavailable' })
  nothingWasDone()
  server.clearFaults()
  expect(await act(request)).toMatchObject({ kind: 'done' })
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

describe('a page that was read again (#1487)', () => {
  const NEW = 'A lantern comes back within 90 days.'
  const change = () => w.handbook.library.change('Rules.txt', NEW)
  /** What an agent hears: which search to make again, and not the number of the document. */
  const CHANGED = 'This has changed since it was read: a document from "Search the handbook". Read it again and decide again.'
  let number = 0
  /** Asks, says yes when a person has to, and asks again. */
  async function done(observationIds: string[], more: Partial<ActionRequest> = {}): Promise<{ asked: boolean; result: ActionResult }> {
    const request = small(observationIds, { requestKey: `again/${++number}`, input: { invoiceId: `inv-again-${number}`, amount: '10.00' }, ...more })
    const first = await act(request)
    if (first.kind !== 'waiting') return { asked: false, result: first }
    await yes(first.approvalId, 'cora')
    return { asked: true, result: await act({ ...request, approvalId: first.approvalId }) }
  }

  test('counts as it was read last: after a refusal, a new search is enough', async () => {
    const first = await find('explain')
    change()
    expect(await done([first])).toMatchObject({ asked: true, result: { kind: 'refused', code: 'data_changed', message: CHANGED, changed: [first] } })
    const second = await find('explain')
    expect(await done([first, second])).toMatchObject({ asked: true, result: { kind: 'done' } })
    expect(w.finance.writes).toHaveLength(1)
    // the person who looks at the request before the yes sees the same
    const approvalId = await waiting(small([first, second], { requestKey: 'look', input: { invoiceId: 'inv-look', amount: '10.00' } }))
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toEqual({ kind: 'same' })
    change()
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toMatchObject({ kind: 'changed', changes: [{ observationId: second }] })
  })

  test('counts as it was read last by a search with other words', async () => {
    const first = await find('explain')
    change()
    expect(await done([first, await find('explain', { question: 'comes back' })])).toMatchObject({ result: { kind: 'done' } })
  })

  test('stops the action when it changes once more after the last search', async () => {
    const first = await find('explain')
    change()
    const second = await find('explain')
    w.handbook.library.change('Rules.txt', 'A lantern does not come back.')
    expect(await done([first, second])).toMatchObject({ result: { kind: 'refused', code: 'data_changed', changed: [second] } })
    nothingWasDone()
  })

  test('counts from the first search too, when the second one asked something else and did not find it', async () => {
    w.handbook.library.addFile('Drivers.txt', 'Drivers rest for an hour.')
    const first = await find('explain')
    change()
    const other = await find('explain', { question: 'drivers' })
    expect(await done([first, other])).toMatchObject({ result: { code: 'data_changed', changed: [first] } })
    // the same question again, and the page is gone: whoever asked knows that now
    w.handbook.library.remove('Rules.txt')
    expect(await done([first, other, await find('explain')])).toMatchObject({ result: { kind: 'done' } })
  })

  test('counts only for whoever has seen both: two steps that have seen two versions do nothing together', async () => {
    const first = await find('explain')
    change()
    const second = await find('explain')
    expect(await done([first, second], { seenBy: { [first]: 'read', [second]: 'read-again' } })).toMatchObject({ result: { code: 'data_changed', changed: [first] } })
    nothingWasDone()
    expect(await done([first, second], { seenBy: { [first]: 'read', [second]: 'read' } })).toMatchObject({ result: { kind: 'done' } })
  })

  test('counts for everybody when the run itself has changed something in between', async () => {
    // the made-up Microsoft has the clock of this machine, and the action the one of the test
    const findNow = async () => {
      const id = await find('explain')
      await w.people.sql`update observations set at = ${w.people.clock.now()} where id = ${id}`
      w.people.clock.forward(1000)
      return id
    }
    const first = await findNow()
    change()
    const seenBy = (second: string) => ({ seenBy: { [first]: 'read', [second]: 'read-again' } })
    const second = await findNow()
    expect(await done([first, second], seenBy(second))).toMatchObject({ result: { code: 'data_changed', changed: [first] } })
    expect(await done([], { agentId: 'refund-agent', tool: { kind: 'action', id: 'send-letter' }, input: { invoiceId: 'inv-letter' } })).toMatchObject({ asked: false, result: { kind: 'done' } })
    w.people.clock.forward(1000)
    const third = await findNow()
    expect(await done([first, third], seenBy(third))).toMatchObject({ result: { kind: 'done' } })
  })

  describe('for a decision', () => {
    beforeEach(() => w.approve('Rules.txt'))

    test('needs no person when the new version is approved and the new answer was held to it', async () => {
      const first = await find()
      change()
      await w.approve('Rules.txt')
      const second = await find()
      await decided(first, second)
      expect(await done([first, second])).toMatchObject({ asked: false, result: { kind: 'done' } })
    })

    test('is not used when the approval of the version that was read last is taken back', async () => {
      const first = await find()
      change()
      await w.approve('Rules.txt')
      const second = await find()
      await decided(first, second)
      const [page] = await inFinance((tx) => listApprovedPages(tx))
      await inFinance((tx) => deleteApprovedPage(tx, page!))
      expect(await done([first, second])).toMatchObject({ asked: false, result: { code: 'data_changed', changed: [second] } })
      nothingWasDone()
    })

    test('stays the one that the answer was held to: a search that only explains does not take its place, and neither does one that did not find it', async () => {
      const first = await find()
      await decided(first)
      change()
      expect(await done([first, await find('explain')])).toMatchObject({ asked: true, result: { code: 'data_changed', changed: [first] } })
      // nobody has approved the new version, so this search says nothing of the page. The answer may still have been held to the old one
      const second = await find()
      await decided(second)
      expect(await done([first, second])).toMatchObject({ asked: false, result: { code: 'data_changed', changed: [first] } })
      nothingWasDone()
    })
  })
})

test('an action that rests on no document is as before', async () => {
  w.finance.invoices.set('inv-plain', { invoiceId: 'inv-plain', amount: '10.00' })
  const seen = await act({ scope, requestKey: 'read/plain', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-plain' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  expect((await act(small([seen.kind === 'done' ? seen.receipt : ''], { input: { invoiceId: 'inv-plain', amount: '10.00' } }))).kind).toBe('done')
})

describe('a search for one day (#2215)', () => {
  const dayBefore = (days: number): string => new Date(w.people.clock.now().getTime() - days * 24 * 3_600_000).toISOString().slice(0, 10)
  const on = (day: string, use: 'decide' | 'explain' = 'decide', more: Partial<ActionRequest> = {}): Promise<ActionResult> =>
    w.find(scope, { use, ...more, ...({ input: { question: 'lantern', day } } as object) })
  const receiptOf = (result: ActionResult): string => (result.kind === 'done' ? result.receipt! : (() => { throw new Error(JSON.stringify(result)) })())
  beforeEach(() => {
    for (const read of [w.package.reads['ask-handbook']!, w.package.reads['find-rules']!]) {
      Object.assign(read.call, { holds_on: '${input.day}' })
      Object.assign((read.input as { properties: object }).properties, { day: { type: 'string' } })
    }
    w.restart()
  })

  test('decides by what its owner had approved for that day, also when its last day is over, and the next step is done', async () => {
    await w.approve('Rules.txt', { from: dayBefore(300), until: dayBefore(5) })
    expect(whyOf(await w.find(scope))).toEqual({ 'Rules.txt': 'not_now' })
    expect(whyOf(await on(dayBefore(4)))).toEqual({ 'Rules.txt': 'not_now' })
    expect(whyOf(await on(dayBefore(301)))).toEqual({ 'Rules.txt': 'not_now' })
    const then = await on(dayBefore(5))
    expect(whyOf(then)).toEqual({ 'Rules.txt': null })
    expect(textsOf(then).join(' ')).toContain('30 days')
    await decided(receiptOf(then))
    expect(await act(small([receiptOf(then)]))).toMatchObject({ kind: 'done' })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('is over when the page has a new version, or when its owner takes the approval back', async () => {
    const { page } = await w.approve('Rules.txt', { from: dayBefore(300), until: dayBefore(5) })
    const first = receiptOf(await on(dayBefore(9)))
    await decided(first)
    w.handbook.library.change('Rules.txt', 'A lantern comes back within 90 days.')
    expect(await act(small([first]))).toMatchObject({ kind: 'refused', code: 'data_changed' })
    await w.approve('Rules.txt', { from: dayBefore(300), until: dayBefore(5) })
    const second = receiptOf(await on(dayBefore(9)))
    await decided(second)
    await inFinance((tx) => deleteApprovedPage(tx, { connection: 'handbook', page }))
    expect(whyOf(await on(dayBefore(9)))).toEqual({ 'Rules.txt': 'not_approved' })
    expect(await act(small([second], { requestKey: 'pay/second' }))).toMatchObject({ kind: 'refused' })
    nothingWasDone()
  })

  test('and one for today after it do not get into each other\'s way', async () => {
    await w.approve('Rules.txt', { from: dayBefore(300), until: dayBefore(5) })
    const then = receiptOf(await on(dayBefore(9)))
    await decided(then)
    expect(whyOf(await w.find(scope))).toEqual({ 'Rules.txt': 'not_now' })
    expect(await act(small([then]))).toMatchObject({ kind: 'done' })
  })
})
