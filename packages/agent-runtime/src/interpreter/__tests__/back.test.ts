/**
 * A run goes back to the step that read, when somebody has changed the data before the action (KDL-4): what is done once more, what is not,
 * when a person has to decide, and that a stop of the program at any point changes nothing about it.
 */
import { describe, expect, test } from 'bun:test'
import { approvalSignal, type JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, planReply, ScriptedModel, SystemSays } from '../../testing/index.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'
import { type Random, randomFrom } from '../../testing/random.ts'

const RUN = 'run-flow'
type React = (workflows: MemoryWorkflows) => Promise<boolean>

/** Invoices that somebody else changes: `changes[n]` right before the action looks for the n-th time. */
class Shop {
  readonly invoices: Record<string, JsonObject> = {}
  readonly booked: JsonObject[] = []
  /** Nothing can be booked on these. */
  readonly closed = new Set<string>()
  /** Nobody hears what became of these. */
  readonly lost = new Set<string>()
  /** The answer about these comes later. */
  readonly slow = new Map<string, Promise<void>>()
  /** What a booking changes itself. */
  readonly effects = new Map<string, (invoices: Shop['invoices']) => void>()
  private looks = 0
  readonly gateway: MemoryGateway
  constructor(private readonly changes: Array<((invoices: Shop['invoices']) => void) | null>, { approval = false } = {}) {
    for (const id of ['A', 'B', 'C']) this.invoices[id] = { invoiceId: id, amount: '40.00', status: 'paid' }
    this.gateway = new MemoryGateway({
      looksAgain: true,
      reads: {
        'get-invoice': {
          run: ({ invoiceId }) => {
            const invoice = this.invoices[String(invoiceId)]
            if (!invoice) throw new SystemSays('refused', 'not_found')
            return { ...invoice }
          },
        },
      },
      actions: {
        'book-refund': {
          key: ['invoiceId'],
          needsApproval: () => approval,
          refuses: ({ approvalId }) => {
            if (!approval || approvalId !== undefined) this.changes[this.looks++]?.(this.invoices)
            return null
          },
          run: async input => {
            await this.slow.get(String(input.invoiceId))
            if (this.lost.has(String(input.invoiceId))) throw new SystemSays('not_known', 'no_answer')
            if (this.closed.has(String(input.invoiceId))) throw new SystemSays('refused', 'closed')
            this.booked.push(input)
            this.effects.get(String(input.invoiceId))?.(this.invoices)
            return { refundId: `G-${String(input.invoiceId)}` }
          },
        },
      },
    })
  }
}

const read = (id: string, invoice = id) => `{ id: ${id}, title: ${id}, kind: read, read: get-invoice, with: { invoiceId: ${invoice} } }`
const book = (id: string, amount: string, invoice = 'A', more = '') => `{ id: ${id}, title: ${id}, kind: action, action: book-refund, with: { invoiceId: ${invoice}, amount: "${amount}" }${more} }`
const ask = (id: string, question: string) => `{ id: ${id}, title: ${id}, kind: ask, to: role:finance-lead, question: "${question}", form: [{ id: note, label: Note, kind: text, required: true }], deadline: 2h }`
/** Answers each question with its number. */
const answers: React = async ({ questions }) => {
  const [question] = questions.open
  if (question) await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { note: `answer ${questions.asked.length}` } })
  return question !== undefined
}

const amount = (id: string, value: string) => (invoices: Shop['invoices']) => {
  invoices[id] = { ...invoices[id]!, amount: value }
}
const make = (shop: Shop, steps: string[], more?: string, options: MemoryWorkflowsOptions = {}) => new MemoryWorkflows(flow(steps.map(step => `- ${step}`).join('\n'), more), { gateway: shop.gateway, ...options })
/** How each step ended, in the order of the record. */
const ends = ({ record }: MemoryWorkflows) => record.of(RUN, 'step.finished').map(({ step, result, problem }) => `${step} ${result}${problem ? ` ${problem.code}` : ''}`)
const FROM = (id: string) => `\${steps.${id}.output.amount}`

