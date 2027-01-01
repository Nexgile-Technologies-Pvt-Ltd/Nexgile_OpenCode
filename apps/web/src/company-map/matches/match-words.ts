/** What a match says of itself (ONE-3, docs/agents/matching.md): why it found nothing, what it does now, and what agrees in a pair. */
import type { TFunction } from 'i18next'
import type { MapMatchLooked, MapMatchOutcomes, MapMatchRun, MapMatchWhy } from '@nexgile/platform-client'
import { formatBytes, formatList, formatNumber } from '../../format'
import { detailsOf } from '../../shell/errors'
import { mapProblem } from '../../studio/ontology/map-words'

export const withCapital = (words: string): string => words.replace(/^\p{Ll}/u, (first) => first.toUpperCase())
export const keyWords = (key: readonly string[]): string => key.join(' · ')
const LONGEST = 60
/** What a person calls a record in a sentence: its name, or its key when it has none. The whole name stands beside it, so a very long one is cut. */
export function nameIn(pair: Pick<MapMatchLooked, 'from' | 'to' | 'fields'>, side: 'from' | 'to'): string {
  const name = [...((pair.fields.find(({ as }) => as === 'name')?.[side] ?? []).map(({ text }) => text).join('').trim() || keyWords(pair[side]))]
  return name.length <= LONGEST ? name.join('') : `${name.slice(0, LONGEST - 1).join('').trimEnd()}…`
}

/** One sentence or two: what stands in the way, and what to do. Names of the map and numbers stand in it, never a value of a source. */
export function whyWords(t: TFunction, { reason, details }: MapMatchWhy): string {
  const values = Object.fromEntries(Object.entries(details).map(([name, value]) => [name, typeof value === 'number' ? (name === 'bytes' || name === 'left' ? formatBytes(value) : formatNumber(value)) : value]))
  return t(`companyMap.match.why.${reason}`, values).trim()
}

/** How long it took, in seconds: a match is never shorter than people say, and never a fraction. */
export const secondsOf = (ms: number): string => formatNumber(Math.max(1, Math.round(ms / 1000)))

/** What the one on its way does now. */
export function stepWords(t: TFunction, { step, nextAt, why }: Pick<MapMatchRun, 'step' | 'nextAt' | 'why'>): string {
  if (step?.at === 'reading') return t('companyMap.match.step.reading', { read: formatNumber(step.from + step.to), of: formatNumber(step.of) })
  return t(`companyMap.match.step.${step?.at ?? (why !== null && nextAt !== null ? 'later' : 'waits')}`)
}

type Compared = keyof MapMatchOutcomes
const COMPARED = ['name', 'kind', 'address', 'phone', 'mail', 'born', 'number'] as const satisfies readonly Compared[]
/** What is the same and what is not at all, in one line each. Everything between has a sentence of its own. */
const NEARLY: { readonly [C in Compared]: readonly MapMatchOutcomes[C][] } = {
  name: ['almost', 'within', 'shared'], kind: ['one_age', 'other_form', 'other_age'], address: ['almost', 'many', 'street', 'house', 'code', 'town'], phone: ['many', 'line'], mail: ['many', 'company', 'person'], born: ['almost'], number: [],
}

/** What agrees in a pair and what does not, as a person would say it: "Phone and address agree. One of the two names has more words." */
export function pairWords(t: TFunction, outcomes: MapMatchOutcomes, isOneOfSeveral = false): string {
  const of = (outcome: 'same' | 'other') => COMPARED.filter((one) => outcomes[one] === outcome).map((one) => t(`companyMap.match.of.${one}`))
  const [agree, differ] = [of('same'), of('other')]
  return [
    agree.length > 0 && t('companyMap.match.agree', { count: agree.length, what: formatList(agree) }),
    ...COMPARED.flatMap((one) => ((NEARLY[one] as readonly string[]).includes(outcomes[one]) ? [t(`companyMap.match.nearly.${one}.${outcomes[one]}`)] : [])),
    differ.length > 0 && t('companyMap.match.differ', { count: differ.length, what: formatList(differ) }),
    isOneOfSeveral && t('companyMap.match.pairs.several'),
  ].filter((one): one is string => one !== false).map(withCapital).join(' ')
}

const REFUSED = ['no_match', 'not_approved', 'not_kept', 'gone']
/** What the service said to a press. */
export const matchProblem: typeof mapProblem = (t, error) => {
  const { reason } = detailsOf(error)
  return REFUSED.some((one) => one === reason) ? { text: t(`companyMap.match.refused.${String(reason)}`) } : mapProblem(t, error)
}
