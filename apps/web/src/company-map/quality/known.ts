/** What somebody types as a known answer, and how it is read again (PRV-2). */
import { MAP_QUALITY_LIMITS as L, type DataAnswerCard, type MapKnown, type MapKnownAnswer, type MapQuestion } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { numberInWords } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, formatNumber, numberFormat, typedNumber } from '../../format'

const SIGNS = /[\s'’ \u00a0\u202f]/g
/**
 * A number as somebody types it: `1,234.50`, `1.234,50`, `1 234,5` and `1234.5` are one. With one sign alone it is the one of the language: in English `1,234` is a thousand, and `1,5` is one and a
 * half. Null: it is no number.
 */
export function readNumber(text: string, language = activeLanguage()): string | null {
  const typed = typedNumber(text).replace(/^[+]/, '').replace(SIGNS, '').replace(/^−/, '-')
  if (!/^-?\d[\d.,]*$/.test(typed)) return null
  const [point, comma] = [typed.split('.').length - 1, typed.split(',').length - 1]
  let sign = ''
  if (point > 0 && comma > 0) sign = typed.lastIndexOf('.') > typed.lastIndexOf(',') ? '.' : ','
  else if (point + comma === 1) {
    const one = point === 1 ? '.' : ','
    const thousands = numberFormat(language).formatToParts(12345).find(({ type }) => type === 'group')?.value
    sign = one === thousands && /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(typed) ? '' : one
  }
  const groups = sign === '.' ? ',' : sign === ',' ? '.' : null
  // more than one sign for the digits behind it, or groups that are none
  if (sign !== '' && typed.split(sign).length > 2) return null
  const [whole = '', behind = ''] = sign === '' ? [typed] : typed.split(sign)
  const inGroups = groups === null ? whole.split(/[.,]/) : whole.split(groups)
  if (inGroups.length > 1 && !(/^-?\d{1,3}$/.test(inGroups[0]!) && inGroups.slice(1).every((group) => /^\d{3}$/.test(group)))) return null
  const digits = inGroups.join('').replace(/^(-?)0+(?=\d)/, '$1')
  const plain = behind === '' ? digits : `${digits}.${behind}`
  return /^-?(?:0|[1-9]\d{0,39})(?:\.\d{1,12})?$/.test(plain) ? plain : null
}

export interface TypedRows { rows: Extract<MapKnownAnswer, { kind: 'rows' }>['rows']; /** The first line that is no row, from 1. */ wrong: number | null }
/** One row in a line: `Germany: 1,234.5`, `Germany; 1234.5`, or two columns out of a spreadsheet. */
export function readRows(text: string, language = activeLanguage()): TypedRows {
  const rows: TypedRows['rows'] = []
  for (const [at, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue
    // with spaces alone nobody can say whether `Berlin 1 234` is one name and one number
    const [, name, number] = /^(.*)(?:\t|[;:=|])(.*)$/s.exec(line) ?? /^(.*[^\s\d])\s+(\S+)$/s.exec(line.trim()) ?? []
    // signs that turn a line around come along when somebody copies, and no name needs them
    const label = name?.replace(/[\u202A-\u202E\u2066-\u2069]/g, '').trim()
    const is = number === undefined ? null : readNumber(number, language)
    if (label === undefined || is === null || label.length > L.labelChars || rows.length === L.rows) return { rows, wrong: at + 1 }
    rows.push({ label, is })
  }
  return { rows, wrong: null }
}

/** As it is shown, with every digit: what was typed is what counts. */
export function numberWords(value: string, language = activeLanguage()): string {
  const digits = value.split('.')[1]?.length ?? 0
  return numberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value as Intl.StringNumericLiteral)
}
/** As somebody would type it, so that it is read again as the same number. */
export const typedWords = (value: string, language = activeLanguage()): string => {
  const point = numberFormat(language).formatToParts(1.5).find(({ type }) => type === 'decimal')?.value ?? '.'
  return value.replace('.', point)
}
export const rowsText = (rows: TypedRows['rows']): string => rows.map(({ label, is }) => `${label}: ${typedWords(is)}`).join('\n')

export function knownWords(known: MapKnown, t: TFunction): string {
  if (known.kind === 'none') return t('companyMap.quality.known.none')
  if (known.kind === 'page') return known.page ? known.page.title : t('companyMap.quality.known.pageGone')
  if (known.kind === 'rows') return t('companyMap.quality.known.rows', { count: known.rows.length, number: formatNumber(known.rows.length) })
  return known.also.length === 0 ? numberWords(known.is) : t('companyMap.quality.known.also', { number: numberWords(known.is), others: known.also.map((one) => numberWords(one)).join(', ') })
}

/** What was counted now, in a few words. */
export const cardWords = ({ value, unit, points }: Pick<DataAnswerCard, 'value' | 'unit' | 'points'>, t: TFunction): string =>
  value !== null ? numberInWords(value, unit, activeLanguage()) : t('companyMap.quality.known.rows', { count: points?.labels.length ?? 0, number: formatNumber(points?.labels.length ?? 0) })

/** What came out, without its number: that one is counted when somebody wants to know why. */
export function cameWords({ known, last }: Pick<MapQuestion, 'known' | 'last'>, t: TFunction): string {
  if (last === null) return '–'
  if (last.verdict === 'right') return known.kind === 'none' ? t('companyMap.quality.came.refused') : known.kind === 'page' ? t('companyMap.quality.came.same') : knownWords(known.kind === 'number' ? { ...known, also: [] } : known, t)
  return t(`companyMap.quality.came.${last.verdict}`)
}
/** Why it is not right, in a sentence. */
export function whyWords({ known, last }: Pick<MapQuestion, 'known' | 'last'>, t: TFunction): string {
  const { verdict, why, isWarned } = last!
  if (verdict === 'right') return t(known.kind === 'none' ? 'companyMap.quality.why.refused' : 'companyMap.quality.why.right')
  if (verdict === 'wrong') return t(known.kind === 'none' ? 'companyMap.quality.why.number' : isWarned ? 'companyMap.quality.why.warned' : 'companyMap.quality.why.wrong')
  return why === null ? t('companyMap.quality.why.none') : t(`companyMap.quality.why.${why}`)
}
