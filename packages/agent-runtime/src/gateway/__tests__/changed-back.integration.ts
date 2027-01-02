/**
 * Somebody puts something right by hand in the business system, and the next run changes it back (#2215). Finance has lowered the credit limit of a customer, and the agent that had
 * set it in the night before sets it again. So the gateway looks whether what it has left there still stands there: the agent hears it, then a person is asked, and their no holds.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import type { Action, Read } from '@nexgile/agent-spec/schema'
import type { ActionRequest, ActionResult, ApprovalRequest, JsonObject, RunScope, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { InboxClockwork } from '../../people/index.ts'
import { shownText } from '../../people/shown.ts'
import { putIdentity } from '../../store/index.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const DAY = 24 * 3_600_000
const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const text = { type: 'string', minLength: 1, maxLength: 2000 } as const
const euros = { type: 'string', format: 'decimal', currency: 'EUR' } as const

let w: GatewayWorld
let count = 0
/** A customer that no other test has, with what stands there. */
let customer: string
let card: JsonObject
const cards = new Map<string, JsonObject>()
const tags: string[] = []
/** While it holds, the system does not show a customer. */
let silent: Exclude<ToolOutcome, { kind: 'done' }> | null = null
beforeAll(async () => {
  w = await gatewayWorld()
  const { finance } = w
  const [read, write] = [finance.read.bind(finance), finance.write.bind(finance)]
  const done = (output: JsonObject): ToolOutcome => ({ kind: 'done', output: structuredClone(output), at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] })
  finance.read = async (call: ToolCall) => {
    if (!String(call.operation.path).startsWith('/customers')) return read(call)
    finance.reads.push(call)
    if (silent) return silent
    return call.operation.path === '/customers/tags' ? done({ tags: tags.map((tag) => ({ tag })) }) : done(cards.get(String(call.input.customer)) ?? { state: 'unknown' })
  }
  finance.write = async (call: ToolCall) => {
    if (!String(call.operation.path).startsWith('/customers')) return write(call)
    finance.writes.push(call)
    const { customer: id, tag, why, ...fields } = call.input
    if (typeof tag === 'string') tags.push(tag)
    else Object.assign(cards.get(String(id))!, fields, call.operation.path === '/customers/release' ? { state: 'open' } : call.operation.path === '/customers/hold' ? { state: 'held' } : {})
    return done({})
  }
}, 60_000)
afterAll(() => w.drop())
beforeEach(async () => {
  customer = `K-${++count}`
  card = { limit: '500.00', state: 'held', note: '' }
  cards.set(customer, card)
  silent = null
  tags.length = 0
  use()
  await w.people.give('otto', 'operator')
  w.people.clock.forward(DAY)
  w.finance.writes.length = 0
  w.finance.reads.length = 0
  w.trace.length = 0
})

