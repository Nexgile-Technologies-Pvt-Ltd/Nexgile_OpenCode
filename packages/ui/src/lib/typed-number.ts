/**
 * A number as a person types it (#2524). Much of the world writes two and a half as `2,50`. The number field of a browser swallows that comma, so that 250 is saved, or hands on
 * nothing at all, which a form then takes for "nothing said". So a number is typed into a text field with the keyboard for numbers, and read here. `2,5` and `2.5` are one,
 * and what nobody can read for sure is never a number and never empty: it says why.
 */
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { usualDigits } from './usual-digits'

/** `two_ways`: `1,500` is a thousand and a half in one country and one and a half in another. */
export type NumberFault = 'two_ways' | 'no_number' | 'not_whole'
export type TypedNumber =
  | { is: 'empty' }
  /** `text`: with a point and without signs between thousands, for an amount that is sent as it was written. */
  | { is: 'number'; value: number; text: string }
  | { is: NumberFault }

const GROUPED = /^\d{1,3}(?:([.,\s'’])\d{3})+$/
/** Two digits between two signs, as in India: `12,34,567`. */
const IN_LAKHS = /^\d{1,2}(?:,\d{2})+,\d{3}$/
const isGrouped = (whole: string): boolean => /^\d+$/.test(whole) || IN_LAKHS.test(whole) || (GROUPED.test(whole) && new Set(whole.replace(/\d/g, '')).size === 1)

/** `isWhole`: two and a half is none. */
export function readTypedNumber(typed: string, { isWhole = false }: { isWhole?: boolean } = {}): TypedNumber {
  // signs that turn a line around come along when somebody copies
  const text = usualDigits(typed).replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\u00a0\u2009\u202f]/g, ' ').trim()
    // a list out of SAP has the minus behind: `500,00-`. Without its cents it is no amount yet, and nobody can say what the dash is
    .replace(/^(\d.*[.,]\d\d)\s?[-–]$/s, '-$1')
  if (text === '') return { is: 'empty' }
  const [, sign = '', body = ''] = /^([-–+]?)\s*(.*)$/s.exec(text) ?? []
  const marks = body.replace(/[^.,]/g, '')
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(body)) return { is: 'two_ways' }
  // the last one stands before the decimals, when it is there once and another kind, or none, stands before it
  const last = marks.at(-1)
  const hasDecimals = last !== undefined && marks.indexOf(last) === marks.length - 1
  const at = hasDecimals ? body.lastIndexOf(last) : body.length
  const [whole, behind] = [body.slice(0, at), body.slice(at + 1)]
  if (!/^\d*$/.test(behind) || !(whole === '' ? behind !== '' : isGrouped(whole))) return { is: 'no_number' }
  const digits = whole.replace(/\D/g, '').replace(/^0+(?=\d)/, '') || '0'
  const plain = `${digits}${behind === '' ? '' : `.${behind}`}`
  const isLess = (sign === '-' || sign === '–') && Number(plain) !== 0
  const value = Number(isLess ? `-${plain}` : plain)
  if (!Number.isFinite(value)) return { is: 'no_number' }
  if (isWhole && !Number.isInteger(value)) return { is: 'not_whole' }
  return { is: 'number', value, text: isLess ? `-${plain}` : plain }
}

/** What `1,500` can mean, each so that it is read in one way: `1500` and `1.5`. */
export function bothWays(typed: string): { large: string; small: string } {
  const text = usualDigits(typed).trim()
  const [, whole = '', mark = '', behind = ''] = /^[-–+]?\s*(\d+)([.,])(\d{3})/.exec(text) ?? []
  const rest = behind.replace(/0+$/, '')
  // three digits behind the sign are two ways again
  return { large: `${whole}${behind}`, small: rest === '' ? whole : `${whole}${mark}${rest}${rest.length === 3 ? '0' : ''}` }
}

/**
 * What a form holds for a number that somebody typed and that cannot be read. No number of ours may be below nought, so each check of a form, and the service too, refuses it,
 * and it can be kept as JSON. Never "nothing said": an empty limit is no limit.
 */
export const UNREADABLE = -1

export type NumberProblem = NumberFault | 'range'
export interface NumberInputOptions {
  value: number | null | undefined
  /** Undefined: the field is empty. `UNREADABLE`: what stands there is no number of this kind. A number outside of the range is handed on, for the form to refuse. */
  onChange(value: number | undefined): void
  isWhole?: boolean | undefined
  least?: number | undefined
  most?: number | undefined
}

