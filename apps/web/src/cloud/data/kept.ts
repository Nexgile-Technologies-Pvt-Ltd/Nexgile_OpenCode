/** WIS-5 (docs/cloud/data-questions.md): answers that people keep as pages, and questions that are asked by the clock: their addresses, their ids and their words. */
import type { TFunction } from 'i18next'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { SEVERAL_SOURCES_CONTEXT } from '@nexgile/shared/i18n'
import type { DataNoAnswer, DataPageEntry, DataSchedule, DataScheduleRun, DataWhen, PlatformClient } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, dateTimeFormat, formatDate, formatDateTime, formatList, formatNumber, zoneName } from '../../format'
import { shortName } from '../../shell/display'
import { codeOf, detailString, invalidPaths, reasonOf } from '../../shell/errors'
import { type DataProblem, dataProblem, type Said } from './words'

/** Where questions are kept and asked again from. */
export interface KeptPlace {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  slug: string
}

export const keptPagesPath = (orgSlug: string, pageId: string | null = null): string => `/o/${encodeURIComponent(orgSlug)}/agents/data${pageId === null ? '' : `/${encodeURIComponent(pageId)}`}`
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** What stands behind `/agents/data/`. `isWrong`: it can be no page. */
export function pageOf(rest: string): { pageId: string | null; isWrong: boolean } {
  const id = rest.replace(/\/+$/, '')
  return id === '' ? { pageId: null, isWrong: false } : UUID.test(id) ? { pageId: id.toLowerCase(), isWrong: false } : { pageId: null, isWrong: true }
}

/**
 * The id of the page that this person makes of this answer: always the same one, so that a second press, a second tab and a press after the page was loaded anew all give
 * one page. The time in front is that of the question; behind it stand both ids, each bit of one over a bit of the other.
 */
export function pageIdOf(asked: string, userId: string): string {
  const [one, other] = [asked, userId].map((id) => id.toLowerCase().replaceAll('-', '')) as [string, string]
  const mixed = [...one].map((digit, at) => (at < 12 ? digit : (parseInt(digit, 16) ^ parseInt(other[at] ?? '0', 16)).toString(16)))
  // seventh version, and the variant that every id has
  mixed[12] = '7'
  mixed[16] = (8 + (parseInt(mixed[16]!, 16) & 3)).toString(16)
  const text = mixed.join('')
  return [text.slice(0, 8), text.slice(8, 12), text.slice(12, 16), text.slice(16, 20), text.slice(20)].join('-')
}

/** With `t`: a page over the company map (USE-3) has several sources, and its sentences say so. */
export const wordingOf = (isOfMap: boolean): { context?: string } => (isOfMap ? { context: SEVERAL_SOURCES_CONTEXT } : {})
/** `“Sales”`, or `CRM and ERP` for a page over the company map. */
export const databasesOf = ({ connection, sources = [] }: Pick<DataPageEntry, 'connection' | 'sources'>): string => (connection ? shortName(connection.name) : formatList(sources.map(({ name }) => shortName(name))))

/** What the platform needs to ask the questions of a card again. Null: one that was never asked. */
export function askedOf({ asked, checked, look, notes }: AnswerCard) {
  return asked === null || look === null ? null : { asked, checked, look, notes: notes.flatMap(({ id }) => id ?? []) }
}
export const canBeAsked = (card: AnswerCard): boolean => askedOf(card) !== null

/** Why there is no number: the first line for everybody, and what the database or the platform said about it. */
export function noAnswerWords({ why, message, source }: DataNoAnswer, t: TFunction): { said: string; more: string | null } {
  return { said: why === 'away' && source !== undefined ? t('web.data.no.awayOf', { source }) : t(`web.data.no.${why}`), more: why === 'limit' || why === 'closed' || why === 'changed' || why === 'stopped' || why === 'other' ? message : null }
}

// ── by the clock ────────────────────────────────────────────────────────────

