/**
 * "Which technician finished the most jobs?" gave "South, 76": the names of the technicians are closed for every question, so a small model took their team, and a team is no answer to it (#2481). Nothing
 * looked wrong. So here is whether a list stands for something else than what the question names, because nobody may see the name of that.
 */
import { isNever, rightsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isFormOf, wordsOf } from './words.ts'

/** What a column is called in which the name of somebody stands. */
const NAMES = new Set('name fullname firstname lastname surname displayname nachname vorname nom prenom nombre apellido nome cognome sobrenome naam achternaam'.split(' '))
export interface InPlaceOf {
  /** The column by which the query groups, and the table whose rows it does not tell apart, as people call both. */
  by: string
  of: string
  /** The columns with the names that nobody may see. */
  closed: string[]
}
const wordsOfField = (name: string, { title }: ObjectField): string[] => [name, ...(title === undefined ? [] : [title])].flatMap(nameWords).flatMap(wordsOf)
const isName = ([name, field]: readonly [string, ObjectField]): boolean => field.type === 'string' && field.format === undefined && wordsOfField(name, field).some((word) => NAMES.has(word))

/** `asking`: what the person wrote. */
export function inPlaceOfNames(asking: string, { isGrouped, keys, tables: used }: CheckedQuestion, { tables }: Askable): InPlaceOf | null {
  if (!isGrouped) return null
  const said = wordsOf(asking)
  const isSaid = (words: readonly string[]): boolean => words.some((word) => word.length > 2 && said.some((one) => isFormOf(one, word)))
  const shown = keys.flatMap((key) => {
    if (key.kind !== 'field') return []
    const dot = key.field.lastIndexOf('.')
    const table = tables.find(({ id }) => id === used.find(({ as }) => as === key.field.slice(0, dot))?.id)
    return table ? [{ table, column: key.field.slice(dot + 1) }] : []
  })
  for (const { table, column } of shown) {
    const names = Object.entries(table.fields).filter(isName)
    const closed = names.filter(([, field]) => field.personal === true && isNever(field))
    if (closed.length === 0 || closed.length < names.length) continue
    // the number of a technician tells them apart, and whoever asks by it has one line for each
    if (shown.some((one) => one.table === table && (table.key.includes(one.column) || rightsOf(table.fields[one.column]).includes('join')))) continue
    const field = table.fields[column]
    if (!field || isSaid(wordsOfField(column, field)) || !isSaid([table.name, table.title, ...table.also].flatMap(nameWords).flatMap(wordsOf))) continue
    return { by: field.title ?? column, of: table.title, closed: closed.map(([name, one]) => one.title ?? name) }
  }
  return null
}
