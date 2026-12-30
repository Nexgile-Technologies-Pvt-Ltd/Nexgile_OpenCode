/** What a step writes about each call of a model since calls are measured, and what a model has thought, for the areas that keep it (SEE-1). */
import { describe, expect, test } from 'bun:test'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { ModelAnswer, ModelMeasured, RunEvent } from '../../contracts/index.ts'
import { checkEvent } from '../../record/event-schemas.ts'
import { runAgentStep } from '../index.ts'
import { calls, fails, GOOD, nothingKept, PlayedGateway, PlayedModel, ProcessStopped, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const MODEL = { connection: 'made-up', model: 'm-1' }
const measured: ModelMeasured = {
  beganAt: '2027-01-04T09:00:00.000Z', ms: 2_300, sentMs: 4, firstPieceMs: 610, firstWordMs: 900, writingMs: 1_400, words: 63, thinking: 412, thinkingUsd: '0.0041', cached: null, savedUsd: null, stopped: 'end_turn', tries: [{ ...MODEL, failure: null }],
}
interface Thought {
  type: 'thinking'
  thinking: string
  redacted?: true
}
/** An answer with a thought before it, as the client gives it to a role that keeps what its model thinks. */
function thinks(thought: string | readonly Thought[], answer: ModelAnswer = says(GOOD), more: object = { keepsThinking: true }): ModelAnswer {
  if (answer.kind !== 'answer') throw new Error('Only an answer has a thought before it.')
  const parts = [...(typeof thought === 'string' ? [{ type: 'thinking', thinking: thought }] : thought), { type: 'text', text: answer.message.text }]
  return { ...answer, message: { ...answer.message, vendor: { ...MODEL, api: 'x', parts, tokens: null, countedFor: '' } }, measured, ...more } as unknown as ModelAnswer
}
const called = (events: Iterable<RunEvent>) => [...events].filter((event) => event.type === 'model.called')
const thoughts = (events: Iterable<RunEvent>) => [...events].flatMap((event) => (event.type === 'model.thought' ? [event] : []))

async function run(script: ModelAnswer[], more: Parameters<typeof services>[2] = {}) {
  const model = new PlayedModel(script)
  const gateway = new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { status: 'open' }, receipt: 'seen' }) })
  const parts = services(model, gateway, more)
  const result = await runAgentStep(stepRequest({ tools: [readInvoice] }), parts)
  const events = [...parts.record.events.values()]
  for (const event of events) checkEvent(event)
  return { result, events, parts }
}

describe('a measured call', () => {
  test('has its times in the record, beside what a call had before', async () => {
    const passedOver = [{ connection: 'house', model: 'm-0', reason: 'limit' as const, since: null }]
    const { events } = await run([{ ...says('', calls(['get-invoice', { number: 'R-1' }])), measured, passedOver }, { ...says(GOOD), measured }])
    const plain = { type: 'model.called', v: 5, step: 'decide', role: 'main', model: { ...MODEL, version: 'm-1-2027' }, costUsd: '0.0001', failure: null, usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, estimated: false }, measured }
    expect(called(events).map((event) => ({ ...event, step: 'decide', role: 'main' }))).toEqual([{ ...plain, passedOver }, plain] as unknown as ReturnType<typeof called>)
    // a field that says nothing is not there: whoever counts looks for the level
    for (const event of called(events)) expect([Object.hasOwn(event, 'level'), Object.hasOwn(event, 'normalUsd')]).toEqual([false, false])
  })

  test('that did not come to an answer has them too, and so has the model that was left', async () => {
    const left = { model: { connection: 'house', model: 'm-0', version: null }, failure: 'broken_answer' as const, usage: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0, estimated: true }, costUsd: '0.00004', restUsd: '0.00006', measured: { ...measured, ms: 700, firstWordMs: null, words: 0 } }
    const { events } = await run([{ ...fails('server_error'), measured: { ...measured, stopped: null } } as ModelAnswer, { ...says(GOOD), measured, left } as ModelAnswer])
    expect(called(events).every((event) => event.v === 5)).toBe(true)
    const { events: others } = await run([{ ...says(GOOD), measured, left } as ModelAnswer])
    expect(called(others).map((event) => (event.v === 5 ? [event.model!.model, event.measured.ms, event.failure, event.costUsd] : event))).toEqual([['m-0', 700, 'broken_answer', '0.00004'], ['m-1', 2_300, null, '0.00006']])
  })

  test('of an area without it stands there as before', async () => {
    const { events } = await run([says(GOOD)])
    expect(called(events).map(({ v }) => v)).toEqual([1])
    expect(JSON.stringify(events)).not.toMatch(/measured|thought/)
  })
})

