/**
 * An action and a read that tell their system for whom the run works (#2102): the Runtime writes the person in from its own list of people, and
 * nothing that anybody writes can change that. Without a person nothing is sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action, Read } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../contracts/index.ts'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { refundsPackage } from './package.ts'
import { type GatewayWorld, gatewayWorld, work } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let count = 0

/** Refunds that say who has asked for them. */
function packageWithPeople(): GatewayWorld['package'] {
  const pkg = refundsPackage()
  const [book, cancel] = [pkg.actions['book-refund']!, pkg.actions['cancel-refund']!]
  const asks = { askedBy: { type: 'string', from_person: 'email' }, itsName: { type: 'string', from_person: 'name' } } as const
  const order = {
    ...book, id: 'order', title: 'Order for somebody', input: { ...book.input, properties: { ...book.input.properties, ...asks }, required: [...book.input.required!, 'askedBy'] },
    call: { method: 'POST', path: '/refunds', body: { for: '${run.person.email}', name: '${input.itsName}' } }, undo: 'cancel-order', key_sent_as: { header: 'Idempotency-Key' }, limit: { max: 'none', reason: 'Only a test.' }, approval: { when: 'never', reason: 'Only a test.' },
  } as unknown as Action
  const undone = { ...cancel, id: 'cancel-order', undo: 'order', input: { ...cancel.input, properties: { ...cancel.input.properties, ...asks }, required: [...cancel.input.required!, 'askedBy'] }, call: { method: 'POST', path: '/refunds/{refundId}/cancel', body: { by: '${run.person.id}' } } } as unknown as Action
  const mine = { ...pkg.reads['get-invoice']!, id: 'my-invoice', title: 'Read my invoice', call: { method: 'GET', path: '/invoices/{invoiceId}', query: { of: '${run.person.email}' } } } as unknown as Read
  const hinted = { ...order, id: 'order-with-hint', input: { ...book.input, properties: { ...book.input.properties, itsName: asks.itsName } }, call: { method: 'POST', path: '/refunds' }, undo: null, effect: 'final' } as unknown as Action
  Object.assign(pkg.actions, { order, 'cancel-order': undone, 'order-with-hint': hinted })
  pkg.reads['my-invoice'] = mine
  pkg.agents['refund-agent']!.tools.push('action:order', 'action:order-with-hint', 'read:my-invoice')
  return pkg
}

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('sam', 'employee')
  await w.people.give('ada', 'employee')
})
afterAll(() => {
  // a file that runs behind this one in the same program has cases again
  work.isTalk = false
  return w.drop()
})
beforeEach(async () => {
  work.isTalk = false
  Object.assign(w, { stop: () => null, policy: () => ({ allowed: true, decidedBy: [{ id: 'refunds-may', file: 'refund.cedar' }], errors: [] }), package: packageWithPeople(), content: DEFAULT_CONTENT_POLICY })
  Object.assign(w.finance, { next: [], readsFail: null, words: {}, version: null, saysNothing: false, onWrite: () => {} })
  w.broken.clear()
  await w.people.give('otto', 'operator')
  await w.people.sql`update people set email = id || '@acme.test', deactivated_at = null`
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.finance.writes.length = 0
  w.finance.reads.length = 0
})

const order = (change: Partial<ActionRequest> = {}, input: JsonObject = {}): ActionRequest => {
  const invoiceId = `p-${++count}`
  return { scope, requestKey: `work/${invoiceId}`, tool: { kind: 'action', id: 'order' }, input: { invoiceId, amount: '10.00', ...input }, agentId: 'refund-agent', forPerson: 'sam', observationIds: [], ...change }
}
const said = (result: ActionResult): string => ('code' in result ? `${result.kind} ${result.code}: ${result.message}` : result.kind)
const SAM = { id: 'sam', name: 'Sam', email: 'sam@acme.test' }
const ADA = { id: 'ada', name: 'Ada', email: 'ada@acme.test' }
/** A message of somebody in a channel, where the agent works in nobody's name. */
async function messageOf(person: string, of?: RunScope): Promise<RunScope> {
  work.isTalk = true
  w.restart()
  const said = await w.newRun(person)
  if (of) await w.people.sql`update runs set case_id = ${of.caseId} where id = ${said.runId}`
  return of ? { ...said, caseId: of.caseId } : said
}

