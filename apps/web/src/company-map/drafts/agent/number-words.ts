/** What the page says of a number that a draft found (DRF-2): how it is counted, where, and what came out of the try. Without React, so a test reads every sentence. */
import { type CompanyMapDraftNumber, type CompanyMapDraftQuestion, type CompanyMapDraftRun, MAP_DRAFT_NUMBER_WHYS } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { activeLanguage, formatDay, formatList, formatMonth, formatNumber, numberFormat } from '../../../format'
import { valueInWords } from '../../versions/words'
import { whyWords as modelWhyWords } from '../model-words'
import type { Tone } from './run-words'

type Place = CompanyMapDraftNumber['places'][number]

/** Stands in a formula where nobody has written down how many days or how much. */
const LIMIT = '{limit}'
const hasLimit = ({ formula, where }: Pick<CompanyMapDraftNumber, 'formula' | 'where'>): boolean => `${formula} ${where}`.includes(LIMIT)
/** `sum(net)`, and behind it which rows count. Null: nobody can say it. */
export function howWords(t: TFunction, { formula, where }: Pick<CompanyMapDraftNumber, 'formula' | 'where'>): string | null {
  const shown = (text: string): string => written(text.replaceAll(LIMIT, '?'))
  return formula === null ? null : where === null ? shown(formula) : t('companyMap.agent.numbers.where', { formula: shown(formula), where: shown(where) })
}
/** "view v_sales_month", without the schema where the column says enough. A document has its name for whoever may open it. */
export const placeWords = (t: TFunction, { kind, name, times }: Place): string => (kind === 'paper' && name !== null ? written(name) : t(`companyMap.agent.numbers.place.${kind}`, { name: name === null ? '' : written(shortName(name)), count: times ?? 0, number: formatNumber(times ?? 0) }))
export const shortName = (name: string): string => name.slice(name.lastIndexOf('.') + 1)

