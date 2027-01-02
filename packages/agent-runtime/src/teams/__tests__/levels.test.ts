/** A team whose helpers have helpers (FLW-5): the lead asks a chief, and the chief asks the others. What holds the first of them holds them all. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ModelMessage, RunEvent, Stop, Stops } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, type ScriptedModelOptions, SystemSays } from '../../testing/index.ts'
import { agentOf, allOf, asks, creditPackage, CUSTOMER, GOOD, happened, inFile, INPUT, inOrder, MadeUpShop, modelOf, says, type Scripts, TEXT } from './credit.ts'

type Change = Parameters<typeof creditPackage>[0]

/** `change` gets the files of the chief too, whose text is that of the lead of before. */
function withChief(change: Change = (_path, text) => text): AgentPackage {
  let lead = ''
  creditPackage((path, text) => {
    if (path === 'agents/lead.yaml') lead = text
    return text
  })
  const chief = lead.replace('id: lead', 'id: chief').replace('A customer wants a higher credit limit.', 'The lead wants to know about a customer.')
  const team = /team:\n {2}helpers:\n(?: {4}- .*\n)+/.exec(lead)![0]
  const asksChief = (path: string, text: string) => (path === 'agents/lead.yaml' ? text.replace(team, 'team:\n  helpers:\n    - { agent: chief, hands_over: [customer] }\n') : text)
  return creditPackage((path, text) => change!(path, asksChief(path, text)), { 'agents/chief.yaml': change!('agents/chief.yaml', chief) })
}

const DONE = says({ reliable: 'good', why: TEXT })
const SCRIPTS: Scripts = { ...GOOD, chief: GOOD.lead!, lead: inOrder(asks(['chief', CUSTOMER]), DONE) }

async function leaveIt({ questions }: MemoryWorkflows): Promise<boolean> {
  const open = questions.asked.find(({ state }) => state === 'open')
  if (open) await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'lea', answer: { limit: 'leave' } })
  return open !== undefined
}

async function play({ pkg = withChief(), scripts = {}, shop = new MadeUpShop(), options = {}, prices, react = leaveIt }: { pkg?: AgentPackage; scripts?: Scripts; shop?: MadeUpShop; options?: MemoryWorkflowsOptions; prices?: ScriptedModelOptions; react?: (workflows: MemoryWorkflows) => Promise<boolean> } = {}) {
  const models = modelOf(pkg, { ...SCRIPTS, ...scripts }, prices)
  const gateway = new MemoryGateway({ reads: shop.reads, actions: shop.actions, ...(options.stops && { stops: options.stops }) })
  const workflows = new MemoryWorkflows(pkg, { models, gateway, ...options })
  const result = await workflows.run('credit', INPUT, react)
  const kept = await workflows.record.read({ areaId: 'finance', runId: 'run-credit', after: 0, limit: 500 })
  const events = <T extends RunEvent['type']>(type: T) => kept.flatMap(({ event, actor }) => (event.type === type ? [{ ...(event as Extract<RunEvent, { type: T }>), actor }] : []))
  const requestsOf = (agent: string) => models.requests.filter((request) => agentOf(pkg, request) === agent)
  const heardBy = (agent: string): Array<Extract<ModelMessage, { role: 'tool' }>> => requestsOf(agent).at(-1)!.messages.filter((message) => message.role === 'tool')
  return { workflows, result, models, gateway, shop, kept, events, requestsOf, heardBy }
}

