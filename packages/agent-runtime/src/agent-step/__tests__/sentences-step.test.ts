import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Json, questionSignal, type RunEvent } from '../../contracts/index.ts'
import { type AgentStepRequest, type OtherAnswer, type OtherHelper, runAgentStep, type StepHelper } from '../index.ts'
import type { StepSources } from '../sentences-step.ts'
import { JudgingModel, type Knows } from './judging.ts'
import { calls, fails, KeptRecord, nothingKept, PlayedGateway, PlayedQuestions, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const LETTER = 'Dear Ms Weber,\n\nwe pay back EUR 129.00 for invoice R-1. The money is there within two days.\n\nKind regards'
const OUTPUT = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
const invoice = { number: 'R-1', customer: 'Ms Petra Weber', total: '129.00', currency: 'EUR', state: 'the goods came back' }
const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: invoice, receipt: 'seen-1' }) as never })
const KNOWS: Knows = { 'we pay back': ['129.00', 'came back'], 'The money is there': null }
const read = says('', calls(['get-invoice', { number: 'R-1' }]))
const letter = (text: string) => says(JSON.stringify({ letter: text }))
const PERSON: StepSources = { least: '0.8', below: 'person', model: 'small' }

const request = (sources: StepSources | null = PERSON, more: Partial<AgentStepRequest> = {}): AgentStepRequest => {
  const { agent, ...of } = stepRequest({ tools: [readInvoice], output: OUTPUT, outputSchema: OUTPUT as never, ...(sources && { sources }) })
  return { ...of, agent, ...more }
}
const checked = (record: KeptRecord) => [...record.events.values()].filter((event): event is Extract<RunEvent, { type: 'sentences.checked' }> => event.type === 'sentences.checked')

/** The step in two lives of the process: it ends while it waits for the person, whose answer is there in the second one. */
async function answered(answer: Json, { model = new JudgingModel([read, letter(LETTER)], KNOWS), of = request(), state = 'answered' }: { model?: JudgingModel; of?: AgentStepRequest; state?: string } = {}) {
  const [kept, record, questions] = [nothingKept(), new KeptRecord(), new PlayedQuestions()]
  const life = () => services(model, gateway(), { ctx: new TestContext(kept), record, questions })
  await expect(runAgentStep(of, life())).rejects.toThrow()
  const [asked] = questions.asked
  expect(asked).toBeDefined()
  kept.signals.set(questionSignal(`question-${asked!.requestKey}`), [{ state, answer, answeredBy: state === 'answered' ? 'person-1' : null }])
  const result = await runAgentStep(of, life())
  return { result, record, asked: asked!, model }
}

