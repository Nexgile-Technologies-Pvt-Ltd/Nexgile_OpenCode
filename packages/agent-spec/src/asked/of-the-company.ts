/**
 * What a query takes from one system by hand, where the company has said how it is counted or from where it comes: "Combien de clients avons-nous ?" as all rows of a table that is called "client", and
 * claims by the country that Support has typed in, where the country of the ERP is the one that counts. Both numbers look right, and no word of a question in another language leads to the other way.
 */
import { rightsOf } from '../meanings/index.ts'
import type { Askable, AskableNumber, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { columnsNamed } from './usual.ts'
import { isFormOf, wordsOf } from './words.ts'

/** `SELECT count(*) AS n FROM client c`, with or without conditions, and nothing beside it. */
const PLAIN_COUNT = /^\s*select\s+count\s*\(\s*(?:\*|distinct\s+[\w".]+)\s*\)(?:\s+(?:as\s+)?[\w"]+)?\s+from\s+"?([\p{L}\p{N}_]+)"?(?!.*\b(?:join|exists|group\s+by|having|select)\b)/isu
const isSame = (one: string, other: string): boolean => one === other || isFormOf(one, other) || isFormOf(one.replace(/ies$/, 'y'), other.replace(/ies$/, 'y'))
const isPartOf = (table: Pick<AskableTable, 'id'>, { thing }: AskableTable): boolean => thing?.parts.some((part) => part.table.id === table.id) === true

/** The number that says how many of them there are, and who is one. Not one that counts just these rows, and not "New customers": that is another question. Null: there is none. */
export function numberOfRows(text: string, { tables, numbers, overThings }: Pick<Askable, 'tables' | 'numbers' | 'overThings'>): (Pick<AskableNumber, 'id' | 'name' | 'title' | 'description' | 'written'> & { counted: string }) | null {
  const from = PLAIN_COUNT.exec(text)?.[1]?.toLowerCase()
  const own = tables.find(({ name }) => name.toLowerCase() === from)
  if (own === undefined) return null
  const called = tables.filter((table) => table === own || isPartOf(own, table)).flatMap(({ name, title, also }) => [name.replaceAll('_', ' '), title, ...also]).map(wordsOf).filter(({ length }) => length === 1).flat()
  const found = [...numbers, ...(overThings?.numbers ?? []).filter(({ number }) => number !== null)].find(({ title, table, written }) => {
    const words = wordsOf(title)
    return words.length === 1 && called.some((one) => isSame(one, words[0]!)) && !(table === own.id && written.formula === 'count()' && written.where === null)
  })
  return found === undefined ? null : { id: found.id, name: found.name, title: found.title, description: found.description, written: found.written, counted: own.name }
}

export interface LedElsewhere {
  /** As the query takes it: the table of one system. */
  table: string
  column: string
  title: string
  of: string
  /** What the company says: the thing, its field, and the table whose value it is there. */
  thing: string
  field: string
  from: string
}
/** The first column that a query shows, groups by or looks at in the table of one system, where the thing that this table is a part of takes it from another one. `thing.open` has those of which nobody has decided it. */
export function ledElsewhere(text: string, { tables: used, chosen = [] }: CheckedQuestion, { tables }: Pick<Askable, 'tables'>): LedElsewhere | null {
  const named = columnsNamed(text)
  const plain = text.replaceAll('"', '')
  // `FROM claim JOIN client c`: c.country is that of client
  const isOf = (table: string, column: string): boolean => [table, ...[...plain.matchAll(new RegExp(`\\b${table}\\s+(?:as\\s+)?([\\w]+)`, 'gi'))].map(([, alias]) => alias!)].some((name) => new RegExp(`\\b${name}\\.${column}\\b`, 'i').test(plain))
  const ids = new Set([...used, ...chosen.flatMap((one) => one.tables)].map(({ id }) => id))
  for (const thing of tables) {
    if (thing.thing === undefined || ids.has(thing.id)) continue
    for (const { name: part, table } of thing.thing.parts.filter((one) => ids.has(one.table.id))) {
      for (const [field, all] of Object.entries(thing.thing.shared)) {
        const own = all.find((one) => one.part === part)
        if (own === undefined || all[0]!.part === part || Object.hasOwn(thing.thing.open, field) || !named.has(own.field.toLowerCase()) || !rightsOf(thing.fields[field]).includes('show')) continue
        // another table of the query can have a column of this name, and then nobody knows whose it is
        if (tables.some((other) => other.id !== table.id && ids.has(other.id) && Object.hasOwn(other.fields, own.field)) && !isOf(table.name, own.field)) continue
        const lead = thing.thing.parts.find(({ name }) => name === all[0]!.part)!
        return { table: table.name, column: own.field, title: table.fields[own.field]?.title ?? own.field, of: table.title, thing: thing.name, field, from: lead.table.title }
      }
    }
  }
  return null
}