describe('what is done once more', () => {
  test('the step that read, what took something from it and the action; not what stands beside it, and nobody is asked the same thing twice', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const workflows = make(shop, [
      read('other', 'B'), ask('before', 'Is the customer known?'), read('invoice', 'A'), ask('beside', 'Is it raining?'), ask('about', `Is ${FROM('invoice')} right?`),
      book('refund', FROM('invoice'), 'A', `, when: "\${steps.about.output.note} != 'no'"`), read('after', 'C'),
    ])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done', problem: null })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
    expect(ends(workflows)).toEqual([
      'other done', 'before done', 'invoice done', 'beside done', 'about done', 'refund canceled data_changed',
      'invoice/back-1 done', 'about/back-1 done', 'refund/back-1 done', 'after done',
    ])
    expect(workflows.questions.asked.map(({ request }) => request.text)).toEqual(['Is the customer known?', 'Is it raining?', 'Is 40.00 right?', 'Is 35.00 right?'])
    // the record says why, and where the run went
    expect(workflows.record.of(RUN, 'step.finished').find(({ step }) => step === 'refund')!.problem).toMatchObject({ code: 'data_changed', details: { readAgain: ['invoice']} })
  })

  test('the ids of the observations that the action rests on are the new ones', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const workflows = make(shop, [read('invoice', 'A'), read('other', 'B'), book('refund', FROM('invoice'), 'A', `, when: "\${steps.other.output.status} == 'paid'"`)])
    await workflows.run('flow')
    const acts = shop.gateway.requests.filter(({ tool }) => tool.kind === 'action')
    expect(acts.map(({ requestKey, observationIds }) => [requestKey, observationIds.toSorted()])).toEqual([['refund', ['observation-1', 'observation-2']], ['refund/back-1', ['observation-2', 'observation-3']]])
  })

  test('a condition is decided again: the other branch is taken, and what the first one did does not count any more', async () => {
    const shop = new Shop([invoices => (invoices.A!.status = 'open')])
    const choose = `{ id: way, title: Way, kind: choose, branches: [{ id: paid, title: Paid, when: "\${steps.invoice.output.status} == 'paid'", steps: [${ask('kept', 'Which account?')}, ${book('refund', FROM('invoice'))}] }], otherwise: { steps: [${ask('open', 'It is open. And now?')}] } }`
    const workflows = make(shop, [read('invoice', 'A'), choose, `{ id: over, title: Over, kind: end, result: over, when: "is_missing(\${steps.kept.output.note})", message: "\${steps.open.output.note}" }`])
    const run = await workflows.run('flow', {}, answers)
    expect(run).toMatchObject({ result: 'done', engine: { output: { end: { step: 'over', message: 'answer 2' } } } })
    expect(shop.booked).toEqual([])
    expect(ends(workflows)).toEqual(['invoice done', 'kept done', 'refund canceled data_changed', 'way canceled data_changed', 'invoice/back-1 done', 'open done', 'way/back-1 done', 'over done'])
  })

  test('the same branch is taken: what was done in it before the action stays', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const choose = `{ id: way, title: Way, kind: choose, branches: [{ id: paid, title: Paid, when: "\${steps.invoice.output.status} == 'paid'", steps: [${ask('kept', 'Which account?')}, ${book('refund', FROM('invoice'))}] }] }`
    const workflows = make(shop, [read('invoice', 'A'), choose, `{ id: over, title: Over, kind: end, result: over, message: "\${steps.kept.output.note}" }`])
    expect((await workflows.run('flow', {}, answers)).engine.output).toMatchObject({ end: { message: 'answer 1' } })
    expect(ends(workflows)).toEqual(['invoice done', 'kept done', 'refund canceled data_changed', 'way canceled data_changed', 'invoice/back-1 done', 'refund/back-1 done', 'way/back-1 done', 'over done'])
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
    // the observation of before is gone from what the action rests on: it was read in the condition alone
    expect(shop.gateway.requests.at(-1)!.observationIds).toEqual(['observation-2'])
  })

  test('a step behind a branch that is not taken any more is decided again, and one behind a branch that is taken again keeps what it was', async () => {
    const choose = `{ id: way, title: Way, kind: choose, branches: [{ id: paid, title: Paid, when: "\${steps.invoice.output.status} == 'paid'", steps: [${ask('kept', 'Which account?')}] }], otherwise: { steps: [] } }`
    const steps = [read('invoice', 'A'), choose, ask('nobody', 'Nobody knows the account. And now?').replace('kind: ask,', 'kind: ask, when: "is_missing(${steps.kept.output.note})",'), book('refund', FROM('invoice'))]
    const other = make(new Shop([invoices => (invoices.A!.status = 'open')]), steps)
    await other.run('flow', {}, answers)
    expect(ends(other)).toEqual(['invoice done', 'kept done', 'way done', 'nobody skipped', 'refund canceled data_changed', 'invoice/back-1 done', 'way/back-1 done', 'nobody/back-1 done', 'refund/back-1 done'])
    const same = make(new Shop([amount('A', '35.00')]), steps)
    await same.run('flow', {}, answers)
    expect(ends(same)).toEqual(['invoice done', 'kept done', 'way done', 'nobody skipped', 'refund canceled data_changed', 'invoice/back-1 done', 'way/back-1 done', 'refund/back-1 done'])
    // the third time is like the first one, and what was found out the second time does not count any more
    const third = make(new Shop([invoices => (invoices.A!.status = 'open'), invoices => (invoices.A!.status = 'paid')]), steps)
    await third.run('flow', {}, answers)
    expect(ends(third).slice(9)).toEqual(['refund/back-1 canceled data_changed', 'invoice/back-2 done', 'kept/back-1 done', 'way/back-2 done', 'nobody/back-2 skipped', 'refund/back-2 done'].slice(1))
  })

  test('what is counted for the next run is counted once, and the run does not go back by itself over what it has kept of the old data', async () => {
    const kept = 'kept: { rounds: { schema: { type: integer }, begin: 0, keep: 30d }, last: { schema: { type: string }, keep: 30d } }'
    const valueOf = (workflows: MemoryWorkflows, name: string) => [...workflows.kept.values].find(([key]) => key.endsWith(`/${name}`))?.[1]
    const count = '{ id: count, title: Count, kind: remember, after: [invoice], name: rounds, add: 1 }'
    const look = '{ id: look, title: Look, kind: remember, after: [count], name: rounds, look: true }'
    const same = make(new Shop([amount('A', '35.00')]), [read('invoice', 'A'), count, look, book('refund', FROM('invoice'), 'A', ', after: [look]')], kept)
    expect((await same.run('flow')).result).toBe('done')
    expect(valueOf(same, 'rounds')).toBe(1)
    expect(ends(same)).toEqual(['invoice done', 'count done', 'look done', 'refund canceled data_changed', 'invoice/back-1 done', 'refund/back-1 done'])
    // the amount of before stands there already, and the next run would go on from it
    const last = `{ id: last, title: Last, kind: remember, name: last, set: "${FROM('invoice')}" }`
    const other = make(new Shop([amount('A', '35.00')]), [read('invoice', 'A'), last, book('refund', FROM('invoice'), 'A', ', after: [last]')], kept)
    expect(await other.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('Since then the run has changed something with it (last)') } })
    expect(valueOf(other, 'last')).toBe('40.00')
  })

  test('what a kept result rests on is what was read last, also the answer of a person that was asked because of it', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const decide = `{ id: decide, title: Decide, kind: rule, rule: refund-allowed, with: { amount: "${FROM('reader')}", status: "\${steps.invoice.output.status}" } }`
    const reader = `{ id: reader, title: Reader, kind: agent, agent: letter-reader, with: { invoiceId: B, letter: "${FROM('invoice')}" } }`
    const answer = '{"amount":"40.00","reason":"late"}'
    const models = new ScriptedModel([{ calls: [{ name: 'get-invoice', input: { invoiceId: 'B' } }] }, answer, { calls: [{ name: 'get-invoice', input: { invoiceId: 'B' } }] }, answer])
    const workflows = make(shop, [
      read('invoice', 'A'), reader, decide, ask('about', 'Is the customer known?').replace('kind: ask,', 'kind: ask, when: "${steps.decide.output.allowed}",'),
      book('refund', '1.00', 'A', ', when: "${steps.decide.output.allowed}"'), book('last', '1.00', 'B', `, when: "\${steps.about.output.note} != 'no'"`),
    ], undefined, { models })
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['invoice done', 'reader done', 'decide done', 'about done', 'refund canceled data_changed', 'invoice/back-1 done', 'reader/back-1 done', 'refund/back-1 done', 'last done'])
    const acts = shop.gateway.requests.filter(({ tool }) => tool.kind === 'action')
    expect(acts.map(({ requestKey, observationIds }) => [requestKey, observationIds.toSorted()])).toEqual([['refund', ['observation-1', 'observation-2']], ['refund/back-1', ['observation-3', 'observation-4']], ['last', ['observation-3', 'observation-4']]])
  })

  test('an answer to the data of the first time does not hold for that of the third, when its turn did not come the second time', async () => {
    const shop = new Shop([invoices => Object.assign(invoices.A!, { amount: '35.00', status: 'paid' }), invoices => (invoices.A!.status = 'open')])
    shop.invoices.A!.status = 'open'
    const workflows = make(shop, [read('invoice', 'A'), book('early', '1.00', 'C', `, when: "\${steps.invoice.output.status} == 'paid'"`), ask('about', `Is ${FROM('invoice')} right?`), book('refund', FROM('invoice'))])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual([
      'invoice done', 'early skipped', 'about done', 'refund canceled data_changed', 'invoice/back-1 done', 'early/back-1 canceled data_changed',
      'invoice/back-2 done', 'early/back-2 skipped', 'about/back-1 done', 'refund/back-1 done',
    ])
    expect(workflows.questions.asked.map(({ request }) => request.text)).toEqual(['Is 40.00 right?', 'Is 35.00 right?'])
  })

  test('two actions side by side, each with its own data, meet a change at the same time: both go back once', async () => {
    const shop = new Shop([amount('A', '35.00'), amount('B', '30.00')])
    const both = `{ id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${read('one', 'A')}, ${book('first', FROM('one'))}] }, { id: b, title: B, steps: [${read('two', 'B')}, ${book('second', FROM('two'), 'B')}] }, { id: c, title: C, steps: [${read('three', 'C')}] }] }`
    const workflows = make(shop, [both])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(shop.booked.toSorted((a, b) => (a.invoiceId! < b.invoiceId! ? -1 : 1))).toEqual([{ invoiceId: 'A', amount: '35.00' }, { invoiceId: 'B', amount: '30.00' }])
    expect(ends(workflows).toSorted()).toEqual(['both canceled data_changed', 'both/back-1 done', 'first canceled data_changed', 'first/back-1 done', 'one done', 'one/back-1 done', 'second canceled data_changed', 'second/back-1 done', 'three done', 'two done', 'two/back-1 done'])
  })

  test('what takes the same as before keeps its result, although it takes it from the step that read: a question and a wait for an event', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const event = "{ id: paid, title: Paid, kind: wait, event: paid, key: '${steps.invoice.output.invoiceId}', deadline: 2h }"
    const workflows = make(shop, [
      read('invoice', 'A'), ask('about', 'Is the customer known?').replace('kind: ask,', `kind: ask, when: "\${steps.invoice.output.status} == 'paid'",`), event, read('same', '"${steps.invoice.output.invoiceId}"'),
      ask('other', `And ${FROM('same')}?`), book('refund', FROM('invoice'), 'A', `, when: "\${steps.other.output.note} != 'no'"`),
    ])
    const says: React = async world => {
      if (await answers(world)) return true
      const [wait] = world.waits.splice(0)
      if (wait) await world.engine.signal({ runId: RUN, name: `event:${wait.step}`, signalId: wait.step, value: {} })
      return wait !== undefined
    }
    expect(await workflows.run('flow', {}, says)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual([
      'invoice done', 'about done', 'paid done', 'same done', 'other done', 'refund canceled data_changed',
      'invoice/back-1 done', 'same/back-1 done', 'other/back-1 done', 'refund/back-1 done',
    ])
    expect(workflows.questions.asked.map(({ request }) => request.text)).toEqual(['Is the customer known?', 'And 40.00?', 'And 35.00?'])
  })

  test('an agent that read is asked again, with what is there now', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const models = new ScriptedModel([
      { calls: [{ name: 'get-invoice', input: { invoiceId: 'A' } }] },
      ({ messages }) => `{"amount":"${/\d+\.\d\d/.exec(JSON.stringify(messages.findLast(({ role }) => role === 'tool')))![0]}","reason":"late"}`,
    ])
    const agent = '{ id: reader, title: Reader, kind: agent, agent: letter-reader, with: { invoiceId: A, letter: Please. } }'
    const workflows = make(shop, [agent, book('refund', FROM('reader'))], undefined, { models })
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
    expect(ends(workflows)).toEqual(['reader done', 'refund canceled data_changed', 'reader/back-1 done', 'refund/back-1 done'])
  })

  test('the approval of before is not used: a person decides about the new data', async () => {
    const shop = new Shop([amount('A', '35.00')], { approval: true })
    const workflows = make(shop, [read('invoice', 'A'), book('refund', FROM('invoice'))])
    const says: React = async ({ engine }) => {
      const open = shop.gateway.approvals.find(({ state }) => state === 'open')
      if (!open) return false
      shop.gateway.decide(open.approvalId, 'given')
      await engine.signal({ runId: RUN, name: approvalSignal(open.approvalId), signalId: open.approvalId, value: 'given' })
      return true
    }
    expect(await workflows.run('flow', {}, says)).toMatchObject({ result: 'done' })
    expect(shop.gateway.approvals.map(({ request: { requestKey, input }, state }) => [requestKey, input.amount, state])).toEqual([['refund', '40.00', 'given'], ['refund/back-1', '35.00', 'used']])
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
  })
})

