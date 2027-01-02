/**
 * "Only gas" after "How many kWh did we bill in December?" came as `SELECT quantity_kwh FROM document WHERE EXISTS (SELECT 1 FROM line l WHERE … AND l.division = 'GAS')`: every kWh on each bill that has gas
 * on it, the power on the same bill too. 249,785 where 209,106 was right, and nothing was said (#2481). Those who ask for "the turnover of all orders with a lamp in it" mean just that, so it is
 * no mistake by itself: the answer says what it adds up, and a model hears it once before anybody gets the number.
 */
import { columnsIn } from '../meanings/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { wordOf } from './scope.ts'

/** With this ends the note of a number that adds up every row of a table, where the query looks for some of them. */
export const EVERY_LINE = 'The question only chooses by them what has at least one such row.'

/** What a number goes through, as its formula says it: `sum(line.pieces)`, and `count()` of its own table. */
const GOES_THROUGH = /\b(?:sum|average|median|percentile|count|count_different)\(\s*(?:([a-z][\w-]*)\.)?/gi
const isDay = (table: AskableTable, name: string): boolean => { const field = table.fields[name]; return field?.type === 'string' && (field.format === 'date' || field.format === 'date-time') }
const nameOf = (path: string): { as: string; name: string } => { const at = path.lastIndexOf('.'); return { as: path.slice(0, at), name: path.slice(at + 1) } }

/** One for each number and table. A time alone chooses among those who were there then, such as the customers of last year. */
export function everyLine({ used, tables, where, chosen = [] }: CheckedQuestion, askable: Askable): string[] {
  const numbers = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].filter(({ id }) => used.numbers.includes(id))
  if (numbers.length === 0) return []
  const tableOf = (id: string | undefined): AskableTable | undefined => askable.tables.find((one) => one.id === id)
  // a formula names `bill_line`, and the object is called `bill-line`
  const isIt = (table: AskableTable, name: string): boolean => wordOf(table.id) === wordOf(name) || wordOf(table.name) === wordOf(name)
  const isOf = (table: AskableTable, name: string): boolean => isIt(table, name) || table.thing?.parts.some((part) => isIt(part.table, name)) === true
  // what is said of a column outside holds for what is added up
  const outside = new Set((where === null ? [] : columnsIn(where)).map(nameOf).map(({ as, name }) => `${tables.find((one) => one.as === as)?.id}.${name}`))
  return [...new Set(chosen.filter(({ isNot }) => !isNot).flatMap(({ tables: inside, where: only }) => {
    const said = (only === null ? [] : columnsIn(only)).map(nameOf)
    return inside.flatMap(({ as, id }) => {
      const table = tableOf(id)
      const by = table === undefined ? [] : [...new Set(said.filter((one) => one.as === as && !isDay(table, one.name) && !outside.has(`${id}.${one.name}`)).map(({ name }) => table.fields[name]?.title ?? name))]
      if (table === undefined || by.length === 0) return []
      return numbers.filter(({ table: own, written }) => [...written.formula.matchAll(GOES_THROUGH)].some(([, of]) => (of ?? own) !== null && isOf(table, (of ?? own)!)))
        .map(({ title }) => `"${title}" counts every row of "${table.title}" here, whatever stands in ${by.map((one) => `"${one}"`).join(' and ')}. ${EVERY_LINE}`)
    })
  }))]
}
