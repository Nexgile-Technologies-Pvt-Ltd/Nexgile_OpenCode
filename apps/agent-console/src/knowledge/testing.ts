/** Testing a search and measuring it (KBS-5): what is sent, and the numbers in words. The Runtime counts them (`packages/agent-runtime/src/knowledge-bases/known.ts`). */
import type { Answer, CallInput } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'
import type { Settings } from './searching.ts'

type T = Pick<Texts, 't' | 'language'>
export type Answered = Answer<'knowledge_bases.search'>
export type Found = Answered['parts'][number]
export type OfRun = Answer<'knowledge_bases.search_of_run'>
export type Measured = Answer<'knowledge_bases.measured'>
export type Measurement = NonNullable<Measured['newest']>
export type Way = Measurement['ways'][number]
export type Numbers = Way['numbers']
export type MeasuredQuestion = Answer<'knowledge_bases.measurement'>['questions'][number]
export type KnownQuestion = Answer<'knowledge_bases.questions'>['questions'][number]
export type Drafting = NonNullable<Answer<'knowledge_bases.questions'>['drafting']>
export type BroughtTable = Answer<'knowledge_bases.bring_questions'>
/** What somebody tries: everything but the length of the parts, which stands in the index, and the money of a day, which finds nothing. */
export type Tries = Partial<Omit<Settings, 'length' | 'shared' | 'draftUsd'>>

/** The longest question that the Runtime takes, and the longest that can be a known one. */
export const LONGEST_QUESTION = 1_000

/** As whom somebody searches. `me`: with their own rights. `nobody`: as an agent does that works for no person. */
export type SearchAs = 'me' | 'nobody' | { person: string }
export interface Sent {
  question: string
  as: SearchAs
  tries: Tries
  /** The run whose search it is, with what it had then. Null: somebody asks themselves. */
  run: Pick<OfRun, 'version' | 'by' | 'limit' | 'age' | 'where' | 'isForDecision'> | null
}

export const triesOf = ({ length: _, shared: __, draftUsd: ___, ...tries }: Partial<Settings>): Tries => tries
export const isSomething = (tries: object): boolean => Object.keys(tries).length > 0
/** The same settings, in whatever order somebody has written them. */
export const isSame = (one: object, other: object): boolean => wordOf(one) === wordOf(other)
const wordOf = (tries: object): string => JSON.stringify(Object.entries(tries).sort(([a], [b]) => (a < b ? -1 : 1)))

export function bodyOf({ question, as, tries, run }: Sent): NonNullable<CallInput<'knowledge_bases.search'>['body']> {
  return {
    question,
    ...(as !== 'me' && { as }),
    ...(isSomething(tries) && { tries }),
    ...(run && {
      isForDecision: run.isForDecision, ...(run.version !== null && { version: run.version }), ...(run.by !== null && { by: run.by }), ...(run.limit !== null && { limit: run.limit }), ...(run.age !== null && { ageAsRead: run.age }), ...(run.where.length > 0 && { where: run.where }),
    }),
  }
}

/** For whom a search of a run is asked once more. `isOther`: this person may only see their own findings, and not those of the one for whom it was. */
export function asOfRun({ person }: Pick<OfRun, 'person'>, me: string, mayBeOther: boolean): { as: SearchAs; isOther: boolean } {
  if (person === null) return { as: 'nobody', isOther: false }
  if (person.id === me) return { as: 'me', isOther: false }
  return mayBeOther ? { as: { person: person.id }, isOther: false } : { as: 'me', isOther: true }
}

export const FOUND_BY = ['meaning', 'words', 'both'] as const satisfies ReadonlyArray<Found['by']>
export const BY_TONES: Record<Found['by'], PillTone> = { meaning: 'none', words: 'info', both: 'good' }
/** Whether a part stands above one with a higher score, because only words were compared: their order says more than their score. */
export const isInOwnOrder = ({ parts, sortedBy }: Pick<Answered, 'sortedBy'> & { parts: ReadonlyArray<Pick<Found, 'by' | 'score'>> }): boolean =>
  sortedBy === null && parts.every(({ by }) => by === 'words') && parts.some(({ score }, place) => place > 0 && score > parts[place - 1]!.score)

export const countBy = (parts: readonly Found[]): Array<{ by: Found['by']; count: number }> => FOUND_BY.map((by) => ({ by, count: parts.filter((one) => one.by === by).length })).filter(({ count }) => count > 0)

/** `by meaning, by words: network` */
export function whyText({ t, language }: T, { by, words }: Pick<Found, 'by' | 'words'>): string {
  const list = new Intl.ListFormat(language, { type: 'unit' }).format(words)
  return [by !== 'words' && t('bases.test.why.meaning'), by !== 'meaning' && (words.length === 0 ? t('bases.test.why.words') : t('bases.test.why.theseWords', { words: list }))].filter(Boolean).join(', ')
}

const score = (language: string): Intl.NumberFormat => new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** It never says more than it is: 0.996 is not the 1.00 that a perfect part would have. */
export const scoreText = ({ language }: Pick<T, 'language'>, value: number): string => score(language).format(Math.floor(value * 100 + 1e-9) / 100)

