/**
 * How a real run ended, and what would have been right instead (EVA-6): as the lines that a person reads, and as the form in which they write it.
 */
import type { TFunction } from 'i18next'
import { type EndOfRun, markOf, type Mark } from '@nexgile/agent-spec/make-tests'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRunChoices, StudioTestCase } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { isGroup, isText, isTyped } from '../../unsent'
import { asTyped, type Field, type Fields, fromPlaces, placesIn, typedValue, valueWords } from '../values'

export type Choices = StudioRunChoices
type Done = NonNullable<EndOfRun['actions']>[number]
const STATES = ['done', 'waiting', 'failed', 'overdue'] as const
type State = (typeof STATES)[number]

/** What came out of the run. */
export const cameOf = ({ said }: Pick<StudioTestCase, 'said'>): EndOfRun => (said[0]?.decision ?? {}) as EndOfRun
export const markOfRun = ({ said, state, because, right }: StudioTestCase): Mark =>
  markOf({ said, state, because, right, tests: { kind: 'runs', id: '' } } as unknown as Parameters<typeof markOf>[0])

/** A field that the newest version does not know any more, such as one of an action that is gone, keeps its id as its name. */
const unknownField = (id: string, value: unknown): Field => ({
  id, title: id, values: [], type: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value === 'object' && value !== null ? (Array.isArray(value) ? 'array' : 'object') : 'string',
})
export const actionOf = (choices: Choices | undefined, id: string): { title: string; fields: readonly Field[] } => choices?.actions.find((one) => one.id === id) ?? { title: id, fields: [] }

export interface EndLine {
  /** `times`: how often it was done, when that is not once. */
  what: 'result' | 'action' | 'text'
  words: string
  values: string[]
}
export const resultOf = (t: TFunction, { result, state = 'done' }: EndOfRun): string => (result !== undefined ? written(result) : t(`studio.tests.runs.state.${state}`))
const actionLine = (t: TFunction, { action, times, with: given = {} }: Done, choices: Choices | undefined): EndLine => {
  const { title, fields } = actionOf(choices, action)
  return {
    what: 'action', words: times === 1 ? title : t(times === 0 ? 'studio.tests.runs.end.not' : 'studio.tests.runs.end.times', { count: times, times: formatNumber(times), title }),
    values: placesIn(given).map(([place, value]) => {
      const field = fields.find(({ id }) => id === place)
      return t('studio.tests.value.named', { name: field?.title ?? place, value: valueWords(t, value, field?.type) })
    }),
  }
}
/** The result, then each thing that was done with what. */
export const endLines = (t: TFunction, end: EndOfRun, choices: Choices | undefined): EndLine[] => [
  { what: 'result', words: resultOf(t, end), values: [] },
  ...(end.actions ?? []).map((one) => actionLine(t, one, choices)),
  ...(end.text ? [{ what: 'text' as const, words: t('studio.tests.runs.end.text', { text: written(end.text) }), values: [] }] : []),
]
const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)
/** Only what is not as it came, for the short line "right would be …". */
export function otherLines(t: TFunction, came: EndOfRun, right: EndOfRun, choices: Choices | undefined): EndLine[] {
  const [was, now] = [endLines(t, came, choices), endLines(t, right, choices)]
  const gone = (came.actions ?? []).filter(({ action, times }) => times > 0 && !(right.actions ?? []).some((one) => one.action === action)).map((one) => actionLine(t, { action: one.action, times: 0 }, choices))
  const others = [...now.filter((line) => !was.some((one) => same(one, line))), ...gone]
  return others.length > 0 ? others : now
}

// ── the form "right would be" ────────────────────────────────────────────────

export interface DraftAction { action: string; times: string; typed: Record<string, string> }
export interface Draft { result: string; actions: DraftAction[]; text: string }
export const isDraft = (kept: unknown): kept is Draft =>
  isGroup(kept) && isText(kept.result) && isText(kept.text) && Array.isArray(kept.actions) && kept.actions.every((one) => isGroup(one) && isText(one.action) && isText(one.times) && isTyped(one.typed))

