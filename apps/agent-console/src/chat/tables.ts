/** Which answers of tables stand under the text of an answer. */
import { type AnswerMessage, isOver, type Part, partsOf } from './talk.ts'

/**
 * Those that the text names as a source, as soon as it does. An agent often asks more than once before it knows what it wants, and what it does not
 * name only stands with its other tools. When it names none, the last one belongs to the answer.
 */
export function tablesOf(answer: Pick<AnswerMessage, 'parts' | 'state'>): Array<Part<'tool'> & { id: string }> {
  const all = partsOf(answer, 'tool').filter((tool): tool is Part<'tool'> & { id: string } => tool.ofTables && tool.id !== null)
  const named = new Set(partsOf(answer, 'source').map(({ receipt }) => receipt))
  const shown = all.filter(({ id }) => named.has(id))
  return shown.length > 0 || !isOver(answer) ? shown : all.slice(-1)
}
