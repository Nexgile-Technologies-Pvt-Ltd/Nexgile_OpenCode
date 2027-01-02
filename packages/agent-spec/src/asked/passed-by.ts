/**
 * The numbers of the company that look past a column of which somebody has explained that some rows do not count (#2530). Somebody approved them before, or nobody saw it, and each answer with one of them
 * counts these rows. Said to whoever answers for the number, and to whoever explains the column.
 */
import type { Askable } from './askable.ts'
import { checkQuestion } from './check.ts'
import { clip, explained, passedIn } from './looks-past.ts'
import { titleOf } from './unexplained.ts'

/** A column of a table that a number of the company passes by. */
export interface PassedBy { object: string; table: string; name: string; field: string; says: string }
/** The same of a number of the company, for whoever answers for it. */
export function passedBy(id: string, askable: Askable): PassedBy[] {
  const number = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].find((one) => one.id === id)
  const table = askable.tables.find((one) => one.id === number?.table)
  if (!number || !table) return []
  // with brackets, because a column of this table can have the same name
  const text = `SELECT ${number.name}() FROM "${table.name}"`
  const checked = checkQuestion(text, askable, { today: '2000-01-01', limit: 1 })
  return !checked.ok ? [] : passedIn(text, checked.question, askable).flatMap(({ table: { id: object, title }, passed }) => passed.map(([name, field]) => ({ object, table: title, name, field: titleOf(name, field), says: clip(explained(field)) })))
}
