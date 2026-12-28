/**
 * Tries the two models of a search (CNX-2, #2010), before anybody searches with them: does one make vectors in which a question and its answer in another
 * language are near each other, and does the other one put this answer before a text about something else? The page "Models" and the command `try-models`
 * ask both with this code. No word of a document stands in it.
 */
import type { ModelLine } from '../models/index.ts'
import type { VectorModels } from './models.ts'
import { VectorProblem } from './vectors.ts'

/** Two texts in two languages that say the same, and that a search has to find together. */
const SAME = { question: 'Wie viel Urlaub habe ich im Jahr?', passage: { heading: 'Leave', text: 'Everybody has 30 days of holiday in a year.' } }
const OTHER = 'The pool opens at eight o\'clock.'

export interface SearchModelTried {
  problem: { code: string; message: string } | null
  line: ModelLine
  /** Of one text. Null: nobody counted them. */
  tokens: number | null
}

type Said = { message: string; tokens?: number | null } | { code: string; message: string }

async function triedBy(work: () => Promise<Said>): Promise<SearchModelTried> {
  const begun = performance.now()
  const said = await work().catch((error: unknown): Said => {
    if (error instanceof VectorProblem) return { code: error.code, message: error.message }
    throw error
  })
  const ms = Math.round(performance.now() - begun)
  if ('code' in said) return { problem: { code: said.code, message: said.message }, line: { state: 'no', message: said.message, ms }, tokens: null }
  return { problem: null, line: { state: 'yes', message: said.message, ms }, tokens: said.tokens ?? null }
}

export const tryVectors = (models: Pick<VectorModels, 'of'>, area: string, signal: AbortSignal): Promise<SearchModelTried> =>
  triedBy(async () => {
    const named = models.of(area)
    if (!named) return { code: 'not_set_up', message: 'The settings name no model for the search by meaning.' }
    const question = await named.model.question(SAME.question, signal)
    const { vectors: [passage], tokens } = await named.model.passages([SAME.passage], signal)
    if (!question || !passage) return { code: 'no_vector', message: 'It gave no vector for a usual sentence.' }
    const likeness = question.reduce((sum, n, i) => sum + n * passage[i]!, 0)
    return { message: `It makes vectors of ${question.length} numbers. A question and its answer in another language have the likeness ${likeness.toFixed(2)}.`, tokens }
  })

export const trySorting = (models: Pick<VectorModels, 'sorting'>, area: string, signal: AbortSignal): Promise<SearchModelTried> =>
  triedBy(async () => {
    const model = models.sorting(area)
    if (!model) return { code: 'not_there', message: 'Its files are not in the folder beside the one that the settings name: docs/agents/search.md says how they come there.' }
    const [other, answer] = await model.scores(SAME.question, [OTHER, SAME.passage.text], signal)
    if (!(answer! > other!)) return { code: 'wrong_order', message: 'It put a text about something else before the answer to a question in another language.' }
    return { message: 'It sorts texts, and put the answer to a question in another language first.' }
  })