/** The sentence about it: a key of the locales, and what it takes. `format`: a number as it is written in the language of the page. */
export function numberProblemWords(problem: NumberProblem, typed: string, { isWhole = false, least = -Infinity, most = Infinity, format = String }: Pick<NumberInputOptions, 'isWhole' | 'least' | 'most'> & { format?: (value: number) => string } = {}): { key: string; values: Record<string, string> } {
  if (problem === 'two_ways') {
    const { large, small } = bothWays(typed)
    return isWhole ? { key: 'common.number.twoWaysWhole', values: { typed: typed.trim(), large } } : { key: 'common.number.twoWays', values: { typed: typed.trim(), large, small } }
  }
  if (problem !== 'range') return { key: problem === 'not_whole' ? 'common.number.notWhole' : 'common.number.noNumber', values: { typed: typed.trim().slice(0, 40) } }
  if (most === Infinity) return { key: 'common.number.rangeLeast', values: { least: format(least) } }
  return least === -Infinity ? { key: 'common.number.rangeMost', values: { most: format(most) } } : { key: 'common.number.range', values: { least: format(least), most: format(most) } }
}

const languageOfPage = (): string => (typeof document === 'undefined' ? 'en' : document.documentElement.lang)

/**
 * A number as it stands in a field when the form opens: with the sign for decimals of the language, none between thousands, and so that it is read again as the same one.
 * 1.125 is "1.1250", because "1.125" can be read in two ways. An amount that is kept as text keeps all its digits.
 */
export function asTyped(value: number | string, language = languageOfPage()): string {
  const mark = new Intl.NumberFormat(language || 'en', { numberingSystem: 'latn' }).formatToParts(1.5).find(({ type }) => type === 'decimal')?.value
  // a number below a millionth is not written as "1e-7"
  const plain = typeof value === 'number' && /e-/.test(String(value)) ? value.toFixed(12).replace(/0+$/, '') : String(value)
  const text = plain.replace('.', mark === ',' ? ',' : '.')
  return readTypedNumber(text).is === 'two_ways' ? `${text}0` : text
}

const wordsOf = (value: number | null | undefined): string => (value === null || value === undefined || value === UNREADABLE ? '' : asTyped(value))

/** What a field shows after an arrow up or down, one more or one less as in the number field of a browser. Null: another key, or there is no number to count from. */
export function numberAfterArrow(event: KeyboardEvent<HTMLInputElement>, typed: string, { least = -Infinity, most = Infinity }: Pick<NumberInputOptions, 'least' | 'most'> = {}): string | null {
  const now = readTypedNumber(typed)
  if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing || now.is !== 'number' || event.currentTarget.readOnly) return null
  event.preventDefault()
  const next = now.value + (event.key === 'ArrowUp' ? 1 : -1)
  return asTyped(Math.min(most, Math.max(least, Number(next.toFixed(10)))))
}

/**
 * What a text field needs so that somebody can type a number into it, and what is wrong with what stands there. Too little is said when the person leaves the field: `1` is often the begin of `16`.
 * The arrows of the keyboard count, as in the number field of a browser.
 */
export function useNumberInput({ value, onChange, isWhole = false, least = -Infinity, most = Infinity }: NumberInputOptions) {
  const [text, setText] = useState(() => wordsOf(value))
  const [hasLeft, setLeft] = useState(true)
  const read = (typed: string) => readTypedNumber(typed, { isWhole })
  const meant = (typed: string): number | undefined => { const now = read(typed); return now.is === 'number' ? now.value : now.is === 'empty' ? undefined : UNREADABLE }
  // somebody else wrote into it, or the form began again. A form that holds nothing for what it cannot read leaves it in the field
  const known = useRef(value)
  if (known.current !== value) {
    known.current = value
    const is = meant(text)
    if (is !== (value ?? undefined) && !(is === UNREADABLE && (value ?? null) === null)) setText(wordsOf(value))
  }
  const change = (typed: string) => {
    setText(typed)
    setLeft(false)
    known.current = meant(typed)
    onChange(known.current)
  }
  const now = read(text)
  const problem: NumberProblem | null = now.is === 'empty' ? null : now.is !== 'number' ? now.is : now.value > most || (hasLeft && now.value < least) ? 'range' : null
  return {
    text,
    problem,
    input: {
      type: 'text' as const, inputMode: isWhole ? 'numeric' as const : 'decimal' as const, autoComplete: 'off', value: text, 'aria-invalid': problem !== null || undefined,
      onChange: (event: ChangeEvent<HTMLInputElement>) => change(event.target.value),
      onBlur: () => setLeft(true),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') setLeft(true)
        const next = now.is === 'number' ? numberAfterArrow(event, text, { least, most }) : null
        if (next !== null) change(next)
      },
    },
  }
}