/** The time that was held against the place: "November 2026", "2026", or from one day to another. */
export function daysWords({ tried }: Pick<CompanyMapDraftNumber, 'tried'>): string | null {
  if (!tried?.from || !tried.to) return null
  const { from, to } = tried
  const month = from.slice(0, 7)
  if (from === `${month}-01` && to === lastOf(month)) return formatMonth(month)
  return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`
}
const lastOf = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)

/** "4%", "0.3%", and for very little "0.002%", because "0%" would say that they are the same. */
const percentWords = (percent: number): string => numberFormat(activeLanguage(), { style: 'percent', ...(percent < 0.1 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: 1 }) }).format(percent / 100)

/** What came out, in a few words. Null: nothing was tried, and `reasonWords` says why. `asked`: the question about it that is open. */
export function triedWords(t: TFunction, number: CompanyMapDraftNumber, all: readonly CompanyMapDraftNumber[], asked?: Pick<CompanyMapDraftQuestion, 'asks' | 'options' | 'rows'>): { text: string; tone: Tone } | null {
  const { tried, state, unit, places } = number
  if (asked?.asks === 'limit') {
    const { rows, options } = asked
    return { text: rows ? t('companyMap.agent.numbers.tried.rows', { what: written(rows.values === null ? rows.column : rows.values.join(', ')) }) : t('companyMap.agent.numbers.tried.limit', { choices: formatList(options.map(({ text }) => written(text)), { type: 'disjunction' }) }), tone: 'warn' }
  }
  // what a model read out of a document counts nothing: the value beside it is that of the view
  const place = places.find(({ kind }) => kind !== 'paper' && kind !== 'table')
  const others = state === 'asks' ? all.filter((one) => one.state === 'asks' && one.title === number.title) : []
  const apart = others.map(({ differs }) => differs).filter((percent) => percent !== null)
  if (others.length > 1) {
    const most = Math.max(0, ...apart.map(Math.abs))
    return { text: apart.length === 0 ? t('companyMap.agent.numbers.tried.apart') : most === 0 ? t('companyMap.agent.numbers.tried.alike') : t('companyMap.agent.numbers.tried.differ', { count: others.length, number: formatNumber(others.length), percent: percentWords(most) }), tone: 'warn' }
  }
  if (!tried) return null
  const value = tried.value === null ? null : valueInWords(tried.value, unit)
  if (tried.isSame === null) return value === null ? null : { text: t('companyMap.agent.numbers.tried.alone', { value }), tone: 'quiet' }
  const there = tried.there === null ? null : valueInWords(tried.there, unit)
  // a view that rounds each of its lines is a few cents off, and whoever compares the two sees it
  if (tried.isSame && value !== null && there !== null && there !== value) return { text: t('companyMap.agent.numbers.tried.rounded', { value, there }), tone: 'good' }
  if (tried.isSame) return { text: value === null ? t('companyMap.agent.numbers.tried.sameHidden') : t(`companyMap.agent.numbers.tried.same.${place?.kind ?? 'view'}`, { value }), tone: 'good' }
  return {
    text: value === null || there === null ? t('companyMap.agent.numbers.tried.otherHidden') : t('companyMap.agent.numbers.tried.other', { value, there }), tone: 'warn',
  }
}
/** Why nothing was compared, or why it is not proposed. Null: there is nothing to say. */
export function reasonWords(t: TFunction, number: CompanyMapDraftNumber): string | null {
  const { state, why, notTried, entry, title } = number
  if (why !== null) {
    if (why.code === 'nobody_knows' && hasLimit(number)) return t('companyMap.agent.numbers.noLimit')
    if (why.code === 'not_readable' && why.name === null) return t('companyMap.agent.numbers.oddText')
    const name = written(why.name ?? '')
    return (MAP_DRAFT_NUMBER_WHYS as readonly string[]).includes(why.code)
      ? t(`companyMap.agent.numbers.why.${why.code}`, { name: why.code === 'not_used' && why.name !== null ? formatDay(why.name) : name }) : modelWhyWords(t, { code: why.code as Parameters<typeof modelWhyWords>[1]['code'], ...(why.name !== null && { name: why.name }) })
  }
  if (state === 'there') return entry === null || entry.title === title ? t('companyMap.agent.numbers.there') : t('companyMap.agent.numbers.thereAs', { name: written(entry.title) })
  return notTried === null ? null : t(`companyMap.agent.numbers.notTried.${notTried}`)
}

/** Those that are proposed or wait for an answer, and those that are not, in the order of the run. */
export const shownNumbers = ({ numbers }: Pick<CompanyMapDraftRun, 'numbers'>): CompanyMapDraftNumber[] => numbers.filter(({ state }) => state !== 'left')
export const leftNumbers = ({ numbers }: Pick<CompanyMapDraftRun, 'numbers'>): CompanyMapDraftNumber[] => numbers.filter(({ state }) => state === 'left')
/** The numbers between which a question chooses, in the order of its options. */
export const choicesOf = ({ numbers: ids }: Pick<CompanyMapDraftQuestion, 'numbers'>, { numbers }: Pick<CompanyMapDraftRun, 'numbers'>): CompanyMapDraftNumber[] => ids.flatMap((id) => numbers.find((one) => one.id === id) ?? [])
/** Short enough for a button: the view, and its column too when two of them stand in one view. */
export function choiceWords(t: TFunction, number: CompanyMapDraftNumber, all: readonly CompanyMapDraftNumber[]): string {
  const [place] = number.places
  if (!place) return written(number.title)
  const isTwice = all.some((other) => other.id !== number.id && other.places[0]?.kind === place.kind && other.places[0].name === place.name)
  if (place.name !== null && place.column !== null) return written(isTwice ? `${shortName(place.name)}.${place.column}` : shortName(place.name))
  return isTwice ? `${placeWords(t, place)} (${formatNumber(all.indexOf(number) + 1)})` : placeWords(t, place)
}
