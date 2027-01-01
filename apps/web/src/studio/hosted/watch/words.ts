/** How often a hosted Runtime was there, in words (RDY-8, docs/agents/hosted-runtime.md#uptime). Days and months are those of UTC, times those of the person. */
import type { TFunction } from 'i18next'
import { APP_LANGUAGE_CODES, type AppLanguageCode } from '@nexgile/platform-client'
import type { StudioHostedBreak, StudioHostedCause, StudioHostedDoor, StudioHostedDoorEnd, StudioHostedNow, StudioHostedUse, StudioHostedUsed, StudioHostedWatch } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, formatDateTime, formatDateTimeRange, formatDay, formatList, formatNumber, numberFormat } from '../../../format'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import { studioProblem, type StudioProblem } from '../../studio-errors'
import { hostedProblem } from '../real/words'
import { GOOD, STILL, WAITS } from '../trial-words'

/** For a search among what a page shows: which language its words have, and by which clock its days are. */
export const asShown = (): { language: AppLanguageCode; timeZone: string } => ({ language: APP_LANGUAGE_CODES.find((code) => code === activeLanguage()) ?? 'en', timeZone: browserTimeZone() ?? 'UTC' })

const BAD = 'border-destructive/40 bg-destructive-tint text-destructive'

export const NOWS: Readonly<Record<StudioHostedNow, { word: string; look: string }>> = {
  up: { word: 'studio.hosted.now.up', look: GOOD },
  down: { word: 'studio.hosted.now.down', look: BAD },
  planned: { word: 'studio.hosted.now.planned', look: WAITS },
  asked: { word: 'studio.hosted.now.asked', look: WAITS },
  stopped: { word: 'studio.hosted.now.stopped', look: STILL },
  unknown: { word: 'studio.hosted.now.unknown', look: STILL },
  off: { word: 'studio.hosted.now.off', look: STILL },
}

/** The platform finds a break by the same words (`causesWith` of apps/platform-api). */
export const CAUSES: Readonly<Record<StudioHostedCause, string>> = {
  no_room: 'studio.hosted.cause.no_room', away: 'studio.hosted.cause.away', broken: 'studio.hosted.cause.broken', slow: 'studio.hosted.cause.slow', bucket: 'studio.hosted.cause.bucket', sign_in: 'studio.hosted.cause.sign_in',
  settings: 'studio.hosted.cause.settings', key_away: 'studio.hosted.cause.key_away', export: 'studio.hosted.cause.export', lost: 'studio.hosted.cause.lost', platform: 'studio.hosted.cause.platform',
}
export const WHATS: Readonly<Record<StudioHostedBreak['what'], string>> = { page: 'studio.hosted.break.what.page', health: 'studio.hosted.break.what.health', check: 'studio.hosted.break.what.check' }

/** Hundredths of a percent: 9997 is "99.97%". Nothing is rounded: the service cut it after the second digit. */
export const percentOf = (hundredths: number): string => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 2 }).format(hundredths / 10_000)

/** "14 minutes", "2 hours and 5 minutes", "3 days". */
export function minutesOf(minutes: number): string {
  const [days, hours, left] = [Math.floor(minutes / 1_440), Math.floor((minutes % 1_440) / 60), minutes % 60]
  const say = (n: number, unit: string) => numberFormat(activeLanguage(), { style: 'unit', unit, unitDisplay: 'long' }).format(n)
  const parts = [...(days > 0 ? [say(days, 'day')] : []), ...(hours > 0 ? [say(hours, 'hour')] : []), ...(left > 0 || minutes === 0 ? [say(left, 'minute')] : [])]
  return formatList(parts)
}

export const spanOf = (t: TFunction, { from, until }: { from: string; until: string | null }): string => (until ? formatDateTimeRange(from, until) : t('studio.hosted.break.since', { time: formatDateTime(from) }))

/** Why it was: what somebody wrote about it, else what the service knew by itself. */
export const whyOf = (t: TFunction, { why, cause }: Pick<StudioHostedBreak, 'why' | 'cause'>): string => why ?? t(cause ? CAUSES[cause] : 'studio.hosted.break.noCause')

export type DayLook = 'good' | 'break' | 'apart' | 'none'
type Day = StudioHostedWatch['days'][number]
/** `apart`: no minute of it counts, because work was planned or it was stopped. `none`: nobody measured, or there was nothing yet. */
export const dayLook = ({ down, uptime, planned, asked, stopped }: Pick<Day, 'down' | 'uptime' | 'planned' | 'asked' | 'stopped'>): DayLook => (down > 0 ? 'break' : uptime !== null ? 'good' : planned + asked + stopped > 0 ? 'apart' : 'none')
export const dayWords = (t: TFunction, day: Day): string => {
  const date = formatDay(day.day)
  const look = dayLook(day)
  if (look === 'none') return t('studio.hosted.day.none', { date })
  if (look === 'apart') return t('studio.hosted.day.apart', { date })
  return look === 'break' ? t('studio.hosted.day.break', { date, uptime: percentOf(day.uptime!), minutes: minutesOf(day.down) }) : t('studio.hosted.day.good', { date })
}
/** The bar of days for whoever does not see it. The days with a break are named, up to `most` of them. */
export function daysWords(t: TFunction, days: readonly Day[], most = 5): string {
  const broken = days.filter((day) => dayLook(day) === 'break')
  const [good, none] = [days.filter((day) => dayLook(day) === 'good').length, days.filter((day) => ['none', 'apart'].includes(dayLook(day))).length]
  return [
    t('studio.hosted.days.good', { count: good, formatted: formatNumber(good) }),
    ...(broken.length > 0 ? [t('studio.hosted.days.broken', { count: broken.length, formatted: formatNumber(broken.length), days: formatList(broken.slice(-most).map(({ day }) => formatDay(day))) })] : []),
    ...(none > 0 ? [t('studio.hosted.days.none', { count: none, formatted: formatNumber(none) })] : []),
  ].join(' ')
}
/** The uptime of several days together, by the same rule as that of a month. */
export function uptimeOfDays(days: ReadonlyArray<Pick<Day, 'up' | 'down'>>): number | null {
  const [up, down] = [days.reduce((sum, one) => sum + one.up, 0), days.reduce((sum, one) => sum + one.down, 0)]
  return up + down === 0 ? null : Math.floor((up * 10_000) / (up + down))
}