const action = (id: string, path: string, input: Record<string, object>, check: object, more: object = {}): Action => ({
  id, title: id, object: 'invoice', connection: 'ledgerly', call: { method: 'POST', path }, input: { type: 'object', properties: { customer: text, ...input }, required: ['customer'] },
  effect: 'final', undo: null, key: ['${input.customer}', '${run.id}'], key_sent_as: 'none', check, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'It can be set again.' }, ...stands, ...more,
}) as unknown as Action
const ONE = { read: 'get-customer', with: { customer: '${input.customer}' } }
/** The package with actions at the card of a customer. `since`: what it says about a change of somebody else. */
function use(since?: object, change: (actions: Record<string, Action>) => void = () => {}): void {
  const pkg = refundsPackage()
  const more = since && { changed_since: since }
  for (const one of [
    action('set-limit', '/customers/limit', { limit: euros, why: text }, { ...ONE, expect: 'decimal(${output.limit}) == decimal(${input.limit})', ...more }),
    action('set-note', '/customers/note', { note: text }, { ...ONE, expect: '${output.note} == ${input.note}', ...more }),
    action('release', '/customers/release', { why: text }, { ...ONE, expect: "${output.state} == 'open'", ...more }),
    action('tag', '/customers/tag', { tag: text }, { read: 'get-tags', with: {}, expect: 'len(where(${output.tags}, "tag", "==", ${input.tag})) > 0', ...more }),
  ]) pkg.actions[one.id] = one
  const shape = { limit: euros, state: { type: 'string' }, note: { type: 'string' } }
  Object.assign(pkg.reads, {
    'get-customer': { id: 'get-customer', title: 'Read a customer', object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/customers/one' }, input: { type: 'object', properties: { customer: text }, required: ['customer'] }, output: { type: 'object', properties: shape, required: ['state'] }, ...stands },
    'get-tags': { id: 'get-tags', title: 'Read the tags', object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/customers/tags' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { tags: { type: 'array', items: { type: 'object', properties: { tag: { type: 'string' } }, required: ['tag'] } } }, required: ['tags'] }, ...stands },
  } as unknown as Record<string, Read>)
  const tools = ['action:set-limit', 'action:set-note', 'action:release', 'action:tag', 'read:get-customer', 'read:get-tags']
  for (const agent of ['refund-agent', 'second-agent']) pkg.agents[agent]!.tools.push(...tools as never[])
  pkg.workflows.refund!.steps.push(...['set-limit', 'set-note', 'release', 'tag'].map((id) => ({ id, title: id, kind: 'action', action: id, with: {} })) as never[])
  change(pkg.actions)
  w.package = pkg
  w.active = () => pkg
  w.restart()
}

let nth = 0
const request = (scope: RunScope, id: string, input: JsonObject, more: Partial<ActionRequest> = {}): ActionRequest =>
  ({ scope, requestKey: `work/${++nth}`, tool: { kind: 'action', id }, input: { customer, ...input }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...more })
const act = (one: ActionRequest): Promise<ActionResult> => {
  w.people.clock.forward(1_000)
  return w.gateway.act(one)
}
/** One in a case, also where the others answer a person who talks with the agent (`in-a-conversation.integration.ts`): steps and other agents are only there. */
const inCase = (): Promise<RunScope> => w.newRun(undefined, 'workflow')
/** A run of the night that nobody has started. */
const night = async (): Promise<RunScope> => {
  const scope = await inCase()
  await w.people.sql`update runs set started_by_kind = 'schedule', started_by = 'nightly' where id = ${scope.runId}`
  return scope
}
const step = { agentId: null } as const
async function done(scope: RunScope, id: string, input: JsonObject, more: Partial<ActionRequest> = {}): Promise<string> {
  const result = await act(request(scope, id, input, more))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return result.receipt
}
async function asked(one: ActionRequest): Promise<{ approvalId: string; request: ApprovalRequest }> {
  const result = await act(one)
  if (result.kind !== 'waiting') throw new Error(JSON.stringify(result))
  return { approvalId: result.approvalId, request: (await w.people.approvals.get('finance', result.approvalId))!.request }
}
const answer = async (approvalId: string, says: 'yes' | 'no', person = 'cora'): Promise<void> => {
  const given = await w.people.approvals.decide({ areaId: 'finance', approvalId, person, answer: says, reason: says === 'no' ? 'We have lowered it on purpose.' : null })
  if (given.kind !== 'taken') throw new Error(JSON.stringify(given))
}
const LIMIT = { limit: '10000.00' }

describe('a value that somebody has changed since', () => {
  test('the agent hears it first, then a person is asked who sees both values, and after their yes it is done', async () => {
    const receipt = await done(await w.newRun(), 'set-limit', LIMIT)
    expect(card.limit).toBe('10000.00')
    // finance lowers it by hand
    card.limit = '5000.00'
    const scope = await night()
    const first = await act(request(scope, 'set-limit', LIMIT))
    expect(codeOf(first)).toBe('refused changed_since')
    const { at } = { at: (await w.ledger.get('finance', receipt))!.changedAt }
    expect(first).toMatchObject({ said: { by: 'system', words: 'limit says “5000.00” there now, and this would set it to “10000.00” again.' } })
    expect((first as { message: string }).message).toContain(`It was done on ${at.slice(0, 10)}, and has been changed since then.`)
    expect((first as { message: string }).message).toContain('ask for the same once more, and a person will decide.')
    expect(card.limit).toBe('5000.00')
    const again = request(scope, 'set-limit', LIMIT)
    const { approvalId, request: page } = await asked(again)
    expect(page).toMatchObject({
      askedBy: 'changed-back-check', agent: 'refund-agent', people: { role: 'role:finance-head' }, together: null,
      putsBack: { attemptId: receipt, at, about: 'value', fields: [{ field: 'limit', now: '5000.00', wanted: '10000.00' }] },
    })
    expect(page.putsBack).not.toHaveProperty('takenBack')
    expect(shownText(page)).toContain('limit')
    expect(shownText(page)).toMatch(/5000\.00[^]*10000\.00/)
    await answer(approvalId, 'yes')
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    expect(card.limit).toBe('10000.00')
  })

  test('what still stands there is nobody\'s question, and neither is another value or another customer', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    await done(await w.newRun(), 'set-limit', LIMIT)
    // the same amount, written in another way
    card.limit = '10000'
    await done(await w.newRun(), 'set-limit', { limit: '10000.0' })
    card.limit = '5000.00'
    // the agent has read something new, and it is another value than the one of before
    await done(await w.newRun(), 'set-limit', { limit: '12000.00' })
    card.limit = '5000.00'
    cards.set('other', { limit: '1.00', state: 'held' })
    await done(await w.newRun(), 'set-limit', { ...LIMIT, customer: 'other' })
    // a later one of ours has left something else there: this is no change of somebody else
    await done(await w.newRun(), 'set-limit', LIMIT)
  })

  test('another action at the same record does not hide it, and it says nothing about its own field', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    await done(await w.newRun(), 'release', {})
    await done(await w.newRun(), 'set-note', { note: 'Pays late.' })
    card.limit = '5000.00'
    expect(codeOf(await act(request(await inCase(), 'set-limit', LIMIT, step)))).toBe('waiting')
    await done(await w.newRun(), 'set-note', { note: 'Pays late.' })
  })

  test('another agent, or a step of the workflow, hears of it too', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    expect(codeOf(await act(request(await inCase(), 'set-limit', LIMIT, { agentId: 'second-agent' })))).toBe('refused changed_since')
    const { request: page } = await asked(request(await inCase(), 'set-limit', LIMIT, step))
    expect(page).toMatchObject({ askedBy: 'changed-back-check', putsBack: { about: 'value' } })
    expect(page).not.toHaveProperty('agent')
  })

  test('a text that somebody has taken out again', async () => {
    await done(await w.newRun(), 'set-note', { note: 'Pays late.' })
    card.note = ''
    const first = await act(request(await w.newRun(), 'set-note', { note: 'Pays late.' }))
    expect(first).toMatchObject({ code: 'changed_since', said: { words: 'note says nothing there now, and this would set it to “Pays late.” again.' } })
    const { request: page } = await asked(request(await inCase(), 'set-note', { note: 'Pays late.' }, step))
    expect(page.putsBack!.fields).toEqual([{ field: 'note', now: null, wanted: 'Pays late.' }])
    expect(shownText(page)).toContain('Pays late.')
  })
})

