/**
 * Asks the sources for a number that lies in several of them (#2462, docs/agents/questions-across.md). What is added up at which table, and how the sums come together, is the matter of
 * `@nexgile/agent-ontology/numbers`. Here each of its questions becomes one of the map, and whoever calls this answers it as every other one: with the rights of the person, the limits and the record.
 */
import { type AcrossQuestion, answerOf, type Ask, NoNumber, type NumbersAnswer, workOut } from '@nexgile/agent-ontology/numbers'
import { type Askable, type AskableTable, byValues, type CheckedQuestion, inGroups, objectsOf, objectsOfNumber, tablesOfSums, withEveryValue } from '@nexgile/agent-spec/asked'
import type { AcrossNumber, MapForReach } from '@nexgile/agent-spec/meanings'
import type { Row } from '../join/index.ts'
import { apart, howMany, takenAway } from './apart.ts'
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
   * of a person: one time, one line in the record. It rejects when a source does not answer, with an error whose words are for whoever asked. `tables`: what the question may name, as
   * `tablesOfSums` gives it. A thing can have the id of an object, and has another one there. `fits`: of how many rows of an object it was counted that they fit, for its plan.
   */
  run(question: CheckedQuestion, tables: readonly AskableTable[], fits?: ReadonlyMap<string, number>): Promise<{ rows: readonly Row[]; more: boolean }>
  limit?: number
  /** What the questions say of themselves, for whoever reads the answer. */
  notes?: Set<string>
}

/**
 * Refuses a number of which a part lies where this person may not ask, before anything is asked anywhere. It names the number and not the source, because that there is one is nobody's business
 * who may not see it.
 */
export function mayAsk(numbers: readonly AcrossNumber[], tables: ReadonlyMap<string, AskableTable>, titleOf: (id: string) => string): void {
  for (const number of numbers) {
    if (objectsOfNumber(number).some((object) => !tables.get(object)?.seen)) throw new NoNumber(`"${titleOf(number.id)}" is made of several sources, and you may not ask all of them. So there is no number for you: a part of it would look like the whole.`)
  }
}

/** Whether a question asks for numbers that are made of several sources. Then `answerNumbers` answers it, and no plan does. */
export const isAcross = (question: CheckedQuestion): question is AcrossQuestion => question.across !== undefined

/**
 * Answers a question about numbers over several sources, as `checkQuestion` gives it, with the lines and the notes that every other question has. `run` answers each of the questions that it takes,
 * the way in which one of a person is answered: with their rights, their limits and one line in the record for all of them together. It fails with a `NoNumber` whose words are for whoever asked,
 * and never gives a part of a number.
 */
export async function answerNumbers(question: AcrossQuestion, { tables, overThings }: Pick<Askable, 'tables' | 'overThings'>, run: NumbersAsked['run'], { letters = null, limit }: { letters?: string | null; limit?: number } = {}): Promise<NumbersAnswer> {
  const { asked, objects } = question.across
  const { map } = overThings!
  const titles = { number: (id: string) => map.numbers[id]?.title ?? id, object: (id: string) => map.objects[id]?.title ?? id }
  const known = objectsOf(tables)
  mayAsk(asked.map(({ number }) => number), known, titles.number)
  // what a split needs on its way is asked too
  if (objects.some((object) => !known.get(object)?.seen)) throw new NoNumber('This question goes over a source that you may not ask. So there is no number for you.')
  const notes = new Set(question.notes)
  const worked = await workOut(asked.map(({ number }) => number), asked.map(({ wanted }) => wanted), asking({ map, tables, today: question.today, run, notes, ...(limit !== undefined && { limit }) }), titles.number)
  const answer = answerOf(question, worked, titles, letters)
  return { ...answer, notes: [...notes, ...answer.notes] }
}

/**
 * What a question will ask of the sources as far as it is known before the first of them has answered, so that whoever asks can look at all of it first. What it asks then hangs on the answers:
 * an amount is asked for by its currency and month only where there is more than one currency.
 */
export async function firstQuestions(question: AcrossQuestion, askable: Pick<Askable, 'tables' | 'overThings'>): Promise<CheckedQuestion[]> {
  const all = new Map<string, CheckedQuestion>()
  await answerNumbers(question, askable, async (one) => { all.set(JSON.stringify(one), one); return { rows: [], more: false } })
  return [...all.values()]
}

export function asking({ map, tables, today, run, notes, limit = MOST_GROUPS }: NumbersAsked): Ask {
  const around: Around = { map, tables: objectsOf(tables), today, limit }
  const named = tablesOfSums(tables)
  const all = async (question: CheckedQuestion, what: string, fits?: ReadonlyMap<string, number>): Promise<readonly Row[]> => {
    const { rows, more } = await run(question, named, fits)
    if (more || rows.length > limit) throw new NoNumber(`There are more than ${limit.toLocaleString('en-US')} ${what}, which is more than one answer puts together. Ask for a shorter time, or for fewer things to split by.`, 'too_much')
    return rows
  }
  const sizes = new Map<string, Promise<number | null>>()
  /** `what`: what each line stands for. `plain`: the same question where nothing but counts and sums is asked, because only these can be taken away from each other. */
  const groupsOf = async (question: CheckedQuestion, what: string, plain = question): Promise<readonly Row[]> => {
    const two = apart(plain, around.tables)
    if (two === null) return all(question, what)
    const key = JSON.stringify(two.size)
    const size = sizes.get(key) ?? all(two.size, 'groups').then(howMany)
    sizes.set(key, size)
    const out = await size
    if (out === null) return all(question, what)
    const [every, without] = await Promise.all([all(two.all, what), out === 0 ? [] : all(two.out, what, new Map([[two.other, out]]))])
    return takenAway(every, without, question.keys.length, question.keys.map((_, at) => question.columns[at]!.kind === 'number'))
  }
  return {
    today,
    async part(question) {
      const part = questionOf(question, around)
      for (const note of part.notes) notes?.add(note)
      // no source has to know what a median is: it says how often each value is there
      const made = byValues(part, { tables: [...around.tables.values()] }, limit)
      const { over, ...asks } = made
      // the last column says where a line ends that stands for several values, and here each of them has its own
      const every = made.near && question.calls.every(({ name }) => name === 'percentile') ? { ...withEveryValue(asks), columns: asks.columns.slice(0, -1) } : asks
      const rows = await groupsOf(question.isOfValues ? every : asks, over ? 'different values' : 'groups', every)
      const [lines, own] = question.isOfValues ? [rows, question.keys.length + 1] : [over ? inGroups(made, rows, false).lines : rows, question.keys.length]
      return lines.map((row) => ({ keys: row.slice(0, own), values: row.slice(own, own + question.calls.length) }))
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