describe('the sentences of an answer', () => {
  test('without the option nobody looks at them, and no model is asked', async () => {
    const model = new JudgingModel([read, letter(LETTER)], KNOWS)
    const parts = services(model, gateway())
    const result = await runAgentStep(request(null), { ...parts })
    expect(result).toMatchObject({ kind: 'done', output: { letter: LETTER } })
    expect(model.judged).toHaveLength(0)
    expect(checked(parts.record)).toEqual([])
    expect(result.things).toEqual([])
  })

  test('that all have a source: the answer goes on, and the record has each one with its passages', async () => {
    const text = 'We pay back EUR 129.00 for invoice R-1.\n\nKind regards'
    const model = new JudgingModel([read, letter(text)], { 'We pay back': ['129.00', 'came back'] })
    const parts = services(model, gateway())
    const result = await runAgentStep(request(), parts)
    expect(result).toMatchObject({ kind: 'done', output: { letter: text }, sentences: { share: { claims: 1, held: 1, percent: 100, least: '0.8' }, without: null } })
    const [event, ...more] = checked(parts.record)
    expect(more).toEqual([])
    expect(event).toMatchObject({ step: 'check', answer: 1, claims: 1, held: 1, percent: 100, least: '0.8', below: 'person', became: 'enough', person: null, without: null })
    const { texts, sentences, passages, sources } = event!.output
    expect(texts).toEqual([{ field: 'letter', text }])
    expect(sentences.map(({ start, end, is }) => [text.slice(start, end), is])).toEqual([['We pay back EUR 129.00 for invoice R-1.', 'held'], ['Kind regards', 'nothing']])
    expect(sentences[0]!.by.map((at) => passages[at]!.quote)).toEqual(['number: R-1, customer: Ms Petra Weber, total: 129.00, currency: EUR, state: the goods came back'])
    expect(sources).toEqual([{ kind: 'read', title: 'get-invoice: R-1', tool: 'read:get-invoice', receipt: 'seen-1' }])
  })

  test('are judged by the model that the package names, once, and that costs the step', async () => {
    const model = new JudgingModel([read, letter('We pay back EUR 129.00.')], { 'We pay back': '129.00' })
    const { result } = { result: await runAgentStep(request(), services(model, gateway())) }
    expect(model.judged.map(({ role, tools, messages }) => [role, tools.length, messages.length])).toEqual([['small', 0, 1]])
    expect(result.costUsd).toBe('0.00022')
    expect(result.use.modelCalls).toBe(3)
  })
})