describe('what a model has thought', () => {
  test('is kept only when the area says so, and only what a person can read', async () => {
    expect(thoughts((await run([thinks('It is open.', says(GOOD), {})])).events)).toEqual([])
    expect(thoughts((await run([thinks('It is open.')])).events)).toEqual([{ type: 'model.thought', v: 1, step: expect.any(String), role: expect.any(String), text: 'It is open.', isCut: false }])
    // two thoughts, one of which the vendor shows only as a sign, and one that is empty
    const several: Thought[] = [{ type: 'thinking', thinking: 'First this.' }, { type: 'thinking', thinking: 'c2VjcmV0', redacted: true }, { type: 'thinking', thinking: ' \n' }, { type: 'thinking', thinking: 'Then that.\n' }]
    expect(thoughts((await run([thinks(several)])).events).map(({ text }) => text)).toEqual(['First this.\n\nThen that.'])
    expect(thoughts((await run([thinks([{ type: 'thinking', thinking: '', redacted: true }])])).events)).toEqual([])
    expect(thoughts((await run([{ ...says(GOOD), measured, keepsThinking: true } as ModelAnswer])).events)).toEqual([])
  })

  test('stands behind each call that had one', async () => {
    const { events } = await run([thinks('I have to look.', says('', calls(['get-invoice', { number: 'R-1' }]))), thinks('It is open.')])
    expect(events.filter(({ type }) => type.startsWith('model.')).map((event) => (event.type === 'model.thought' ? event.text : event.type))).toEqual(['model.called', 'I have to look.', 'model.called', 'It is open.'])
  })

  test('that is very long is cut, and never in the middle of a sign', async () => {
    const [cut] = thoughts((await run([thinks(`${'x'.repeat(99_999)}🙂 and more`)])).events)
    expect([cut!.text!.length, cut!.text!.endsWith('x'), cut!.isCut]).toEqual([99_999, true, true])
    const [whole] = thoughts((await run([thinks('x'.repeat(100_000))])).events)
    expect([whole!.text!.length, whole!.isCut]).toEqual([100_000, false])
  })

  test('goes past the rules of the area, as an answer does that a person reads', async () => {
    const withRules = (does: string) => createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { to_system: { iban: does } } }) })
    const thought = 'The account is DE89 3704 0044 0532 0130 00.'
    expect(thoughts((await run([thinks(thought)], { content: withRules('hide') })).events)[0]!.text).toMatch(/^The account is \[iban 1 [a-z]{5}\]\.$/)
    const { result, events } = await run([thinks(thought)], { content: withRules('refuse') })
    // the answer itself has nothing in it that would hold it back
    expect(result.kind).toBe('done')
    expect(thoughts(events).map(({ text, isCut }) => [text, isCut])).toEqual([[null, false]])
    expect(JSON.stringify(events)).not.toContain('3704')
    expect(events.some((event) => event.type === 'content.checked')).toBe(true)
  })

  test('is written once, whenever the process stops', async () => {
    const whole = await run([thinks('It is open.')])
    const steps = whole.parts.ctx.kept.steps.size
    for (let after = 1; after <= steps; after++) {
      for (const result of ['kept', 'lost'] as const) {
        const kept = nothingKept()
        const model = new PlayedModel([thinks('It is open.')])
        const first = services(model, undefined, { ctx: new TestContext(kept, { after, result }) })
        const request = stepRequest({ tools: [readInvoice] })
        await runAgentStep(request, first).catch((err: unknown) => {
          if (!(err instanceof ProcessStopped)) throw err
        })
        const second = services(model, undefined, { ctx: new TestContext(kept), record: first.record })
        expect((await runAgentStep(request, second)).kind).toBe('done')
        expect([after, result, thoughts(second.record.events.values()).length, called(second.record.events.values()).filter((event) => event.failure === null).length]).toEqual([after, result, 1, 1])
      }
    }
  })
})
