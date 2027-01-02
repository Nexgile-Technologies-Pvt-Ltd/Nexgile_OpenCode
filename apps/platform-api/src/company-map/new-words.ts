/**
 * A column that can hold only some words, such as the state of an order, gets one more whenever the company needs it. The entry names those that there were when somebody approved it, and so the answer to
 * "how many are on hold?" was that no order is ever on hold. What the database itself says of its column counts beside the entry, and the page of the entry says what is missing in it.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent, OpenPoint } from '@nexgile/agent-ontology/entry'
import { wordsOfType } from '@nexgile/agent-ontology/from-sql'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import { isGroup } from './needs.ts'
import { connectionsThere, type TableThere } from './tables-there.ts'

const MOST_NAMES = 4

/** By the id of an object and the name of a field: words that the column can hold and the entry does not name. */
export type NewWords = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
export interface ObjectText {
  id: string
  content: EntryContent
}
interface Listed extends TableThere {
  id: string
  /** The words that the entry names, by the name of the column, and how the field is called. */
  columns: Map<string, { field: string; words: readonly unknown[] }>
}

function listedIn({ id, content: { table, questions, fields } }: ObjectText): Listed | null {
  if (typeof table !== 'string' || !isGroup(questions) || typeof questions.connection !== 'string' || !isGroup(fields)) return null
  const columns = new Map(Object.entries(fields).flatMap(([field, one]) =>
    isGroup(one) && one.type === 'string' && Array.isArray(one.enum) && one.agents_may !== 'never' ? [[typeof one.column === 'string' ? one.column : field, { field, words: one.enum as unknown[] }] as const] : []))
  return columns.size === 0 ? null : { id, source: questions.connection, table, columns }
}

/** Of each connection its columns that can hold only some words, by the table in small letters, with its schema and without it. */
type WordsThere = ReadonlyMap<string, ReadonlyArray<{ column: string; words: readonly string[] }>>
/** A list of tables stays as it is until the connection is checked again, once a day, and every question needs it. By the connection, and when its list was written. */
const kept = new Map<string, WordsThere>()
const MOST_KEPT = 300

async function wordsThere(tx: OrgTx, sources: readonly string[]): Promise<Map<string, WordsThere[]>> {
  const ways = await tx.named('company_map.new_words_ways')<{ source: string; id: string; mark: string }>`
    select distinct a.source, c.id, concat_ws(' ', c.id, c.version, c.catalogue_at) as mark from unnest(${textArray(sources)}::text[]) as a(source) ${connectionsThere(tx)} where c.catalogue_at is not null order by a.source, c.id`
  const found = new Map<string, WordsThere[]>()
  for (const { source, id, mark } of ways) {
    let there = kept.get(mark)
    if (!there) {
      const rows = await tx.named('company_map.new_words')<{ schema: string; name: string; column: string; type: string }>`
        select t.schema_name as schema, t.name, o.name as column, o.type from data_tables t cross join lateral jsonb_to_recordset(t.columns) as o(name text, type text)
        where t.org_id = ${tx.orgId} and t.connection_id = ${id} and o.type like 'enum(%' and not t.hidden ? o.name order by t.schema_name, t.name`
      const places = new Map<string, Array<{ column: string; words: string[] }>>()
      for (const { schema, name, column, type } of rows) {
        const words = wordsOfType(type)
        if (words) for (const place of [name, `${schema}.${name}`].map((one) => one.toLowerCase())) places.set(place, [...(places.get(place) ?? []), { column, words }])
      }
      there = places
      if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!)
      kept.set(mark, there)
    }
    found.set(source, [...(found.get(source) ?? []), there])
  }
  return found
}

export async function newWordsIn(tx: OrgTx, objects: readonly ObjectText[]): Promise<NewWords> {
  const listed = objects.flatMap((one) => listedIn(one) ?? [])
  const found = new Map<string, Map<string, string[]>>()
  if (listed.length === 0) return found
  const there = await wordsThere(tx, [...new Set(listed.map(({ source }) => source))])
  for (const { id, source, table, columns } of listed) {
    for (const { column, words } of (there.get(source) ?? []).flatMap((one) => one.get(table.toLowerCase()) ?? [])) {
      const said = columns.get(column)
      const more = said === undefined ? [] : words.filter((word) => !said.words.includes(word))
      if (more.length === 0) continue
      const fields = found.get(id) ?? new Map<string, string[]>()
      fields.set(said!.field, [...new Set([...(fields.get(said!.field) ?? []), ...more])])
      found.set(id, fields)
    }
  }
  return found
}

/** The object as its database is today. */
export function withNewWords<Of extends { fields: Readonly<Record<string, object>> }>(object: Of, words: ReadonlyMap<string, readonly string[]> | undefined): Of {
  if (words === undefined) return object
  return { ...object, fields: Object.fromEntries(Object.entries(object.fields).map(([name, field]) => [name, words.has(name) && 'enum' in field ? { ...field, enum: [...(field.enum as string[]), ...words.get(name)!] } : field])) }
}

/** Said on the page of the entry, for whoever is responsible. */
export async function newWordsOf(tx: OrgTx, { kind, content }: { kind: CompanyMapKind; content: EntryContent }): Promise<OpenPoint[]> {
  const found = kind === 'object' ? (await newWordsIn(tx, [{ id: '', content }])).get('') : undefined
  return [...(found ?? [])].map(([name, words]) => {
    const field = (content.fields as Record<string, { title?: unknown }>)[name]!
    const shown = words.slice(0, MOST_NAMES).map((word) => `"${word}"`)
    const those = new Intl.ListFormat('en').format(words.length > MOST_NAMES ? [...shown, `${words.length - MOST_NAMES} more`] : shown)
    return {
      kind: 'warning', code: 'new_words', field: 'fields', risk: 'low',
      text: `"${typeof field.title === 'string' ? field.title : name}" can also hold ${those} in the source now. Questions can use ${words.length === 1 ? 'it' : 'them'} already. Name ${words.length === 1 ? 'it' : 'them'} here too, and say what ${words.length === 1 ? 'it means' : 'they mean'} when people call it otherwise.`,
    }
  })
}