describe('too few of them have a source', () => {
  test('a person hears which ones, lets it go as it is, and the record has both', async () => {
    const { result, record, asked } = await answered({ answer: 'go' })
    expect(result).toMatchObject({ kind: 'done', output: { letter: LETTER } })
    expect(asked).toMatchObject({ requestKey: 'check/sentences-1', title: 'May the answer of "refund-agent" go on? 1 of its 2 sentences has no source.', people: { role: 'approver', standInRole: 'administrator', deadline: '2027-01-05T09:00:00.000Z', end: '2027-01-06T09:00:00.000Z' } })
    expect(asked.text).toBe(
      `50 % of the sentences have a source. The package wants 80 %, so a person decides before the answer goes on.\n\nNo source says this:\n1. The money is there within two days.\n   No source says "two days".\n\nThe whole answer:\nletter:\n${LETTER}`,
    )
    expect(asked.form).toMatchObject({ properties: { answer: { enum: ['go', 'without', 'stop'] }, take_out: { type: 'array', items: { enum: ['1'] } } }, required: ['answer'] })
    expect(asked.details).toMatchObject({ take_out: { options: { 1: '1. The money is there within two days.' } } })
    expect(checked(record).map(({ became, person, percent }) => [became, person, percent])).toEqual([['asks', null, 50], ['let_go', 'person-1', 50]])
  })

  for (const ticked of [{ take_out: ['1'] }, {}])
    test(`the person takes the sentence out${'take_out' in ticked ? '' : ', and has ticked none, which means all of them'}: the letter goes on without it`, async () => {
      const { result, record } = await answered({ answer: 'without', ...ticked } as Json)
      const without = LETTER.replace(' The money is there within two days.', '')
      expect(result).toMatchObject({ kind: 'done', output: { letter: without }, sentences: { share: { claims: 1, held: 1, percent: 100 } } })
      const events = checked(record)
      expect(events.map(({ became, person, percent }) => [became, person, percent])).toEqual([['asks', null, 50], ['taken_out', 'person-1', 100]])
      const { texts, sentences } = events[1]!.output
      expect(texts).toEqual([{ field: 'letter', text: without }])
      expect(sentences.map(({ start, end, is }) => [without.slice(start, end), is])).toEqual([['Dear Ms Weber,', 'nothing'], ['we pay back EUR 129.00 for invoice R-1.', 'held'], ['Kind regards', 'nothing']])
    })

  test('the person takes out only one of two', async () => {
    const text = 'We pay back EUR 129.00. You get a voucher too. The money comes on Friday.'
    const model = new JudgingModel([read, letter(text)], { 'We pay back': '129.00', 'You get a voucher': null, 'The money comes': null })
    const { result, record, asked } = await answered({ answer: 'without', take_out: ['2'] }, { model })
    expect(asked.title).toContain('2 of its 3 sentences have no source')
    expect(result).toMatchObject({ kind: 'done', output: { letter: 'We pay back EUR 129.00. You get a voucher too.' } })
    expect(checked(record)[1]).toMatchObject({ became: 'taken_out', claims: 2, held: 1, percent: 50 })
  })

  test('the person stops it: the step fails, and says how many it was', async () => {
    const { result, record } = await answered({ answer: 'stop' })
    expect(result).toMatchObject({ kind: 'failed', code: 'not_sourced', message: 'A person has said that the answer does not go on: 1 of 2 sentences of the answer has no source.' })
    expect(checked(record).map(({ became, person }) => [became, person])).toEqual([['asks', null], ['stopped', 'person-1']])
  })

  for (const state of ['over', 'withdrawn'])
    test(`nobody answers (${state}): no answer is no yes`, async () => {
      const { result, record } = await answered(null, { state })
      expect(result).toMatchObject({ kind: 'failed', code: 'not_sourced', message: 'Nobody has let the answer go on in time: 1 of 2 sentences of the answer has no source.' })
      expect(checked(record)[1]).toMatchObject({ became: 'stopped', person: null })
    })

  test('an answer that the form does not know is no yes either', async () => {
    const { result } = await answered({ answer: 'yes' })
    expect(result).toMatchObject({ kind: 'failed', code: 'not_sourced' })
  })

  test('the time of the run is over before', async () => {
    const [record, questions] = [new KeptRecord(), new PlayedQuestions()]
    const result = await runAgentStep(request(PERSON, { until: new Date('2027-01-04T10:00:00Z') }), services(new JudgingModel([read, letter(LETTER)], KNOWS), gateway(), { record, questions }))
    expect(result).toMatchObject({ kind: 'failed', code: 'overdue' })
  })

  test('nothing would be left of the answer: nobody is offered to take it out', async () => {
    const { asked } = await answered({ answer: 'stop' }, { model: new JudgingModel([read, letter('The money is there within two days.')], KNOWS) })
    expect(asked.form).toMatchObject({ properties: { answer: { enum: ['go', 'stop'] } } })
    expect((asked.form as { properties: object }).properties).not.toHaveProperty('take_out')
  })

  test('say_so: it goes on, and the record says which ones', async () => {
    const parts = services(new JudgingModel([read, letter(LETTER)], KNOWS), gateway())
    const result = await runAgentStep(request({ ...PERSON, below: 'say_so' }), parts)
    expect(result).toMatchObject({ kind: 'done', output: { letter: LETTER }, sentences: { share: { percent: 50 } } })
    expect(checked(parts.record).map(({ became }) => became)).toEqual(['said'])
    expect((parts.questions as PlayedQuestions).asked).toEqual([])
  })

  test('exactly as many as the package wants are enough', async () => {
    const parts = services(new JudgingModel([read, letter(LETTER)], KNOWS), gateway())
    expect(await runAgentStep(request({ ...PERSON, least: '0.5' }), parts)).toMatchObject({ kind: 'done' })
    expect(checked(parts.record)).toMatchObject([{ became: 'enough', percent: 50 }])
  })
})

