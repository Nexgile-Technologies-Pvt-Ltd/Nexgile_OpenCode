/**
 * AUT-3: the filters of a trigger against an event of a repository. Every row has to fit; each is a check of its own for the page and the run, with
 * what the event had there. A pattern is looked for in linear time (`Pattern` of the agent format), so that no pattern and no text can hold a
 * server up. Pure.
 */
import { Pattern, PatternError } from '@nexgile/agent-spec/expr'
import { filterFits, type FieldValues, type RepositoryFilter } from '@nexgile/platform-client'
import { checkOf, type Checks } from '../task-triggers/match.ts'

/** Characters of a text in which a pattern is looked for. */
const LOOKED_IN = 10_000

const known = new Map<string, Pattern | null>()
/** Null: it cannot be read. Read once, because the same few come with each event. */
function patternOf(source: string): Pattern | null {
  const there = known.get(source)
  if (there !== undefined) return there
  if (known.size >= 500) known.clear()
  let read: Pattern | null = null
  try {
    read = new Pattern(source)
  } catch (err) {
    if (!(err instanceof PatternError)) throw err
  }
  known.set(source, read)
  return read
}

/** What is wrong with a pattern, in a sentence; null: nothing. */
export function patternProblem(source: string): string | null {
  try {
    new Pattern(source)
    return null
  } catch (err) {
    if (err instanceof PatternError) return err.message
    throw err
  }
}

/** The limits of a pattern and of the text hold the work small, so nobody counts it. */
const uncounted = (): void => {}
export const isIn = (source: string, text: string): boolean => patternOf(source)?.test(text.slice(0, LOOKED_IN).toWellFormed(), uncounted) ?? false

/** The values of a filter that has a list, or the one that it asks for. */
const had = (filter: RepositoryFilter, values: FieldValues): string[] => {
  const all = values[filter.field]
  const texts = all === undefined ? [] : typeof all === 'string' ? [all] : [...all]
  // of several labels only those that fit; of `not one of` all that are there
  return texts.length > 1 && filter.op !== 'not_one_of' ? texts.filter((one) => filterFits(filter, { [filter.field]: one }, isIn)) : texts
}

export function matchRepository(filters: readonly RepositoryFilter[], values: FieldValues): Checks {
  const checks: Checks = { matched: [], missed: [] }
  for (const filter of filters) {
    const fits = filterFits(filter, values, isIn)
    const there = values[filter.field]
    checks[fits ? 'matched' : 'missed'].push(checkOf(filter.field, fits ? had(filter, values) : there === undefined ? [] : typeof there === 'string' ? [there] : there))
  }
  return checks
}