test('an end that was reached beside the action does not count: the run goes back first', async () => {
  const shop = new Shop([amount('A', '35.00')])
  const over = `{ id: over, title: Over, kind: end, result: over, message: "${FROM('invoice')}" }`
  const both = `{ id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${over}] }, { id: b, title: B, steps: [${book('refund', FROM('invoice'))}] }] }`
  const workflows = make(shop, [read('invoice', 'A'), both])
  expect(await workflows.run('flow')).toMatchObject({ result: 'done', engine: { output: { end: { step: 'over/back-1', message: '35.00' } } } })
  expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
})

describe('when a person decides', () => {
  const always = (count: number) => Array.from({ length: count }, (_, at) => amount('A', `${at + 1}.00`))

  test('it goes back twice. When the data has changed once more, the step fails, and its "on_failure" asks a person', async () => {
    const shop = new Shop(always(9))
    const workflows = make(shop, [read('invoice', 'A'), book('refund', FROM('invoice'), 'A', `, on_failure: { steps: [${ask('tell', 'It changes all the time. And now?')}], then: stop }`)])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'failed', problem: { code: 'data_changed', details: { step: 'refund/back-2' } } })
    expect(ends(workflows)).toEqual(['invoice done', 'refund canceled data_changed', 'invoice/back-1 done', 'refund/back-1 canceled data_changed', 'invoice/back-2 done', 'refund/back-2 failed data_changed', 'tell done'])
    expect(shop.booked).toEqual([])
  })

  test('a step that failed, and that the run went on without, is not tried again', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const workflows = make(shop, [read('gone', '"Z"').replace(/ }$/, ', on_failure: continue }'), read('invoice', 'A'), book('refund', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['gone failed not_found', 'invoice done', 'refund canceled data_changed', 'invoice/back-1 done', 'refund/back-1 done'])
  })

  test('the record was deleted: the step that reads it fails, and its own way goes on', async () => {
    const shop = new Shop([invoices => delete invoices.A])
    const workflows = make(shop, [read('invoice', 'A').replace(' }', ' }, on_failure: { steps: [{ id: gone, title: Gone, kind: end, result: gone }], then: stop }'), book('refund', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done', engine: { output: { end: { step: 'gone' } } } })
    expect(ends(workflows)).toEqual(['invoice done', 'refund canceled data_changed', 'invoice/back-1 failed not_found', 'gone done'])
  })
})

describe('what decided that the run came to the action at all', () => {
  const stop = (when: string) => `{ id: stop, title: Stop, kind: end, result: over, when: "${when}" }`
  const isOpen = (id: string) => `\${steps.${id}.output.status} == 'open'`
  const opens = (invoices: Shop['invoices']) => {
    invoices.A = { ...invoices.A!, status: 'open' }
  }
  const lastAct = (shop: Shop) => shop.gateway.requests.findLast(({ tool }) => tool.kind === 'action')!

  test('an "end" that was not reached: the run goes back to what it looked at, and ends there now', async () => {
    const shop = new Shop([opens])
    const workflows = make(shop, [read('invoice', 'A'), stop(isOpen('invoice')), read('other', 'B'), book('refund', FROM('other'), 'B')])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done', engine: { output: { end: { step: 'stop/back-1' } } } })
    expect(shop.booked).toEqual([])
    expect(ends(workflows)).toEqual(['invoice done', 'stop skipped', 'other done', 'refund canceled data_changed', 'invoice/back-1 done', 'stop/back-1 done'])
  })

  test('the same, and what the "end" asks for is as it was: only the read is done again', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const workflows = make(shop, [read('invoice', 'A'), stop(isOpen('invoice')), ask('why', 'Why?'), read('other', 'B'), book('refund', FROM('other'), 'B')])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['invoice done', 'stop skipped', 'why done', 'other done', 'refund canceled data_changed', 'invoice/back-1 done', 'refund/back-1 done'])
    // the results that were kept rest on what was read now
    expect(lastAct(shop).observationIds.toSorted()).toEqual(['observation-2', 'observation-3'])
  })

  test('a person who said yes to an amount that has changed since is asked again', async () => {
    const shop = new Shop([amount('A', '9000.00')])
    const workflows = make(shop, [read('invoice', 'A'), ask('about', `Is ${FROM('invoice')} right?`), book('refund', '1.00', 'A', `, when: "\${steps.about.output.note} == 'answer 1'"`)])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(workflows.questions.asked.map(({ request }) => request.text)).toEqual(['Is 40.00 right?', 'Is 9000.00 right?'])
    expect(shop.booked).toEqual([])
    expect(ends(workflows)).toEqual(['invoice done', 'about done', 'refund canceled data_changed', 'invoice/back-1 done', 'about/back-1 done', 'refund/back-1 skipped'])
  })

  test('a read that was asked with what another one gave', async () => {
    const shop = new Shop([invoices => (invoices.A!.invoiceId = 'C')])
    Object.assign(shop.invoices, { A: { ...shop.invoices.A!, invoiceId: 'B' }, C: { ...shop.invoices.C!, amount: '7.00' } })
    const workflows = make(shop, [read('first', 'A'), read('second', '"${steps.first.output.invoiceId}"'), book('refund', FROM('second'), 'A')])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '7.00' }])
    expect(ends(workflows)).toEqual(['first done', 'second done', 'refund canceled data_changed', 'first/back-1 done', 'second/back-1 done', 'refund/back-1 done'])
  })

  test('two steps read the same, and it changed between them: the first one is done again, although the second one has seen it', async () => {
    const shop = new Shop([])
    const workflows = make(shop, [read('first', 'A'), stop(isOpen('first')), ask('wait', 'Is it raining?'), read('second', 'A'), book('refund', FROM('second'))])
    const run = await workflows.run('flow', {}, async all => {
      if (all.questions.open.length > 0) opens(shop.invoices)
      return answers(all)
    })
    expect(run).toMatchObject({ result: 'done', engine: { output: { end: { step: 'stop/back-1' } } } })
    expect(shop.booked).toEqual([])
    const act = lastAct(shop)
    expect([act.observationIds.toSorted(), act.seenBy]).toEqual([['observation-1', 'observation-2'], { 'observation-1': 'first', 'observation-2': 'second' }])
  })

  test('it was the run itself that changed it between them: then the later one counts, and nobody is asked', async () => {
    const shop = new Shop([])
    shop.effects.set('A', amount('A', '12.00'))
    const workflows = make(shop, [read('first', 'A'), stop(isOpen('first')), book('one', FROM('first')), read('second', 'A'), book('two', FROM('second'), 'B')])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '40.00' }, { invoiceId: 'B', amount: '12.00' }])
    // without the second read, what the first one gave does not hold any more. The run does not go back over its own action by itself
    const again = new Shop([])
    again.effects.set('A', amount('A', '12.00'))
    const without = make(again, [read('first', 'A'), stop(isOpen('first')), book('one', FROM('first')), book('two', '1.00', 'B')])
    expect(await without.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('(one)'), details: { step: 'two' } } })
  })

  test('an action between the guard and the one that meets the change: a person decides', async () => {
    const shop = new Shop([null, opens])
    const workflows = make(shop, [read('invoice', 'A'), stop(isOpen('invoice')), book('first', '1.00', 'B'), book('second', '1.00', 'C')])
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('(first)'), details: { step: 'second' } } })
    expect(shop.booked).toEqual([{ invoiceId: 'B', amount: '1.00' }])
  })

  test('a run of its own that could have failed, and did not', async () => {
    const shop = new Shop([opens])
    const inner = workflowFile('inner', [read('look', 'A'), stop(isOpen('look')).replace('result: over', 'result: over, state: failed')].map(step => `- ${step}`).join('\n'))
    const workflows = new MemoryWorkflows(packageWith(workflowFile('flow', ['{ id: check, title: Check, kind: workflow, workflow: inner }', book('refund', '1.00')].map(step => `- ${step}`).join('\n')), inner), { gateway: shop.gateway })
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'run_failed', details: { step: 'check/back-1' } } })
    expect(shop.booked).toEqual([])
    expect(ends(workflows)).toEqual(['check done', 'refund canceled data_changed', 'check/back-1 failed run_failed'])
  })

  test('steps after a failure rest on what the step failed with; not when it failed because of a change, or no action could ever be done there', async () => {
    const tell = `, on_failure: { steps: [${book('tell', '1.00', 'C')}], then: continue }`
    // the invoice is closed, so the first action fails with an amount that then changes
    const shop = new Shop([null, amount('A', '35.00')])
    shop.closed.add('B')
    const workflows = make(shop, [read('invoice', 'A'), book('refund', FROM('invoice'), 'B', tell)])
    await workflows.run('flow')
    expect(lastAct(shop)).toMatchObject({ requestKey: 'tell', observationIds: ['observation-1'] })
    expect(shop.booked).toEqual([])
    // the data has changed three times, and "tell" is there for just that
    const often = new Shop([amount('A', '1.00'), amount('A', '2.00'), amount('A', '3.00')])
    const third = make(often, [read('invoice', 'A'), book('refund', FROM('invoice'), 'B', tell)])
    expect(await third.run('flow')).toMatchObject({ result: 'done' })
    expect(often.booked).toEqual([{ invoiceId: 'C', amount: '1.00' }])
  })
})

