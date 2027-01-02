/**
 * ONE-3 (#2443): what keeps a match from being complete: its own shape, and what the two objects say that it names. Somebody who approves it has to know that it can be made: a field
 * that an object does not have, or that lists may not be joined by, would be found by the first run only.
 */
import { type BusinessObject, ObjectSchema, readPart } from '@nexgile/agent-spec/schema'
import { type MatchEntry, MatchEntrySchema } from '@nexgile/data-across/match'
import type { EntryContent } from '@nexgile/agent-ontology/entry'

export interface Problem {
  path: (string | number)[]
  message: string
}

/** The form of a new match says neither who is responsible nor where it comes from: that is missing and said, and no reason to keep quiet about its two lists. */
const NOT_SAID_YET = { owner: 'role:nobody', source: { kind: 'document', ref: 'nowhere' } } as const

/** `objectOf`: an object as the map has it now, or null when it is not there. That is said where every entry says it that names another one. */
export async function matchProblems(content: EntryContent, objectOf: (id: string) => Promise<EntryContent | null>): Promise<Problem[]> {
  const whole = readPart(MatchEntrySchema, { ...content, state: 'draft' })
  const problems: Problem[] = whole.ok ? [] : whole.problems.map(({ path, message }) => ({ path: [...path], message }))
  const read = whole.ok ? whole : readPart(MatchEntrySchema, { ...NOT_SAID_YET, ...content, state: 'draft' })
  if (!read.ok) return problems
  const entry = read.value as MatchEntry
  for (const side of ['from', 'to'] as const) {
    const said = await objectOf(entry[side].object)
    if (said === null) continue
    const found = readPart(ObjectSchema, { ...said, state: 'draft' })
    const name = typeof said.title === 'string' ? said.title : entry[side].object
    if (!found.ok) {
      problems.push({ path: [side, 'object'], message: `Something is missing in "${name}", so its records cannot be read yet.` })
      continue
    }
    problems.push(...problemsOfSide(entry, side, found.value as BusinessObject, name))
  }
  return problems
}

function problemsOfSide(entry: MatchEntry, side: 'from' | 'to', object: BusinessObject, name: string): Problem[] {
  const fieldOf = (field: string) => (Object.hasOwn(object.fields, field) ? object.fields[field] : undefined)
  if (object.table === undefined || object.questions === undefined) return [{ path: [side, 'object'], message: `"${name}" does not say in which table of which database it lies, so its records cannot be read.` }]
  const { changed } = entry[side]
  return [
    ...(changed !== undefined && !fieldOf(changed) ? [{ path: [side, 'changed'], message: `"${name}" has no field "${changed}".` }] : []),
    ...entry.compare.flatMap(({ [side]: fields }, index) => fields.flatMap((field) => {
      const said = fieldOf(field)
      const path = ['compare', index, side]
      if (!said) return [{ path, message: `"${name}" has no field "${field}".` }]
      // without a word about it, a field is as closed as with "never"
      return Array.isArray(said.agents_may) && said.agents_may.includes('join') ? [] : [{ path, message: `"${name}" does not say that lists may be joined by "${field}". Add "join" to what agents may do with it.` }]
    })),
  ]
}
