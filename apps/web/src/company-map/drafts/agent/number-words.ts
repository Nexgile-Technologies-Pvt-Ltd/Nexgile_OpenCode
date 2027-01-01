/** What the page says of a number that a draft found (DRF-2): how it is counted, where, and what came out of the try. Without React, so a test reads every sentence. */
import { type CompanyMapDraftNumber, type CompanyMapDraftQuestion, type CompanyMapDraftRun, MAP_DRAFT_NUMBER_WHYS } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import type { TFunction } from 'i18next'
import { activeLanguage, formatDay, formatMonth, formatNumber, numberFormat } from '../../../format'
import { valueInWords } from '../../versions/words'
import { whyWords as modelWhyWords } from '../model-words'
import type { Tone } from './run-words'

type Place = CompanyMapDraftNumber['places'][number]

/** `sum(net)`, and behind it which rows count. Null: nobody can say it. */
export const howWords = (t: TFunction, { formula, where }: Pick<CompanyMapDraftNumber, 'formula' | 'where'>): string | null =>
  formula === null ? null : where === null ? written(formula) : t('companyMap.agent.numbers.where', { formula: written(formula), where: written(where) })
/** "view v_sales_month", without the schema where the column says enough. */
export const placeWords = (t: TFunction, { kind, name, times }: Place): string => t(`companyMap.agent.numbers.place.${kind}`, { name: name === null ? '' : written(shortName(name)), count: times ?? 0, number: formatNumber(times ?? 0) })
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

/** What came out, in a few words. Null: nothing was tried, and `reasonWords` says why. */
export function triedWords(t: TFunction, number: CompanyMapDraftNumber, all: readonly CompanyMapDraftNumber[]): { text: string; tone: Tone } | null {
  const { tried, state, unit, places: [place] } = number
  const others = state === 'asks' ? all.filter((one) => one.state === 'asks' && one.title === number.title) : []
  const apart = others.map(({ differs }) => differs).filter((percent) => percent !== null)
  if (others.length > 1) {
    const most = Math.max(0, ...apart.map(Math.abs))
    return { text: apart.length === 0 ? t('companyMap.agent.numbers.tried.apart') : most === 0 ? t('companyMap.agent.numbers.tried.alike') : t('companyMap.agent.numbers.tried.differ', { count: others.length, number: formatNumber(others.length), percent: percentWords(most) }), tone: 'warn' }
  }
  if (!tried) return null
  const value = tried.value === null ? null : valueInWords(tried.value, unit)
  if (tried.isSame === null) return value === null ? null : { text: t('companyMap.agent.numbers.tried.alone', { value }), tone: 'quiet' }
  if (tried.isSame) return { text: value === null ? t('companyMap.agent.numbers.tried.sameHidden') : t(`companyMap.agent.numbers.tried.same.${place!.kind}`, { value }), tone: 'good' }
  return {
    text: value === null || tried.there === null ? t('companyMap.agent.numbers.tried.otherHidden') : t('companyMap.agent.numbers.tried.other', { value, there: valueInWords(tried.there, unit) }), tone: 'warn',
  }
}
/** Why nothing was compared, or why it is not proposed. Null: there is nothing to say. */
export function reasonWords(t: TFunction, { state, why, notTried, entry, title }: CompanyMapDraftNumber): string | null {
  if (why !== null) {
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
  if (place.name !== null) return written(isTwice && place.column !== null ? `${shortName(place.name)}.${place.column}` : shortName(place.name))
  return isTwice ? `${placeWords(t, place)} (${formatNumber(all.indexOf(number) + 1)})` : placeWords(t, place)
}