/** "8:00 AM" or "08:00". */
export const timeWords = (time: string): string => dateTimeFormat(activeLanguage(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(`2027-01-04T${time}:00Z`))
/** Monday is 1, and the fourth of January 2027 is one. */
export const dayName = (day: number, weekday: 'long' | 'short' = 'long'): string => dateTimeFormat(activeLanguage(), { weekday, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 3 + day)))
/** "Each Monday at 08:00". */
export function whenWords({ when, time }: { when: DataWhen; time: string }, t: TFunction): string {
  const at = timeWords(time)
  if ('monthDay' in when) return t('web.data.clock.eachMonth', { day: formatNumber(when.monthDay), time: at })
  return when.days.length === 7 ? t('web.data.clock.eachDay', { time: at }) : t('web.data.clock.eachWeek', { days: formatList(when.days.map((day) => dayName(day))), time: at })
}
/** The zone is said when it is not the one of whoever reads. */
export const zoneWords = (timeZone: string): string | null => (timeZone === browserTimeZone() ? null : zoneName(timeZone))
export function placeWords({ goesTo }: Pick<DataSchedule, 'goesTo'>, t: TFunction): string {
  if (goesTo.to === 'me') return t('web.data.clock.to.me')
  if (goesTo.to === 'chat') return goesTo.program ? t('web.data.clock.to.chat', { program: goesTo.program.name }) : t('web.data.clock.to.gone')
  return goesTo.room ? t('web.data.clock.to.channel', { channel: goesTo.room.name ?? t('web.data.clock.to.noName'), program: goesTo.room.program }) : t('web.data.clock.to.gone')
}
export function scheduleState({ paused, runs }: Pick<DataSchedule, 'paused' | 'runs'>): Said {
  if (paused === 'person') return { key: 'web.data.clock.state.paused', tone: 'quiet' }
  if (paused !== null) return { key: `web.data.clock.state.${paused}`, tone: 'bad' }
  return runs[0]?.state === 'waiting' ? { key: runs[0].reason === 'away' ? 'web.data.clock.state.waits' : 'web.data.clock.state.asks', tone: 'busy' } : { key: 'web.data.clock.state.on', tone: 'good' }
}
const LEFT_OUT = new Set(['away', 'late', 'paused'])
/** The time alone on the day on which it was due. */
const thenOn = (at: string, dueAt: string): string => (formatDate(at) === formatDate(dueAt) ? dateTimeFormat(activeLanguage(), { hour: 'numeric', minute: '2-digit' }).format(new Date(at)) : formatDateTime(at))
/** `awaySource`: the one of several sources that did not answer, at first or to the end. */
export function runWords({ state, reason, nextTryAt, awaySource: source, dueAt, endedAt }: DataScheduleRun, t: TFunction): Said & { values: Record<string, string> } {
  if (source !== undefined) {
    if (state === 'waiting' && nextTryAt !== null) return { key: 'web.data.clock.run.waitsOf', tone: 'busy', values: { source, time: formatDateTime(nextTryAt) } }
    if (state === 'sent' && reason === null && endedAt !== null) return { key: 'web.data.clock.run.sentLater', tone: 'good', values: { source, time: thenOn(endedAt, dueAt) } }
    if (state === 'left_out' && reason === 'away') return { key: 'web.data.clock.run.left_out.awayOf', tone: 'warn', values: { source } }
  }
  if (state === 'waiting') return reason === 'away' && nextTryAt !== null ? { key: 'web.data.clock.run.waits', tone: 'busy', values: { time: formatDateTime(nextTryAt) } } : { key: 'web.data.clock.run.asks', tone: 'busy', values: {} }
  if (state === 'sent') return { key: reason === null ? 'web.data.clock.run.sent' : 'web.data.clock.run.noNumber', tone: reason === null ? 'good' : 'quiet', values: {} }
  if (state === 'left_out') return { key: `web.data.clock.run.left_out.${reason !== null && LEFT_OUT.has(reason) ? reason : 'away'}`, tone: 'warn', values: {} }
  return { key: `web.data.clock.run.${reason === 'no_right' || reason === 'no_place' ? reason : 'failed'}`, tone: 'bad', values: {} }
}

// ── what was refused ────────────────────────────────────────────────────────

const FULL: Readonly<Record<string, string>> = { data_pages: 'web.data.full.pages', data_schedules: 'web.data.full.schedules', data_schedules_of_person: 'web.data.full.schedulesOfPerson', data_notes: 'web.data.full.notes' }
/** Why a page, a schedule or a note did not become what somebody wanted, and what to do. */
export function keptProblem(error: unknown): DataProblem {
  const problem = dataProblem(error)
  const code = codeOf(error)
  if (reasonOf(error) === 'version_conflict') return { ...problem, key: 'web.data.kept.changed' }
  if (problem.gone) return { ...problem, key: 'web.data.kept.gone' }
  if (problem.notAllowed) return { ...problem, key: 'web.data.kept.notAllowed' }
  if (code === 'limit_reached') return { ...problem, key: FULL[detailString(error, 'limit') ?? ''] ?? problem.key }
  if (code === 'validation_failed') {
    const paths = invalidPaths(error)
    if (paths.some((path) => path.includes('goesTo'))) return { ...problem, key: 'web.data.clock.where.lost', isOld: true }
    if (paths.some((path) => path.includes('about.'))) return { ...problem, key: 'web.data.notes.noTable' }
  }
  return problem
}
