/** What the agents of a run have given, for the page that shows where it stands in a scan. */
import { expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { valuesOfAgents } from '../agent-values.ts'
import { views, wordsFor } from './made-up.ts'

const step = (id: string, kind: string, output: unknown, result = 'done'): RunEvent[] => [
  { type: 'step.started', v: 1, step: id, kind },
  { type: 'step.finished', v: 1, step: id, result, output, problem: null, observationIds: [] } as RunEvent,
]
const asked = (id: string, input: object): RunEvent => ({ type: 'action.asked', v: 1, requestKey: 'book/1', step: 'book', tool: { kind: 'action', id }, agentId: null, forPerson: null, input, undoes: null }) as RunEvent
const given = (...events: RunEvent[]) => {
  const all = views(events)
  return valuesOfAgents(all, wordsFor('en', all)).map(({ name, value }) => `${name}: ${value}`)
}

test('each field that an agent has given, and what an action was asked for with, under the names of the step and of the action', () => {
  expect(given(...step('read-it', 'agent', { total: '704.31', lines: [{ part: 'Pump' }], paid: true }), asked('book-it', { amount: '704.31' }))).toEqual(['read-it › total: 704.31', 'read-it › lines › 1 › part: Pump', 'book-it › amount: 704.31'])
})

test('the best answer of an agent that tried several times is one too', () => {
  expect(given(...step('write-it', 'improve', { best: { letter: 'Dear Ada' }, score: '4.6' }))).toEqual(['write-it › best › letter: Dear Ada', 'write-it › score: 4.6'])
})

test('a rule, a read of a system, and a step that failed are no agents that read a file', () => {
  expect(given(...step('decide', 'rule', { allowed: 'yes' }), ...step('invoice', 'read', { total: '1.00' }), ...step('read-it', 'agent', { total: '2.00' }, 'failed'))).toEqual([])
})

test('what the person may not read, or what was deleted, is not looked for', () => {
  const all = views(step('read-it', 'agent', { total: '704.31' })).map((view) => ({ ...view, values: 'hidden' as const }))
  expect(valuesOfAgents(all as never, wordsFor('en', all))).toEqual([])
})
