/**
 * The numbers above the runs, each beside the same number of the time before (SEE-3, #2196): what a card shows, and what it says to whoever does not see
 * it. Good and bad are words and a sign, never a colour alone. More runs are neither, and more failures are bad.
 */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { type Against, BAD, type Filter, withFields } from './filter.ts'
import { amountIn, lengthIn, tagOf } from './lengths.ts'

export type Numbers = Answer<'runs.numbers'>
/** All of them, or one bar. */
type Counted = Pick<Numbers, 'runs' | 'errors' | 'costUsd' | 'priced' | 'timed' | 'half' | 'p95' | 'more'>
export type Card = Answer<'run_look.get'>['cards'][number]

export const CARDS = ['runs', 'failed', 'time', 'first_word', 'tokens', 'cost', 'talks', 'people', 'scores', 'waited', 'tool_calls', 'saved'] as const satisfies readonly Card[]
/** Of whoever has not chosen others. */
export const USUAL_CARDS: readonly Card[] = CARDS.slice(0, 6)
export const MOST_CARDS = 6
/** From fewer runs than this nobody can tell anything: three in place of one are no "200 percent more". */
export const FEW = 10

interface Kind {
  /** What the route has to be asked for with `with`. Without it, the first numbers have it. */
  with?: string
  /** In the filter: only the runs that it is counted from. */
  has?: string
  /** Null: there is nothing to count. Undefined: the route was not asked for it. */
  value(numbers: Counted): number | null | undefined
  /** How many runs it is counted from. */
  from(numbers: Counted): number
  /** `sum`: of many runs, so a change of it also comes from more or fewer of them. `things`: such a sum of whole things, which a person can count. `middle`: of a run in the middle, or a part of all. */
  is: 'sum' | 'things' | 'middle'
  /** What is bad. Without it, a change is neither good nor bad. */
  worse?: 'more' | 'less'
  shown(texts: Texts, value: number): string
}

const COMPACT = 100_000
export function countIn(language: Texts['language'], count: number, isSpoken = false): string {
  return new Intl.NumberFormat(tagOf(language), Math.abs(count) >= COMPACT ? { notation: 'compact', compactDisplay: isSpoken ? 'long' : 'short', maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }).format(count)
}
const shareIn = (language: Texts['language'], share: number, digits = 1): string => new Intl.NumberFormat(tagOf(language), { style: 'percent', maximumFractionDigits: digits }).format(share)
const marksIn = (language: Texts['language'], marks: number): string => new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(marks)