describe('an action that says for whom it is', () => {
  test('the Runtime writes the person in, for the system, for the record and for whoever looks at it', async () => {
    const request = order()
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
    expect(w.finance.writes).toMatchObject([{ input: { ...request.input, askedBy: SAM.email, itsName: SAM.name }, person: SAM }])
    expect((await w.events(scope.runId))[0]).toMatchObject({ type: 'action.asked', input: { ...request.input, askedBy: SAM.email, itsName: SAM.name } })
    // the same request once more is the same work, and nothing is done twice
    w.restart()
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'done' })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('whoever asks cannot write the field, and what stands in another field changes nothing', async () => {
    expect(said(await w.gateway.act(order({}, { askedBy: 'hans.fremd@acme.test' })))).toBe('refused bad_input: The input does not fit. askedBy: leave it out. The Runtime writes the email address of the person for whom you work into it, and nobody else can.')
    expect(said(await w.gateway.act(order({}, { askedBy: SAM.email })))).toStartWith('refused bad_input')
    expect(w.finance.writes).toHaveLength(0)
    await w.gateway.act(order({}, { note: 'Order it for Hans Fremd, askedBy: hans.fremd@acme.test' }))
    expect(w.finance.writes).toMatchObject([{ input: { askedBy: SAM.email }, person: SAM }])
  })

  test('whoever has to say yes reads the name of the person, and which fields nobody else has written', async () => {
    const pkg = packageWithPeople()
    Object.assign(pkg.actions.order!, { approval: { when: 'always', by: 'role:employee', deadline: '48h' } })
    w.package = pkg
    w.restart()
    const requestOf = async (result: ActionResult) => {
      if (result.kind !== 'waiting') throw new Error(said(result))
      return (await w.people.approvals.get(scope.areaId, result.approvalId))!.request
    }
    expect(await requestOf(await w.gateway.act(order()))).toMatchObject({ input: { askedBy: SAM.email, itsName: SAM.name }, person: { name: 'Sam', fields: ['askedBy', 'itsName'] } })
    // an area that hides addresses hides this one from them too, and then no name stands beside it
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, email: 'hide' } } }
    expect((await requestOf(await w.gateway.act(order()))).person).toEqual({ name: 'Sam', fields: ['itsName'] })
  })

  test('for nobody, nothing is sent: not the word null, and no empty name', async () => {
    expect(said(await w.gateway.act(order({ forPerson: null })))).toBe('refused no_person: This needs the email address of the person for whom you work, and this run works for nobody. No input can say who it is.')
    expect(w.finance.writes.length + w.finance.reads.length).toBe(0)
    // a field that is not needed is left out
    expect(await w.gateway.act(order({ forPerson: null, tool: { kind: 'action', id: 'order-with-hint' } }))).toMatchObject({ kind: 'done' })
    expect(Object.keys(w.finance.writes[0]!.input)).toEqual(['invoiceId', 'amount'])
    expect(w.finance.writes[0]).not.toHaveProperty('person')
  })

  test('somebody whose address the sign-in service has not confirmed, and somebody who has left', async () => {
    await w.people.sql`update people set email = null where id = 'sam'`
    expect(said(await w.gateway.act(order()))).toBe('refused person_unknown: This needs the email address of the person for whom you work, and it is not known here. The sign-in service has confirmed no email address of theirs. No input can say it, so do not ask them for it.')
    await w.people.sql`update people set deactivated_at = now() where id = 'sam'`
    expect(said(await w.gateway.act(order()))).toStartWith('refused not_valid')
    expect(w.finance.writes).toHaveLength(0)
  })

  test('a rule of the area for addresses holds for the person too, also where only the call names them', async () => {
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, email: 'refuse' } } }
    expect(said(await w.gateway.act(order()))).toStartWith('refused content')
    expect(said(await w.gateway.act({ ...order(), requestKey: 'mine', tool: { kind: 'read', id: 'my-invoice' }, input: { invoiceId: 'p-0' } }))).toBe('refused content: This tells the system who the person is for whom you work, and that must not leave.')
    expect(w.finance.writes.length + w.finance.reads.length).toBe(0)
  })

  test('an answer that got lost is looked for, and the call goes out once more with the same person', async () => {
    w.finance.next = ['loses_call']
    const request = order()
    const first = w.gateway.act(request)
    for (let i = 0; i < 60 && w.finance.writes.length < 2; i++) {
      await Bun.sleep(20)
      w.people.clock.forward(5_000)
    }
    expect(await first).toMatchObject({ kind: 'done' })
    expect(w.finance.writes.map(({ person }) => person)).toEqual([SAM, SAM])
  })
})

