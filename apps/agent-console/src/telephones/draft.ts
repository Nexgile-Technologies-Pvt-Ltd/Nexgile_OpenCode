/** Which telephones agents reach, as somebody chooses it in the fields, and what is wrong with it. The rules are those of the Runtime (`packages/agent-runtime/src/telephones/rule.ts`). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { isPhone, linesOf } from '../night-rest/draft.ts'

export type TelephonesNow = Answer<'telephones.get'>
export type Say = TelephonesNow['beyond']

export interface TelephonesDraft {
  /** By ISO 3166. Nothing: nobody has said it. */
  home: string
  /** Only the countries that are named, and not every one. */
  isSome: boolean
  /** Without `home`, which always belongs to them. */
  countries: readonly string[]
  beyond: Say
  costly: Say
  /** One on each line, as somebody writes it. */
  numbers: string
}
/** What the setting `telephones` holds. */
interface Written {
  home?: string
  countries?: readonly string[]
  beyond?: Say
  costly?: Say
  numbers?: readonly string[]
}
export type TelephonesField = 'countries' | 'numbers'

export function draftOf(value: unknown): TelephonesDraft {
  const { home = '', countries, beyond = 'ask', costly = 'ask', numbers = [] } = (value ?? {}) as Written
  return { home, isSome: countries !== undefined, countries: (countries ?? []).filter((one) => one !== home), beyond, costly, numbers: numbers.join('\n') }
}

/** Those that are reached, the one of a number that says none too. */
export const reachedOf = ({ home, countries }: Pick<TelephonesDraft, 'home' | 'countries'>): string[] => [...new Set([...(home === '' ? [] : [home]), ...countries])].sort()

/** Only what is different from the usual stands in the setting. */
export const valueOfDraft = ({ home, isSome, countries, beyond, costly, numbers }: TelephonesDraft): Written => ({
  ...(home !== '' && { home }),
  ...(isSome && { countries: reachedOf({ home, countries }), ...(beyond === 'refuse' && { beyond }) }),
  ...(costly === 'refuse' && { costly }),
  ...(linesOf(numbers).length > 0 && { numbers: linesOf(numbers) }),
})

export const isSameDraft = (a: TelephonesDraft, b: TelephonesDraft): boolean => JSON.stringify(valueOfDraft(a)) === JSON.stringify(valueOfDraft(b))

/** What is wrong, by the field in which it stands. `line`: which telephone. */
export function problemsOfDraft({ home, isSome, countries, numbers }: TelephonesDraft): ReadonlyMap<TelephonesField, { text: TextKey; line?: string }> {
  const problems = new Map<TelephonesField, { text: TextKey; line?: string }>()
  if (isSome && reachedOf({ home, countries }).length === 0) problems.set('countries', { text: 'telephones.reaches.missing' })
  const wrong = linesOf(numbers).find((line) => !isPhone(line))
  if (wrong !== undefined) problems.set('numbers', { text: 'telephones.numbers.wrong', line: wrong })
  return problems
}