describe('a no', () => {
  /** In the night it is asked, and somebody says no. */
  async function saysNo(): Promise<string> {
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    const again = request(await night(), 'set-limit', LIMIT, step)
    const { approvalId } = await asked(again)
    await answer(approvalId, 'no')
    expect(await act({ ...again, approvalId })).toMatchObject({ kind: 'refused', code: 'approval_refused', message: 'A person said no: "We have lowered it on purpose.".' })
    return approvalId
  }

  test('holds for the next night too, for an agent and for a step, and nobody is asked again', async () => {
    const approvalId = await saysNo()
    for (const more of [step, {}]) {
      const scope = await night()
      const next = await act(request(scope, 'set-limit', LIMIT, more))
      expect(next).toMatchObject({ kind: 'refused', code: 'approval_refused', message: expect.stringMatching(/^On 20\d\d-\d\d-\d\d a person was asked about the same, and said that what stands there now is to stay\./) })
      const events = await w.events(scope.runId)
      expect(events.find(({ type }) => type === 'action.refused')).toMatchObject({ problem: { details: { state: 'kept', approval: approvalId } } })
    }
    expect(card.limit).toBe('5000.00')
  })

  test('is over when somebody has changed it once more, or when it is another value', async () => {
    await saysNo()
    await done(await w.newRun(), 'set-limit', { limit: '7000.00' })
    card.limit = '6000.00'
    await saysNo()
    card.limit = '4000.00'
    expect((await asked(request(await night(), 'set-limit', LIMIT, step))).request.putsBack).toMatchObject({ fields: [{ now: '4000.00' }] })
  })

  test('is told to whoever is asked when a person wants it now', async () => {
    const approvalId = await saysNo()
    const scope = await w.newRun()
    expect(codeOf(await act(request(scope, 'set-limit', LIMIT)))).toBe('refused changed_since')
    const { request: page } = await asked(request(scope, 'set-limit', LIMIT))
    expect(page.putsBack).toMatchObject({ saidNo: { approvalId } })
    expect(shownText(page)).toContain('said no')
  })

  test('nobody has answered: that is no word about what is to stay, and the next night asks again', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    const again = request(await night(), 'set-limit', LIMIT, step)
    const { approvalId } = await asked(again)
    const clockwork = new InboxClockwork({ ...w.people.deps, clock: w.parts.clock }, { mail: null })
    for (const _ of ['owner', 'stand-in']) {
      expect(codeOf(await act({ ...again, approvalId }))).toBe('waiting')
      w.people.clock.forward(2 * DAY + 1)
      while ((await clockwork.round()).steps > 0);
    }
    expect(codeOf(await act({ ...again, approvalId }))).toBe('refused approval_refused')
    expect(codeOf(await act(request(await night(), 'set-limit', LIMIT, step)))).toBe('waiting')
  })
})

describe('while somebody is asked', () => {
  const waiting = async (): Promise<{ again: ActionRequest; approvalId: string }> => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    const again = request(await night(), 'set-limit', LIMIT, step)
    return { again, approvalId: (await asked(again)).approvalId }
  }

  test('it is changed once more: the yes was for something else, and they are asked with what stands there now', async () => {
    const { again, approvalId } = await waiting()
    card.limit = '4000.00'
    // it still waits for the same answer
    expect(await act({ ...again, approvalId })).toEqual({ kind: 'waiting', approvalId })
    await answer(approvalId, 'yes')
    const second = await asked({ ...again, approvalId })
    expect(second.approvalId).not.toBe(approvalId)
    expect(second.request.putsBack!.fields).toEqual([{ field: 'limit', now: '4000.00', wanted: '10000.00' }])
    expect(card.limit).toBe('4000.00')
    await answer(second.approvalId, 'yes')
    expect(codeOf(await act({ ...again, approvalId: second.approvalId }))).toBe('done')
  })

  test('somebody sets it as it was wanted: the yes holds', async () => {
    const { again, approvalId } = await waiting()
    await answer(approvalId, 'yes')
    card.limit = '10000.00'
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
  })

  test('the process stops after the yes: the same request is done once, and hears that', async () => {
    const { again, approvalId } = await waiting()
    await answer(approvalId, 'yes')
    w.finance.writes.length = 0
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    w.restart()
    card.limit = '5000.00'
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect(card.limit).toBe('5000.00')
  })
})

