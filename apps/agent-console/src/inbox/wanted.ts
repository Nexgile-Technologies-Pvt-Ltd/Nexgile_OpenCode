/** What somebody would have wanted instead, when they say no to an approval: values of the same kinds as the ones that are there. */
import { hasWrongDigit, isRightNumber, plainNumber } from '@nexgile/agent-spec/checked-numbers'
import { decimalIn, meaningOf } from '@nexgile/agent-spec/values'
import { asTyped, readTypedNumber } from '@nexgile/ui/typed-number'
import type { Language } from '../i18n/index.ts'
import type { Approval } from './words.ts'

type Before = Pick<Approval, 'input' | 'inputFields'>
/** What stands in the fields that somebody has written into. Yes and no are chosen. */
export type Written = Readonly<Record<string, string | boolean>>
/** `isUnclear`: a number that can be read in two ways, and not one that is none. `isWrongDigit`: an account number whose check digits do not fit. */
export interface WrongWanted { name: string; isUnclear: boolean; isWrongDigit?: true }

const isDecimal = ({ input, inputFields }: Before, name: string): boolean => typeof input[name] === 'string' && meaningOf([name], inputFields)?.format === 'decimal'
/** No request says which of its texts is an account number. One that holds a right one, or the sign of a hidden one, is. */
const isAccount = (value: unknown): value is string => typeof value === 'string' && (value.startsWith('[iban ') || isRightNumber('iban', plainNumber('iban', value)))
const isNumber = (before: Before, name: string): boolean => typeof before.input[name] === 'number' || isDecimal(before, name)

/** An amount stands in its field as the page above has it, and a number so that it is read as the same one again. */
export function shownIn(before: Before, name: string, language: Language): string | boolean {
  const value = before.input[name]
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return asTyped(value, language)
  return isDecimal(before, name) ? decimalIn(language, String(value)) : String(value)
}

/** The values that are others now, or the first field in which no number stands. An empty one is none. */
export function wantedIn(before: Before, written: Written, language: Language): { wanted: Record<string, unknown> | null } | { wrong: WrongWanted } {
  const wanted: Record<string, unknown> = {}
  for (const [name, now] of Object.entries(written)) {
    if (now === shownIn(before, name, language)) continue
    const was = before.input[name]
    if (typeof now === 'string' && isAccount(was)) {
      if (hasWrongDigit('iban', now)) return { wrong: { name, isUnclear: false, isWrongDigit: true } }
      if (plainNumber('iban', now) === plainNumber('iban', was)) continue
    }
    if (!isNumber(before, name)) { wanted[name] = now; continue }
    const read = readTypedNumber(String(now))
    if (read.is !== 'number') return { wrong: { name, isUnclear: read.is === 'two_ways' } }
    if (read.value !== Number(before.input[name])) wanted[name] = isDecimal(before, name) ? read.text : read.value
  }
  return { wanted: Object.keys(wanted).length === 0 ? null : { ...before.input, ...wanted } }
}