describe('try_again', () => {
  const AGAIN: StepSources = { ...PERSON, below: 'try_again' }

  test('the agent hears the sentences once, and its second answer goes on', async () => {
    const better = 'We pay back EUR 129.00.'
    const model = new JudgingModel([read, letter(LETTER), letter(better)], { ...KNOWS, 'We pay back': '129.00' })
    const parts = services(model, gateway())
    expect(await runAgentStep(request(AGAIN), parts)).toMatchObject({ kind: 'done', output: { letter: better } })
    expect(checked(parts.record).map(({ answer, became }) => [answer, became])).toEqual([[1, 'again'], [2, 'enough']])
    const told = model.requests.at(-1)!.messages.at(-1)!
    expect(told).toMatchObject({ role: 'user' })
    expect(told.text).toStartWith('Nothing that you have read says these sentences of your answer:\n- "The money is there within two days." No source says "two days".\n\nWrite the whole answer again.')
  })

  test('it may read more first, and that counts', async () => {
    const more = new PlayedGateway({ 'get-invoice': ({ input }) => ({ kind: 'done', output: input.number === 'R-1' ? invoice : { number: 'R-2', note: 'The bank needs two days for it' }, receipt: `seen-${String(input.number)}` }) as never })
    const model = new JudgingModel([read, letter(LETTER), says('', calls(['get-invoice', { number: 'R-2' }])), letter(LETTER)], { ...KNOWS, 'The money is there': 'needs two days' })
    const parts = services(model, more)
    expect(await runAgentStep(request(AGAIN), parts)).toMatchObject({ kind: 'done', output: { letter: LETTER } })
    expect(checked(parts.record).map(({ became }) => became)).toEqual(['again', 'enough'])
  })

  test('once and not twice: then a person decides', async () => {
    const { result, record } = await answered({ answer: 'go' }, { model: new JudgingModel([read, letter(LETTER), letter(LETTER)], KNOWS), of: request(AGAIN) })
    expect(result.kind).toBe('done')
    expect(checked(record).map(({ answer, became }) => [answer, became])).toEqual([[1, 'again'], [2, 'asks'], [2, 'let_go']])
  })

  test('its calls are used up: a person decides at once', async () => {
    const of = request(AGAIN)
    of.agent.limits = { ...of.agent.limits, modelCalls: 2 }
    const { result, record } = await answered({ answer: 'go' }, { of })
    expect(result.kind).toBe('done')
    expect(checked(record).map(({ became }) => became)).toEqual(['asks', 'let_go'])
  })
})

