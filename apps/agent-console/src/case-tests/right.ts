/** What a person says would have been right in a case, as the form has it, and as the Runtime takes it. */
import { readTypedNumber } from '@nexgile/ui/typed-number'
import type { CallInput } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { type OpenCase, plainOf, type ShownField } from './words.ts'

export type RightBody = NonNullable<CallInput<'case_tests.ask'>['body']>['right']

/** About an action that was done in the case. `open`: the test does not look at it. `other`: it was right, but for some of its values. */
export const SAID = ['open', 'same', 'other', 'not'] as const
export type Said = (typeof SAID)[number]

export interface RightForm {
  /** Everything was right, and has to stay so. */
  asItWas: boolean
  text: string
  /** Empty: nobody has said it yet. */
  result: string
  /** For each action of the case, in its order. */
  actions: readonly Said[]
  /** With `other`: the values of its fields, by their names. */
  values: ReadonlyArray<Readonly<Record<string, string>>>
  /** Actions that were not done and should have been, once each. */
  more: readonly string[]
  /** Places in the answers of people: there nobody would have been asked. */
  unasked: readonly number[]
  /** Empty: no judge looks at it. */
  judge: string
}

export const nameOf = (field: ShownField): string => plainOf(field.name)
/** What a person can type anew: one short value. */
export const mayType = ({ plain }: ShownField): boolean => plain !== undefined && (typeof plain !== 'string' || !plain.includes('\n'))
const valuesOf = (fields: readonly ShownField[]): Record<string, string> => Object.fromEntries(fields.filter(mayType).map((field) => [nameOf(field), String(field.plain)]))

/** As it was left when it came back after the second look, or for a new one with nothing in it but the judge that found something wrong. */
export function formOf({ shown: { end, could }, right, judges }: Pick<OpenCase, 'shown' | 'right' | 'judges'>): RightForm {
  const values = end.actions.map(({ fields }) => valuesOf(fields))
  // with one end alone there is nothing to choose
  if (right === null) return { asItWas: false, text: '', result: could.results.length === 1 ? could.results[0]! : '', actions: end.actions.map(() => 'open'), values, more: [], unasked: [], judge: judges[0]?.judge ?? '' }
  // how often each action is right beside the ones that are named with their place
  const free = new Map(right.actions.filter(({ at }) => at === null).map(({ action, times }) => [action, times - sumOf(right.actions.filter((one) => one.at !== null && one.action === action))]))
  const actions = end.actions.map(({ action, times }, at): Said => {
    const its = right.actions.find((one) => one.at === at)
    if (its) return Object.keys(its.with).length > 0 ? 'other' : 'same'
    const left = free.get(action)
    if (left === undefined) return 'open'
    free.set(action, left - times)
    return left >= times ? 'open' : 'not'
  })
  for (const { at, with: given } of right.actions) if (at !== null) for (const [name, value] of Object.entries(given)) if (Object.hasOwn(values[at] ?? {}, name)) values[at]![name] = String(value)
  return {
    asItWas: right.asItWas, text: right.text, result: right.result ?? '', actions, values,
    more: right.actions.filter(({ action, at }) => at === null && !end.actions.some((one) => one.action === action)).map(({ action }) => action),
    unasked: right.unasked, judge: right.judge ?? '',
  }
}

const sumOf = (actions: ReadonlyArray<{ times: number }>): number => actions.reduce((sum, { times }) => sum + times, 0)

/** What is missing or cannot be read, by the name of its field on the page. */
export type Wrong = ReadonlyMap<string, TextKey>
export const placeOf = (at: number, name: string): string => `value ${at} ${name}`

/**
 * What the Runtime is told. An action that must not be done is one that is done no time. Where the same action was done twice and one of them was wrong, the number of the
 * others says so: a test cannot forbid one input of an action and take another.
 */
export function rightOf(form: RightForm, { shown: { end, could } }: Pick<OpenCase, 'shown'>): { right: RightBody } | { wrong: Wrong } {
  const { asItWas, more, unasked, judge } = form
  const text = form.text.trim()
  if (asItWas) return { right: { asItWas, text } }
  const wrong = new Map<string, TextKey>()
  if (text === '') wrong.set('text', 'caseTests.right.text.missing')
  if (form.result === '' && could.results.length > 0) wrong.set('result', 'caseTests.right.result.missing')
  const actions: RightBody['actions'] = []
  for (const [at, { action, times, fields }] of end.actions.entries()) {
    const said = form.actions[at]!
    if (said !== 'same' && said !== 'other') continue
    const given: Record<string, unknown> = {}
    if (said === 'other') {
      for (const field of fields.filter(mayType)) {
        const [name, value] = [nameOf(field), form.values[at]![nameOf(field)]!]
        if (value === String(field.plain)) continue
        const read = readAs(field.plain!, value)
        if ('problem' in read) wrong.set(placeOf(at, name), read.problem)
        else given[name] = read.value
      }
      if (Object.keys(given).length === 0 && ![...wrong.keys()].some((place) => place.startsWith(placeOf(at, '')))) wrong.set(placeOf(at, nameOf(fields.find(mayType)!)), 'caseTests.right.value.same')
    }
    actions.push({ action, times, at, ...(Object.keys(given).length > 0 && { with: given }) })
  }
  const never = new Set(end.actions.filter((_, at) => form.actions[at] === 'not').map(({ action }) => action))
  for (const id of never) actions.push({ action: id, times: sumOf(end.actions.filter(({ action }, at) => action === id && form.actions[at] !== 'not')) })
  for (const action of more) actions.push({ action, times: 1 })
  if (wrong.size > 0) return { wrong }
  return { right: { asItWas, text, ...(form.result !== '' && { result: form.result }), actions, unasked: [...unasked], ...(judge !== '' && { judge }) } }
}

/** As what stood there. */
function readAs(was: string | number | boolean, typed: string): { value: string | number | boolean } | { problem: TextKey } {
  if (typeof was === 'string') return { value: typed }
  if (typeof was === 'boolean') return { value: typed === 'true' }
  const read = readTypedNumber(typed)
  return read.is === 'number' ? { value: read.value } : { problem: read.is === 'two_ways' ? 'inbox.field.unclear' : 'caseTests.right.value.number' }
}

/** The test has changed: a value was replaced by hand, or somebody has sent it back. What the person has typed stays, and the rest is as the test has it now. */
export function movedTo(form: RightForm, before: Pick<OpenCase, 'shown'>, now: Pick<OpenCase, 'shown' | 'right' | 'judges'>): RightForm {
  const [was, is] = [before.shown.end.actions, now.shown.end.actions]
  if (was.length !== is.length || was.some(({ action }, at) => action !== is[at]!.action)) return formOf(now)
  const values = is.map(({ fields }, at) => {
    const [old, typed] = [valuesOf(was[at]!.fields), form.values[at]!]
    return Object.fromEntries(Object.entries(valuesOf(fields)).map(([name, value]) => [name, Object.hasOwn(typed, name) && typed[name] !== old[name] ? typed[name]! : value]))
  })
  return { ...form, values }
}
