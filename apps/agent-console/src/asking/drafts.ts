/**
 * A first description that the program has made out of the database (KNW-6, docs/agents/questions.md#in-the-console), as a person sees and repairs it, and the
 * file in which it goes to Studio. Only there people approve what a table means, so the Console keeps nothing of it.
 */
import { type Drafted, type FieldOfTable, kindOf, type Note, together, type TableInWords } from './fields.ts'

type Entry = Drafted['entries'][number]
type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOr = <Other>(value: unknown, other: Other): string | Other => (typeof value === 'string' && value !== '' ? value : other)

/** What a package takes for a title and for a meaning (`PACKAGE_LIMITS`). */
export const LONGEST = { title: 200, description: 2_000 } as const
/** What a person has written, by `keyOf`. A part that is not here is as the program has found it. */
export interface Words { title?: string; description?: string }
export type Repairs = Readonly<Record<string, Words>>
/** `column` is null for the table itself. A field stands in the table of each list too, and is the same field there. */
export const keyOf = (collection: string, column: string | null): string => JSON.stringify([collection, column])

export interface CollectionDrafted {
  /** Of the collection, or of the table: `shop.orders`. */
  place: string
  /** Out of so many documents. Null: the database keeps rows, and says itself what it has. */
  documents: number | null
  tables: TableInWords[]
  /** What the program could not know, in its words. What it noticed in documents stands at the fields. */
  open: string[]
}

export function collectionsOf(drafted: Drafted): CollectionDrafted[] {
  const seen = new Map(drafted.seen.map((one) => [one.place, one]))
  const tables = drafted.entries.flatMap(({ kind, content, open }) => {
    if (kind !== 'object' || typeof content.table !== 'string') return []
    const known = seen.get(content.table)
    const fields = Object.entries(isGroup(content.fields) ? content.fields : {}).flatMap(([name, field]) => (isGroup(field) ? [fieldOf(name, field, known?.fields[textOr(field.column, name)])] : []))
    return [{ id: String(content.id), place: content.table, title: textOr(content.title, String(content.id)), description: textOr(content.description, null), fields, open: (open ?? []).flatMap(({ code, text }) => (code !== 'seen_in_documents' && typeof text === 'string' ? [text] : [])) }]
  })
  return together(tables).map((all) => ({ place: all[0]!.place, documents: seen.get(all[0]!.place)?.documents ?? null, tables: all, open: [...new Set(all.flatMap(({ open }) => open))] }))
}

function fieldOf(name: string, field: Group, seen: Drafted['seen'][number]['fields'][string] | undefined): FieldOfTable {
  const notes: Note[] = []
  for (const { kind, count } of seen?.others ?? []) notes.push({ is: 'other', kind, count })
  if (seen && seen.missing > 0) notes.push({ is: 'missing', count: seen.missing })
  if (field.personal === true) notes.push({ is: 'personal' })
  if (!Array.isArray(field.agents_may)) notes.push({ is: 'never' })
  return { column: textOr(field.column, name), title: textOr(field.title, null), description: textOr(field.description, null), currency: textOr(field.currency, null), kind: kindOf(field), notes }
}

/** The entries with the words of the person. A table always has a title, so an empty one leaves that of the program. */
export function repaired(drafted: Drafted, repairs: Repairs): Entry[] {
  const collections = new Map(collectionsOf(drafted).flatMap(({ place, tables }) => tables.map((table): [string, string] => [table.id, place])))
  return drafted.entries.map((entry) => {
    const { kind, content } = entry
    const collection = kind === 'object' ? collections.get(String(content.id)) : undefined
    if (collection === undefined || !isGroup(content.fields)) return entry
    const list = String(content.table) === collection ? null : String(content.table).slice(collection.length + 1)
    const fields = Object.fromEntries(Object.entries(content.fields).map(([name, field]) => [name, isGroup(field) ? withWords(field, repairs[keyOf(collection, textOr(field.column, name))]) : field]))
    const { title, ...more } = repairs[keyOf(collection, list)] ?? {}
    return { ...entry, content: { ...withWords(content, { ...(title !== undefined && title.trim() !== '' && { title }), ...more }), fields } }
  })
}

function withWords(what: Group, words: Words | undefined): Group {
  if (!words) return what
  const next: Group = { ...what }
  for (const [name, text] of Object.entries(words) as Array<[string, string | undefined]>) {
    if (text === undefined) continue
    if (text.trim() === '') delete next[name]
    else next[name] = text.trim()
  }
  return next
}

/** As the program that drafts maps writes its own files, so that Studio takes it in on the same page. */
export const fileOf = (entries: readonly Entry[]): string => `${JSON.stringify({ entries: entries.map((entry) => ({ ...entry, writtenBy: { kind: 'program', name: 'from-sql' } })) }, null, 2)}\n`
export const fileNameOf = (connection: string): string => `map-${connection}.json`