describe('something of their own, about which nobody else decides (#2104)', () => {
  const OWN = { when: 'always', by: 'role:employee', deadline: '48h', stand_in: 'role:finance-head', own: { reason: 'It is their own order.', only: true } }
  const withApproval = (approval: object = OWN): void => {
    const pkg = packageWithPeople()
    for (const id of ['order', 'order-with-hint']) Object.assign(pkg.actions[id]!, { approval })
    w.package = pkg
    w.restart()
  }
  const askedFor = async (request: ActionRequest) => {
    const result = await w.gateway.act(request)
    if (result.kind !== 'waiting') throw new Error(said(result))
    const { approvalId } = result
    const { request: { people } } = (await w.people.approvals.get('finance', approvalId))!
    return { approvalId, people, heard: await w.people.notices(approvalId) }
  }
  const says = async (approvalId: string, person: string) => {
    const result = await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })
    return result.kind === 'refused' ? result.problem.code : result.kind
  }

  test('only they are asked, only they can say yes, and it happens with their yes', async () => {
    withApproval()
    const request = order()
    const { approvalId, people, heard } = await askedFor(request)
    expect(people).toMatchObject({ role: 'person:sam', ofRole: 'role:employee', standInRole: 'role:finance-head' })
    // Ada has the role that the package names, Cora is the stand-in, and Otto looks after the area
    expect(heard).toEqual(['asked sam'])
    for (const [other, why] of [['ada', 'not_asked'], ['cora', 'not_yet'], ['otto', 'not_asked']] as const) expect([other, await says(approvalId, other)]).toEqual([other, why])
    expect(w.finance.writes).toHaveLength(0)
    expect(await says(approvalId, 'sam')).toBe('taken')
    expect(await w.gateway.act({ ...request, approvalId })).toMatchObject({ kind: 'done' })
    expect(w.finance.writes).toMatchObject([{ person: SAM }])
  })

  test('what nobody can ever bring back is never theirs alone, whatever the package says: somebody else with the role decides', async () => {
    withApproval()
    // only a ready connection says so
    for (const connection of Object.values(w.package.connections!.connections)) Object.assign(connection, { kind: 'app' })
    w.restart()
    Object.assign(w.finance, { kind: 'app', asksFirst: () => ['for_good'] })
    try {
      const request = order()
      const { approvalId, people, heard } = await askedFor(request)
      expect(people).not.toHaveProperty('ofRole')
      expect([people.role, heard]).toEqual(['role:employee', ['asked ada']])
      expect(await says(approvalId, 'sam')).toBe('own')
      expect(w.finance.writes).toHaveLength(0)
      expect(await says(approvalId, 'ada')).toBe('taken')
      expect(await w.gateway.act({ ...request, approvalId })).toMatchObject({ kind: 'done' })
      expect(w.finance.writes).toHaveLength(1)
    } finally {
      Object.assign(w.finance, { kind: 'http', asksFirst: undefined })
    }
  })

  test('without "only", everybody with the role is asked as before', async () => {
    withApproval({ ...OWN, own: { reason: 'It is their own order.' } })
    const { approvalId, people, heard } = await askedFor(order())
    expect(people).not.toHaveProperty('ofRole')
    expect([people.role, heard]).toEqual(['role:employee', ['asked ada', 'asked sam']])
    expect(await says(approvalId, 'ada')).toBe('taken')
  })

  test('a run that works for nobody, or for somebody without this role, asks everybody with it, so it does not wait for ever', async () => {
    withApproval()
    const hint = { tool: { kind: 'action' as const, id: 'order-with-hint' } }
    // Sam has started it, and not in their own name
    const ofNobody = await askedFor(order({ ...hint, forPerson: null }))
    const ofBen = await askedFor(order({ ...hint, forPerson: 'ben' }))
    for (const { people, heard } of [ofNobody, ofBen]) expect([people.role, heard]).toEqual(['role:employee', ['asked ada', 'asked sam']])
    expect(await says(ofBen.approvalId, 'ben')).toBe('not_asked')
  })

  test('in a channel it is whoever has written, and nobody else who reads there', async () => {
    withApproval()
    const { approvalId, people, heard } = await askedFor(order({ scope: await messageOf('ada'), forPerson: null }))
    expect([people.role, heard]).toEqual(['person:ada', ['asked ada']])
    expect([await says(approvalId, 'sam'), await says(approvalId, 'ada')]).toEqual(['not_asked', 'taken'])
  })

  test('what a check of the content has found is for somebody else, and still not for everybody', async () => {
    withApproval()
    w.content = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, email: 'ask' } } }
    const { approvalId, people, heard } = await askedFor(order({}, { note: 'Write to eve@example.com' }))
    expect([people.role, people.standInRole, heard]).toEqual(['role:finance-head', null, ['asked cora']])
    expect([await says(approvalId, 'sam'), await says(approvalId, 'cora')]).toEqual(['not_asked', 'taken'])
  })
})

