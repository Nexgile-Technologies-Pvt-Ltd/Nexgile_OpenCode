/**
 * The kinds of values that a note about an agent can have (BLD-3): how a person or a file writes one, how it is kept, and whether what somebody
 * noted before still fits the field that the organisation fixed since. Pure.
 *
 * A number is kept as `1250.5`, a day as `2026-05-12`, a choice as the field writes it, and a person by the id of the member.
 */
import { registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioFieldKind, type StudioValueProblem } from '@nexgile/platform-client'

/** What a value is checked against. A note of one agent alone is a text. */
export interface Shape {
  kind: StudioFieldKind
  choices: readonly string[]
  several: boolean
}
export const FREE: Shape = { kind: 'text', choices: [], several: false }

/** One note as it is kept: words, or the member whom it names. */
export interface Kept {
  vals: readonly string[]
  personId: string | null
}
export const EMPTY: Kept = { vals: [], personId: null }
export const isEmpty = ({ vals, personId }: Kept): boolean => vals.length === 0 && personId === null
export const isSameValue = (a: Kept, b: Kept): boolean => a.personId === b.personId && a.vals.length === b.vals.length && a.vals.every((value, nth) => value === b.vals[nth])

export type Fitted = { ok: true; kept: Kept } | { ok: false; problem: StudioValueProblem }
const no = (problem: StudioValueProblem): Fitted => ({ ok: false, problem })
const words = (value: string): Fitted => ({ ok: true, kept: { vals: [value], personId: null } })

/** So many digits are sorted and compared without a mistake. */
const DIGITS = 15

/**
 * `1250.5`, `1250,5`, `1,250.50`, `1.250,50`, `1 250,5`. Null when it is no number, and for `1,250`: that is 1250 for some people and 1.25 for
 * others, and nobody should have to find out later which of them wrote it.
 */
export function numberOf(text: string): string | null {
  const said = text.trim().replace(/^[−–]/, '-').replace(/(?<=\d)[ \u00A0\u202F'’](?=\d{3}(?!\d))/g, '')
  if (!/^[+-]?\d[\d.,]*$/.test(said)) return null
  const [points, commas] = [said.split('.').length - 1, said.split(',').length - 1]
  const last = Math.max(said.lastIndexOf('.'), said.lastIndexOf(','))
  // the sign for the part after the whole: the last of two different ones, or the only one that is there once
  const mark = points > 0 && commas > 0 ? said[last]! : points === 1 && commas === 0 ? '.' : commas === 1 && points === 0 ? ',' : null
  if (mark === ',' && points === 0 && /^[+-]?[1-9]\d{0,2},\d{3}$/.test(said)) return null
  const [whole, part = '', more] = mark ? said.split(mark) : [said]
  if (more !== undefined || /[.,]/.test(part)) return null
  // thousands stand in groups of three
  if (/[.,]/.test(whole!) && !/^[+-]?\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(whole!)) return null
  const digits = whole!.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '')
  const rest = part.replace(/0+$/, '')
  if (digits.length + rest.length > DIGITS) return null
  const number = `${digits}${rest && `.${rest}`}`
  return said.startsWith('-') && number !== '0' ? `-${number}` : number
}

const isDay = (year: number, month: number, day: number): boolean => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return year >= 1900 && year <= 2999 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
/** `2026-05-12`, also with a time behind it as a spreadsheet writes it, and `12.5.2026`. Null for `05/12/2026`: that is another day for each reader. */
export function dayOf(text: string): string | null {
  const said = text.trim()
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/.exec(said)
  const points = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})$/.exec(said)
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : points ? [points[3], points[2], points[1]] : []
  if (!year || !month || !day || !isDay(Number(year), Number(month), Number(day))) return null
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

/** The choices that these words name, in the order of the field: `FI`, or `fi, HR` for several. Null when one of them is none. */
function choicesOf(values: readonly string[], { choices, several }: Shape): string[] | null {
  const known = new Map(choices.map((choice) => [registryKeyOf(choice), choice]))
  const named = values.flatMap((value) => {
    const whole = known.get(registryKeyOf(value))
    if (whole) return [whole]
    // a choice can have a comma in it, so the whole is looked for first
    return several ? value.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean).map((part) => known.get(registryKeyOf(part)) ?? null) : [null]
  })
  return named.includes(null) ? null : choices.filter((choice) => named.includes(choice))
}

/** What was typed, sent or read out of a file, as it is kept. A person comes as the id of a member. */
export function fit(shape: Shape, values: readonly string[], isMember: (id: string) => boolean): Fitted {
  if (values.length === 0) return { ok: true, kept: EMPTY }
  if (shape.kind === 'choice') {
    const chosen = choicesOf(values, shape)
    if (!chosen) return no('no_choice')
    return chosen.length > 1 && !shape.several ? no('one_choice') : { ok: true, kept: { vals: chosen.slice(0, V.chosen), personId: null } }
  }
  if (values.length > 1) return no('one_choice')
  const [value] = values as [string]
  switch (shape.kind) {
    case 'text':
      return words(value)
    case 'number': {
      const number = numberOf(value)
      return number === null ? no('no_number') : words(number)
    }
    case 'day': {
      const day = dayOf(value)
      return day === null ? no('no_day') : words(day)
    }
    case 'person':
      return isMember(value) ? { ok: true, kept: { vals: [], personId: value } } : no('no_member')
  }
}

/** Why there is no such thing as a value of this kind here. */
const WRONG: Record<Exclude<StudioFieldKind, 'text'>, StudioValueProblem> = { number: 'no_number', day: 'no_day', choice: 'no_choice', person: 'no_member' }

/** What is kept, as the field reads it now: a text of before that is a number is one. One that does not fit stays as it is, with the reason. */
export function readAs(shape: Shape, kept: Kept, isMember: (id: string) => boolean): { kept: Kept; problem: StudioValueProblem | null } {
  if (isEmpty(kept) || shape.kind === 'text') return { kept, problem: null }
  if (kept.personId !== null) return { kept, problem: shape.kind !== 'person' ? WRONG[shape.kind] : isMember(kept.personId) ? null : 'no_member' }
  if (shape.kind === 'person') return { kept, problem: 'no_member' }
  const fitted = fit(shape, kept.vals, isMember)
  return fitted.ok ? { kept: fitted.kept, problem: null } : { kept, problem: fitted.problem }
}