// ── what it takes beside its limits ──────────────────────────────────────────

export const USES: Readonly<Record<StudioHostedUse, { name: string; atLimit: string }>> = {
  runs: { name: 'studio.hosted.use.runs', atLimit: 'studio.hosted.use.runsFull' },
  storage: { name: 'studio.hosted.use.storage', atLimit: 'studio.hosted.use.storageFull' },
  people: { name: 'studio.hosted.use.people', atLimit: 'studio.hosted.use.peopleFull' },
  calls: { name: 'studio.hosted.use.calls', atLimit: 'studio.hosted.use.callsFull' },
}
export interface UseLine {
  use: StudioHostedUse
  /** Null: it was not counted yet. */
  now: number | null
  most: number
  /** Of a hundred, cut and at most 100, for the bar. */
  percent: number
  level: 'free' | 'near' | 'full'
}
/** The page says it from the same share on as the message to the Owners (`NEAR` of apps/platform-api). */
const NEAR = 80
export const linesOfUse = (used: StudioHostedUsed): UseLine[] =>
  (['runs', 'storage', 'people', 'calls'] as const).map((use) => {
    const { most } = used[use]
    // the most of the last hour: a moment between two runs would say that there is room
    const now = use === 'runs' ? used.runs.peak : used[use].now
    const percent = now === null || most === 0 ? 0 : Math.min(100, Math.floor((now * 100) / most))
    return { use, now, most, percent, level: percent >= 100 ? 'full' : percent >= NEAR ? 'near' : 'free' }
  })
/** The limits of storage are said in thousands, as in the guide and in the contract: 20 GB are 20,000,000,000 bytes. */
export const gigabytes = (bytes: number): string => {
  const [unit, of] = bytes < 1_000_000_000 ? ['megabyte', 1_000_000] as const : ['gigabyte', 1_000_000_000] as const
  return numberFormat(activeLanguage(), { style: 'unit', unit, maximumFractionDigits: 1 }).format(bytes / of)
}
export const amountOf = (use: StudioHostedUse, n: number): string => (use === 'storage' ? gigabytes(n) : formatNumber(n))

// ── who of Nexgile looks inside ──────────────────────────────────────────────

export const DOOR_ENDS: Readonly<Record<StudioHostedDoorEnd, string>> = {
  owner: 'studio.hosted.help.ended.owner', administrator: 'studio.hosted.help.ended.administrator', refused: 'studio.hosted.help.ended.refused', time: 'studio.hosted.help.ended.time', left: 'studio.hosted.help.ended.left',
  unanswered: 'studio.hosted.help.ended.unanswered', person: 'studio.hosted.help.ended.person', runtime: 'studio.hosted.help.ended.runtime',
}
export const seesOf = (t: TFunction, { withTexts, areas }: Pick<StudioHostedDoor, 'withTexts' | 'areas'>, names: ReadonlyMap<string, string> = new Map()): string =>
  withTexts ? t('studio.hosted.help.sees.texts', { areas: formatList(areas.map((area) => names.get(area) ?? area)) }) : t('studio.hosted.help.sees.numbers')

// ── why something was refused ────────────────────────────────────────────────

const REASONS: Readonly<Record<string, string>> = {
  is_there: 'studio.hosted.help.refused.isThere', not_ready: 'studio.hosted.help.refused.notReady', no_address: 'studio.hosted.told.refused.noAddress', ended: 'studio.hosted.told.refused.ended',
  no_answer: 'studio.hosted.operators.refused.noAnswer', closed: 'studio.hosted.operators.refused.closed', no_texts: 'studio.hosted.operators.refused.noTexts', no_area: 'studio.hosted.operators.refused.noArea',
  not_found: 'studio.hosted.operators.refused.notFound', has_begun: 'studio.hosted.operators.refused.hasBegun',
}
export function watchProblem(error: unknown): StudioProblem {
  const code = codeOf(error)
  if (code === 'limit_reached' && detailString(error, 'limit') === 'studio_hosted_doors') return { key: 'studio.hosted.help.refused.tooMany' }
  const key = code === 'conflict' ? REASONS[reasonOf(error) ?? ''] : undefined
  return key ? { key } : code === 'conflict' ? hostedProblem(error) : studioProblem(error)
}
