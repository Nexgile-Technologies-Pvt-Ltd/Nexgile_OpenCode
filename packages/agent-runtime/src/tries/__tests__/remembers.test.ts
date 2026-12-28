/** What an agent remembered and kept in a try stands at its step (#1773). */
import { expect, test } from 'bun:test'
import { TRY_LIMITS, TryStep } from '@nexgile/agent-spec/studio-link'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { KeptEvent } from '../../contracts/index.ts'
import { TrySteps, type StepsOptions } from '../steps.ts'

const AT = '2027-04-12T08:00:00.000Z'
const event = (number: number, more: object) => ({ number, at: AT, event: { version: 1, ...more } }) as unknown as KeptEvent
const used = (number: number, more: object = {}) => event(number, { type: 'memory.used', step: 'read', does: 'recall', memory: null, entries: [], refused: null, input: {}, output: { entries: [] }, ...more })

/** A run with one step, `read`, whose record says this. */
async function stepWith(events: KeptEvent[]): Promise<TryStep> {
  const row = { key: 'read', step: 'read', kind: 'agent', attempt: 1, state: 'running', input: undefined, output: undefined, error: null, costUsd: '0', startedAt: new Date(AT), endedAt: null }
  const options = {
    store: { inArea: async () => ({ run: { id: 'r', costUsd: '0', state: 'running' }, rows: [row] }), load: async () => null },
    record: { async *each() { yield* [event(1, { type: 'step.started', step: 'read' }), ...events] } },
    approvals: { get: async () => null }, questions: { get: async () => null },
  } as unknown as StepsOptions
  const { steps } = await new TrySteps(options, { workflows: {} } as unknown as AgentPackage, { areaId: 'a', runId: 'r', workflow: 'w' }).news()
  return TryStep.parse(JSON.parse(JSON.stringify(steps[0])))
}

test('what was read, what was kept and why something was not kept', async () => {
  const { memory, leftOut } = await stepWith([
    used(2, { entries: ['3.1'], input: { words: 'mail' }, output: { entries: [{ entry: '3.1', text: 'Wants mail.' }] } }),
    used(3, { does: 'remember', entries: ['4.1'], input: { text: 'Is deaf.' }, output: { entry: '4.1' } }),
    used(4, { does: 'remember', refused: 'full', input: { text: 'x'.repeat(TRY_LIMITS.toolValueBytes) }, output: { problem: 'full' } }),
  ])
  expect(leftOut).toBe(0)
  expect(memory).toMatchObject([
    { does: 'recall', entries: ['3.1'], refused: null, input: { value: { words: 'mail' } }, output: { value: { entries: [{ text: 'Wants mail.' }] } } },
    { does: 'remember', entries: ['4.1'], refused: null },
    { does: 'remember', entries: [], refused: 'full', input: { bytes: TRY_LIMITS.toolValueBytes + 11 } },
  ])
})

test('only the newest are told, with the number of the others', async () => {
  const { memory, leftOut } = await stepWith(Array.from({ length: TRY_LIMITS.perStep + 5 }, (_, index) => used(index + 2, { does: 'remember', entries: [`${index + 1}.1`] })))
  expect([memory?.length, leftOut, memory?.[0]!.entries, memory?.at(-1)!.entries]).toEqual([TRY_LIMITS.perStep, 5, ['6.1'], ['105.1']])
})

test('what a model found worth keeping stands there with its sentence, and what became of it', async () => {
  const found = (number: number, more: object) => event(number, { type: 'memory.proposed', step: 'read', memory: null, without: null, facts: [], output: {}, ...more })
  const { proposed } = await stepWith([found(2, {
    facts: [{ as: 'try' }, { as: 'left_out', why: 'no_sentence' }],
    output: { facts: [{ kind: 'How', text: 'Wants paper.', sentence: 'On paper, please.', place: 'letter' }, { kind: 'How', text: 'x'.repeat(5_000), sentence: 'I am rich.' }] },
  })])
  expect(proposed).toEqual({ without: null, facts: [{ kind: 'How', text: 'Wants paper.', sentence: 'On paper, please.', as: 'try', why: null }, { kind: 'How', text: 'x'.repeat(TRY_LIMITS.text), sentence: 'I am rich.', as: 'left_out', why: 'no_sentence' }] })
  expect((await stepWith([found(2, { without: 'answer_cut' })])).proposed).toEqual({ without: 'answer_cut', facts: [] })
  // a package that proposes nothing, and a Runtime from before
  expect((await stepWith([used(2)])).proposed).toBeUndefined()
})
