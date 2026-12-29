/** What a test of a model says something about: the connection, the model and the values that it gets. After a change of one of them, another test is needed. */
import { createHash } from 'node:crypto'
import { type ConnectionSettings, EMBEDDING_ROLE, makesPictures, type ModelChoice, SORTING_ROLE } from './settings.ts'

/** What may change without a new test: how long somebody waits, and what the customer says about the connection. */
const SAYS_NOTHING = new Set(['firstAnswerWithin', 'nextPieceWithin', 'labels', 'processes'])

const inOrder = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(inOrder) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, inner]) => [name, inOrder(inner)])) : value

const placeOf = (connection: ConnectionSettings): object => Object.fromEntries(Object.entries(connection).filter(([name]) => !SAYS_NOTHING.has(name)))

/** The same for two connections of which a test of one says everything about the other: they lead to the same place and sign in there in the same way. Each stored key is another one. */
export const placeOfTest = (connection: ConnectionSettings): string => JSON.stringify(inOrder(placeOf(connection)))

/** What the model does. One name on one server can be a model that writes and one that sorts, and each is tested in its own way. */
export type TestedAs = 'writes' | 'vectors' | 'sorts' | 'pictures'
export const testedAs = (role: string, choice: Pick<ModelChoice, 'pictures'> | null | undefined): TestedAs =>
  role === EMBEDDING_ROLE ? 'vectors' : role === SORTING_ROLE ? 'sorts' : makesPictures(role, choice) ? 'pictures' : 'writes'

export function digestOfTest(connection: ConnectionSettings, { model, thinking, temperature, topP, pictures }: Pick<ModelChoice, 'model' | 'thinking' | 'temperature' | 'topP' | 'pictures'>, as: TestedAs = 'writes'): string {
  return createHash('sha256').update(JSON.stringify(inOrder({ place: placeOf(connection), model, thinking, temperature: temperature ?? null, topP: topP ?? null, ...(as !== 'writes' && { as }), ...(as === 'pictures' && { quality: pictures?.quality ?? null }) }))).digest('hex')
}
