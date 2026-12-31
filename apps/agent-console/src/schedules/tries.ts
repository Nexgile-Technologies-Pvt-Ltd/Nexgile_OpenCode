/** What a person writes under "When it fails, try again", what becomes of it in the setting of a schedule, and the same in one line (docs/agents/tries.md). */
import { durationText } from '../agents/duration.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Schedule } from './form.ts'

export type TryAgain = NonNullable<Schedule['tryAgain']>
export type SafeAgain = Schedule['safeAgain']
export type Begins = NonNullable<TryAgain['begins']>
type Failures = NonNullable<TryAgain['errors']>

export const MOST_TRIES = 10
/** What a page offers. Whatever else is said in the settings file or in a package stands in the list too, as long as it holds. */
export const PAUSES = ['1m', '5m', '10m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '24h'] as const
export const SPANS = ['1h', '2h', '4h', '6h', '8h', '12h', '24h'] as const
export const CLOCKS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)
export const isClock = (value: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
export const FAILURES = ['system_away', 'time_up'] as const

export interface TriesDraft {
  /** 0: it is not tried again. */
  times: number
  pause: string
  longer: boolean
  /** `06:00`, `4h`, or nothing for however late it is. */
  notAfter: string
  /** The time stands in a field of its own, because it is none of those in the list. */
  isOwnClock: boolean
  /** Null: nobody has said it, so the word of the package counts. */
  begins: Begins | null
  /** Both when any failure is tried again. */
  failures: ReadonlyArray<(typeof FAILURES)[number]>
  isAny: boolean
  tellEach: boolean
}

/** What the page has drawn (`docs/gaps2/STP-5.webp`), for whoever switches it on. */
const USUAL: TriesDraft = { times: 0, pause: '30m', longer: true, notAfter: '', isOwnClock: false, begins: null, failures: FAILURES, isAny: false, tellEach: false }

export function triesDraft(saved: Schedule['tryAgain']): TriesDraft {
  if (!saved) return USUAL
  const { times, pause = '30m', longer = false, notAfter = '', errors = FAILURES, begins = null, tellEach = false } = saved
  // of one that is switched off nothing else counts, so whoever switches it on begins with what is usual
  if (times === 0) return USUAL
  const isAny = (errors as Failures).includes('any')
  return { times, pause, longer, notAfter, isOwnClock: false, begins, failures: isAny ? FAILURES : FAILURES.filter((one) => (errors as Failures).includes(one)), isAny, tellEach }
}

/** How a try begins when nobody in the area has said it. */
export const usualBegins = (safe: SafeAgain): Begins => safe ?? 'unchanged'
/** The area cannot say more than the package. */
export const mayBegin = (begins: Begins, safe: SafeAgain): boolean => begins === 'unchanged' || begins === safe
export const beginsOf = ({ begins }: Pick<TriesDraft, 'begins'>, safe: SafeAgain): Begins => (begins !== null && mayBegin(begins, safe) ? begins : usualBegins(safe))

/** Undefined: there is nothing to say, because it is what the package says, or nobody says anything. `problems`: by their places in the form. */
export function readTries(draft: TriesDraft, safe: SafeAgain, ofPackage: Schedule['tryAgain']): { value: TryAgain | undefined; problems: ReadonlyMap<string, TextKey> } {
  const problems = new Map<string, TextKey>()
  const { times, pause, longer, notAfter, isOwnClock, failures, isAny, tellEach } = draft
  if (times === 0) return { value: (ofPackage?.times ?? 0) === 0 ? undefined : { times: 0 }, problems }
  if (isOwnClock && !isClock(notAfter)) problems.set('tryAgain.notAfter', 'schedules.tries.clock.missing')
  if (!isAny && failures.length === 0) problems.set('tryAgain.errors', 'schedules.tries.errors.missing')
  const begins = beginsOf(draft, safe)
  const value: TryAgain = {
    times, pause,
    ...(longer && { longer }),
    ...(notAfter !== '' && !problems.has('tryAgain.notAfter') && { notAfter }),
    ...(isAny ? { errors: ['any' as const] } : failures.length === 1 && { errors: [...failures] }),
    ...(begins !== usualBegins(safe) && { begins }),
    ...(tellEach && { tellEach }),
  }
  return { value: ofPackage && whole(ofPackage, safe) === whole(value, safe) ? undefined : value, problems }
}

/** The same said in two ways is the same: `errors` that are the usual ones, and `longer: false`. */
function whole(value: TryAgain, safe: SafeAgain): string {
  const { times, pause, longer, notAfter, failures, isAny, tellEach, ...draft } = triesDraft(value)
  return JSON.stringify(times === 0 ? 0 : [times, pause, longer, notAfter, isAny || failures, tellEach, beginsOf(draft, safe)])
}
/** For the question whether the form holds something else than what is saved. */
export const wholeTries = ({ times, isOwnClock: _, failures, isAny, ...draft }: TriesDraft): unknown => (times === 0 ? 0 : { times, ...draft, failures: isAny || FAILURES.filter((one) => failures.includes(one)) })

/** Whether these words can be said of it: a newer version of the Runtime may write something else into a setting. */
export function isTryAgain(value: unknown): value is TryAgain {
  const { times, pause, notAfter, errors, begins } = (value ?? {}) as Partial<Record<string, unknown>>
  const isText = (one: unknown): boolean => one === undefined || typeof one === 'string'
  return Number.isInteger(times) && isText(pause) && isText(notAfter) && (errors === undefined || (Array.isArray(errors) && errors.length > 0 && errors.every((one) => ['system_away', 'time_up', 'any'].includes(one)))) &&
    (begins === undefined || ['unchanged', 'from_start', 'from_failed_step'].includes(begins as string))
}

export const spanWords = (texts: Texts, value: string): string => durationText(texts, value) ?? value

/** `tried again 3 times, the first time after 30 minutes, then longer, not after 06:00`: the end of a sentence, or a line of its own. `safe` is left out where nobody knows the package, such as in a list of settings. Null: nobody says anything. */
export function triesWords(texts: Texts, tryAgain: TryAgain | null | undefined, safe?: SafeAgain): string | null {
  if (!tryAgain) return null
  const { t } = texts
  const { times, pause, longer, notAfter, failures, isAny, tellEach } = triesDraft(tryAgain)
  if (times === 0) return t('schedules.tries.words.never')
  const begins = tryAgain.begins ?? (safe === undefined ? null : usualBegins(safe))
  return [
    t('schedules.tries.words', { count: times }),
    t(longer && times > 1 ? 'schedules.tries.words.longer' : 'schedules.tries.words.pause', { pause: spanWords(texts, pause) }),
    ...(notAfter === '' ? [] : [isClock(notAfter) ? t('schedules.tries.words.notAfter', { at: notAfter }) : t('schedules.tries.words.within', { span: spanWords(texts, notAfter) })]),
    isAny ? t('schedules.tries.words.any') : failures.length === 2 ? t('schedules.tries.words.both') : t(failures[0] === 'time_up' ? 'schedules.tries.words.time_up' : 'schedules.tries.words.system_away'),
    ...(begins === null ? [] : [t(`schedules.tries.words.${begins}` satisfies TextKey)]),
    ...(tellEach ? [t('schedules.tries.words.tellEach')] : []),
  ].join(', ')
}
