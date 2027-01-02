/**
 * What of an entry an answer hangs on. Somebody who gives turnover a better description, or to another person, changes no number, and nobody who uses it has to hear of it (CMP-7).
 *
 * Everything else counts, also what alters an answer only now and then, such as the last day on which an entry holds: a change too many is said, and never one too few.
 */
import type { EntryKind } from '../kinds.ts'
import { contentText } from './canonical.ts'
import type { FieldChange } from './diff.ts'
import type { EntryContent } from './entry.ts'

/** Who stands for it, where it was found, and what people read. */
const FOR_PEOPLE: readonly string[] = ['title', 'description', 'owner', 'source']
/** `also` and `known` of a number: by which words people find it, and what the checks compare it with. The title of a word is the word itself. */
const OF_KIND: Partial<Record<EntryKind, readonly string[]>> = { number: [...FOR_PEOPLE, 'also', 'known'], word: FOR_PEOPLE.filter((field) => field !== 'title') }
const forPeople = (kind: EntryKind): readonly string[] => OF_KIND[kind] ?? FOR_PEOPLE
/** Of each field of an object, beside what it holds. */
const OF_FIELD: ReadonlySet<string> = new Set(['title', 'description'])

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const without = (group: Record<string, unknown>, names: { has(name: string): boolean }): Record<string, unknown> => Object.fromEntries(Object.entries(group).filter(([name]) => !names.has(name)))

/** One text for what two contents have in common that give the same answers. Throws for a value that no entry can have, as `contentText` does. */
export function meaningText(kind: EntryKind, content: EntryContent): string {
  const { id, ...rest } = content
  const kept = without(rest, new Set(forPeople(kind)))
  const { fields } = kept
  return contentText({ ...kept, id, ...(kind === 'object' && isGroup(fields) && { fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, isGroup(field) ? without(field, OF_FIELD) : field])) }) } as EntryContent)
}

/** What lets people and agents see a field, and by which other words they find its table: who may ask can be another one, and the value is the same. */
const OF_RIGHTS: ReadonlySet<string> = new Set([...OF_FIELD, 'agents_may', 'personal', 'ignore_changes'])
const NAMES = /[\p{L}_][\p{L}\p{N}_]*/gu

/**
 * One text for what decides the value of a number: itself and the entries that it rests on. Of a table these are its place, its key, its rows and the fields that one of these texts names,
 * wherever it stands in them. A table gets another field or opens one for a match every other day, and nobody who set a limit for turnover has to look at it again because of that.
 */
export function valueText(texts: readonly { kind: EntryKind; content: EntryContent }[]): string {
  const read = texts.map(({ kind, content }) => {
    const { fields, questions, ...rest } = JSON.parse(meaningText(kind, content)) as Record<string, unknown>
    if (kind !== 'object' || !isGroup(fields)) return { kind, rest: { ...rest, ...(fields !== undefined && { fields }), ...(questions !== undefined && { questions }) }, fields: null }
    return { kind, rest: { ...rest, ...(questions !== undefined && { questions: isGroup(questions) ? without(questions, new Set(['also'])) : questions }) }, fields }
  })
  const holders = read.flatMap(({ fields }) => Object.values(fields ?? {}).flatMap((field) => (isGroup(field) ? [field.currency_field, field.unit_field] : [])))
  const named = new Set(JSON.stringify([read.map(({ rest }) => rest), holders]).match(NAMES))
  return JSON.stringify(read.map(({ kind, rest, fields }) => [
    kind, rest, fields && Object.entries(fields).flatMap(([name, field]) => (named.has(name) ? [[name, isGroup(field) ? without(field, OF_RIGHTS) : field]] : [])),
  ]))
}

/** Whether an answer can be another one because of this change of a field. */
export const altersAnswers = (kind: EntryKind, { path }: Pick<FieldChange, 'path'>): boolean =>
  !forPeople(kind).includes(path[0]!) && !(kind === 'object' && path[0] === 'fields' && path.length === 3 && OF_FIELD.has(path[2]!))
