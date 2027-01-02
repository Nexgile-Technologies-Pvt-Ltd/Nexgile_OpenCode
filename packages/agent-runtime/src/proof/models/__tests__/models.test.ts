/** The check of a model against made-up vendors: every kind of connection, what a vendor does wrong, and the count of tokens read a second time. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MARKER } from '../../../models/__tests__/setup.ts'
import { type ConnectionSettings, endOfModel, type ModelChoice } from '../../../models/index.ts'
import { CONTEXT, goodModel, type Kind, KINDS, modelToProve, usageOf } from '../../__tests__/to-prove/models.ts'
import { goodAtTheTest, type MadeUpVendors, type SeenRequest, startVendors } from '../../../testing/vendors.ts'
import { Proof } from '../../proof.ts'
import type { ProofReport, StepResult } from '../../results.ts'
import { modelPlan } from '../plan.ts'
import { countIn } from '../vendor-count.ts'

let vendors: MadeUpVendors
beforeAll(async () => { vendors = await startVendors() })
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

async function prove(kind: Kind, { mayCost = false, mostCalls = 12, ...more }: { mayCost?: boolean; mostCalls?: number; chosen?: Partial<ModelChoice>; today?: string } = {}): Promise<ProofReport> {
  return new Proof(modelPlan({ door: await modelToProve(vendors, kind, more), mayCost, mostCalls }), { patienceMs: 0 }).run()
}
const states = ({ results }: ProofReport): Record<string, string> => Object.fromEntries(results.map(({ step, state, why }) => [step, why ?? state]))
const at = ({ results }: ProofReport, step: string): StepResult => results.find((one) => one.step === step)!

describe('a model that does everything', () => {
  test.each([...KINDS])('%s: each step works, and our count of its tokens is that of its maker', async (kind) => {
    vendors.otherwise = goodModel
    const report = await prove(kind, { mayCost: true })
    expect(vendors.refused).toEqual([])
    expect(states(report)).toEqual({ answer: 'works', tool: 'works', shape: 'works', stream: 'works', picture: 'works', longest: 'works', too_long: 'works', busy: 'not_busy', tokens: 'works', no_key: 'has_key', ends: 'not_said' })
    const { ours, theirs, apart, calls } = at(report, 'tokens').facts as Record<string, number>
    expect({ apart, isSame: ours === theirs, isMany: calls! > 12 }).toEqual({ apart: 0, isSame: true, isMany: true })
    expect(at(report, 'longest').facts.tokens).toBeGreaterThan(CONTEXT * 0.85)
    expect(at(report, 'longest').facts.tokens).toBeLessThan(CONTEXT)
    // neither a key nor a word of a question or of an answer
    expect(JSON.stringify(report)).not.toMatch(new RegExp(`${MARKER}|cedar|ready|remember`, 'i'))
  })
})

describe('what a model or its maker does wrong', () => {
  const asks = (request: SeenRequest, words: string): boolean => JSON.stringify(request.body).includes(words)

  test('a wrong key: the check ends with the first question and says why', async () => {
    vendors.otherwise = () => ({ kind: 'error', status: 401, message: 'Incorrect API key provided' })
    const report = await prove('chat')
    expect(at(report, 'answer')).toMatchObject({ state: 'not_tried', why: 'sign_in' })
    expect(report.results.filter(({ state }) => state === 'works')).toEqual([])
  })

  test('without the word of somebody nothing is asked that costs more', async () => {
    vendors.otherwise = goodModel
    const report = await prove('chat')
    expect(states(report)).toMatchObject({ longest: 'costs', too_long: 'costs', busy: 'costs', tokens: 'works' })
    expect(at(report, 'tokens').facts.calls).toBeLessThan(12)
  })

  test('its maker takes no more questions for a while: how long it waited, and no question is lost', async () => {
    // ten ask at once, and three of them are refused side by side. One after the other would be a maker that takes nothing for longer than it says
    let short = 0
    const three = Promise.withResolvers<void>()
    vendors.otherwise = (request) => {
      if (!asks(request, 'Say \\"yes\\"') || ++short <= 5 || short > 8) return goodModel(request)
      if (short === 8) three.resolve()
      return { kind: 'error', status: 429, message: 'Rate limit reached', headers: { 'retry-after': '7' }, after: three.promise }
    }
    const busy = at(await prove('chat', { mayCost: true, mostCalls: 40 }), 'busy')
    expect(busy).toMatchObject({ state: 'works', facts: { asked_to_wait_ms: 7_000 } })
    expect(busy.facts.calls).toBeLessThan(40)
  })

  test('questions that are refused again and again are named', async () => {
    let short = 0
    vendors.otherwise = (request) => (asks(request, 'Say \\"yes\\"') && ++short > 5 ? { kind: 'error', status: 429, message: 'Rate limit reached' } : goodModel(request))
    expect(at(await prove('anthropic', { mayCost: true, mostCalls: 20 }), 'busy')).toMatchObject({ state: 'differs', differs: [{ what: 'refusal', ours: 'an answer after a while' }] })
  })

  test('a server that cuts a long text without a word, and a model that no longer knows its beginning', async () => {
    vendors.otherwise = (request) => (asks(request, 'Remember the word') ? { kind: 'text', text: ['I do not know'], usage: usageOf(request) } : goodModel(request))
    const report = await prove('chat', { mayCost: true, mostCalls: 1 })
    expect(at(report, 'longest').differs.map(({ what }) => what)).toEqual(['not_found'])
    expect(at(report, 'too_long').differs.map(({ what }) => what)).toEqual(['taken'])
  })

  test('a model that calls no tool, and one whose settings say that it sees nothing', async () => {
    vendors.otherwise = (request) => (goodAtTheTest(request)?.kind === 'tool' ? { kind: 'text', text: ['I would look it up'], usage: usageOf(request) } : goodModel(request))
    expect(states(await prove('responses', { chosen: { sees: false } }))).toMatchObject({ answer: 'works', tool: 'differs', picture: 'not_there' })
  })

  test('a model that its maker takes away tomorrow is named with its day, and one that ends next year is not', async () => {
    vendors.otherwise = goodModel
    const known = 'claude-opus-4-5'
    const { day } = endOfModel({ kind: 'anthropic' } as ConnectionSettings, known)!
    const before = (days: number): string => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10)
    const tomorrow = await prove('anthropic', { chosen: { knownAs: known }, today: before(1) })
    expect(at(tomorrow, 'ends')).toMatchObject({ state: 'differs', because: day, facts: { days: 1 }, differs: [{ what: 'ends', theirs: '1 days' }] })
    expect(states(tomorrow)).toMatchObject({ answer: 'works', tool: 'works' })
    expect(at(await prove('anthropic', { chosen: { knownAs: known }, today: before(400) }), 'ends')).toMatchObject({ state: 'works', facts: { days: 400 } })
  })

  test('a region that does not have the model: the check ends with the first question and says that the model is not there', async () => {
    vendors.otherwise = () => ({ kind: 'error', status: 404, message: 'Publisher Model `projects/acme/locations/europe-west1/publishers/google/models/made-up-1` was not found or your project does not have access to it.' })
    const report = await prove('vertex')
    expect(at(report, 'answer')).toMatchObject({ state: 'refused', because: 'model_gone' })
    expect(report.results.filter(({ state }) => state === 'works')).toEqual([])
    expect(JSON.stringify(report)).not.toContain('acme')
  })

  test('a count that is not that of the maker is shown for each call, with the difference of all', () => {
    // of each maker, one piece as its documentation shows it
    expect(countIn('data: {"choices":[],"usage":{"prompt_tokens":800,"completion_tokens":12,"total_tokens":812,"prompt_tokens_details":{"cached_tokens":640}}}')).toEqual({ input: 800, output: 12 })
    expect(countIn('{"type":"response.completed","response":{"usage":{"input_tokens":800,"input_tokens_details":{"cached_tokens":640},"output_tokens":12,"total_tokens":812}}}')).toEqual({ input: 800, output: 12 })
    expect(countIn('{"message":{"usage":{"input_tokens":160,"cache_read_input_tokens":600,"cache_creation_input_tokens":40,"output_tokens":1}}}\n{"type":"message_delta","usage":{"output_tokens":12}}')).toEqual({ input: 800, output: 12 })
    expect(countIn('{"metadata":{"usage":{"inputTokens":160,"cacheReadInputTokens":600,"cacheWriteInputTokens":40,"outputTokens":12,"totalTokens":812}}}')).toEqual({ input: 800, output: 12 })
    expect(countIn('{"usageMetadata":{"promptTokenCount":800,"cachedContentTokenCount":640,"candidatesTokenCount":5,"thoughtsTokenCount":7,"totalTokenCount":812}}')).toEqual({ input: 800, output: 12 })
    expect(countIn('{"error":{"message":"no \\"usage\\": {"}}')).toBeNull()
  })

  test('the difference stands in the report', async () => {
    const door = { system: 'x', title: 'x', sees: false, contextTokens: null, isKeyless: true, ends: { day: '2027-03-01', isFixed: true }, today: '2027-01-31' }
    let calls = 0
    const usage = { input: 700, cacheRead: 100, cacheWrite: 0, output: 12, estimated: false }
    const model = { connection: 'x', model: 'x', version: 'x-2027-01-01' }
    const report = await new Proof(modelPlan({
      mayCost: false,
      door: {
        ...door, seen: () => Promise.resolve(Array.from({ length: calls }, (_, at) => ({ status: 200, waitMs: null, count: { input: 800, output: at === 0 ? 15 : 12 } }))),
        ask: () => () => { calls++; return Promise.resolve({ kind: 'answer', ended: 'finished', message: { role: 'assistant', text: 'ready', toolCalls: [] }, model, usage, costUsd: null, tries: [] } as never) },
      },
    }), { patienceMs: 0 }).run()
    const { facts, differs, state } = at(report, 'tokens')
    expect({ state, facts, last: differs.at(-1) }).toEqual({ state: 'differs', facts: { calls, ours: calls * 812, theirs: calls * 812 + 3, apart: 3 }, last: { what: 'count', at: `call ${calls}`, ours: '812', theirs: '815' } })
    // it signs in without a key, and its maker takes it away in a month
    expect(at(report, 'no_key').state).toBe('works')
    expect(at(report, 'ends')).toMatchObject({ state: 'differs', because: '2027-03-01', facts: { days: 29 }, differs: [{ what: 'ends' }] })
    expect(report.version).toBe('x-2027-01-01')
  })
})