describe('a mere state', () => {
  test('an agent hears it and decides, and a step of the workflow does what it says', async () => {
    await done(await w.newRun(), 'release', { why: 'The customer has paid the invoice that was open, and nothing else is missing here.' })
    card.state = 'held'
    const scope = await night()
    const first = await act(request(scope, 'release', { why: 'The invoice that had been open is paid, so that the order can go out to the customer today.' }))
    expect(first).toMatchObject({ code: 'changed_since', said: { words: 'state says “held” there now, and this would set it to “open” again.' }, message: expect.stringMatching(/ask for the same once more\.$/) })
    await done(scope, 'release', {})
    expect(card.state).toBe('open')
    card.state = 'held'
    w.finance.reads.length = 0
    await done(await night(), 'release', {}, step)
    // nobody looks for a step that nobody is asked about: one read, which proves that it was done
    expect(w.finance.reads.length).toBeLessThanOrEqual(1)
  })

  test('something that was on a list, and was taken off it', async () => {
    await done(await w.newRun(), 'tag', { tag: 'late' })
    tags.length = 0
    const first = await act(request(await w.newRun(), 'tag', { tag: 'late' }))
    expect(first).toMatchObject({ code: 'changed_since', message: expect.stringMatching(/^What was done here before is not there any more\./) })
    expect(first).not.toHaveProperty('said')
    await done(await w.newRun(), 'tag', { tag: 'early' })
  })

  test('the same when the answer of the system is the list itself', async () => {
    const answers = (output: JsonObject | JsonObject[]): ToolOutcome => ({ kind: 'done', output: structuredClone(output), at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] })
    const read = w.finance.read
    w.finance.read = async (call) => (call.operation.path === '/customers/tags' ? answers(tags.map((tag) => ({ tag }))) : read(call))
    try {
      use(undefined, ({ tag }) => void Object.assign(tag!, { check: { read: 'get-tags', with: {}, expect: 'contains(join(pick(${output}, "tag"), " | "), ${input.tag})' } }))
      Object.assign(w.package.reads['get-tags']!, { output: { type: 'array', items: { type: 'object', properties: { tag: text } } } })
      w.restart()
      await done(await w.newRun(), 'tag', { tag: 'late' })
      tags.length = 0
      expect(await act(request(await w.newRun(), 'tag', { tag: 'late' }))).toMatchObject({ code: 'changed_since', message: expect.stringMatching(/^What was done here before is not there any more\./) })
      await done(await w.newRun(), 'tag', { tag: 'early' })
    } finally {
      w.finance.read = read
    }
  })

  test('with money, a person is asked', async () => {
    const pay = (actions: Record<string, Action>): void => void Object.assign(actions.release!, { input: { ...actions.release!.input, properties: { ...actions.release!.input.properties, amount: euros } } })
    use(undefined, pay)
    await done(await w.newRun(), 'release', { amount: '10.00' })
    card.state = 'held'
    expect((await asked(request(await night(), 'release', { amount: '10.00' }, step))).request).toMatchObject({ askedBy: 'changed-back-check', putsBack: { about: 'money', fields: [{ field: 'state', now: 'held', wanted: 'open' }] } })
    await done(await night(), 'release', { amount: '20.00' }, step)
  })
})

describe('what the package says', () => {
  test('"do_it": others change it all day, and nobody hears of it', async () => {
    use({ then: 'do_it', reason: 'The stock changes all day.' })
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    w.finance.reads.length = 0
    await done(await w.newRun(), 'set-limit', LIMIT)
    await done(await inCase(), 'set-limit', LIMIT, step)
  })

  test('"ask": also a mere state is for a person', async () => {
    use({ then: 'ask' })
    await done(await w.newRun(), 'release', {})
    card.state = 'held'
    expect((await asked(request(await night(), 'release', {}, step))).request).toMatchObject({ askedBy: 'changed-back-check', putsBack: { about: 'state' } })
  })

  test('what the system can have more than once is one more, and nothing is changed back', async () => {
    use(undefined, (actions) => void Object.assign(actions.tag!.check, { times: 'len(where(${output.tags}, "tag", "==", ${input.tag}))' }))
    await done(await w.newRun(), 'tag', { tag: 'late' })
    tags.length = 0
    await done(await w.newRun(), 'tag', { tag: 'late' })
  })

  test('a person is asked for another reason anyway: they see this too, and it is not why they are asked', async () => {
    use(undefined, (actions) => void Object.assign(actions['set-limit']!, { approval: { when: 'decimal(${input.limit}) > 8000', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } }))
    const again = request(await night(), 'set-limit', LIMIT, step)
    const { approvalId } = await asked(again)
    await answer(approvalId, 'yes', 'ben')
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    card.limit = '5000.00'
    expect((await asked(request(await night(), 'set-limit', LIMIT, step))).request).toMatchObject({ askedBy: 'action:set-limit', putsBack: { fields: [{ now: '5000.00' }] } })
  })
})

