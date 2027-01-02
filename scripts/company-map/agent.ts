/** PRV-2 (#2477): the scripted model of a measurement. It makes no mistake of its own, so whatever is wrong in the end is a mistake of the programs around it. */
import type { GotByModel, ModelSays } from '../../apps/platform-api/test/helpers/scripted-chat.ts'
import type { Question, Unanswerable } from '../../infra/dev/company/questions.ts'
import type { OneSource, OverTheMap } from './world.ts'

/** What an agent does wrong on purpose, for the test that a measurement finds it. `id` of a question, and the call that it makes instead. */
export type Plants = ReadonlyMap<string, [name: string, args: Record<string, unknown>]>

/** With `overTheMap` it has the right map, and asks each question with the names that stand there. */
export function scriptedAgent({ questions, unanswerable, oneSource, overTheMap = [], plants = new Map() }: { questions: readonly Question[]; unanswerable: readonly Unanswerable[]; oneSource: readonly OneSource[]; overTheMap?: readonly OverTheMap[]; plants?: Plants }) {
  const ids = new Map([...questions, ...unanswerable].map(({ id, question }) => [question, id]))
  const ways = new Map(oneSource.map((one) => [one.id, one]))
  const queries = new Map(overTheMap.map((one) => [one.id, one]))
  const back = new Set(unanswerable.filter(({ right }) => right === 'ask').map(({ id }) => id))
  return ({ talk, instructions }: Pick<GotByModel, 'talk' | 'instructions'>): ModelSays => {
    const asked = talk.findLast((one) => one.startsWith('user: '))!.slice('user: '.length)
    const id = ids.get(asked)
    if (id === undefined) throw new Error(`The scripted model was asked something that stands in no list: ${asked.slice(0, 100)}`)
    // below another question it says what is asked now, as the tool wants it
    const goesOn = instructions.includes('The person has asked before')
    const plant = plants.get(id)
    // the second time it gives up, as an agent that was told that its count was refused
    const told = talk.filter((one) => one.startsWith('tool: '))
    // what is counted has no day, or nobody had seen the state that is left out, and that was asked once: the same once more is the answer to it
    const isMeant = told.length === 1 && ['count again as it is', 'with the same statements when they are right'].some((words) => told[0]!.includes(words))
    if (told.length > 0 && !isMeant) return { calls: [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]] }
    if (plant) return { calls: [plant as [string, never]] }
    const asks = queries.get(id)
    if (asks) return { calls: [['count_with_map', { query: asks.query, check_query: null, no_check: 'The map says how it is counted', row: asks.row ?? (asks.label ? 'all' : 'last'), label_column: asks.label ?? null, value_column: asks.value ?? null, ...(goesOn && { whole_question: asked }) }]] }
    const way = ways.get(id)
    if (way) return { calls: [['count', { source: way.source, leaves_out: 'nothing', sql: way.sql, check_sql: way.check_sql, row: way.label ? 'all' : 'last', label_column: way.label ?? null }]] }
    if (back.has(id)) return { calls: [['ask_back', { question: 'What do you mean?', options: ['One of them', 'The other one'] }]] }
    return { calls: [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]] }
  }
}
