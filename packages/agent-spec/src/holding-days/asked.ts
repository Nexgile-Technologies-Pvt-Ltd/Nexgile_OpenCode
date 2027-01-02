/** The day for which somebody searches in documents, such as the day of the order (`holds_on` of a read, docs/agents/which-day-counts.md). */
import { dayAt } from '../documents/age.ts'
import { fillFromInput, type Json } from '../expr/index.ts'

/** With its zone. Without one it is the day that stands there. */
const isMoment = (text: string): boolean => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/iu.test(text) && !Number.isNaN(Date.parse(text))

/**
 * What a read says, filled with its input. Null: the package does not ask for a day, or whoever asks has named none. `dayOfMoment`: on which day a moment with a zone is
 * there. A problem is a sentence for whoever asks, and never says the value again: a letter can have written it.
 */
export function dayAsked(written: unknown, input: Json, dayOfMoment: (moment: string) => string = (moment) => moment.slice(0, 10)): string | null | { problem: string } {
  if (typeof written !== 'string') return null
  const filled = fillFromInput(written, input)
  if (!filled.ok) return filled.code === 'missing' ? null : { problem: `On which day a document has to hold cannot be made from this input: ${filled.message} Nothing was searched.` }
  const said = typeof filled.value === 'string' ? filled.value.trim() : filled.value
  if (said === null || said === '') return null
  // SAP writes 20261228
  const day = typeof said !== 'string' ? null : isMoment(said) ? dayOfMoment(said) : dayAt(said.replace(/^(\d{4})(\d{2})(\d{2})$/u, '$1-$2-$3'))
  return day ?? { problem: 'The day on which a document has to hold is written with its year, its month and its day, such as 2026-12-28. Nothing was searched.' }
}

/** The field of the input in which an agent names this day: "day" of "${input.day}". Null: there is none. */
export const fieldOfDay = (written: unknown): string | null => (typeof written === 'string' ? (/^\$\{\s*input\.([A-Za-z_]\w*)\s*\}$/u.exec(written.trim())?.[1] ?? null) : null)