/** `96 %`. Of nothing there is no share. */
export function shareText({ language }: Pick<T, 'language'>, count: number, of: number): string {
  if (of === 0) return '–'
  // 199 of 200 are not all, and one of 300 is not none
  const share = Math.round((count / of) * 100)
  const shown = count < of ? Math.min(share, 99) : 100
  return new Intl.NumberFormat(language, { style: 'percent' }).format((count > 0 ? Math.max(shown, 1) : 0) / 100)
}
export const msText = ({ t, language }: T, ms: number | null): string => (ms === null ? '–' : ms < 10_000 ? t('bases.test.ms', { ms }) : t('bases.test.seconds', { seconds: new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(ms / 1_000) }))

/** With `by` one of the two alone, the weight between them says nothing. */
const inUseOf = ({ meaning, ...settings }: Tries): Tries => (settings.by === 'both' && meaning !== undefined ? { ...settings, meaning } : settings)
export interface MeasuredBeside {
  /** The version on which it was measured. */
  version: number
  /** So many questions count, and so many find their right part among the first five: with the settings that somebody wants, and with those of now. */
  counted: number
  wanted: number
  now: number
}
/** What the last complete measurement says of other settings beside those of now. `not_yet`: it had other ones. Null: nothing was measured, or no question counts. */
export function measuredBeside({ newest, complete }: Pick<Measured, 'newest' | 'complete'>, settings: { now: Settings; wanted: Settings }): MeasuredBeside | 'not_yet' | null {
  const last = newest?.state === 'done' ? newest : complete
  if (!last) return null
  const numbersOf = (some: Settings) => last.ways.find((way) => way.settings !== null && isSame(inUseOf(triesOf(way.settings as Settings)), inUseOf(triesOf(some))))?.numbers
  const [now, wanted] = [numbersOf(settings.now), numbersOf(settings.wanted)]
  if (!now || !wanted) return 'not_yet'
  return wanted.counted === 0 ? null : { version: last.version, counted: wanted.counted, wanted: wanted.among, now: now.among }
}

const isPlainWay = ({ tries }: Way): boolean => tries !== null && Object.keys(tries).join() === 'by'
/** Each with its number in the measurement: the words alone and the meaning alone, then what the base has, and then what somebody compares with it. */
export function inOrder(ways: readonly Way[]): Array<{ way: Way; at: number }> {
  const rank = (way: Way): number => (way.tries === null ? 1 : isPlainWay(way) ? 0 : 2)
  return ways.map((way, at) => ({ way, at })).sort((a, b) => rank(a.way) - rank(b.way) || a.at - b.at)
}

/** `By words only`, and for the settings of the base `Both: meaning and words, then sorted again`. */
export function ownWayText({ t }: T, settings: Way['settings']): string {
  if (settings === null) return t('bases.test.way.earlier')
  return [t(`bases.how.by.${settings.by}`), settings.draft && settings.by !== 'words' && t('bases.test.way.draft'), settings.sort && t('bases.test.way.sort')].filter(Boolean).join(', ')
}

export const ONLY = ['all', 'missed', 'lost', 'won', 'gone', 'wrong'] as const
export type Only = (typeof ONLY)[number]
export const isOnly = (word: string | null): word is Only => (ONLY as readonly (string | null)[]).includes(word)

/** The words of the Runtime for what a model did not do. A newer one can have others. */
const WITHOUT: Readonly<Record<string, TextKey>> = {
  no_model: 'bases.how.noMeaning', not_ready: 'bases.test.without.notReady', away: 'bases.test.without.away', late: 'bases.test.without.late', kept: 'bases.test.without.kept', no_vector: 'bases.test.without.noVector', only_codes: 'bases.test.without.onlyCodes',
  too_slow: 'bases.test.without.tooSlow',
}
export const NOT_SORTED: Readonly<Record<string, TextKey>> = { no_model: 'bases.how.noSorts', away: 'bases.test.notSorted.away', late: 'bases.test.notSorted.late', kept: 'bases.test.notSorted.kept' }
const NOT_DRAFTED: Readonly<Record<string, TextKey>> = {
  no_model: 'bases.how.noDrafts', no_price: 'bases.how.noDrafts', no_money: 'bases.test.notDrafted.noMoney', away: 'bases.test.notDrafted.away', late: 'bases.test.notDrafted.away', kept: 'bases.test.notDrafted.kept', for_decision: 'bases.test.notDrafted.decision',
}
/** `other`: a newer Runtime can have a code that this page does not know. */
export const wordIn = (words: Readonly<Record<string, TextKey>>, code: string | null, other: TextKey): TextKey | null => (code === null ? null : Object.hasOwn(words, code) ? words[code]! : other)
/** What a search did without, in sentences. */
export const lacksOf = ({ withoutMeaning, notSorted, notDrafted }: Pick<Answered, 'withoutMeaning' | 'notSorted' | 'notDrafted'>): TextKey[] =>
  [wordIn(WITHOUT, withoutMeaning, 'bases.test.without.away'), wordIn(NOT_SORTED, notSorted, 'bases.test.notSorted.away'), wordIn(NOT_DRAFTED, notDrafted, 'bases.test.notDrafted.away')].filter((key) => key !== null)
