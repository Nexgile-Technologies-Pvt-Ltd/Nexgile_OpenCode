/** What a question to documents did, step by step, as sentences (docs/agents/questions.md). The steps come from the program that wrote the query, and the words from the page around it. */
import { type AnswerColumn, cellText, type CellWords, isAmount, isOfTime, titleOf } from './answer'

export interface WayField { field: string; table?: string | undefined }
export type WayPart = 'year' | 'quarter' | 'month' | 'week' | 'day' | 'quarter_of_year' | 'month_of_year' | 'weekday' | 'day_of_month'
/** A text of the question, or a number or a day of it. */
export interface WayValue { text: string; isText: boolean }
type Compared = 'is' | 'is_not' | 'less' | 'at_most' | 'more' | 'at_least'
export type AnswerStep =
  | { is: 'rows' | 'beside' | 'perhaps_beside'; table: string }
  | { is: 'only'; of: WayField; how: Compared | 'holds' | 'begins' | 'missing' | 'there' | 'yes' | 'no'; value?: WayValue | undefined }
  | { is: 'one_of'; of: WayField; values: WayValue[] }
  | { is: 'times'; of: WayField; spans: Array<{ from: string; to: string }> }
  | { is: 'conditions'; count: number }
  | { is: 'lines'; by: Array<{ of: WayField; part?: string | undefined } | { is: 'choice' | 'number' }> }
  | { is: 'order'; column: number; isDescending: boolean }
  | { is: 'first'; count: number }

/** The words of a page, by these names. A page has each of them in its own files, and gives them their values by these names too. */
export type WayKey =
  | 'over' | 'overWith' | 'other' | 'perhaps' | 'only' | 'ofTable' | 'oneOf' | 'within' | 'onDay' | 'span' | 'quoted' | 'conditions' | 'lines' | 'oneLine' | 'first'
  | `is.${Extract<AnswerStep, { is: 'only' }>['how'] | 'less_day' | 'at_most_day' | 'more_day' | 'at_least_day'}` | `part.${WayPart | 'top' | 'level'}` | `made.${'choice' | 'number'}`
  | `order.${'largest' | 'smallest' | 'latest' | 'earliest' | 'letters' | 'letters_back'}`
export interface WayWords extends CellWords {
  say(key: WayKey, values?: Record<string, string | number>): string
}

const PARTS: ReadonlySet<string> = new Set<WayPart>(['year', 'quarter', 'month', 'week', 'day', 'quarter_of_year', 'month_of_year', 'weekday', 'day_of_month'])
/** The groups of one level, where groups lie in groups: 1 is the top one. */
const LEVEL = /^level_(\d{1,2})$/
const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value)

export function wayText(steps: readonly AnswerStep[], columns: readonly AnswerColumn[], words: WayWords): string {
  const { say, text, language } = words
  const list = (all: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string => new Intl.ListFormat(language, { type }).format(all)
  const nameOf = ({ field, table }: WayField): string => { const own = text(titleOf({ title: field })); return table === undefined ? own : say('ofTable', { field: own, table: text(table) }) }
  const all = <Is extends AnswerStep['is']>(...is: Is[]) => steps.filter((step): step is Extract<AnswerStep, { is: Is }> => (is as string[]).includes(step.is))
  const others = all('beside', 'perhaps_beside').map(({ is, table }) => say(is === 'beside' ? 'other' : 'perhaps', { table: text(table) }))
  const conditions = [...all('only', 'one_of', 'times').map((step) => conditionOf(step, nameOf(step.of), words, list)), ...all('conditions').map(({ count }) => say('conditions', { count }))]
  const lineOf = (one: Extract<AnswerStep, { is: 'lines' }>['by'][number]): string => {
    if ('is' in one) return say(`made.${one.is}`)
    const level = LEVEL.exec(one.part ?? '')?.[1]
    if (level !== undefined) return say(level === '1' ? 'part.top' : 'part.level', { field: nameOf(one.of), level })
    return one.part !== undefined && PARTS.has(one.part) ? say(`part.${one.part as WayPart}`, { field: nameOf(one.of) }) : nameOf(one.of)
  }
  const orders = all('order').flatMap(({ column, isDescending }) => {
    const own = columns[column]
    if (!own) return []
    const how = isAmount(own) ? (isDescending ? 'largest' : 'smallest') : isOfTime(own) ? (isDescending ? 'latest' : 'earliest') : isDescending ? 'letters_back' : 'letters'
    return [say(`order.${how}`, { column: text(titleOf(own)) })]
  })
  return [
    ...all('rows').slice(0, 1).map(({ table }) => say(others.length === 0 ? 'over' : 'overWith', { table: text(table), others: list(others) })), ...(conditions.length > 0 ? [say('only', { conditions: list(conditions) })] : []),
    ...all('lines').map(({ by }) => (by.length === 0 ? say('oneLine') : say('lines', { by: list(by.map(lineOf)) }))), ...orders, ...all('first').map(({ count }) => say('first', { count })),
  ].join(' ')
}

function conditionOf(step: Extract<AnswerStep, { is: 'only' | 'one_of' | 'times' }>, field: string, words: WayWords, list: (all: readonly string[], type?: 'conjunction' | 'disjunction') => string): string {
  const { say } = words
  const day = (value: string): string => cellText(value, { kind: 'day' }, words)
  const written = ({ text, isText }: WayValue): string => (isText ? say('quoted', { text: words.text(text) }) : isDay(text) ? day(text) : cellText(text, { kind: 'number' }, words))
  if (step.is === 'times') return say('within', { field, either: list(step.spans.map(({ from, to }) => (from === to ? say('onDay', { day: day(from) }) : say('span', { from: day(from), to: day(to) }))), 'disjunction') })
  if (step.is === 'one_of') return say('oneOf', { field, either: list(step.values.map(written), 'disjunction') })
  const { how, value } = step
  const own = value && !value.isText && isDay(value.text) && (how === 'less' || how === 'at_most' || how === 'more' || how === 'at_least') ? `${how}_day` as const : how
  return say(`is.${own}`, { field, value: value ? written(value) : '' })
}