/** All fields that somebody can write for an action: those that it has, and what was sent with it and is no field any more. */
export function fieldsOfAction(choices: Choices | undefined, { action, typed }: DraftAction, came: EndOfRun): readonly Field[] {
  const known = actionOf(choices, action).fields
  const given = new Map((came.actions ?? []).filter((one) => one.action === action).flatMap(({ with: one = {} }) => placesIn(one)))
  return [...known, ...Object.keys(typed).filter((id) => !known.some((field) => field.id === id)).map((id) => unknownField(id, given.get(id)))]
}
export function draftOf(end: EndOfRun, choices: Choices | undefined): Draft {
  return {
    result: end.result !== undefined ? `result:${end.result}` : `state:${end.state ?? 'done'}`,
    actions: (end.actions ?? []).filter(({ times }) => times > 0).map(({ action, times, with: given = {} }) => {
      const { fields } = actionOf(choices, action)
      return { action, times: String(times), typed: Object.fromEntries(placesIn(given as Fields).map(([place, value]) => [place, asTyped(value, fields.find(({ id }) => id === place)?.type)])) }
    }),
    text: end.text ?? '',
  }
}
/** The results of the workflow, how a run can stand without one, and what came out of this one, although the newest version may not know it. */
export const resultsOf = (choices: Choices | undefined, came: EndOfRun): string[] => [
  ...new Set([...(came.result === undefined ? [] : [`result:${came.result}`]), ...(choices?.results ?? []).map((one) => `result:${one}`), ...STATES.map((one) => `state:${one}`)]),
]
export const resultWord = (t: TFunction, value: string): string => (value.startsWith('result:') ? written(value.slice(7)) : t(`studio.tests.runs.state.${value.slice(6) as State}`))

const TIMES = /^[1-9]\d{0,3}$/
/** The places of the form that do not fit: `0.times`, `0.amount`. */
export const wrongIn = ({ actions }: Draft, choices: Choices | undefined, came: EndOfRun): string[] =>
  actions.flatMap((one, at) => [
    ...(TIMES.test(one.times.trim()) ? [] : [`${at}.times`]),
    ...fieldsOfAction(choices, one, came).filter((field) => (one.typed[field.id] ?? '') !== '' && valueAt(field, one, came) === undefined).map(({ id }) => `${at}.${id}`),
  ])
/** What stands there as it came is the value that came, whatever its type is. */
function valueAt(field: Field, { action, typed }: DraftAction, came: EndOfRun): unknown {
  const text = typed[field.id] ?? ''
  for (const one of came.actions ?? []) {
    const was = one.action === action ? new Map(placesIn(one.with ?? {})).get(field.id) : undefined
    if (was !== undefined && asTyped(was, field.type) === text) return was
  }
  return field.type === 'number' ? (/^-?\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : undefined) : typedValue(field, text)
}
/** What the test expects. An empty field is not compared. */
export function endOfDraft({ result, actions, text }: Draft, choices: Choices | undefined, came: EndOfRun): EndOfRun {
  const done = actions.map((one): Done => {
    const given = fieldsOfAction(choices, one, came).flatMap((field) => ((one.typed[field.id] ?? '') === '' ? [] : [[field.id, valueAt(field, one, came)] as const]))
    return { action: one.action, times: Number(one.times), ...(given.length > 0 && { with: fromPlaces(given) as Done['with'] }) }
  })
  return {
    ...(result.startsWith('result:') ? { result: result.slice(7) } : { state: result.slice(6) as State }),
    ...(done.length > 0 && { actions: done }), ...(text.trim() !== '' && { text: text.trim() }),
  }
}
// ── the table ────────────────────────────────────────────────────────────────

/** The text that says most about these runs, such as a letter: the longest one on average. Null: they have none, or they are runs of several workflows with different fields. */
export function mainField(cases: readonly StudioTestCase[], choices: readonly Choices[]): Field | null {
  const lengths = new Map<string, number>()
  for (const { input } of cases.slice(0, 50)) for (const [place, value] of placesIn(input)) if (typeof value === 'string') lengths.set(place, (lengths.get(place) ?? 0) + value.length)
  const [first] = [...lengths].sort((a, b) => b[1] - a[1])
  if (!first || first[1] < LONG * Math.min(cases.length, 50)) return null
  return choices.flatMap(({ input }) => input).find(({ id }) => id === first[0]) ?? { id: first[0], title: first[0], type: 'string', values: [] }
}
/** Characters of a text that is more than a number or a name, on average. */
const LONG = 25