describe('what the run has changed already', () => {
  test('it does not go back over that by itself: the step fails and says why, and its "on_failure" asks a person', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    const workflows = make(shop, [read('invoice', 'A'), book('first', FROM('invoice'), 'B'), book('second', FROM('invoice'), 'A', `, on_failure: { steps: [${ask('tell', 'And now?')}], then: continue }`)])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'B', amount: '40.00' }])
    expect(ends(workflows)).toEqual(['invoice done', 'first done', 'second failed data_changed', 'tell done'])
    expect(workflows.record.of(RUN, 'step.finished').find(({ step }) => step === 'second')!.problem!.message).toBe(
      'What the decision rests on has changed since it was read. Since then the run has changed something with it (first), so it does not read again by itself.',
    )
  })

  test('an action that was done because of it counts too, although it took nothing from it', async () => {
    const shop = new Shop([null, invoices => (invoices.A!.status = 'open')])
    const choose = `{ id: way, title: Way, kind: choose, branches: [{ id: paid, title: Paid, when: "\${steps.invoice.output.status} == 'paid'", steps: [${book('first', '1.00', 'B')}, ${book('second', FROM('invoice'))}] }] }`
    expect(await make(shop, [read('invoice', 'A'), choose]).run('flow')).toMatchObject({ result: 'failed', problem: { message: expect.stringContaining('(first)') } })
    // beside another step that is done again, it does not
    const other = new Shop([null, amount('A', '35.00')])
    const both = `{ id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${ask('why', 'Why?')}, ${book('first', '1.00', 'B', `, when: "\${steps.why.output.note} != 'no'"`)}, ${book('second', FROM('invoice'))}] }] }`
    const workflows = make(other, [read('invoice', 'A'), both])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['invoice done', 'why done', 'first done', 'second canceled data_changed', 'both canceled data_changed', 'invoice/back-1 done', 'second/back-1 done', 'both/back-1 done'])
  })

  test('an action with other data does not count', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    const workflows = make(shop, [read('other', 'B'), book('first', FROM('other'), 'B'), read('invoice', 'A'), book('second', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'B', amount: '40.00' }, { invoiceId: 'A', amount: '35.00' }])
    expect(ends(workflows)).toEqual(['other done', 'first done', 'invoice done', 'second canceled data_changed', 'invoice/back-1 done', 'second/back-1 done'])
  })

  test('one that comes to its end beside the action, after that has looked, counts too', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    const { promise, resolve } = Promise.withResolvers<void>()
    shop.slow.set('B', promise)
    const both = `{ id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${book('first', FROM('invoice'), 'B')}] }, { id: b, title: B, steps: [${read('pause', 'C')}, ${book('second', FROM('invoice'))}] }] }`
    const workflows = make(shop, [read('invoice', 'A'), both])
    const run = workflows.run('flow')
    while (!ends(workflows).includes('second canceled data_changed')) await Bun.sleep(1)
    resolve()
    expect(await run).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('(first)'), details: { step: 'second' } } })
    expect(shop.booked).toEqual([{ invoiceId: 'B', amount: '40.00' }])
  })

  test('what an action would need after a failure does not make it one that used the data', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    const first = book('first', '1.00', 'B', `, on_failure: { steps: [${ask('lost', `Is ${FROM('invoice')} lost?`)}], then: stop }`)
    const workflows = make(shop, [read('invoice', 'A'), first, book('second', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['invoice done', 'first done', 'second canceled data_changed', 'invoice/back-1 done', 'second/back-1 done'])
  })

  test('one that nobody knows about counts as done', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    shop.lost.add('B')
    const workflows = make(shop, [read('invoice', 'A'), book('first', FROM('invoice'), 'B', ', on_failure: continue'), book('second', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('(first)') } })
    expect(ends(workflows)).toEqual(['invoice done', 'first failed action_unknown', 'second failed data_changed'])
  })

  test('one of an agent counts, and an agent that only read is asked again', async () => {
    for (const acts of [true, false]) {
      const shop = new Shop([...(acts ? [null] : []), amount('A', '35.00')])
      const use: { name: string; input: JsonObject } = acts ? { name: 'book-refund', input: { invoiceId: 'B', amount: '1.00' } } : { name: 'get-invoice', input: { invoiceId: 'B' } }
      const pkg = structuredClone(flow([read('invoice', 'A'), `{ id: reader, title: Reader, kind: agent, agent: letter-reader, with: { invoiceId: A, letter: "${FROM('invoice')}" } }`, book('second', FROM('invoice'))].map(step => `- ${step}`).join('\n')))
      Object.assign(pkg.agents['letter-reader']!, { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] })
      const answer = '{"amount":"40.00","reason":"late"}'
      const workflows = new MemoryWorkflows(pkg, { gateway: shop.gateway, models: new ScriptedModel([{ calls: [use] }, answer, { calls: [use] }, answer]) })
      expect({ acts, run: await workflows.run('flow') }).toMatchObject({ acts, run: acts ? { result: 'failed', problem: { message: expect.stringContaining('(reader)') } } : { result: 'done' } })
      expect(ends(workflows).includes('reader/back-1 done')).toBe(!acts)
    }
  })

  test('one of a worker counts for the step that plans its own work, and one that only read is planned again', async () => {
    for (const acts of [true, false]) {
      const shop = new Shop([...(acts ? [null] : []), amount('A', '35.00')])
      const use: { name: string; input: JsonObject } = acts ? { name: 'book-refund', input: { invoiceId: 'B', amount: '1.00' } } : { name: 'get-invoice', input: { invoiceId: 'B' } }
      const planning = `{ id: reader, title: Reader, kind: plan, agent: letter-reader, goal: Look at it., with: { invoiceId: A, letter: "${FROM('invoice')}" }, at_once: 2, max: 4, rounds: 1, budget: { money: { amount: "1.00", currency: EUR } } }`
      const pkg = structuredClone(flow([read('invoice', 'A'), planning, book('second', FROM('invoice'))].map(step => `- ${step}`).join('\n')))
      Object.assign(pkg.agents['letter-reader']!, { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] })
      const models = new ScriptedModel(async (request) => (await planReply(request, {
        plan: () => ({ why: 'There is one thing to do.', jobs: [{ id: 'one', title: 'One', what: 'Do it.', tools: [use.name] }] }),
        job: ({ place }) => (place === 0 ? { calls: [use] } : { result: 'It is done.' }), whole: () => ({ amount: '40.00', reason: 'late' }),
      })) ?? { fails: 'filtered' })
      const workflows = new MemoryWorkflows(pkg, { gateway: shop.gateway, models })
      expect({ acts, run: await workflows.run('flow') }).toMatchObject({ acts, run: acts ? { result: 'failed', problem: { message: expect.stringContaining('(reader)') } } : { result: 'done' } })
      expect(ends(workflows).includes('reader/back-1 done')).toBe(!acts)
    }
  })

  test('one inside a loop, after a failure or in a run of its own counts for the step that holds it', async () => {
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${book('first', FROM('invoice'), '"${item}"')}], output: {} }`
    const after = `${read('gone', '"Z"').slice(0, -2)}, on_failure: { steps: [${book('repair', FROM('invoice'), 'B')}], then: continue } }`
    const workflow = `{ id: own, title: Own, kind: workflow, workflow: inner, when: "\${steps.invoice.output.status} == 'paid'" }`
    const inner = workflowFile('inner', `- ${book('pay', '1.00', 'B')}`)
    for (const [step, holder] of [[each, 'all'], [after, 'gone'], [workflow, 'own']] as const) {
      const shop = new Shop([null, amount('A', '35.00')])
      const pkg = packageWith(workflowFile('flow', [read('invoice', 'A'), step, book('second', FROM('invoice'))].map(one => `- ${one}`).join('\n')), inner)
      const workflows = new MemoryWorkflows(pkg, { gateway: shop.gateway })
      const run = await workflows.run('flow', { list: ['B'] })
      expect({ holder, run }).toMatchObject({ holder, run: { result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining(`(${holder})`) } } })
      expect(shop.booked).toHaveLength(1)
    }
  })
})

describe('runs that belong together', () => {
  const own = (id: string, workflow: string, more = '') => `{ id: ${id}, title: ${id}, kind: workflow, workflow: ${workflow}${more} }`
  const lines = (...steps: string[]) => steps.map(step => `- ${step}`).join('\n')
  const GIVES = (id: string) => `output: { amount: "${FROM(id)}" }`
  const start = async (shop: Shop, ...files: Array<[path: string, text: string]>) => {
    const workflows = new MemoryWorkflows(packageWith(...files), { gateway: shop.gateway })
    return { workflows, run: await workflows.run('flow', {}, answers) }
  }
  const actionsOf = (shop: Shop) => shop.gateway.requests.filter(({ tool }) => tool.kind === 'action').map(({ scope, observationIds }) => [scope.runId, observationIds])

  for (const [what, files] of Object.entries({
    'a run of its own': [workflowFile('inner', lines(read('invoice', 'A')), GIVES('invoice'))],
    'a run that a run of its own started': [workflowFile('inner', lines(own('deeper', 'innermost')), GIVES('deeper')), workflowFile('innermost', lines(read('invoice', 'A')), GIVES('invoice'))],
  }))
    test(`the data was read by ${what}: it is looked at again before the action, and that run is done once more`, async () => {
      const shop = new Shop([amount('A', '35.00')])
      const { workflows, run } = await start(shop, workflowFile('flow', lines(read('other', 'B'), own('look', 'inner'), book('refund', FROM('look')))), ...files)
      expect(run).toMatchObject({ result: 'done' })
      expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
      expect(ends(workflows)).toEqual(['other done', 'look done', 'refund canceled data_changed', 'look/back-1 done', 'refund/back-1 done'])
      // the record of the first run says what the values of the other one rest on
      expect(workflows.record.of(RUN, 'step.finished').map(({ observationIds }) => observationIds)).toEqual([['observation-1'], ['observation-2'], [], ['observation-3'], ['observation-3']])
    })

  test('what that run has read and not put into its output does not count', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const { run } = await start(shop, workflowFile('flow', lines(own('look', 'inner'), book('refund', FROM('look'), 'C'))), workflowFile('inner', lines(read('invoice', 'A'), read('other', 'B')), GIVES('other')))
    expect(run).toMatchObject({ result: 'done' })
    expect(actionsOf(shop)).toEqual([[RUN, ['observation-2']]])
  })

  const inner = workflowFile('inner', lines(book('refund', '${input.amount}')))
  for (const [what, files] of Object.entries({
    'the run that it starts': [inner],
    'a run that this one starts': [workflowFile('middle', lines(own('deeper', 'inner', ', with: { amount: "${input.amount}" }'))), inner],
  }))
    test(`the data was read before by the first run, and ${what} acts with it: nothing is done with the old data, and a person decides`, async () => {
      const shop = new Shop([amount('A', '35.00')])
      const pay = own('pay', files.length === 1 ? 'inner' : 'middle', `, with: { amount: "${FROM('invoice')}" }`)
      const { workflows, run } = await start(shop, workflowFile('flow', lines(read('invoice', 'A'), read('other', 'B'), pay)), ...files)
      expect(run).toMatchObject({ result: 'failed', problem: { code: 'run_failed', message: expect.stringContaining('What the decision rests on has changed since it was read.') } })
      expect(shop.booked).toEqual([])
      expect(actionsOf(shop)).toEqual([[`${RUN}>pay${files.length === 1 ? '' : '>deeper'}`, ['observation-1']]])
      expect(ends(workflows)).toEqual(['invoice done', 'other done', 'pay failed run_failed'])
    })

  test('nor does it ask a person the same question again: that would change nothing about what the other run has read', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const sure = [ask('sure', 'Is ${input.amount} right?'), book('refund', '${input.amount}', 'A', `, when: "\${steps.sure.output.note} != 'no'"`)]
    const { run, workflows } = await start(shop, workflowFile('flow', lines(read('invoice', 'A'), own('pay', 'inner', `, with: { amount: "${FROM('invoice')}" }`))), workflowFile('inner', lines(...sure)))
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'run_failed' } })
    expect(workflows.record.of(`${RUN}>pay`, 'step.finished').map(({ step, result, problem }) => [step, result, problem?.code])).toEqual([['sure', 'done', undefined], ['refund', 'failed', 'data_changed']])
    expect(workflows.questions.asked).toHaveLength(1)
    expect(shop.booked).toEqual([])
  })

  test('it acts with it when nothing has changed', async () => {
    const shop = new Shop([])
    const { run } = await start(shop, workflowFile('flow', lines(read('invoice', 'A'), own('pay', 'inner', `, with: { amount: "${FROM('invoice')}" }`))), inner)
    expect(run).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '40.00' }])
  })

  test('an action of that run that uses nothing of the input is not held up by it', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const { run } = await start(shop, workflowFile('flow', lines(read('invoice', 'A'), own('pay', 'inner', `, with: { amount: "${FROM('invoice')}" }`))), workflowFile('inner', lines(book('refund', '1.00'))))
    expect(run).toMatchObject({ result: 'done' })
    expect(actionsOf(shop)).toEqual([[`${RUN}>pay`, []]])
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '1.00' }])
  })

  test('the condition for which a run is started at all counts for each action in it, and no other data of the first run does', async () => {
    const shop = new Shop([invoices => (invoices.A!.status = 'open')])
    const files = [workflowFile('flow', lines(read('invoice', 'A'), read('other', 'B'), own('pay', 'inner', `, when: "\${steps.invoice.output.status} == 'paid'"`))), workflowFile('inner', lines(book('refund', '1.00')))]
    const { run } = await start(shop, ...files)
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'run_failed' } })
    expect(actionsOf(shop)).toEqual([[`${RUN}>pay`, ['observation-1']]])
    expect(shop.booked).toEqual([])
  })

  test('a run of its own knows who has seen what in the run that started it', async () => {
    const shop = new Shop([])
    const stop = `{ id: stop, title: Stop, kind: end, result: over, when: "\${steps.first.output.status} == 'open'" }`
    const files = [
      workflowFile('flow', lines(read('first', 'A'), stop, read('second', 'A'), own('pay', 'inner', `, with: { amount: "${FROM('second')}" }`))),
      workflowFile('inner', lines(read('third', 'A'), `{ id: same, title: Same, kind: end, result: same, when: "\${steps.third.output.status} == 'open'" }`, own('deeper', 'innermost', ', with: { amount: "${input.amount}" }'))), workflowFile('innermost', lines(book('refund', '${input.amount}'))),
    ]
    const { run } = await start(shop, ...files)
    expect(run).toMatchObject({ result: 'done' })
    const [act] = shop.gateway.requests.filter(({ tool }) => tool.kind === 'action')
    expect(act!.seenBy).toEqual({ 'observation-1': '../../first', 'observation-2': '../../second', 'observation-3': '../third' })
  })

  test('a run that has changed something itself is not done again without a person', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    const { run } = await start(shop, workflowFile('flow', lines(own('look', 'inner'), book('refund', FROM('look')))), workflowFile('inner', lines(read('invoice', 'A'), book('first', '1.00', 'B')), GIVES('invoice')))
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: expect.stringContaining('(look)') } })
    expect(shop.booked).toEqual([{ invoiceId: 'B', amount: '1.00' }])
  })
})

describe('loops and steps after a failure', () => {
  const LIST = { list: ['A', 'B', 'C'] }

  test('one item goes back by itself; the others stay as they are', async () => {
    const shop = new Shop([null, amount('B', '35.00')])
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${read('invoice', '"${item}"')}, ${book('refund', FROM('invoice'), '"${item}"')}], output: { amount: "${FROM('invoice')}" } }`
    const workflows = make(shop, [each, read('after', 'C')])
    expect(await workflows.run('flow', LIST)).toMatchObject({ result: 'done' })
    expect(shop.booked.map(({ amount: value }) => value)).toEqual(['40.00', '35.00', '40.00'])
    expect(ends(workflows)).toEqual(['invoice/1 done', 'refund/1 done', 'invoice/2 done', 'refund/2 canceled data_changed', 'invoice/2/back-1 done', 'refund/2/back-1 done', 'invoice/3 done', 'refund/3 done', 'all done', 'after done'])
    expect(workflows.record.of(RUN, 'step.finished').find(({ step }) => step === 'all')!.output).toEqual([{ amount: '40.00' }, { amount: '35.00' }, { amount: '40.00' }])
  })

  test('data that was read outside of the loop: the item cannot go back there, so it fails and a person decides', async () => {
    const shop = new Shop([amount('A', '35.00')])
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${book('refund', FROM('invoice'), '"${item}"')}], output: {} }`
    const workflows = make(shop, [read('invoice', 'A'), each])
    expect(await workflows.run('flow', { list: ['A'] })).toMatchObject({ result: 'failed', problem: { code: 'items_failed', message: '1 of 1 items failed: 1. The first one: What the decision rests on has changed since it was read.' } })
    expect(ends(workflows)).toEqual(['invoice done', 'refund/1 failed data_changed', 'all failed items_failed'])
  })

  test('data that was read in an earlier round: the round does not read its own data again in vain, but fails at once', async () => {
    const shop = new Shop([amount('A', '35.00')])
    shop.invoices.A!.status = 'open'
    const loop = (inside: string[]) => `{ id: look, title: Look, kind: repeat, max: 3, until: "\${steps.invoice.output.status} == 'paid'", steps: [${[ask('which', 'Which invoice?'), read('invoice', '"${steps.which.output.note}"'), ...inside].join(', ')}], output: { id: "\${steps.which.output.note}" } }`
    const which: React = async ({ questions }) => {
      const [question] = questions.open
      if (question) await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { note: questions.asked.length % 2 === 1 ? 'A' : 'B' } })
      return question !== undefined
    }
    const inside = make(shop, [loop([book('refund', '1.00', '"${steps.which.output.note}"', `, when: "\${steps.invoice.output.status} == 'paid'"`)])])
    expect(await inside.run('flow', {}, which)).toMatchObject({ result: 'failed', problem: { code: 'data_changed', message: 'What the decision rests on has changed since it was read.' } })
    expect(ends(inside)).toEqual(['which/1 done', 'invoice/1 done', 'refund/1 skipped', 'which/2 done', 'invoice/2 done', 'refund/2 failed data_changed', 'look failed inside_failed'])
    expect(shop.booked).toEqual([])

    // behind the loop, the loop as a whole is what has read it
    const again = new Shop([amount('A', '30.00')])
    again.invoices.A!.status = 'open'
    const after = make(again, [loop([]), book('refund', '1.00', '"${steps.look.output.id}"')])
    expect(await after.run('flow', {}, which)).toMatchObject({ result: 'done' })
    expect(ends(after)).toEqual([
      'which/1 done', 'invoice/1 done', 'which/2 done', 'invoice/2 done', 'look done', 'refund canceled data_changed',
      'which/1/back-1 done', 'invoice/1/back-1 done', 'which/2/back-1 done', 'invoice/2/back-1 done', 'look/back-1 done', 'refund/back-1 done',
    ])
    expect(again.booked).toEqual([{ invoiceId: 'B', amount: '1.00' }])
  })

  test('a loop that read is done again as a whole, when an action after it met a change', async () => {
    const shop = new Shop([amount('B', '35.00')])
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${read('invoice', '"${item}"')}], output: { amount: "${FROM('invoice')}" } }`
    const workflows = make(shop, [each, book('refund', '1.00', 'A', ', when: "len(${steps.all.output}) == 2"')])
    expect(await workflows.run('flow', { list: ['A', 'B'] })).toMatchObject({ result: 'done' })
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '1.00' }])
    expect(workflows.record.of(RUN, 'step.finished').find(({ step }) => step === 'all/back-1')!.output).toEqual([{ amount: '40.00' }, { amount: '35.00' }])
    expect(ends(workflows)).toEqual(['invoice/1 done', 'invoice/2 done', 'all done', 'refund canceled data_changed', 'invoice/1/back-1 done', 'invoice/2/back-1 done', 'all/back-1 done', 'refund/back-1 done'])
  })

  test('the same for a loop that hands nothing on: that no item had stopped the run is enough', async () => {
    const shop = new Shop([invoices => (invoices.B!.status = 'open')])
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${read('invoice', '"${item}"')}, { id: stop, title: Stop, kind: end, result: over, when: "\${steps.invoice.output.status} == 'open'" }], output: {} }`
    const workflows = make(shop, [each, ask('sure', 'Shall we?'), book('refund', '1.00', 'A', `, when: "\${steps.sure.output.note} != 'no'"`)])
    expect(await workflows.run('flow', { list: ['A', 'B'] }, answers)).toMatchObject({ result: 'done', engine: { output: { end: { result: 'over' } } } })
    expect(ends(workflows)).toEqual([
      'invoice/1 done', 'stop/1 skipped', 'invoice/2 done', 'stop/2 skipped', 'all done', 'sure done', 'refund canceled data_changed',
      'invoice/1/back-1 done', 'stop/1/back-1 skipped', 'invoice/2/back-1 done', 'stop/2/back-1 done', 'all/back-1 done',
    ])
    expect(shop.booked).toEqual([])
  })

  test('steps after a failure go back among themselves, and the step that failed is not tried again', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    shop.closed.add('C')
    const lost = book('lost', '1.00', 'C', `, on_failure: { steps: [${read('invoice', 'A')}, ${book('repair', FROM('invoice'))}], then: continue }`)
    const workflows = make(shop, [lost, read('after', 'B')])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['lost failed closed', 'invoice done', 'repair canceled data_changed', 'invoice/back-1 done', 'repair/back-1 done', 'after done'])
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
  })

  test('what they read counts for the steps that come after: the run goes back to the step that failed, which fails again', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    shop.closed.add('C')
    const lost = book('lost', '1.00', 'C', `, on_failure: { steps: [${read('invoice', 'A')}], then: continue }`)
    const workflows = make(shop, [lost, book('refund', FROM('invoice'))])
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['lost failed closed', 'invoice done', 'refund canceled data_changed', 'lost/back-1 failed closed', 'invoice/back-1 done', 'refund/back-1 done'])
    expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
  })

  test('what a step had read itself before it failed: its "on_failure" cannot read that again, so it fails at once, and nobody gets the same question twice', async () => {
    const shop = new Shop([null, null, amount('B', '35.00')])
    shop.closed.add('B')
    const each = `{ id: all, title: All, kind: each, items: "\${input.list}", at_once: 1, max: 5, steps: [${read('invoice', '"${item}"')}, ${book('refund', FROM('invoice'), '"${item}"')}], output: {}, on_failure: { steps: [${ask('what', 'What now?')}, ${book('repair', '1.00', 'C')}], then: continue } }`
    const workflows = make(shop, [each])
    expect(await workflows.run('flow', { list: ['A', 'B'] }, answers)).toMatchObject({ result: 'failed' })
    expect(ends(workflows)).toEqual(['invoice/1 done', 'refund/1 done', 'invoice/2 done', 'refund/2 failed closed', 'all failed items_failed', 'what done', 'repair failed data_changed'])
    expect(workflows.record.of(RUN, 'step.finished').at(-1)!.problem!.message).toBe('What the decision rests on has changed since it was read.')
    expect(workflows.questions.asked).toHaveLength(1)
  })

  test('what a step before the failure had read: the "on_failure" of the workflow does not ask twice either', async () => {
    const shop = new Shop([null, amount('A', '35.00')])
    shop.closed.add('B')
    const workflows = make(shop, [read('invoice', 'A'), book('refund', '1.00', 'B')], `on_failure: { steps: [${ask('what', `Is ${FROM('invoice')} right?`)}, ${book('repair', FROM('invoice'), 'C')}] }`)
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'failed', problem: { code: 'closed' } })
    expect(ends(workflows)).toEqual(['invoice done', 'refund failed closed', 'what done', 'repair failed data_changed'])
    expect(workflows.questions.asked).toHaveLength(1)
    expect(shop.booked).toEqual([])
  })

  test('the same in the steps that come after it: the run goes back to the step that failed, and not to the first one behind it', async () => {
    const shop = new Shop([invoices => (invoices.A!.status = 'paid')])
    shop.invoices.A!.status = 'open'
    const look = `{ id: look, title: Look, kind: repeat, max: 1, until: "\${steps.invoice.output.status} == 'paid'", steps: [${read('invoice', 'A')}], output: { ok: true }, on_failure: continue }`
    const isOpen = ', when: "is_missing(${steps.look.output.ok})"'
    const workflows = make(shop, [look, ask('what', 'What now?').replace(', to:', `${isOpen}, to:`), book('repair', '1.00', 'C', isOpen)])
    expect(await workflows.run('flow', {}, answers)).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toEqual(['invoice/1 done', 'look failed max_reached', 'what done', 'repair canceled data_changed', 'invoice/1/back-1 done', 'look/back-1 done', 'what/back-1 skipped', 'repair/back-1 skipped'])
    expect(workflows.questions.asked).toHaveLength(1)
    expect(shop.booked).toEqual([])
  })
})

describe('a stop of the program', () => {
  const STEPS = [
    read('other', 'B'), ask('before', 'Is the customer known?'), read('invoice', 'A'),
    `{ id: way, title: Way, kind: choose, branches: [{ id: paid, title: Paid, when: "\${steps.invoice.output.status} == 'paid'", steps: [${ask('about', `Is ${FROM('invoice')} right?`)}, ${book('refund', FROM('invoice'), 'A', `, when: "\${steps.about.output.note} != 'no'"`)}] }] }`,
    read('after', 'C'),
  ]

  test('at each step, before, in the middle and after: the same steps, the same answers, one refund', async () => {
    const world = () => {
      // somebody changes it once, and not once more because the program looks again after a stop
      const shop: Shop = new Shop(Array.from({ length: 50 }, () => invoices => {
        if (shop.gateway.requests.at(-1)!.requestKey === 'refund') invoices.A!.amount = '35.00'
      }))
      return { shop, workflows: make(shop, STEPS) }
    }
    const whole = world()
    const expected = await whole.workflows.run('flow', {}, answers)
    expect(expected).toMatchObject({ result: 'done' })
    const steps = whole.workflows.engine.begun.length
    expect(steps).toBeGreaterThan(15)
    for (const place of ['before', 'during', 'after'] as const) {
      for (let at = 1; at <= steps; at++) {
        const { shop, workflows } = world()
        workflows.engine.stopAt(at, place)
        expect(await workflows.run('flow', {}, answers)).toEqual(expected)
        expect([place, at, ends(workflows)]).toEqual([place, at, ends(whole.workflows)])
        expect(shop.booked).toEqual([{ invoiceId: 'A', amount: '35.00' }])
        expect(workflows.journal.stepsOf(RUN)).toEqual(whole.workflows.journal.stepsOf(RUN))
      }
    }
  })
})

describe('made-up workflows whose data changes all the time', () => {
  /** A step that has a result, or may have one. */
  type Known = { id: string; is: 'invoice' | 'rule' | 'maybe' }
  /** A list of steps that read, ask, decide, choose and book, inside each other. */
  class Maker {
    private count = 0
    constructor(private readonly random: Random) {}

    list(depth: number, known: readonly Known[], most: number, isInLoop = false): { steps: JsonObject[]; known: Known[] } {
      const all = [...known]
      const steps: JsonObject[] = []
      for (let left = 1 + this.random.below(most); left > 0; left--) steps.push(this.step(depth, all, isInLoop))
      return { steps, known: all }
    }

    private step(depth: number, known: Known[], isInLoop: boolean): JsonObject {
      const { random } = this
      const id = `s${++this.count}`
      const kind = known.length === 0 ? 'read' : random.pick(['read', 'read', 'ask', 'ask', 'rule', 'action', 'action', 'action', ...(depth < 3 ? ['choose', 'choose', 'parallel', 'each'] : [])])
      const from = () => random.pick(known.filter(({ is }) => is === 'invoice')).id
      const conditionOf = (status: string) => {
        const { id: other, is } = random.pick(known)
        if (is === 'maybe') return `${random.pick(['', 'not '])}is_missing(\${steps.${other}.output})`
        return is === 'rule' ? `\${steps.${other}.output.allowed}` : `\${steps.${other}.output.status} ${status}`
      }
      const when: JsonObject = kind !== 'read' && random.below(4) === 0 ? { when: conditionOf("!= 'refunded'") } : {}
      const step: JsonObject = { id, title: id, kind, ...when }
      switch (kind) {
        case 'read': {
          known.push({ id, is: 'invoice' })
          return { ...step, read: 'get-invoice', with: { invoiceId: random.pick(['A', 'B', 'C']) } }
        }
        case 'ask': {
          const question = random.below(2) === 0 ? 'Is it raining?' : `Is \${steps.${from()}.output.amount} right?`
          known.push({ id, is: 'maybe' })
          return { ...step, to: 'role:finance-lead', question, form: [{ id: 'note', label: 'Note', kind: 'text', required: true }], deadline: '2h' }
        }
        // the same action happens once in a case, so each step has its own
        case 'action': return { ...step, action: 'book-refund', with: { invoiceId: isInLoop ? `${id}-\${item}` : id, amount: random.below(4) === 0 ? '1.00' : `\${steps.${from()}.output.amount}` } }
        case 'rule': {
          const input = { amount: `\${steps.${from()}.output.amount}`, status: `\${steps.${from()}.output.status}` }
          known.push({ id, is: when.when === undefined ? 'rule' : 'maybe' })
          return { ...step, rule: 'refund-allowed', with: input }
        }
        case 'choose': {
          const inside: Known[] = []
          const condition = conditionOf("== 'paid'")
          const branch = (name: string) => {
            const { steps, known: all } = this.list(depth + 1, known, 3, isInLoop)
            inside.push(...all.filter(one => !known.includes(one)))
            return { id: name, title: name, steps }
          }
          const made = { ...step, branches: [{ ...branch(`${id}-paid`), when: condition }], otherwise: { steps: random.below(2) === 0 ? branch('').steps : [] } }
          known.push(...inside.map(one => ({ ...one, is: 'maybe' }) as const))
          return made
        }
        case 'parallel': {
          const lists = Array.from({ length: 2 }, () => this.list(depth + 1, known, 3, isInLoop))
          for (const list of lists) known.push(...list.known.filter(one => !known.includes(one)).map(one => (when.when === undefined ? one : { ...one, is: 'maybe' as const })))
          return { ...step, branches: lists.map(({ steps }, at) => ({ id: `${id}-${at}`, title: 'Branch', steps })) }
        }
        default: return { ...step, kind: 'each', items: '${input.list}', at_once: 1 + random.below(2), max: 5, steps: [{ id: `${id}-in`, title: id, kind: 'read', read: 'get-invoice', with: { invoiceId: '${item}' } }, ...this.list(3, [{ id: `${id}-in`, is: 'invoice' }], 3, true).steps], output: { is: '${item}' } }
      }
    }
  }

  const LIST = { list: ['A', 'B'] }
  const partOf = (key: string): string => key.replace(/\/back-\d+$/, '')
  /** What somebody answers follows from the question. */
  const lea: React = async ({ questions }) => {
    const [question] = questions.open
    if (question) await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { note: `Yes: ${question.request.text}` } })
    return question !== undefined
  }

  /** `every`: how seldom the data changes when an action is about to happen. `brought`: what each reading step brings, instead of what is there. */
  function worldOf(seed: number, every: number, brought?: ReadonlyMap<string, JsonObject>) {
    const steps = new Maker(randomFrom(seed)).list(0, [], 6).steps
    let count = 0
    const invoices = new Map(['A', 'B', 'C'].map(id => [id, { invoiceId: id, amount: `${++count}.50`, status: 'paid' } as JsonObject]))
    const booked: JsonObject[] = []
    const wrong: string[] = []
    /** What was there when each action looked. After that, somebody can still change it: that is for the system to find out. */
    const looked = new Map<string, Map<string, JsonObject>>()
    const gateway: MemoryGateway = new MemoryGateway({
      looksAgain: brought === undefined,
      reads: { 'get-invoice': { run: ({ invoiceId }, { requestKey }) => ({ ...(brought?.get(requestKey) ?? invoices.get(String(invoiceId))!) }) } },
      actions: {
        'book-refund': {
          key: ['invoiceId'],
          refuses: ({ requestKey }) => {
            // the same whenever the program asks again after a stop, whatever happens side by side
            if (every > 0 && !looked.has(requestKey) && randomFrom(seed ^ Bun.hash.crc32(requestKey)).below(every) === 0) {
              const random = randomFrom(seed ^ Bun.hash.crc32(`what ${requestKey}`))
              const invoiceId = random.pick(['A', 'B', 'C'])
              invoices.set(invoiceId, { invoiceId, amount: `${100 + (Bun.hash.crc32(requestKey) % 900)}.00`, status: random.pick(['paid', 'open', 'refunded']) })
            }
            looked.set(requestKey, new Map(invoices))
            return null
          },
          run: (input, { requestKey, observationIds }) => {
            booked.push(input)
            const newest = new Map([...gateway.observations].flatMap(([id, { request }]) => (observationIds.includes(id) ? [[String(request.input.invoiceId), id] as const] : [])))
            for (const [invoiceId, id] of newest) if (JSON.stringify(gateway.observations.get(id)!.output) !== JSON.stringify(looked.get(requestKey)!.get(invoiceId))) wrong.push(id)
            return { refundId: 'G-1' }
          },
        },
      },
    })
    const workflows = new MemoryWorkflows(flow(steps.map(step => `- ${JSON.stringify(step)}`).join('\n')), { gateway })
    /** The steps that had read what each action rests on, the last time that it was asked for. */
    const restsOf = () => new Map(gateway.requests.filter(({ tool }) => tool.kind === 'action').map(({ requestKey, observationIds }) => [partOf(requestKey), observationIds.map(id => partOf(gateway.observations.get(id)!.request.requestKey)).sort()]))
    return { workflows, steps, booked, wrong, restsOf }
  }
  const finished = ({ workflows }: ReturnType<typeof worldOf>) => new Map(workflows.record.of(RUN, 'step.finished').map(({ step, result, output, problem }) => [step, { result, output, problem }]))
  /** The last time counts. */
  const last = (world: ReturnType<typeof worldOf>) => new Map([...finished(world)].map(([key, end]) => [partOf(key), end]))

  /** Whether a `choose` around a step took another branch, or was skipped, after the step was done as `first` and before it was begun as `second`. */
  function wentElsewhere({ workflows, steps }: ReturnType<typeof worldOf>, first: string, second: string): boolean {
    type Inside = { id: string; steps: JsonObject[] }
    const branchesOf = (step: JsonObject) => [...((step.branches as Inside[] | undefined) ?? []), ...(step.otherwise ? [{ id: 'otherwise', steps: (step.otherwise as Inside).steps }] : [])]
    const idsIn = (list: readonly JsonObject[]): string[] => list.flatMap(step => [String(step.id), ...branchesOf(step).flatMap(one => idsIn(one.steps)), ...(step.kind === 'each' ? idsIn(step.steps as JsonObject[]) : [])])
    const events = workflows.record.of(RUN).flatMap(event => (event.type === 'step.started' || event.type === 'step.finished' ? [event] : []))
    const between = events.slice(events.findIndex(({ type, step }) => type === 'step.finished' && step === first) + 1, events.findIndex(({ type, step }) => type === 'step.started' && step === second))
    const isElsewhere = (list: readonly JsonObject[]): boolean => list.some(step => {
      const mine = branchesOf(step).find(one => idsIn(one.steps).includes(partOf(first)))
      if (!mine) return false
      const others = branchesOf(step).filter(one => one !== mine).flatMap(one => idsIn(one.steps))
      const isOther = step.kind === 'choose' && between.some(event => event.type === 'step.finished' && (others.includes(event.step.split('/')[0]!) || (partOf(event.step) === step.id && (event.result === 'skipped' || (event.result === 'done' && (event.output as JsonObject).branch !== mine.id)))))
      return isOther || isElsewhere(mine.steps)
    })
    return isElsewhere(steps)
  }

  const ways = { compared: 0, back: 0, twice: 0, person: 0 }
  test.each([0, 1, 2])('at the end everything is as if each step had read at once what it read at last, and nothing was booked on old data (group %i)', async group => {
    for (let seed = group * 250; seed < (group + 1) * 250; seed++) {
      const world = worldOf(seed, group + 1)
      const run = await world.workflows.run('flow', LIST, lea)
      expect({ seed, wrong: world.wrong }).toEqual({ seed, wrong: [] })
      const ended = finished(world)
      const keys = [...ended.keys()]
      if (keys.some(key => key.endsWith('/back-2'))) ways.twice++
      // nobody gets the same question twice from the same step, unless a whole loop is done once more or the run went another way in between
      const { asked } = world.workflows.questions
      const twice = asked.flatMap(({ request: { requestKey, text } }, at) => {
        const before = asked.slice(0, at).findLast(({ request }) => partOf(request.requestKey) === partOf(requestKey) && request.text === text)
        return before && !/^s\d+\//.test(requestKey) && !wentElsewhere(world, before.request.requestKey, requestKey) ? [`${requestKey}: ${text}`] : []
      })
      expect({ seed, twice }).toEqual({ seed, twice: [] })
      if (run.result === 'failed') {
        // the run itself says it alone when something beside the action was done after that had looked
        const why = [run.problem!.code, ...[...ended.values()].filter(({ result }) => result === 'failed').map(({ problem }) => problem!.code)]
        expect({ seed, why, isOurs: why.includes('data_changed') && why.every(code => ['data_changed', 'inside_failed', 'items_failed'].includes(code)) }).toEqual({ seed, why, isOurs: true })
        ways.person++
        continue
      }
      const ends = last(world)
      const plain = worldOf(seed, 0, new Map([...ends].map(([key, { output }]) => [key, output as JsonObject])))
      expect((await plain.workflows.run('flow', LIST, lea)).result).toBe('done')
      expect({ seed, ends: Object.fromEntries([...finished(plain).keys()].map(key => [key, ends.get(key)])) }).toEqual({ seed, ends: Object.fromEntries(finished(plain)) })
      const rests = world.restsOf()
      const sorted = (all: JsonObject[]) => all.map(one => JSON.stringify(one)).sort()
      expect({ seed, booked: sorted(world.booked) }).toEqual({ seed, booked: sorted(plain.booked) })
      expect({ seed, rests: Object.fromEntries([...plain.restsOf().keys()].map(key => [key, rests.get(key)])) }).toEqual({ seed, rests: Object.fromEntries(plain.restsOf()) })
      ways.compared++
      if (keys.some(key => key.endsWith('/back-1'))) ways.back++
    }
  }, 60_000)

  test('they were no toys: many went back, some twice, and some asked a person', () => {
    expect(ways.compared).toBeGreaterThan(500)
    expect(ways.back).toBeGreaterThan(60)
    expect(ways.twice).toBeGreaterThan(10)
    expect(ways.person).toBeGreaterThan(50)
  })

  test('a stop at each step changes nothing', async () => {
    for (let seed = 0; seed < 40; seed++) {
      const whole = worldOf(seed, 2)
      const run = await whole.workflows.run('flow', LIST, lea)
      const steps = whole.workflows.engine.begun.length
      for (let at = 1; at <= steps; at++) {
        const once = worldOf(seed, 2)
        once.workflows.engine.stopAt(at, at % 2 === 0 ? 'during' : 'after')
        expect({ seed, at, run: await once.workflows.run('flow', LIST, lea) }).toEqual({ seed, at, run })
        expect({ seed, at, ends: Object.fromEntries(finished(once)) }).toEqual({ seed, at, ends: Object.fromEntries(finished(whole)) })
      }
    }
  }, 60_000)
})
