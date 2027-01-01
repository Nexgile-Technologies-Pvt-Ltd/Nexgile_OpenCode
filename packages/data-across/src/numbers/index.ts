/**
 * Asks the sources for a number that lies in several of them (#2462, docs/agents/questions-across.md). What is added up at which table, and how the sums come together, is the matter of
 * `@nexgile/agent-ontology/numbers`. Here each of its questions becomes one of the map, and whoever calls this answers it as every other one: with the rights of the person, the limits and the record.
 */
import { type Ask, NoNumber } from '@nexgile/agent-ontology/numbers'
import type { AskableTable, CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { AcrossNumber, MapForReach } from '@nexgile/agent-spec/meanings'
import type { Row } from '../join/index.ts'
import { type Around, questionOf, questionOfFirstDay, questionOfRates } from './question.ts'

/** So many groups a sum has at the most. A split by something that each row has for itself is none. */
export const MOST_GROUPS = 50_000

export interface NumbersAsked {
  map: MapForReach
  /** The tables that whoever asks may ask today, each with the rows that they see. */
  tables: readonly AskableTable[]
  today: string
  /**
   * Answers a question: plans it, asks the sources in the name of the person, and gives at most `limit` lines, and whether there are `more`. Several are asked at the same time, and all of them are one question
   * of a person: one time, one line in the record. It rejects when a source does not answer, with an error whose words are for whoever asked. `tables`: the objects that the question names.
   * A thing can have the id of one of them, and is not meant.
   */
  run(question: CheckedQuestion, tables: readonly AskableTable[]): Promise<{ rows: readonly Row[]; more: boolean }>
  limit?: number
}

/** The objects of the tables and of the parts of things, by their ids. */
export const objectsOf = (tables: readonly AskableTable[]): Map<string, AskableTable> => new Map(tables.flatMap((table) => (table.thing ? table.thing.parts.map((part) => part.table) : [table])).map((table) => [table.id, table]))

/**
 * Refuses a number of which a part lies where this person may not ask, before anything is asked anywhere. It names the number and not the source, because that there is one is nobody's business
 * who may not see it.
 */
export function mayAsk(numbers: readonly AcrossNumber[], tables: ReadonlyMap<string, AskableTable>, titleOf: (id: string) => string): void {
  for (const number of numbers) {
    const needed = number.parts.flatMap((part) => [part.object, ...part.ways.keys(), ...(part.with ? [part.with.object] : [])])
    if (needed.some((object) => !tables.get(object)?.seen)) throw new NoNumber(`"${titleOf(number.id)}" is made of several sources, and you may not ask all of them. So there is no number for you: a part of it would look like the whole.`)
  }
}

export function asking({ map, tables, today, run, limit = MOST_GROUPS }: NumbersAsked): Ask {
  const around: Around = { map, tables: objectsOf(tables), today, limit }
  const objects = [...around.tables.values()]
  const all = async (question: CheckedQuestion, what: string): Promise<readonly Row[]> => {
    const { rows, more } = await run(question, objects)
    if (more || rows.length > limit) throw new NoNumber(`There are more than ${limit.toLocaleString('en-US')} ${what}, which is more than one answer puts together. Ask for a shorter time, or for fewer things to split by.`)
    return rows
  }
  return {
    async part(question) {
      const rows = await all(questionOf(question, around), 'groups')
      return rows.map((row) => ({ keys: row.slice(0, question.keys.length), values: row.slice(question.keys.length) }))
    },
    async rates(question) {
      const rows = await all(questionOfRates(question, around), 'rates')
      return rows.map(([currency, since, rate]) => {
        if (currency === null || since === null || rate === null) throw new NoNumber('The table of rates has a line without a currency, a day or a rate. Somebody has to fill it in, or take the line out with "where" of its "rates".')
        return { currency: currency!, since: since!, rate: rate! }
      })
    },
    async firstDay(at) {
      const [row] = await all(questionOfFirstDay(at, around), 'days')
      return row?.[0] ?? null
    },
  }
}
export { questionOf, questionOfFirstDay, questionOfRates, type Around } from './question.ts'
