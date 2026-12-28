/** What a test of a model says something about: the connection, the model and the values that it gets. After a change of one of them, another test is needed. */
import { createHash } from 'node:crypto'
import type { ConnectionSettings, ModelChoice } from './settings.ts'

/** What may change without a new test: how long somebody waits, and what the customer says about the connection. */
const SAYS_NOTHING = new Set(['firstAnswerWithin', 'nextPieceWithin', 'labels', 'processes'])

const inOrder = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(inOrder) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, inner]) => [name, inOrder(inner)])) : value

export function digestOfTest(connection: ConnectionSettings, { model, thinking, temperature, topP }: Pick<ModelChoice, 'model' | 'thinking' | 'temperature' | 'topP'>): string {
  const place = Object.fromEntries(Object.entries(connection).filter(([name]) => !SAYS_NOTHING.has(name)))
  return createHash('sha256').update(JSON.stringify(inOrder({ place, model, thinking, temperature: temperature ?? null, topP: topP ?? null }))).digest('hex')
}
