/**
 * Can the query of an example still be asked? It is held against the tables, links and numbers of the map as it stands now, and no database is needed for that.
 * An example that fails here is told to no agent, so its owner writes a new query or takes it out.
 */
import { askableOf, checkQuestion, type Askable } from '@nexgile/agent-spec/asked'
import { ExampleSchema, LinkSchema, MapThingSchema, MapWordSchema, MatchSchema, NumberSchema, ObjectSchema, type MapWord, type PackageExample } from '@nexgile/agent-spec/schema'
import type { EntryContent, MapEntry } from '../entry/entry.ts'
import { failed, passed, whatIsWrong, withoutPapers, type Checked } from './look.ts'

/** What agents may ask about, whoever has approved it. An entry with a mistake is not in it: its own check says what is wrong. */
export function askableMap(entries: readonly MapEntry[]): Askable {
  const read = <T>(kind: MapEntry['kind'], parse: (content: object) => { success: true; data: T } | { success: false }): Record<string, T> =>
    Object.fromEntries(entries.flatMap((entry) => {
      if (entry.kind !== kind) return []
      const found = parse(withoutPapers(entry.content))
      return found.success ? [[entry.content.id, found.data] as const] : []
    }))
  const objects = read('object', (content) => ObjectSchema.safeParse(content))
  const links = read('link', (content) => LinkSchema.safeParse(content))
  const numbers = read('number', (content) => NumberSchema.safeParse(content))
  const things = read('thing', (content) => MapThingSchema.safeParse(content))
  const matches = read('match', (content) => MatchSchema.safeParse(content))
  const words = Object.fromEntries(Object.entries(wordsOfDays(entries)).filter(([, { state }]) => state !== 'outdated'))
  // an example can go over several sources. Whoever may ask only one of them is not told about it
  const connections = [...new Set(Object.values(objects).flatMap(({ questions }) => (questions ? [questions.connection] : [])))]
  return askableOf({ objects, links, numbers, things, matches, words, examples: {} }, Object.keys(objects), () => true, undefined, { things: Object.keys(things), connections })
}

/** The words that change what a query counts: when the business year begins, and which days are working days. */
export const wordsOfDays = (entries: readonly Pick<MapEntry, 'kind' | 'content' | 'state'>[]): Record<string, MapWord> =>
  Object.fromEntries(entries.flatMap(({ kind, content, state }) => {
    if (kind !== 'word' || (content.business_year === undefined && content.working_days === undefined)) return []
    const found = MapWordSchema.safeParse(withoutPapers(content))
    return found.success ? [[content.id, { ...found.data, state }] as const] : []
  }))

export function checkExampleEntry(content: EntryContent, askable: Askable, today: string): Checked[] {
  const example = ExampleSchema.safeParse(withoutPapers(content))
  if (!example.success) return [failed('query', [], whatIsWrong(example.error.issues))]
  const problems = problemsIn(example.data, askable, today)
  return [problems.length === 0 ? passed('query') : failed('query', [], `It cannot be asked. ${problems.map(({ message }) => message).join(' ')}`)]
}

/** Why nobody can ask the query of this example over these entries. */
export const exampleProblems = (example: Pick<PackageExample, 'query'>, entries: readonly MapEntry[], today: string) => problemsIn(example, askableMap(entries), today)

function problemsIn({ query }: Pick<PackageExample, 'query'>, askable: Askable, today: string): Array<{ path: string[]; message: string }> {
  const found = checkQuestion(query, askable, { today, limit: 1, overLines: 1 })
  return found.ok ? [] : found.problems.map(({ message }) => ({ path: ['query'], message }))
}