describe('the model that judges does not answer', () => {
  const away = () => new JudgingModel([read, letter('We pay back EUR 129.00.')], {}, () => fails('refused' as never))

  test('person: a person decides, and hears that nobody has looked at the meaning', async () => {
    const { asked, record, result } = await answered({ answer: 'go' }, { model: away() })
    expect(result.kind).toBe('done')
    expect(asked.text).toContain('The model that compares the meaning could not be asked, so sentences may be here that have a source.')
    expect(checked(record)[0]).toMatchObject({ became: 'asks', claims: 1, held: 0, without: 'refused' })
  })

  test('try_again: nobody knows what to write anew, so a person decides', async () => {
    const { record } = await answered({ answer: 'go' }, { model: away(), of: request({ ...PERSON, below: 'try_again' }) })
    expect(checked(record).map(({ became }) => became)).toEqual(['asks', 'let_go'])
  })

  test('say_so: the answer goes on and says so', async () => {
    const parts = services(away(), gateway())
    expect(await runAgentStep(request({ ...PERSON, below: 'say_so' }), parts)).toMatchObject({ kind: 'done', sentences: { without: 'refused', output: { sentences: [{ is: 'unknown' }] } } })
  })

  test('an answer that nobody can read: the model hears it once, and then it counts as none', async () => {
    const model = new JudgingModel([read, letter('We pay back EUR 129.00.')], { 'We pay back': '129.00' }, (_request, times) => (times === 1 ? says('All of it is right.') : undefined))
    expect(await runAgentStep(request(), services(model, gateway()))).toMatchObject({ kind: 'done', sentences: { share: { percent: 100 } } })
    expect(model.judged[1]!.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user'])
    const never = new JudgingModel([read, letter('We pay back EUR 129.00.')], {}, () => says('All of it is right.'))
    const { record } = await answered({ answer: 'go' }, { model: never })
    expect(checked(record)[0]).toMatchObject({ without: 'answer_invalid' })
    expect(never.judged).toHaveLength(2)
  })

  test('a wrong number needs no model at all', async () => {
    const model = new JudgingModel([read, letter('We pay back EUR 192.00.')], {}, () => fails('refused' as never))
    const { record } = await answered({ answer: 'stop' }, { model })
    expect(model.judged).toHaveLength(0)
    expect(checked(record)[0]).toMatchObject({ without: null, output: { sentences: [{ is: 'none', missing: ['EUR 192.00'] }] } })
  })
})

test('what the agent of another package answers is a source, with the name of that agent, and what it says when it fails is none', async () => {
  const text = 'The customer pays 12 invoices a year in time.\n\nKind regards'
  const asks = async (answer: OtherAnswer) => {
    const model = new JudgingModel([says('', calls(['credit-expert', { customerId: 'C-1' }])), letter(text)], { 'The customer pays': ['12'] })
    const { agent, ...of } = request()
    const expects = { input: { type: 'object', properties: { customerId: { type: 'string' } }, required: ['customerId'] }, output: { type: 'object', properties: { why: { type: 'string' } }, required: ['why'] } } as unknown as OtherHelper['expects']
    const helper: StepHelper = { agentId: 'credit-check/credit-expert', name: 'credit-expert', description: 'Knows who pays.', input: expects.input as never, takes: expects.input, writes: false, handsOver: [], other: { package: 'credit-check', release: '^3.2', agent: 'credit-expert', expects } }
    const parts = services(model, gateway())
    const result = await runAgentStep({ ...of, agent: { ...agent, team: { helpers: [helper], atOnce: 1 } }, asksOther: async () => answer }, parts).catch(() => null)
    return { result, events: checked(parts.record) }
  }
  const { result, events } = await asks({ kind: 'done', runId: 'run-2', observationIds: [], output: { why: '12 invoices a year, all paid in time.' } })
  expect(result).toMatchObject({ kind: 'done', output: { letter: text } })
  expect(events[0]).toMatchObject({ claims: 1, held: 1, became: 'enough' })
  expect(events[0]!.output.sources).toEqual([{ kind: 'read', title: 'credit-check/credit-expert', tool: null, receipt: null }])
  // nobody has told the agent that, so a person decides
  const failed = await asks({ kind: 'failed', runId: 'run-2', observationIds: [], code: 'run_failed', message: '12 invoices.' })
  expect(failed.events[0]).toMatchObject({ claims: 1, held: 0 })
})

test('after a stop at any place, the step goes on and asks nobody twice', async () => {
  const clean = await answered({ answer: 'without' })
  const steps = [...Array(14).keys()].map((n) => n + 1)
  for (const result of ['kept', 'lost'] as const)
    for (const after of steps) {
      const [kept, record, questions] = [nothingKept(), new KeptRecord(), new PlayedQuestions()]
      const model = new JudgingModel([read, letter(LETTER)], KNOWS)
      const life = (stop: ConstructorParameters<typeof TestContext>[1]) => services(model, gateway(), { ctx: new TestContext(kept, stop), record, questions })
      let ended
      for (let lives = 0; lives < 6 && !ended; lives++) {
        ended = await runAgentStep(request(), life(lives === 0 ? { after, result } : null)).catch(() => undefined)
        const [asked] = questions.asked
        const name = questionSignal(`question-${asked?.requestKey}`)
        if (asked && !kept.signals.has(name)) kept.signals.set(name, [{ state: 'answered', answer: { answer: 'without' }, answeredBy: 'person-1' }])
      }
      expect({ after, result, output: ended?.kind === 'done' && ended.output }).toEqual({ after, result, output: clean.result.kind === 'done' && clean.result.output })
      expect(checked(record)).toEqual(checked(clean.record))
      expect(questions.asked).toHaveLength(1)
    }
})