const inCounts = { shown: ({ language }: Texts, value: number) => countIn(language, value) }
const inTimes = { is: 'middle', worse: 'more', shown: ({ language }: Texts, value: number) => lengthIn(language, value) } as const
/** From here on nobody reads the cents, and a card on a phone has no room for them. */
function dollarsIn(language: Texts['language'], usd: number): string {
  if (Math.abs(usd) < COMPACT) return amountIn(language, String(usd))
  return new Intl.NumberFormat(tagOf(language), { style: 'currency', currency: 'USD', currencyDisplay: 'code', notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(usd)
}
const inDollars = { is: 'sum', shown: ({ language }: Texts, value: number) => dollarsIn(language, value) } as const

/** A sum of no run is not 0: nobody told a number. */
const ofSome = (runs: number, value: number): number | null => (runs === 0 ? null : value)

const KINDS: Readonly<Record<Card, Kind>> = {
  runs: { ...inCounts, is: 'things', value: ({ runs }) => runs, from: ({ runs }) => runs },
  failed: { is: 'middle', worse: 'more', value: ({ runs, errors }) => (runs === 0 ? null : errors / runs), from: ({ runs }) => runs, shown: ({ language }, value) => shareIn(language, value) },
  time: { ...inTimes, has: 'time', value: ({ half }) => half, from: ({ timed }) => timed },
  first_word: { ...inTimes, with: 'firstWord', has: 'first_word', value: ({ more }) => more?.firstWord?.half, from: ({ more }) => more?.firstWord?.runs ?? 0 },
  tokens: { ...inCounts, is: 'sum', with: 'tokens', has: 'tokens', value: ({ more }) => more?.tokens && ofSome(more.tokens.runs, more.tokens.input + more.tokens.output), from: ({ more }) => more?.tokens?.runs ?? 0 },
  cost: { ...inDollars, has: 'cost', value: ({ costUsd, priced }) => ofSome(priced, Number(costUsd)), from: ({ priced }) => priced },
  talks: { ...inCounts, is: 'things', with: 'talks', has: 'talk', value: ({ more }) => more?.talks?.talks, from: ({ more }) => more?.talks?.runs ?? 0 },
  people: { ...inCounts, is: 'things', with: 'people', has: 'person', value: ({ more }) => more?.people?.people, from: ({ more }) => more?.people?.runs ?? 0 },
  scores: { is: 'middle', worse: 'less', with: 'scores', has: 'score', value: ({ more }) => more?.scores?.mean, from: ({ more }) => more?.scores?.judged ?? 0, shown: ({ t, language }, value) => t('runs.cards.scores.of', { score: marksIn(language, value) }) },
  waited: { ...inTimes, with: 'waited', has: 'wait', value: ({ more }) => more?.waited?.half, from: ({ more }) => more?.waited?.runs ?? 0 },
  tool_calls: { ...inCounts, is: 'things', with: 'toolCalls', has: 'tool', value: ({ more }) => more?.toolCalls?.calls, from: ({ more }) => more?.toolCalls?.runs ?? 0 },
  saved: { ...inDollars, with: 'saved', has: 'cache', value: ({ more }) => more?.saved && ofSome(more.saved.runs, Number(more.saved.usd)), from: ({ more }) => more?.saved?.runs ?? 0 },
}

/** What these cards need beside the first numbers, as `with` of the route takes it. Undefined: nothing. */
export const withOf = (cards: readonly Card[]): string | undefined => cards.flatMap((card) => KINDS[card].with ?? []).sort().join(',') || undefined

/** The runs that a card counts, as a filter: a press on it asks for them. */
export function filterOfCard(card: Card, filter: Filter): Filter {
  if (card === 'failed') return withFields(filter, { state: isOnlyBad(filter) ? filter.state : BAD })
  const { has } = KINDS[card]
  return has === undefined ? filter : withFields(filter, { has })
}
/** Whoever asks for nothing but failed runs reads how many there are: that all of them failed says nothing. */
const isOnlyBad = ({ state }: Filter): boolean => state !== undefined && state.split(',').every((one) => BAD.split(',').includes(one))

// --- The time before ------------------------------------------------------------------------------------------------------------------------

/** What the time before is called: "the 7 days before". */
export interface TimeBefore {
  key: 'hours' | 'day' | 'days' | 'month' | 'months' | 'time' | 'year'
  count: number
}
export function timeBefore({ last }: Filter, against: Against, back: NonNullable<Numbers['back']>): TimeBefore {
  if (against === 'year_ago') return { key: 'year', count: 1 }
  if (last === '24h') return { key: 'hours', count: 24 }
  const { days, months } = back
  if (days !== undefined) return { key: days === 1 ? 'day' : 'days', count: days }
  return months === undefined ? { key: 'time', count: 1 } : { key: months === 1 ? 'month' : 'months', count: months }
}
/** "in the 7 days before" */
const inTime = ({ t }: Texts, { key, count }: TimeBefore): string => t(`runs.cards.in.${key}` as TextKey, { count })
/** "the 7 days before", for "Last 7 days beside …" */
export const besideTime = ({ t }: Texts, { key, count }: TimeBefore): string => t(`runs.cards.beside.${key}` as TextKey, { count })

// --- One card -------------------------------------------------------------------------------------------------------------------------------

/** What is known of the time before. `none`: the filter asks for a time without one. `lost`: the Runtime gave no answer for it. */
export type Before = { is: 'none' | 'coming' | 'lost' } | { is: 'known'; numbers: Numbers; time: TimeBefore }

export interface CardShown {
  value: string
  /** A second, smaller number below it. */
  more: string | null
  change: string | null
  tone: 'better' | 'worse' | 'neither'
  /** The whole card in a sentence. */
  says: string
}

export const nameOfCard = ({ t }: Texts, card: Card): string => t(`runs.cards.${card}` as TextKey)

export function shownCard(texts: Texts, card: Card, filter: Filter, now: Numbers, before: Before): CardShown {
  const { t, language } = texts
  const isCountOfBad = card === 'failed' && isOnlyBad(filter)
  const kind: Kind = isCountOfBad ? { ...inCounts, is: 'things', worse: 'more', value: ({ errors }) => errors, from: ({ runs }) => runs } : KINDS[card]
  const name = nameOfCard(texts, card)
  const value = kind.value(now)
  // the route was asked for other cards, and its next answer has this one
  if (value === undefined) return { value: '…', more: null, change: null, tone: 'neither', says: `${name}: ${t('runs.cards.coming')}` }
  const words = value === null ? '–' : kind.shown(texts, value)
  const spoken = value === null ? t('runs.cards.none') : card === 'failed' ? now.errors.toLocaleString(tagOf(language)) : kind.is === 'things' || card === 'tokens' ? countIn(language, value, true) : words
  const shown = { value: words, more: moreOf(texts, card, now, isCountOfBad), tone: 'neither' as const }
  const plain = (change: TextKey | null, says: string = change === null ? '' : t(change)): CardShown => ({ ...shown, change: change && t(change), says: `${name}: ${spoken}${says && `. ${says}`}` })
  if (value === null) return plain('runs.cards.none', '')
  if (before.is !== 'known') return plain(before.is === 'none' ? null : `runs.cards.${before.is}`)
  const { numbers, time } = before
  const place = inTime(texts, time)
  if (!numbers.isComplete || !now.isComplete) return plain('runs.cards.counting')
  const old = kind.value(numbers)
  if (old === undefined) return plain('runs.cards.coming')
  const isNeverAny = value === 0 && old === 0 && numbers.runs >= FEW
  if (old === null || (kind.from(numbers) < FEW && !isNeverAny)) return plain('runs.cards.fewBefore', t('runs.cards.fewBefore.says', { before: place }))
  if (kind.is === 'middle' && kind.from(now) < FEW) return plain('runs.cards.fewNow', t('runs.cards.fewNow.says'))
  const by = value - old
  const isSame = kind.shown(texts, old) === words
  const countBy = now.errors - numbers.errors
  /** "4 more than in the 7 days before" */
  const sentence = (difference: number, size: string): string =>
    difference === 0 ? t('runs.cards.says.same', { before: place }) : t(difference > 0 ? 'runs.cards.says.more' : kind.is === 'things' || card === 'failed' ? 'runs.cards.says.fewer' : 'runs.cards.says.less', { by: size, before: place })
  if (isSame && !(card === 'failed' && countBy !== 0)) return { ...shown, change: t('runs.cards.same'), says: `${name}: ${spoken}, ${sentence(0, '')}` }
  const tone = isSame || kind.worse === undefined ? 'neither' : (by > 0) === (kind.worse === 'more') ? 'worse' : 'better'
  const judged = tone === 'neither' ? null : t(`runs.cards.${tone}`)
  if (card === 'failed') {
    const counted = sentence(countBy, Math.abs(countBy).toLocaleString(tagOf(language)))
    const shares = { share: words, before: kind.shown(texts, old) }
    // more runs can have more failures and still go better than before
    const but = isCountOfBad || Math.sign(countBy) === Math.sign(by) || isSame ? null : t(by > 0 ? 'runs.cards.says.larger' : 'runs.cards.says.smaller', shares)
    const says = `${name}: ${[spoken, counted, but ?? (isSame ? t('runs.cards.says.samePart', { share: words }) : null), judged].filter((one) => one !== null).join(', ')}`
    if (isSame) return { ...shown, change: t('runs.cards.same'), says }
    if (!isCountOfBad) return { ...shown, tone, change: `${signOf(tone, by)}${t('runs.cards.points', { by: signed(by, new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: 1 }).format(Math.max(Math.abs(by) * 100, 0.1))) })} · ${judged}`, says }
    return { ...shown, tone, change: `${signOf(tone, by)}${signed(by, countIn(language, Math.abs(by)))}${percentOf(texts, by, old, true)} · ${judged}`, says }
  }
  const size = card === 'scores' ? marksIn(language, Math.max(Math.abs(by), 0.1)) : kind.shown(texts, Math.abs(by))
  const percent = card === 'scores' ? '' : percentOf(texts, by, old, kind.is === 'things')
  const sizeSpoken = kind.is === 'things' || card === 'tokens' ? countIn(language, Math.abs(by), true) : size
  const word = judged ?? t(by > 0 ? 'runs.cards.more' : kind.is === 'things' ? 'runs.cards.fewer' : 'runs.cards.less')
  return {
    ...shown, tone,
    change: `${signOf(tone, by)}${signed(by, size)}${percent} · ${word}`,
    says: `${name}: ${[spoken, sentence(by, sizeSpoken), percent.trim().replace(/[()]/g, '') || null, judged].filter((one) => one !== null).join(', ')}`,
  }
}

const signed = (by: number, size: string): string => `${by > 0 ? '+' : '−'}\u00A0${size}`
/** Only where a change is good or bad. */
const signOf = (tone: CardShown['tone'], by: number): string => (tone === 'neither' ? '' : `${by > 0 ? '▲' : '▼'}\u00A0`)

/** ` (20%)`, or nothing where it says nothing: of nothing, and of so few things that each of them is many percent. */
function percentOf({ language }: Texts, by: number, old: number, isThings: boolean): string {
  if (old <= 0 || (isThings && old < FEW)) return ''
  const share = Math.abs(by) / old
  return share < 0.0005 ? '' : ` (${shareIn(language, share, share < 0.01 ? 1 : 0)})`
}

function moreOf({ t, language }: Texts, card: Card, now: Counted, isCountOfBad: boolean): string | null {
  const under = (ms: number | null | undefined): string | null => (ms === null || ms === undefined ? null : t('runs.cards.p95', { time: lengthIn(language, ms) }))
  switch (card) {
    case 'failed': return isCountOfBad || now.runs === 0 ? null : t('runs.cards.of', { count: now.errors, all: now.runs.toLocaleString(tagOf(language)) })
    case 'time': return under(now.p95)
    case 'first_word': return under(now.more?.firstWord?.p95)
    case 'waited': return under(now.more?.waited?.p95)
    case 'scores': return now.more?.scores && now.more.scores.judged > 0 ? t('runs.cards.judged', { count: now.more.scores.judged }) : null
    default: return null
  }
}

/**
 * The paths of a line through these values, in a picture that is 100 wide and has room for `slots` of them. It goes only from one value to the next one
 * beside it: where there was nothing to count it has a gap, and a value that stands alone is a point.
 */
export function pathsOf(values: ReadonlyArray<number | null>, heightOf: (value: number) => number, slots: number = values.length): { lines: string; points: string } {
  let [lines, points] = ['', '']
  for (const [index, value] of values.entries()) {
    if (value === null) continue
    const place = `${((index + 0.5) / slots) * 100} ${heightOf(value)}`
    const isFirst = (values[index - 1] ?? null) === null
    if (isFirst && (values[index + 1] ?? null) === null) points += `M${place}L${place}`
    else lines += `${isFirst ? 'M' : 'L'}${place}`
  }
  return { lines, points }
}

/** The course of a card over the time: a value for each bar, from 0 to 1. Null: there was nothing to count. A sum of nothing is 0 beside the other bars. */
export function courseOf(card: Card, filter: Filter, { bars }: Numbers): Array<number | null> {
  const counted = bars.map((bar) => (card === 'failed' && isOnlyBad(filter) ? bar.errors : (KINDS[card].value(bar) ?? null)))
  const isSum = KINDS[card].is !== 'middle' && counted.some((one) => one !== null)
  const values = counted.map((one) => (isSum ? (one ?? 0) : one))
  const known = values.filter((one) => one !== null)
  const [least, most] = [Math.min(0, ...known), Math.max(0, ...known)]
  return values.map((one) => (one === null ? null : most === least ? 0 : (one - least) / (most - least)))
}