describe('when nobody can tell', () => {
  test('the system does not answer: nothing is done now, and it is asked again later', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    card.limit = '5000.00'
    const again = request(await night(), 'set-limit', LIMIT, step)
    silent = { kind: 'not_known', code: 'no_answer', message: 'No answer.' }
    expect(codeOf(await act(again))).toBe('refused unavailable')
    expect(card.limit).toBe('5000.00')
    silent = null
    expect(codeOf(await act(again))).toBe('waiting')
  })

  test('the system says no to the question: the action itself says what is wrong', async () => {
    await done(await w.newRun(), 'set-limit', LIMIT)
    silent = { kind: 'refused', code: 'not_found', message: 'There is no such customer.' }
    w.finance.writes.length = 0
    await act(request(await night(), 'set-limit', LIMIT, step))
    expect(w.finance.writes).toHaveLength(1)
  })

  test('a mere state does not wait for a system that is away', async () => {
    await done(await w.newRun(), 'release', {})
    silent = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    w.finance.writes.length = 0
    await act(request(await w.newRun(), 'release', {}))
    expect(w.finance.writes).toHaveLength(1)
  })
})

describe('what was done before with the same key', () => {
  const once = (actions: Record<string, Action>): void => void Object.assign(actions['set-limit']!, { key: ['${input.customer}', '${input.limit}'] })

  test('is not told as if it still stood there', async () => {
    use(undefined, once)
    await done(await w.newRun(), 'set-limit', LIMIT)
    w.finance.writes.length = 0
    const same = await act(request(await night(), 'set-limit', LIMIT))
    expect(same).toMatchObject({ kind: 'done' })
    expect((same as { notes?: string[] }).notes ?? []).toEqual([])
    card.limit = '5000.00'
    const result = await act(request(await night(), 'set-limit', LIMIT))
    expect(result).toMatchObject({ kind: 'done', notes: [expect.stringMatching(/^This was done on 20\d\d-\d\d-\d\d by another request, and it was not done once more\. What it had left does not stand there any more: limit says “5000\.00” now\./)] })
    expect(w.finance.writes).toEqual([])
    expect(card.limit).toBe('5000.00')
  })

  test('and when the system does not answer, it is told as before', async () => {
    use(undefined, once)
    await done(await w.newRun(), 'set-limit', LIMIT)
    silent = { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    expect(codeOf(await act(request(await night(), 'set-limit', LIMIT)))).toBe('done')
  })
})

describe('two of our own set it in turns', () => {
  const ONE_AGENT = {} as const
  const OTHER = { agentId: 'second-agent' } as const
  const [HIGH, LOW] = [{ limit: '10000.00' }, { limit: '5000.00' }]
  const troubles = (): Promise<Array<{ about: JsonObject; message: string; times: number }>> => w.people.sql<Array<{ about: JsonObject; message: string; times: number }>>`select about, message, times from troubles where code = 'action.in_turns' order by last_at`.then((rows) => [...rows])
  const clean = () => w.people.sql`delete from troubles`
  /** An agent that hears it asks once more, as it may. */
  async function all(scope: RunScope, id: string, input: JsonObject, who: Partial<ActionRequest>): Promise<string> {
    const first = await act(request(scope, id, input, who))
    if (first.kind === 'done') return 'done'
    return `${codeOf(first)}, ${codeOf(await act(request(scope, id, input, who)))}`
  }
  const nextNight = (): Promise<RunScope> => {
    w.people.clock.forward(DAY)
    return night()
  }

  test('an agent hears which one of ours has changed it since, and decides the first time alone', async () => {
    w.package!.agents['second-agent']!.title = 'Collections helper'
    await done(await night(), 'set-limit', HIGH)
    // the other one has another value, and has not set this one before: nothing goes back
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    const scope = await nextNight()
    const first = await act(request(scope, 'set-limit', HIGH))
    expect(codeOf(first)).toBe('refused changed_since')
    const { message } = first as { message: string }
    expect(message).toMatch(/^limit says “5000\.00” there now, and this would set it to “10000\.00” again\.\nThe same was done here before\. It was done on 20\d\d-\d\d-\d\d, and since then the agent “Collections helper” in the workflow “Refund a customer” has set something else\. Nothing has happened\. The other one is ours too, and may have had a reason that you do not know:/)
    expect(message).toEndWith('If it is to be done all the same, ask for the same once more.')
    expect(card.limit).toBe('5000.00')
    await done(scope, 'set-limit', HIGH)
    expect(card.limit).toBe('10000.00')
  })

  test('the next time it goes back a person decides, who sees both and their turns, and somebody hears which two it are', async () => {
    await clean()
    w.package!.agents['second-agent']!.title = 'Collections helper'
    await done(await night(), 'set-limit', HIGH)
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    expect(await all(await nextNight(), 'set-limit', HIGH, ONE_AGENT)).toBe('refused changed_since, done')
    expect(await all(await nextNight(), 'set-limit', LOW, OTHER)).toBe('refused changed_since, done')
    expect(await troubles()).toEqual([])
    const scope = await nextNight()
    const first = await act(request(scope, 'set-limit', HIGH))
    expect((first as { message: string }).message).toContain('This has gone to and fro 2 times in the last seven days.')
    expect((first as { message: string }).message).toContain('ask for the same once more, and a person will decide.')
    const again = request(scope, 'set-limit', HIGH)
    const { approvalId, request: page } = await asked(again)
    expect(page).toMatchObject({ askedBy: 'changed-back-check', putsBack: { about: 'value', fields: [{ field: 'limit', now: '5000.00', wanted: '10000.00' }] } })
    const { inTurns } = page.putsBack!
    expect(inTurns!.times).toBe(2)
    expect(inTurns!.by.map(({ isSame, package: of, kind, id, title, within }) => ({ isSame, of, kind, id, title, within }))).toEqual([
      { isSame: false, of: 'refunds', kind: 'agent', id: 'second-agent', title: 'Collections helper', within: 'Refund a customer' },
      { isSame: true, of: 'refunds', kind: 'agent', id: 'refund-agent', title: 'refund-agent', within: 'Refund a customer' },
      { isSame: false, of: 'refunds', kind: 'agent', id: 'second-agent', title: 'Collections helper', within: 'Refund a customer' },
      { isSame: true, of: 'refunds', kind: 'agent', id: 'refund-agent', title: 'refund-agent', within: 'Refund a customer' },
    ])
    expect(await troubles()).toEqual([{
      about: { one: 'refunds/refund-agent', other: 'refunds/second-agent' }, times: 1,
      message: expect.stringMatching(/^The agent “refund-agent” in the workflow “Refund a customer” \(refunds\) and the agent “Collections helper” in the workflow “Refund a customer” \(refunds\) set the same to different values, 2 times to and fro in the last seven days\./),
    }])
    // asking after the answer is no news
    expect(codeOf(await act({ ...again, approvalId }))).toBe('waiting')
    expect((await troubles())[0]!.times).toBe(1)
    await answer(approvalId, 'yes')
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    expect(card.limit).toBe('10000.00')
  })

  /** Until a person is asked about the first one. */
  async function untilAsked(): Promise<{ again: ActionRequest; approvalId: string }> {
    await done(await night(), 'set-limit', HIGH)
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    await all(await nextNight(), 'set-limit', HIGH, ONE_AGENT)
    await all(await nextNight(), 'set-limit', LOW, OTHER)
    const scope = await nextNight()
    expect(codeOf(await act(request(scope, 'set-limit', HIGH)))).toBe('refused changed_since')
    const again = request(scope, 'set-limit', HIGH)
    return { again, approvalId: (await asked(again)).approvalId }
  }

  test('a yes holds for a month: this one is not held up again, and the other one is asked about once too', async () => {
    const { again, approvalId } = await untilAsked()
    await answer(approvalId, 'yes')
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    const other = await nextNight()
    expect(codeOf(await act(request(other, 'set-limit', LOW, OTHER)))).toBe('refused changed_since')
    const second = request(other, 'set-limit', LOW, OTHER)
    const { approvalId: of, request: page } = await asked(second)
    // and whoever is asked now sees that somebody has said yes to the other one
    expect(page.putsBack!.inTurns!.by[0]).toMatchObject({ isSame: false, isAgreed: true, id: 'refund-agent' })
    expect(shownText(page)).toContain('said yes')
    await answer(of, 'yes')
    expect(codeOf(await act({ ...second, approvalId: of }))).toBe('done')
    await clean()
    for (let turn = 0; turn < 3; turn++) {
      await done(await nextNight(), 'set-limit', HIGH)
      await done(await nextNight(), 'set-limit', LOW, OTHER)
    }
    expect(await troubles()).toEqual([])
    w.people.clock.forward(31 * DAY)
    expect(codeOf(await act(request(await night(), 'set-limit', HIGH)))).toBe('refused changed_since')
  })

  test('a no holds for the next nights, and is over when the other one sets something new', async () => {
    const { again, approvalId } = await untilAsked()
    await answer(approvalId, 'no')
    expect(codeOf(await act({ ...again, approvalId }))).toBe('refused approval_refused')
    for (let turn = 0; turn < 2; turn++) expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused approval_refused')
    // the one whose value is to stay goes on with it, and is nobody's question
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused approval_refused')
    expect(card.limit).toBe('5000.00')
    await done(await nextNight(), 'set-limit', { limit: '4000.00' }, OTHER)
    expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused changed_since')
  })

  test('a step of a workflow does it the first time, and then it waits for a person', async () => {
    await done(await night(), 'set-limit', HIGH, step)
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    await done(await nextNight(), 'set-limit', HIGH, step)
    expect(await all(await nextNight(), 'set-limit', LOW, OTHER)).toBe('refused changed_since, done')
    const { request: page } = await asked(request(await nextNight(), 'set-limit', HIGH, step))
    expect(page.putsBack!.inTurns!.by[1]).toMatchObject({ isSame: true, kind: 'workflow', id: 'refund', title: 'Refund a customer' })
  })

  test('one agent in a conversation and in the night: what a person wanted there is not set back without a word', async () => {
    const pkg = w.package!
    w.package = withChats({ ...pkg, agents: Object.fromEntries(Object.entries(pkg.agents).map(([id, agent]) => [id, { ...agent, chat: { open_to: ['role:employee'], time_zone: 'Europe/Berlin', keep: '30d', max_turns: 100 } as never }])) })
    const talk = async (): Promise<RunScope> => {
      const scope = await nextNight()
      await w.people.sql`update runs set workflow = ${chatWorkflowId('refund-agent')} where id = ${scope.runId}`
      return scope
    }
    await done(await night(), 'set-limit', HIGH)
    await done(await talk(), 'set-limit', LOW)
    const first = await act(request(await nextNight(), 'set-limit', HIGH))
    expect((first as { message: string }).message).toContain('since then the agent “refund-agent” in a conversation has set something else.')
    await done(await nextNight(), 'set-limit', HIGH, step)
    expect(await all(await talk(), 'set-limit', LOW, ONE_AGENT)).toBe('refused changed_since, done')
    await asked(request(await nextNight(), 'set-limit', HIGH, step))
  })

  test('with more than a week between them nobody is asked, and the agent still hears it', async () => {
    await done(await night(), 'set-limit', HIGH)
    await done(await nextNight(), 'set-limit', LOW, OTHER)
    for (let turn = 0; turn < 3; turn++) {
      w.people.clock.forward(8 * DAY)
      expect(await all(await night(), 'set-limit', HIGH, ONE_AGENT)).toBe('refused changed_since, done')
      expect(await all(await nextNight(), 'set-limit', LOW, OTHER)).toBe('refused changed_since, done')
    }
  })

  test('the same one with another value each time is nobody else, and a new value of each is no quarrel', async () => {
    for (const limit of ['1.00', '2.00', '1.00', '2.00', '1.00']) await done(await nextNight(), 'set-limit', { limit })
    for (const limit of ['11.00', '12.00', '13.00', '14.00', '15.00']) await done(await nextNight(), 'set-limit', { limit }, limit < '13' ? ONE_AGENT : OTHER)
  })

  test('another field of the same record is not theirs, and a part of a change is', async () => {
    use(undefined, (actions) => void Object.assign(actions, { 'set-both': { ...structuredClone(actions['set-limit']!), id: 'set-both', input: { type: 'object', properties: { customer: text, limit: euros, note: text }, required: ['customer'] }, check: { ...ONE, expect: 'decimal(${output.limit}) == decimal(${input.limit}) and ${output.note} == ${input.note}' } } }))
    w.package!.agents['second-agent']!.tools.push('action:set-both' as never)
    await done(await night(), 'set-limit', HIGH)
    await done(await nextNight(), 'set-note', { note: 'Pays late.' }, OTHER)
    await done(await nextNight(), 'set-limit', HIGH)
    await done(await nextNight(), 'set-both', { limit: '5000.00', note: 'Pays late.' }, OTHER)
    expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused changed_since')
  })

  test('another package that calls its read otherwise means the same customer', async () => {
    await done(await night(), 'set-limit', HIGH)
    const first = w.package!
    use(undefined, (actions) => void Object.assign(actions['set-limit']!.check as object, { read: 'customer-card' }))
    const pkg = w.package!
    pkg.manifest = { ...pkg.manifest, name: 'collections' }
    pkg.reads['customer-card'] = { ...structuredClone(pkg.reads['get-customer']!), id: 'customer-card' }
    for (const id of ['refund-agent', 'second-agent']) {
      await w.people.t.store.inArea('finance', (tx) => putIdentity(tx, { kind: 'agent', package: 'collections', id, sponsor: 'ada', until: '2028-11-30', connections: { ledgerly: 'ledgerly' }, by: 'test', at: w.people.clock.now() }))
    }
    const scope = await nextNight()
    await w.people.sql`update runs set package = 'collections' where id = ${scope.runId}`
    await done(scope, 'set-limit', LOW)
    w.package = first
    w.active = () => first
    w.restart()
    // the same name of an agent in another package is another agent
    expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused changed_since')
  })

  test('what was made up for since is no turn of the other one', async () => {
    await done(await night(), 'set-limit', HIGH)
    const receipt = await done(await nextNight(), 'set-limit', LOW, OTHER)
    const back = await done(await night(), 'set-note', { note: 'Set back.' }, OTHER)
    await w.people.sql`update action_attempts set makes_up_for = ${receipt} where id = ${back}`
    card.limit = '10000.00'
    await done(await nextNight(), 'set-limit', HIGH)
  })

  describe('a mere state', () => {
    const more = (actions: Record<string, Action>): void => void Object.assign(actions, { hold: { ...structuredClone(actions.release!), id: 'hold', call: { method: 'POST', path: '/customers/hold' }, check: { ...ONE, expect: "${output.state} == 'held'" } } })
    beforeEach(async () => {
      await clean()
      use(undefined, more)
      w.package!.agents['second-agent']!.tools.push('action:hold' as never)
    })

    test('the agent hears it, nobody is asked, and from the third time on somebody hears which two it are', async () => {
      await done(await night(), 'release', {})
      const said: string[] = []
      for (let turn = 1; turn <= 3; turn++) {
        said.push(await all(await nextNight(), 'hold', {}, OTHER))
        said.push(await all(await nextNight(), 'release', {}, ONE_AGENT))
        expect((await troubles()).length).toBe(turn < 3 ? 0 : 1)
      }
      expect(said).toEqual(['done', ...Array<string>(5).fill('refused changed_since, done')])
    })

    test('"ask": a person is asked the first time', async () => {
      use({ then: 'ask' }, more)
      w.package!.agents['second-agent']!.tools.push('action:hold' as never)
      await done(await night(), 'release', {}, step)
      await done(await nextNight(), 'hold', {}, OTHER)
      expect(codeOf(await act(request(await nextNight(), 'release', {}, step)))).toBe('waiting')
    })
  })

  test('one of a few words, such as the status of a ticket, changes all the time: nobody is asked', async () => {
    await clean()
    use(undefined, (actions) => void Object.assign(actions, { 'set-state': { ...structuredClone(actions['set-note']!), id: 'set-state', input: { type: 'object', properties: { customer: text, state: { type: 'string', enum: ['open', 'held', 'waits'] } }, required: ['customer'] }, check: { ...ONE, expect: '${output.state} == ${input.state}' } } }))
    for (const agent of ['refund-agent', 'second-agent']) w.package!.agents[agent]!.tools.push('action:set-state' as never)
    await done(await night(), 'set-state', { state: 'open' })
    for (let turn = 1; turn <= 4; turn++) {
      w.people.clock.forward(DAY / 2)
      await all(await night(), 'set-state', { state: 'waits' }, OTHER)
      expect(await all(await night(), 'set-state', { state: 'open' }, ONE_AGENT)).toBe('refused changed_since, done')
    }
    expect(await troubles()).toEqual([])
    await all(await night(), 'set-state', { state: 'waits' }, OTHER)
    await all(await night(), 'set-state', { state: 'open' }, ONE_AGENT)
    expect(await troubles()).toHaveLength(1)
  })

  test('"do_it" is told nothing, and the other one still hears of it', async () => {
    use(undefined, (actions) => void Object.assign(actions, { 'force-limit': { ...structuredClone(actions['set-limit']!), id: 'force-limit', check: { ...actions['set-limit']!.check, changed_since: { then: 'do_it' } } } }))
    w.package!.agents['second-agent']!.tools.push('action:force-limit' as never)
    await done(await night(), 'force-limit', LOW, OTHER)
    await done(await nextNight(), 'set-limit', HIGH)
    for (let turn = 1; turn <= 2; turn++) await done(await nextNight(), 'force-limit', LOW, OTHER)
    expect(codeOf(await act(request(await nextNight(), 'set-limit', HIGH)))).toBe('refused changed_since')
  })

  test('the process stops after the yes: the yes still holds, and it is done once', async () => {
    const { again, approvalId } = await untilAsked()
    await answer(approvalId, 'yes')
    w.restart()
    w.finance.writes.length = 0
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    w.restart()
    expect(codeOf(await act({ ...again, approvalId }))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })
})

test('the database holds no customer and no value, and two customers with the same limit look different', async () => {
  await done(await w.newRun(), 'set-limit', LIMIT)
  cards.set('other-2', { limit: '1.00', state: 'held' })
  await done(await w.newRun(), 'set-limit', { ...LIMIT, customer: 'other-2' })
  const rows = [...(await w.people.sql<Array<{ record: string; value: string }>>`select record, value from left_there order by at desc limit 2`)]
  expect(JSON.stringify(rows)).not.toMatch(/K-|other|10000|limit/)
  expect(new Set(rows.flatMap(({ record, value }) => [record, value])).size).toBe(4)
})

test('with a new key of the Runtime, what was left with the old one is still known', async () => {
  await done(await w.newRun(), 'set-limit', LIMIT)
  card.limit = '5000.00'
  const keys = { current: 'new', keys: new Map([...w.keys.keys, ['new', new Uint8Array(32).fill(9)]]) }
  const ledger = new PostgresLedger({ store: w.people.t.store, now: () => w.people.clock.now(), keys })
  const old = w.parts.ledger
  w.parts.ledger = ledger
  w.restart()
  expect(codeOf(await act(request(await night(), 'set-limit', LIMIT, step)))).toBe('waiting')
  w.parts.ledger = old
  w.restart()
})