describe('a team of three levels', () => {
  test('does its work, and the record says of each of them who asked it', async () => {
    const { result, shop, events, gateway, heardBy } = await play()
    expect(result).toMatchObject({ result: 'done' })
    expect(shop.notes).toEqual([TEXT])
    expect(events('helper.asked').map(({ step, helper, handsOver, actor }) => [step, helper, handsOver, actor])).toEqual([
      ['assess/chief/1', 'chief', ['customer'], { kind: 'agent', id: 'lead' }],
      ['assess/chief/1/payments/1', 'payments', [], { kind: 'agent', id: 'chief' }],
      ['assess/chief/1/orders/1', 'orders', [], { kind: 'agent', id: 'chief' }],
      ['assess/chief/1/letters/1', 'letters', [], { kind: 'agent', id: 'chief' }],
      ['assess/chief/1/clerk/1', 'clerk', ['customer'], { kind: 'agent', id: 'chief' }],
    ])
    // the gateway hears of all of them, because what one of them may not do, no helper of it may do
    expect(gateway.requests.map(({ agentId, calledBy, askedBy }) => [agentId, calledBy, askedBy])).toEqual([...Array.from({ length: 3 }, () => [expect.any(String), 'chief', ['lead']]), ['clerk', 'chief', ['lead']], ['clerk', 'chief', ['lead']]] as never)
    expect(heardBy('lead').map(({ name, isError }) => [name, isError])).toEqual([['chief', false]])
    expect(heardBy('chief').map(({ name }) => name)).toEqual(['payments', 'orders', 'letters', 'clerk'])
  })

  test('goes on after a stop of the program at any step, and does nothing twice', async () => {
    const played = async (stop?: number) => {
      const pkg = withChief()
      const shop = new MadeUpShop()
      const workflows = new MemoryWorkflows(pkg, { models: modelOf(pkg, SCRIPTS), gateway: new MemoryGateway({ reads: shop.reads, actions: shop.actions }) })
      const first = stop === undefined ? workflows.engine : workflows.engine.stopAt(stop, 'after')
      const { result, output } = await workflows.run('credit', INPUT, leaveIt)
      const kept = await workflows.record.read({ areaId: 'finance', runId: 'run-credit', after: 0, limit: 500 })
      return { wasStopped: workflows.engine !== first, end: { result, output, notes: shop.notes, happened: happened(kept) } }
    }
    const whole = await played()
    let steps = 0
    for (; ; steps++) {
      const { wasStopped, end } = await played(steps + 1)
      if (!wasStopped) break
      expect({ step: steps + 1, ...end }).toEqual({ step: steps + 1, ...whole.end })
    }
    expect(steps).toBeGreaterThan(45)
  }, 60_000)

  test('has no more helpers at work than the first agent says, whatever those below it say, and one place is enough', async () => {
    const only = (places: number): Change => allOf(inFile('agents/lead.yaml', 'at_once: 3', `at_once: ${places}`), inFile('agents/chief.yaml', 'at_once: 3', 'at_once: 10'))
    const three = inOrder(asks(['payments', CUSTOMER], ['orders', CUSTOMER], ['letters', CUSTOMER]), DONE)
    for (const places of [1, 2]) {
      const { result, shop, events } = await play({ pkg: withChief(only(places)), shop: new MadeUpShop(() => Bun.sleep(2)), scripts: { chief: three } })
      expect(result.result).toBe('done')
      expect(events('helper.asked')).toHaveLength(4)
      expect(shop.mostAtOnce).toBe(places)
    }
  })

  test('two chiefs side by side share the places', async () => {
    // a chief that only reads does not wait for its turn
    const reads = (path: string, text: string) => (path === 'agents/lead.yaml' ? text.replace('hands_over: [customer]', '').replace('chief, }', 'chief }').replace('at_once: 3', 'at_once: 4') : path === 'agents/chief.yaml' ? text.replace('mode: act', 'mode: read').replace(/ {4}- \{ agent: clerk.*\n/, '') : text)
    const three = inOrder(asks(['payments', CUSTOMER], ['orders', CUSTOMER], ['letters', CUSTOMER]), DONE)
    let begun = 0
    const chief: Scripts[string] = (request, place, signal) => (place === 0 ? (begun++, asks(['payments', CUSTOMER], ['orders', CUSTOMER], ['letters', CUSTOMER])) : (three as never as (...all: unknown[]) => never)(request, 1, signal))
    const { result, shop, events } = await play({ pkg: withChief(reads), shop: new MadeUpShop(() => Bun.sleep(5)), scripts: { chief, lead: inOrder(asks(['chief', CUSTOMER], ['chief', { customerId: 'C-2' }]), DONE) } })
    expect(result.result).toBe('done')
    expect(begun).toBe(2)
    expect(events('helper.asked')).toHaveLength(8)
    // six want to read, and there are four places
    expect(shop.mostAtOnce).toBe(4)
  })

  test('is held to the budget of the first agent, and to that of the one in the middle', async () => {
    const prices: ScriptedModelOptions = { prices: { input: '10', output: '20' } }
    const free = await play({ prices })
    expect(free.result.result).toBe('done')
    const money = (path: string, amount: string): Change => inFile(path, 'amount: "2.00"', `amount: "${amount}"`)
    const whyOf = ({ events }: Awaited<ReturnType<typeof play>>, step: string) => events('step.finished').find((one) => one.step === step)?.problem?.message
    // the first call of the chief has room, and those of its helpers have none beside each other
    const chief = await play({ prices, pkg: withChief(money('agents/chief.yaml', '0.124')) })
    expect(whyOf(chief, 'assess/chief/1/orders/1')).toStartWith('The agent "chief" with its helpers may cost 0.124 US dollars.')
    expect(chief.result.result).toBe('done')
    // from 0.132 to 0.16 the chief begins and its helpers find nothing left, so a text that is a few words longer changes nothing here
    const lead = await play({ prices, pkg: withChief(money('agents/lead.yaml', '0.14')) })
    expect(lead.events('step.finished').map(({ problem }) => problem?.message)).toContainEqual(expect.stringMatching(/^The agent "lead" with its helpers may cost 0\.14 US dollars\./))
    expect(lead.result).toMatchObject({ result: 'failed', problem: { code: 'budget_reached' } })
    expect(lead.models.requests.length).toBeLessThan(free.models.requests.length)
  })
})

describe('the right to change an object', () => {
  test('goes down to the last of them, comes back to the one in the middle, and can be handed on again', async () => {
    const clerk = (note: string) => asks(['clerk', { ...CUSTOMER, note }])
    let calls = 0
    const { result, shop, heardBy } = await play({
      scripts: {
        chief: inOrder(clerk('one'), clerk('two'), DONE),
        clerk: (_request, place) => (place === 0 ? asks(['write-note', [{ customerId: 'C-1', note: 'one' }, { customerId: 'C-2', note: 'two' }][calls++]!]) : says({ written: true })),
      },
    })
    expect(heardBy('chief').map(({ isError }) => isError)).toEqual([false, false])
    expect(result.result).toBe('done')
    expect(shop.notes).toEqual(['one', 'two'])
  })

  test('cannot be handed on by a helper that was not given it', async () => {
    const { shop, heardBy } = await play({ pkg: withChief(inFile('agents/lead.yaml', 'hands_over: [customer]', 'hands_over: [order]')) })
    expect(shop.notes).toEqual([])
    expect(heardBy('chief').at(-1)).toMatchObject({ name: 'clerk', isError: true, text: expect.stringContaining('The right to change "customer" cannot be handed over') })
  })
})

describe('a helper of a helper', () => {
  test('that fails is an answer to the one that asked it. The first agent hears what stays done when the one in the middle fails too', async () => {
    const { result, heardBy, shop } = await play({ scripts: { chief: inOrder(asks(['payments', CUSTOMER], ['clerk', { ...CUSTOMER, note: TEXT }]), { fails: 'filtered' }), payments: () => ({ fails: 'filtered' }) } })
    expect(result.result).toBe('done')
    expect(shop.notes).toEqual([TEXT])
    expect(heardBy('lead')[0]!.text).toContain('The helper failed (filtered) and gave no answer. Before that it did this, and it stays done: write-note.')
  })

  test('with an action of which nobody knows whether it happened ends the whole step', async () => {
    const shop = new MadeUpShop()
    shop.actions['write-note']!.run = () => { throw new SystemSays('not_known', 'timeout') }
    const { result, requestsOf } = await play({ shop })
    expect(result).toMatchObject({ result: 'failed', problem: { code: 'action_unknown', message: expect.stringMatching(/\(attempt .+\)$/) } })
    expect(requestsOf('lead')).toHaveLength(1)
  })

  test('waits when a person stops the first agent, before a call of a tool and of a model', async () => {
    for (const read of ['find-payments', 'get-customer']) {
      let isStopped = false
      let held = 0
      const stop: Stop = { stopId: 's-1', covers: 'agent', id: 'lead', form: 'pause', allowsReserve: false, reason: 'Look first.', by: 'lea', at: '2027-01-04T08:00:00.000Z' }
      const stops: Stops = { covering: async ({ agentId }) => (isStopped && agentId === 'lead' ? stop : null) }
      const { result, shop } = await play({
        shop: new MadeUpShop(async (one) => void (isStopped ||= one === read && held === 0)),
        options: { stops },
        react: async () => {
          if (isStopped) held++
          isStopped = false
          return false
        },
      })
      expect(result.result).toBe('done')
      expect(held).toBe(1)
      expect(shop.notes).toEqual([TEXT])
    }
  })
})