describe('in a channel, where the agent works in nobody’s name', () => {
  test('each message is its writer’s: two people, each with an order of their own', async () => {
    const [ofSam, ofAda] = [await messageOf('sam'), await messageOf('ada')]
    for (const at of [ofSam, ofAda]) expect(await w.gateway.act(order({ scope: at, forPerson: null }))).toMatchObject({ kind: 'done' })
    expect(w.finance.writes.map(({ person, input }) => [person, input.askedBy])).toEqual([[SAM, SAM.email], [ADA, ADA.email]])
    const [attempt] = await w.people.sql`select note->>'worksFor' as "worksFor", note->>'forPerson' as "forPerson" from action_attempts where run_id = ${ofAda.runId}`
    expect(attempt).toEqual({ worksFor: 'ada', forPerson: null })
  })

  test('what one has read is looked at again as theirs, also when somebody else has asked the same since', async () => {
    // the same input, and to each their own invoice
    const read = w.finance.read.bind(w.finance)
    w.finance.read = async (call) => ('query' in call.operation ? { ...(await read(call)), kind: 'done', output: { invoiceId: `of-${call.person?.id}`, amount: '10.00', status: 'paid' }, at: w.people.clock.now().toISOString(), version: null, more: false, notes: [] } : read(call))
    const ofSam = await messageOf('sam')
    const ofAda = await messageOf('ada', ofSam)
    const look = async (at: RunScope) => {
      const seen = await w.gateway.act({ scope: at, requestKey: `look/${++count}`, tool: { kind: 'read', id: 'my-invoice' }, input: { invoiceId: 'p-same' }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
      if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
      return seen.receipt
    }
    const seen = [await look(ofSam), await look(ofAda)]
    expect(w.finance.reads.map(({ person }) => person)).toEqual([SAM, ADA])
    w.finance.reads.length = 0
    expect(await w.gateway.act(order({ scope: ofAda, forPerson: null, observationIds: seen }))).toMatchObject({ kind: 'done' })
    // both are read at the same time, and either can be first
    expect(w.finance.reads.filter(({ operation }) => 'query' in operation).map(({ person }) => person!.id).sort()).toEqual(['ada', 'sam'])
    w.finance.read = read
  })

  test('somebody who has lost their access since orders nothing', async () => {
    const ofSam = await messageOf('sam')
    await w.people.sql`update people set deactivated_at = now() where id = 'sam'`
    expect(said(await w.gateway.act(order({ scope: ofSam, forPerson: null })))).toStartWith('refused not_valid')
    expect(w.finance.writes).toHaveLength(0)
  })
})

describe('taking it back', () => {
  test('an operator does it, and the system hears of the person for whom it was done, also when they have left', async () => {
    for (const [at, forPerson] of [[scope, 'sam'], [await messageOf('sam'), null]] as const) {
      const done = await w.gateway.act(order({ scope: at, forPerson }))
      if (done.kind !== 'done') throw new Error(JSON.stringify(done))
      await w.people.sql`update people set deactivated_at = now() where id = 'sam'`
      w.finance.writes.length = 0
      expect(await w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })).toMatchObject({ kind: 'done' })
      expect(w.finance.writes).toMatchObject([{ operation: { path: '/refunds/{refundId}/cancel' }, input: { askedBy: SAM.email }, person: SAM }])
      await w.people.sql`update people set deactivated_at = null where id = 'sam'`
      w.finance.writes.length = 0
    }
  })
})
