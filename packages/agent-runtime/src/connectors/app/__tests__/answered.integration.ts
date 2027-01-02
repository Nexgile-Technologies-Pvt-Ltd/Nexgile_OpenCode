/**
 * A colleague has answered the customer already (#2215), with the real gateway, ledger and approvals on PostgreSQL and the made-up Zendesk. Each test looks
 * at what the customer gets in the end.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../infra/dev/fake-apps/desk.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEFAULT_CONTENT_POLICY } from '../../../content-checks/index.ts'
import type { ActionRequest, ActionResult, JsonObject, RunScope } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { codeOf, type GatewayWorld, gatewayWorld, work } from '../../../gateway/__tests__/world.ts'
import { addStart } from '../../../store/index.ts'
import { openConnections } from '../../../store/testing/index.ts'
import { createAppConnector } from '../index.ts'

const text = { type: 'string', minLength: 1, maxLength: 2_000 }
const MINUTE = 60_000

/** The package `refunds` with a help desk. The agent `other-agent` may answer there, and may read nothing of it. */
function deskPackage(): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  const stands = { state, source, owner, valid, object: 'ticket', connection: 'desk' }
  const answer = {
    id: 'answer', title: 'Answer the customer', call: { action: 'answer-customer', version: '1' }, input: { type: 'object', properties: { ticket: text, text }, required: ['ticket', 'text'] }, key: ['${input.ticket}', '${input.text}'],
    check: { read: 'conversation', expect: 'len(${output}) > 0', late: '4s' }, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, undo: null, effect: 'final', ...stands,
  }
  const message = { type: 'object', properties: { message: { type: 'string' }, text: { type: 'string' } }, required: ['message', 'text'] }
  Object.assign(it.objects, {
    ticket: { id: 'ticket', title: 'A ticket', key: ['ticket'], fields: { ticket: { type: 'string' } }, state, source, owner, valid },
    message: { id: 'message', title: 'A message', key: ['message'], fields: { message: { type: 'string' }, text: { type: 'string' } }, state, source, owner, valid },
  })
  Object.assign(it.reads, { conversation: { id: 'conversation', title: 'Read the conversation', call: { action: 'read-conversation', version: '1', limit: 50 }, input: { type: 'object', properties: { ticket: text }, required: ['ticket'] }, output: { type: 'array', items: message }, ...stands, object: 'message' } })
  Object.assign(it.actions, { answer, 'answer-asked': { ...answer, id: 'answer-asked', approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } } })
  const by = { ticket: '${input.invoiceId}' }
  it.workflows.refund!.steps.push(
    { id: 'look', title: 'Look', kind: 'read', read: 'conversation', with: by }, { id: 'say', title: 'Say it', kind: 'action', action: 'answer', with: { ...by, text: 'Hello.' } }, { id: 'say-asked', title: 'Say it', kind: 'action', action: 'answer-asked', with: { ...by, text: 'Hello.' } },
  )
  const tools = it.agents['refund-agent']!.tools
  it.agents['blind-agent'] = { ...structuredClone(it.agents['refund-agent']!), id: 'blind-agent', tools: [...tools, 'action:answer', 'action:answer-asked'] } as never
  tools.push('read:conversation', 'action:answer', 'action:answer-asked')
  Object.assign(it.connections!.connections, { desk: { kind: 'app', app: 'zendesk', access: 'itself' } })
  return it
}

let w: GatewayWorld
let apps: FakeApps
let scope: RunScope
let ticket: string
let secret: string
/** What stands in the way of each call to the system. */
let fetched: (path: string) => void | Response | Promise<void | Response> = () => {}
const YES = { allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  w.package = deskPackage()
  await openConnections(w.people.t.store, 'finance', w.package)
  const now = () => w.people.clock.now()
  apps = await startFakeApps({ port: 0, now })
  const connector = createAppConnector({
    now, connectionOf: async (_area, name) => (name === 'desk' ? { settings: { app: 'zendesk', sign_in: 'key', fields: { site: 'acme' }, made_up: apps.url }, secret } : null),
    fetch: (async (address: string, init: RequestInit) => (await fetched(`${init.method} ${new URL(address).pathname.replace(/^.*\/api\/v2/, '')}`)) ?? fetch(address, init)) as unknown as typeof fetch,
  })
  w.parts.connectors = { of: async (_area, name) => (name === 'desk' ? connector : null) }
})
afterAll(async () => {
  await apps.stop()
  await w.drop()
})
beforeEach(async () => {
  Object.assign(w, { package: deskPackage(), stop: () => null, policy: () => YES, content: DEFAULT_CONTENT_POLICY })
  w.broken.clear()
  secret = deskToken('zendesk', 'mia')
  fetched = () => {}
  w.people.clock.forward(24 * 60 * MINUTE)
  apps.reset()
  w.restart()
  ticket = String(((await apps.do('zendesk', 'write', { customer: 'kim', text: 'Where is my refund?', subject: 'My refund' })) as { ticket: number }).ticket)
  w.people.clock.forward(5 * MINUTE)
  scope = await begin()
})

