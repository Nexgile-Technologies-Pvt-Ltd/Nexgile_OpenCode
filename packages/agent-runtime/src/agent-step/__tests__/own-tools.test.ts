/** Rules and know-how as tools of an agent, with the rules of the example package and its real request. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject, ModelAnswer, RunEvent } from '../../contracts/index.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { MemoryRules } from '../../testing/memory-rules.ts'
import { type AgentStepRequest, type AgentStepServices, agentRequests, runAgentStep } from '../index.ts'
import { calls, KeptRecord, nothingKept, PlayedGateway, PlayedModel, PlayedQuestions, ProcessStopped, says, services, TestContext, withLostCalls } from './support.ts'

const ANSWER = '{"amount":"20.00","reason":"late"}'

function request(change: Record<string, unknown> = {}, startedAt = '2027-01-04T09:00:00Z', pkg = structuredClone(packageWith())): AgentStepRequest {
  Object.assign(pkg.agents['letter-reader']!, { tools: ['read:get-invoice', 'rule:refund-allowed', 'rule:goodwill'], ...change })
  return agentRequests({ dollarsFor: () => '1.10' }).requestFor({
    pkg,
    agentId: 'letter-reader',
    key: 'read-letter',
    scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' },
    workflowId: 'refund',
    forPerson: null,
    input: { invoiceId: 'R-1', letter: 'I want my money back.' },
    observationIds: [],
    startedAt,
  })
}

async function oneCall(name: string, input: JsonObject, asked: AgentStepRequest = request(), more: Partial<AgentStepServices> = {}) {
  const model = new PlayedModel([says('', calls([name, input])), says(ANSWER)])
  const parts = services(model, undefined, more)
  const result = await runAgentStep(asked, parts)
  const events = [...parts.record.events.values()].filter(({ type }) => type !== 'model.called')
  return { result, model, told: result.messages[2]!, events, gateway: parts.gateway as PlayedGateway }
}

describe('a rule as a tool', () => {
  test('is offered under its id, with what it needs', async () => {
    const { model } = await oneCall('refund-allowed', { amount: '20.00', status: 'paid' })
    const offered = model.requests[0]!.tools
    expect(offered.map(({ name }) => name)).toEqual(['get-invoice', 'refund-allowed', 'goodwill', 'read-skill'])
    expect(offered[1]).toMatchObject({ description: expect.stringContaining('A rule of the company decides. It changes nothing.'), input: { required: ['amount', 'status'] } })
  })

  test('is decided by code, and the record says by which row and with what', async () => {
    const input = { amount: '5000.01', status: 'paid' }
    const { result, told, events, gateway } = await oneCall('refund-allowed', input)
    const output = { allowed: false, reason: 'Finance decides about more than 5000 euros.' }
    expect(result).toMatchObject({ kind: 'done', receipts: [], observationIds: [], use: { toolCalls: 1 } })
    expect(told).toMatchObject({ role: 'tool', name: 'refund-allowed', isError: false, text: expect.stringContaining(JSON.stringify(output, null, 2)) })
    expect(events).toEqual([{ type: 'rule.decided', v: 1, step: 'read-letter', rule: 'refund-allowed', by: 'table', row: 'too-much', person: null, input, output }])
    expect(gateway.requests).toEqual([])
  })

  test('an input that the rule does not take is told to the model, and nothing was decided', async () => {
    const wrong = await oneCall('refund-allowed', { amount: 'a lot', status: 'paid' })
    expect(wrong.told).toMatchObject({ isError: true, text: expect.stringContaining('amount') })
    expect(wrong.events).toEqual([])
    const missing = await oneCall('refund-allowed', { amount: '1.00' })
    expect(missing.told).toMatchObject({ isError: true, text: expect.stringContaining('status') })
    expect(missing.events).toEqual([])
  })

  // midnight in Berlin is an hour before midnight in UTC
  test.each([
    ['2026-12-31T22:59:59Z', 'It holds from 2027-01-01 on, and it is 2026-12-31.'],
    ['2026-12-31T23:00:00Z', null],
    ['2027-12-31T22:59:59Z', null],
    ['2027-12-31T23:00:00Z', 'It held until 2027-12-31, and it is 2028-01-01.'],
  ])('is asked on the day of the decision, however long the run has waited: at %s', async (now, why) => {
    // the day on which the run began decides nothing: a day before the rule holds, one on which it holds, and one after
    for (const startedAt of ['2026-12-01T09:00:00Z', '2027-06-01T09:00:00Z', '2028-06-01T09:00:00Z']) {
      const pkg = structuredClone(packageWith())
      pkg.rules['refund-allowed']!.valid = { from: '2027-01-01', until: '2027-12-31' }
      const { told, events } = await oneCall('refund-allowed', { amount: '1.00', status: 'paid' }, request({}, startedAt, pkg), { rules: new MemoryRules({ now: () => new Date(now) }) })
      if (why === null) expect(told).toMatchObject({ isError: false })
      else expect(told).toMatchObject({ isError: true, text: `The rule "refund-allowed" cannot be used. ${why} Never decide it yourself: say in your answer that this is not decided.` })
      expect(events.map(({ type }) => type)).toEqual(why === null ? ['rule.decided'] : [])
    }
  })

  test('whose answer no form can bring asks nobody, and the model hears why', async () => {
    const questions = new PlayedQuestions()
    const pkg = structuredClone(packageWith())
    pkg.rules.goodwill!.output = { type: 'object', properties: { inner: { type: 'object', properties: { much: { type: 'boolean' } } } } }
    const { told, events } = await oneCall('goodwill', { invoiceId: 'R-1' }, request({}, undefined, pkg), { questions })
    expect(told).toMatchObject({ isError: true, text: expect.stringMatching(/^The rule "goodwill" cannot be used\. ./) })
    expect([events, questions.asked]).toEqual([[], []])
  })

  test('whose source has changed since the release decides nothing, and no person is asked for it', async () => {
    const rules = new MemoryRules({ now: () => new Date('2027-01-04T09:00:00Z') })
    rules.changed.add('refund-allowed').add('goodwill')
    const questions = new PlayedQuestions()
    for (const [rule, input] of [['refund-allowed', { amount: '1.00', status: 'paid' }], ['goodwill', { invoiceId: 'R-1' }]] as const) {
      const { told, events } = await oneCall(rule, input, request(), { rules, questions })
      expect(told).toMatchObject({ isError: true, text: `The rule "${rule}" cannot be used. Its source has changed since it was approved. Never decide it yourself: say in your answer that this is not decided.` })
      expect(events).toEqual([])
    }
    expect(questions.asked).toEqual([])
  })

  test('decides by the person for whom the run works, whom the model neither names nor sees (FIN-7)', async () => {
    const pkg = structuredClone(packageWith())
    const { table: _, ...rule } = pkg.rules['refund-allowed']!
    pkg.rules['refund-allowed'] = { ...rule, expressions: { allowed: 'not is_missing(${run.person.email}) and ends_with(${run.person.email}, "@acme.test")', reason: '"By the address."' } }
    const asPerson = (person?: AgentStepRequest['person']) => oneCall('refund-allowed', { amount: '20.00', status: 'paid' }, { ...request({}, undefined, pkg), ...(person && { person }) })
    const mia = await asPerson({ id: 'mia', name: 'Mia Member', email: 'mia@acme.test' })
    expect(mia.told).toMatchObject({ isError: false, text: expect.stringContaining('"allowed": true') })
    expect(JSON.stringify(mia.model.requests)).not.toContain('mia@acme.test')
    for (const other of [{ id: 'eve', name: 'Mia Member', email: 'mia@acme.test.evil.example' }, { id: 'tom', name: 'Tom', email: null }, undefined]) expect((await asPerson(other)).told).toMatchObject({ text: expect.stringContaining('"allowed": false') })
    const hidden = await asPerson({ id: 'mia', name: 'Mia Member', email: '[email 1 kfzqt]' })
    expect(hidden.told).toMatchObject({ isError: true, text: expect.stringContaining('Who the person is for whom you work is hidden from you') })
    expect(hidden.events).toEqual([])
  })

  test('does not decide about a sign that stands for a hidden value', async () => {
    const pkg = structuredClone(packageWith())
    const rule = pkg.rules['refund-allowed']!
    Object.assign(rule, {
      input: { type: 'object', properties: { iban: { type: 'string' } }, required: ['iban'] },
      table: { rows: [{ id: 'german', when: { iban: 'DE89' }, then: { allowed: true, reason: 'x' } }], otherwise: { allowed: false, reason: 'y' } },
    })
    pkg.agents['letter-reader']!.tools = ['rule:refund-allowed']
    const { checkRule } = await import('@nexgile/agent-spec/tables')
    const asked = request()
    const changed = { ...asked, agent: { ...asked.agent, rules: asked.agent.rules.map((one) => ({ ...one, input: { type: 'object' }, decides: checkRule(rule).checked! })) } }
    const { told, events } = await oneCall('refund-allowed', { iban: '[iban 1 kfzqt]' }, changed)
    expect(told).toMatchObject({ isError: true, text: expect.stringContaining('The value of "iban" is hidden from you') })
    expect(events).toEqual([])
  })
})

describe('a rule that a person decides', () => {
  const asks: ModelAnswer = says('', calls(['goodwill', { invoiceId: 'R-1' }]))
  const QUESTION = 'question-read-letter/tool-1'
  const signal = `question:${QUESTION}`

  test('waits for the person without a process, tells the model the answer, and the record names the person', async () => {
    const kept = nothingKept()
    const model = new PlayedModel([asks, says(ANSWER)])
    const questions = new PlayedQuestions()
    const record = new KeptRecord()
    const life = () => services(model, undefined, { ctx: new TestContext(kept), questions, record })
    await expect(runAgentStep(request(), life())).rejects.toBeInstanceOf(ProcessStopped)
    expect(questions.asked).toEqual([
      {
        scope: request().scope,
        requestKey: 'read-letter/tool-1',
        title: 'Whether the shop pays out of goodwill',
        text: 'Finance decides whether this customer gets the money all the same.\ninvoiceId: R-1',
        form: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] },
        people: { role: 'role:finance-lead', standInRole: null, deadline: '2027-01-06T09:00:00.000Z', end: '2027-01-08T09:00:00.000Z', ours: true },
      },
    ])
    kept.signals.set(signal, [{ state: 'answered', answer: { allowed: true }, answeredBy: 'lea' }])
    const result = await runAgentStep(request(), life())
    expect(result.messages[2]).toMatchObject({ isError: false, text: expect.stringContaining('"allowed": true') })
    const decided = [...record.events.values()].filter((event): event is Extract<RunEvent, { type: 'rule.decided' }> => event.type === 'rule.decided')
    expect(decided).toEqual([{ type: 'rule.decided', v: 1, step: 'read-letter', rule: 'goodwill', by: 'person', row: null, person: 'lea', input: { invoiceId: 'R-1' }, output: { allowed: true } }])
    expect(questions.asked).toHaveLength(1)
    expect(model.requests).toHaveLength(2)
  })

  test('nobody decides in time: the model hears it, and no decision is written', async () => {
    const kept = nothingKept()
    kept.signals.set(signal, [{ state: 'over', answer: null, answeredBy: null }])
    const record = new KeptRecord()
    const result = await runAgentStep(request(), services(new PlayedModel([asks, says(ANSWER)]), undefined, { ctx: new TestContext(kept), record }))
    expect(result.messages[2]).toMatchObject({ isError: true, text: 'Nobody decided in time.' })
    expect(record.types()).not.toContain('rule.decided')
  })

  test('the time of the run is over before: the step ends', async () => {
    const model = new PlayedModel([asks, says(ANSWER)])
    const result = await runAgentStep({ ...request(), until: new Date('2027-01-04T10:00:00Z') }, services(model))
    expect(result).toMatchObject({ kind: 'failed', code: 'overdue' })
    expect(model.requests).toHaveLength(1)
  })
})

describe('know-how', () => {
  test('is read by its name, whole and not marked as data, because it is a part of the signed package', async () => {
    const { told, events, gateway } = await oneCall('read-skill', { name: 'refund-letters' })
    const { text, isError } = told as Extract<typeof told, { role: 'tool' }>
    expect(isError).toBe(false)
    expect(text).toContain('"Take 20 euros off" means a part.')
    expect(text).not.toContain('<data-')
    expect(events).toEqual([])
    expect(gateway.requests).toEqual([])
  })

  test('that the agent does not have is refused with the names of what there is', async () => {
    const { told } = await oneCall('read-skill', { name: '../../secrets' })
    expect(told).toMatchObject({ isError: true })
  })

  test('without any, there is no such tool', async () => {
    const { model } = await oneCall('get-invoice', { invoiceId: 'R-1' }, request({ skills: [], tools: [] }))
    expect(model.requests[0]!.tools).toEqual([])
    expect(model.requests[0]!.instructions).not.toContain('Know-how')
  })
})

test('a rule, a person, know-how and a read in one step give the same after a stop at every step', async () => {
  const script = () =>
    new PlayedModel([
      says('', calls(['read-skill', { name: 'refund-letters' }], ['get-invoice', { invoiceId: 'R-1' }], ['refund-allowed', { amount: '20.00', status: 'paid' }])),
      says('', calls(['goodwill', { invoiceId: 'R-1' }])),
      says(ANSWER),
    ])
  const bank = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { status: 'paid' }, receipt: 'obs-1' }) })
  const signals = () => new Map([['question:question-read-letter/tool-4', [{ state: 'answered', answer: { allowed: true }, answeredBy: 'lea' }]]])
  const whole = services(script(), bank(), { ctx: new TestContext({ ...nothingKept(), signals: signals() }) })
  const expected = await runAgentStep(request(), whole)
  expect(expected).toMatchObject({ kind: 'done', observationIds: ['obs-1'] })
  // Each model call with its event, a read, a rule, a question and the event of its answer.
  const steps = whole.ctx.kept.steps.size
  expect(steps).toBe(3 * 2 + 4)

  for (const result of ['kept', 'lost'] as const) {
    for (let after = 1; after <= steps; after++) {
      const kept = { ...nothingKept(), signals: signals() }
      const [model, record, questions] = [script(), new KeptRecord(), new PlayedQuestions()]
      await runAgentStep(request(), services(model, bank(), { ctx: new TestContext(kept, { after, result }), record, questions })).catch((error) => {
        if (!(error instanceof ProcessStopped)) throw error
      })
      const again = await runAgentStep(request(), services(model, bank(), { ctx: new TestContext(kept), record, questions }))
      expect({ ...again, use: null }).toEqual({ ...expected, ...withLostCalls(expected, model.requests.length - 3), use: null })
      expect([...record.events]).toEqual([...whole.record.events])
      expect(questions.asked).toHaveLength(1)
    }
  }
})

test('an amount below the minimum of the package is no answer, although a JSON Schema cannot say so', async () => {
  const model = new PlayedModel([says('{"amount":"0.00","reason":"late"}'), says(ANSWER)])
  const result = await runAgentStep(request(), services(model))
  expect(result).toMatchObject({ kind: 'done', output: { amount: '20.00' } })
  expect(result.messages[2]).toMatchObject({ role: 'user', text: expect.stringContaining('amount') })
})