/** A run that begins now. */
async function begin(): Promise<RunScope> {
  const run = await w.newRun()
  await w.people.sql`update runs set created_at = ${w.people.clock.now()} where id = ${run.runId}`
  return run
}
let count = 0
const ask = (id: string, given: JsonObject, more: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/${++count}`, tool: { kind: id in w.package.reads ? 'read' : 'action', id }, input: given, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const act = (id: string, given: JsonObject, more: Partial<ActionRequest> = {}): Promise<ActionResult> => w.gateway.act(ask(id, given, more))
const read = async (more: Partial<ActionRequest> = {}): Promise<string> => {
  const result = await act('conversation', { ticket }, more)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
const after = (minutes: number) => w.people.clock.forward(minutes * MINUTE)
const colleague = (answer: string, more: JsonObject = {}) => apps.do('zendesk', 'change', { person: 'eddie', ticket, answer, ...more })
/** What the customer has got by now. */
const got = (): string[] => (apps.state('zendesk').mails as Array<{ text: string }>).map(({ text: one }) => one)
const held = (result: ActionResult): string => {
  if (result.kind !== 'waiting') throw new Error(`It should wait: ${JSON.stringify(result)}`)
  return result.approvalId
}
const requestOf = async (approvalId: string) => (await w.people.approvals.get('finance', approvalId))!.request
const yes = (approvalId: string, person = 'ben') => w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: 'yes', reason: null })

describe('whoever has read the conversation reads it again', () => {
  test('an agent: nothing goes out, and with the new words before it, it can still say what is left', async () => {
    const receipt = await read()
    after(10)
    await colleague('I have sent it today.')
    after(1)
    const refused = await act('answer', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] })
    expect(refused).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [receipt], message: expect.stringMatching(/^Somebody else has written to the customer in "desk" meanwhile.*\(conversation\)/) })
    expect(got()).toEqual(['I have sent it today.'])
    const again = await read()
    expect(codeOf(await act('answer', { ticket, text: 'It takes three days.' }, { observationIds: [receipt, again] }))).toBe('done')
    expect(got()).toEqual(['I have sent it today.', 'It takes three days.'])
    // the record says why, without a name and without a word of the colleague
    const events = await w.events(scope.runId)
    expect(JSON.stringify(events.filter(({ type }) => type === 'action.refused'))).not.toMatch(/Eddie|I have sent it/)
  })
  test('an agent that has read nothing and can: it is told to', async () => {
    after(10)
    await colleague('I have sent it today.')
    expect(await act('answer', { ticket, text: 'Your refund is on its way.' })).toMatchObject({ kind: 'refused', code: 'data_changed', message: expect.stringContaining('Read the conversation again (conversation)') })
    expect(got()).toHaveLength(1)
  })
  test('a step of the workflow, also with words that the package has written', async () => {
    const receipt = await read({ agentId: null })
    after(10)
    await colleague('I have sent it today.')
    expect(await act('answer', { ticket, text: 'We are on it.' }, { agentId: null, observationIds: [receipt] })).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [receipt] })
    expect(got()).toHaveLength(1)
  })
  test('what nobody has to know again: a note for colleagues, a change of the ticket, an answer from before this work, and one that was read', async () => {
    await colleague('Before this run.')
    after(5)
    scope = await begin()
    const receipt = await read()
    await apps.do('zendesk', 'change', { person: 'eddie', ticket, note: 'Ask Anna.', priority: 'high' })
    after(5)
    expect(codeOf(await act('answer', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] }))).toBe('done')
    expect(got()).toHaveLength(2)
  })
})

describe('whose answer it is', () => {
  test('what this run has written itself is no reason', async () => {
    const receipt = await read()
    after(2)
    expect(codeOf(await act('answer', { ticket, text: 'We have got it.' }, { observationIds: [receipt] }))).toBe('done')
    after(2)
    expect(codeOf(await act('answer', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] }))).toBe('done')
    expect(got()).toHaveLength(2)
  })
  test('what another run has written is one', async () => {
    const receipt = await read()
    const mine = scope
    scope = await begin()
    after(2)
    expect(codeOf(await act('answer', { ticket, text: 'The other run says this.' }, { observationIds: [await read()] }))).toBe('done')
    scope = mine
    after(2)
    expect(codeOf(await act('answer', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] }))).toBe('refused data_changed')
  })
  test('the same request again after the process has stopped is told as done, whoever has written after it', async () => {
    const receipt = await read()
    const request = ask('answer', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] })
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    after(5)
    await colleague('And thank you.')
    w.restart()
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    const alone = ask('answer', { ticket, text: 'Something else.' }, { agentId: null, aiWords: true })
    w.restart()
    held(await w.gateway.act(alone))
    expect(got()).toEqual(['Your refund is on its way.', 'And thank you.'])
  })
})

describe('where nobody can read it again', () => {
  test('a person decides over the words of an agent, and sees who has written and when', async () => {
    after(10)
    await colleague('I have sent it today.')
    const at = w.people.clock.now().toISOString().replace(/\.\d+Z$/, '.000Z')
    after(1)
    const wants = ask('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' })
    const approvalId = held(await w.gateway.act(wants))
    const asked = await requestOf(approvalId)
    expect(asked).toMatchObject({ askedBy: 'answered-check', because: null, together: null, people: { role: w.package.actions.answer!.owner }, answered: [{ by: 'Eddie Editor', text: 'I have sent it today.' }] })
    expect(Math.abs(Date.parse(asked.answered![0]!.at) - Date.parse(at))).toBeLessThanOrEqual(1_000)
    expect(got()).toHaveLength(1)
    await yes(approvalId, 'cora')
    expect(codeOf(await w.gateway.act({ ...wants, approvalId }))).toBe('done')
    expect(got()).toEqual(['I have sent it today.', 'Your refund is on its way.'])
    // the person has seen that answer, so the next one of this run does not ask for it again
    after(1)
    expect(codeOf(await act('answer', { ticket, text: 'It takes three days.' }, { agentId: 'blind-agent' }))).toBe('done')
  })
  test('the yes is for what stood there: one more answer, and the same people are asked again', async () => {
    after(10)
    await colleague('I have sent it today.')
    const wants = ask('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' })
    const first = held(await w.gateway.act(wants))
    await yes(first, 'cora')
    after(5)
    await colleague('No, that was wrong. It goes out tomorrow.')
    const second = held(await w.gateway.act({ ...wants, approvalId: first }))
    expect(second).not.toBe(first)
    expect((await requestOf(second)).answered!.map(({ text: one }) => one)).toEqual(['No, that was wrong. It goes out tomorrow.', 'I have sent it today.'])
    expect(got()).toHaveLength(2)
    await yes(second, 'cora')
    expect(codeOf(await w.gateway.act({ ...wants, approvalId: second }))).toBe('done')
    expect(got()).toHaveLength(3)
  })
  test('a no stays a no', async () => {
    after(10)
    await colleague('I have sent it today.')
    const wants = ask('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' })
    const approvalId = held(await w.gateway.act(wants))
    await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'cora', answer: 'no', reason: 'Eddie has done it.' })
    expect((await w.gateway.act({ ...wants, approvalId })).kind).toBe('refused')
    expect(got()).toHaveLength(1)
  })
  test('a step with words of the package goes on as before, and one with words of a model asks', async () => {
    after(10)
    await colleague('I have sent it today.')
    expect(codeOf(await act('answer', { ticket, text: 'Your parcel has left.' }, { agentId: null }))).toBe('done')
    after(1)
    await colleague('And thank you.')
    expect(held(await act('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: null, aiWords: true }))).toBeString()
    expect(got()).toHaveLength(3)
  })
})

describe('while a person has to say yes anyway', () => {
  test('the page says who has written since, and after the yes the agent decides again', async () => {
    const receipt = await read()
    const wants = ask('answer-asked', { ticket, text: 'Your refund is on its way.' }, { observationIds: [receipt] })
    const approvalId = held(await w.gateway.act(wants))
    expect((await requestOf(approvalId)).answered).toBeUndefined()
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toEqual({ kind: 'same' })
    after(30)
    await colleague('I have sent it today.')
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toMatchObject({ kind: 'same', answered: [{ by: 'Eddie Editor', text: 'I have sent it today.' }] })
    await yes(approvalId)
    expect(codeOf(await w.gateway.act({ ...wants, approvalId }))).toBe('refused data_changed')
    expect(got()).toHaveLength(1)
  })
  test('where nobody can read it, the request of the package says it too, and names the reason of the package', async () => {
    after(10)
    await colleague('I have sent it today.')
    const wants = ask('answer-asked', { ticket, text: 'Your refund is on its way.' }, { agentId: null })
    const approvalId = held(await w.gateway.act(wants))
    expect(await requestOf(approvalId)).toMatchObject({ askedBy: 'action:answer-asked', answered: [{ by: 'Eddie Editor' }] })
    // it stands on the page already, so the look says nothing new
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toEqual({ kind: 'same' })
    after(5)
    await colleague('And thank you.')
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toMatchObject({ answered: [{ text: 'And thank you.' }] })
  })
})

describe('since when', () => {
  test('since the mail of the customer, when it was fetched days later', async () => {
    const wrote = w.people.clock.now()
    after(30)
    await colleague('I have sent it today.')
    after(2 * 24 * 60)
    scope = await begin()
    await w.people.t.store.inArea('finance', (tx) => addStart(tx, { runId: scope.runId, triggerId: null, forPerson: null, accessKey: null, content: null, at: w.people.clock.now(), waits: false, happenedAt: wrote }))
    expect(held(await act('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' }))).toBeString()
  })
  test('and since the first run, for one that repeats it', async () => {
    const first = scope
    after(30)
    await colleague('I have sent it today.')
    after(30)
    scope = await begin()
    expect(codeOf(await act('answer', { ticket, text: 'A new run knows what stood there.' }, { agentId: 'blind-agent' }))).toBe('done')
    scope = await begin()
    await w.people.sql`update runs set repeats_run_id = ${first.runId}, origin_run_id = ${first.runId}, origin_at = ${w.people.clock.now()} where id = ${scope.runId}`
    expect(held(await act('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' }))).toBeString()
  })
})

test('in a conversation an agent rests on what it has read for a message before this one', async () => {
  work.isTalk = true
  try {
    const forSam = { forPerson: 'sam' }
    w.restart()
    scope = await begin()
    const receipt = await read(forSam)
    const { caseId } = scope
    after(30)
    await colleague('I have sent it today.')
    after(30)
    scope = { ...(await begin()), caseId }
    await w.people.sql`update runs set case_id = ${caseId} where id = ${scope.runId}`
    expect(await act('answer', { ticket, text: 'Your refund is on its way.' }, { ...forSam, observationIds: [receipt] })).toMatchObject({ kind: 'refused', code: 'data_changed', changed: [receipt] })
    expect(codeOf(await act('answer', { ticket, text: 'It takes three days.' }, { ...forSam, observationIds: [receipt, await read(forSam)] }))).toBe('done')
  } finally {
    work.isTalk = false
  }
})

test('what the area hides stays hidden: a person sees that somebody has written, with signs in place of the values', async () => {
  after(10)
  await colleague('I have sent it to DE89 3704 0044 0532 0130 00 today.')
  const approvalId = held(await act('answer', { ticket, text: 'Your refund is on its way.' }, { agentId: 'blind-agent' }))
  const [one] = (await requestOf(approvalId)).answered!
  expect(one!.text).toMatch(/^I have sent it to \[.+\] today\.$/)
  expect(JSON.stringify(await w.events(scope.runId))).not.toContain('DE89')
})

describe('when nobody can look', () => {
  test('a system that is away is asked later, and nothing goes out', async () => {
    fetched = (path) => (path.endsWith('/comments') ? new Response('{"error":"Busy"}', { status: 503, headers: { 'content-type': 'application/json' } }) : undefined)
    expect(await act('answer', { ticket, text: 'Your refund is on its way.' })).toMatchObject({ kind: 'refused', code: 'unavailable' })
    expect(got()).toEqual([])
  })
  test('a system that says no does not hold the answer back', async () => {
    fetched = (path) => (path.endsWith('/comments') ? new Response('{"error":"Forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } }) : undefined)
    expect(codeOf(await act('answer', { ticket, text: 'Your refund is on its way.' }))).toBe('done')
  })
})
