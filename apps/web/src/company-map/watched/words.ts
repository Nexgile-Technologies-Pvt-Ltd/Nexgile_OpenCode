/** The words of a number that somebody watches (USE-6): its rule, its times, who hears it, and what came of a look. */
import type { TFunction } from 'i18next'
import type { NumberGoal, NumberWatch, NumberWatchLook, NumberWatchRule, NumberWatchTried } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { exactInWords, heldInWords, numberInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { whenWords as scheduleWords, zoneWords } from '../../cloud/data/kept'
import { dataProblem, type DataProblem, type Said } from '../../cloud/data/words'
import { activeLanguage, formatDateTime, formatDay, formatList, formatNumber } from '../../format'
import { codeOf, detailsOf, invalidPaths } from '../../shell/errors'

const besideUnit = (words: string, unit: string | null): string => [words, unitBeside(unit, activeLanguage())].filter(Boolean).join(' ')
/** What a value is held against: with it beside, 94.996 is not written as 95. */
const heldWords = (value: string, rule: NumberWatchRule, unit: string | null): string => besideUnit('limit' in rule ? heldInWords(value, rule.limit, unit, activeLanguage()) : numberInWords(value, unit, activeLanguage()), unit)
/** "falls under 95%" */
export function ruleWords(t: TFunction, rule: NumberWatchRule, unit: string | null): string {
  if (rule.is === 'no_value') return t('companyMap.watched.rule.no_value')
  if (rule.is === 'changes') return t('companyMap.watched.rule.changes', { percent: exactInWords(String(rule.percent), '%', activeLanguage()) })
  return t(`companyMap.watched.rule.${rule.is}`, { limit: besideUnit(exactInWords(rule.limit, unit, activeLanguage()), unit) })
}
/** "the last 7 days" */
export function daysWords(t: TFunction, days: number | null, isHourly: boolean): string {
  if (days === null) return t('companyMap.watched.days.all')
  if (days === 1) return t(isHourly ? 'companyMap.watched.days.today' : 'companyMap.watched.days.yesterday')
  return t(isHourly ? 'companyMap.watched.days.lastWithToday' : 'companyMap.watched.days.last', { count: days, number: formatNumber(days) })
}
/** As somebody looks for one among fifty: by the name of its number, those without one last. Of one number the last one is first, as they came. */
export const byNumber = (watches: readonly NumberWatch[]): NumberWatch[] =>
  watches.toSorted(({ number: a }, { number: b }) => (a.title === null || b.title === null ? Number(a.title === null) - Number(b.title === null) : a.title.localeCompare(b.title, activeLanguage(), { numeric: true }) || a.id.localeCompare(b.id)))
export const isHourly = ({ when }: Pick<NumberWatch, 'when'>): boolean => 'each' in when
/** What the value is counted over, and when it counts: "the last 7 days, only with at least 20 rows, only after two times in a row" */
export const overWords = (t: TFunction, { days, leastRows, twice, when }: Pick<NumberWatch, 'days' | 'leastRows' | 'twice' | 'when'>): string =>
  formatList([daysWords(t, days, isHourly({ when })), ...(leastRows !== null ? [t('companyMap.watched.onlyRows', { count: leastRows, number: formatNumber(leastRows) })] : []), ...(twice ? [t('companyMap.watched.onlyTwice')] : [])], { style: 'narrow' })
/** "each day at 7:00" */
export function whenWords(t: TFunction, { when, time, timeZone }: Pick<NumberWatch, 'when' | 'time' | 'timeZone'>): string {
  const zone = zoneWords(timeZone)
  const words = 'each' in when ? t('companyMap.watched.eachHour', { minute: time.slice(3) }) : scheduleWords({ when, time }, t)
  return zone === null ? words : t('companyMap.watched.inZone', { when: words, zone })
}
export const roomName = (t: TFunction, { name, program }: Pick<NumberWatch['rooms'][number], 'name' | 'program'>): string => t('companyMap.watched.room', { channel: name ?? t('web.data.clock.to.noName'), program })
/** "tells you and Adam Admin, and starts the task “Find out why”. Then silent for 3 days" */
export function thenWords(t: TFunction, { me, people, rooms, tasks, quietDays }: { me: boolean; people: readonly string[]; rooms: readonly string[]; tasks: readonly string[]; quietDays: number }): string {
  const told = [...(me ? [t('companyMap.watched.then.you')] : []), ...people, ...rooms]
  const does = [
    ...(told.length > 0 ? [t('companyMap.watched.then.tell', { names: formatList(told) })] : []),
    ...(tasks.length > 0 ? [t('companyMap.watched.then.start', { count: tasks.length, names: formatList(tasks.map((name) => `“${name}”`)) })] : []),
  ]
  if (does.length === 0) return t('companyMap.watched.then.nothing')
  return t('companyMap.watched.then.quiet', { does: formatList(does), count: quietDays, number: formatNumber(quietDays) })
}
export const thenOf = (t: TFunction, watch: NumberWatch): string =>
  thenWords(t, { me: watch.me, people: watch.people.map(({ name }) => name), rooms: watch.rooms.map((room) => roomName(t, room)), tasks: watch.tasks.map(({ name }) => name), quietDays: watch.quietDays })

/** How it is with a watch now. */
export function stateOf({ paused, last }: Pick<NumberWatch, 'paused' | 'last'>): Said {
  if (paused !== null) return { key: paused === 'person' ? 'companyMap.watched.state.paused' : 'companyMap.watched.state.stopped', tone: paused === 'person' ? 'quiet' : 'bad' }
  if (last === null || last.isOld) return { key: 'companyMap.watched.state.new', tone: 'quiet' }
  if (last.state === 'told' || last.state === 'quiet') return { key: 'companyMap.watched.state.told', tone: 'bad' }
  if (last.state === 'first') return { key: 'companyMap.watched.state.first', tone: 'warn' }
  if (last.state === 'waiting') return { key: last.message === null ? 'companyMap.watched.state.asks' : 'companyMap.watched.state.waits', tone: 'busy' }
  if (last.state === 'fine' || last.state === 'few') return { key: `companyMap.watched.state.${last.state}`, tone: last.state === 'fine' ? 'good' : 'quiet' }
  return { key: 'companyMap.watched.state.noAnswer', tone: 'warn' }
}
/** The value of a look, or that there is none. Null: nobody knows it. */
export function valueWords(t: TFunction, { state, value }: Pick<NumberWatchLook, 'state' | 'value'>, { rule, number: { unit } }: Pick<NumberWatch, 'rule' | 'number'>): string | null {
  if (value !== null) return heldWords(value, rule, unit)
  return state === 'waiting' || state === 'left_out' || state === 'failed' ? null : t('companyMap.watched.noValue')
}
/** The days that a value is over, as people write them. */
export function overDays(t: TFunction, { from, to }: Pick<NumberWatchLook, 'from' | 'to'>): string | null {
  if (from === null || to === null) return null
  return from === to ? formatDay(from) : t('companyMap.watched.fromTo', { from: formatDay(from), to: formatDay(to) })
}
/** Why, as the source or a program says it. What a program of ours says of a table is in the language of whoever reads. */
export const messageWords = (t: TFunction, message: string): string => noteInWords(message, activeLanguage(), (key, values) => t(key, values))
export const becameWords = (t: TFunction, { state, nextTryAt, message }: Pick<NumberWatchLook, 'state' | 'nextTryAt' | 'message'>): string =>
  state === 'waiting' && nextTryAt !== null && message !== null ? t('companyMap.watched.look.again', { time: formatDateTime(nextTryAt) }) : t(`companyMap.watched.look.${state}`)

/** What a try found: first the value, then what the watch would do with it. */
export function triedWords(t: TFunction, tried: NumberWatchTried, rule: NumberWatchRule): { value: string; would: string | null } {
  const { no, value, unit, holds, isFew, rows } = tried
  if (no !== null) return { value: t(no.isAway ? 'companyMap.watched.tried.away' : 'companyMap.watched.tried.none'), would: null }
  const says = value === null ? t('companyMap.watched.noValue') : heldWords(value, rule, unit)
  if (isFew) return { value: says, would: t('companyMap.watched.tried.few', { count: rows ?? 0, number: formatNumber(rows ?? 0) }) }
  if (rule.is === 'changes') return { value: says, would: t('companyMap.watched.tried.change') }
  return { value: says, would: t(holds ? 'companyMap.watched.tried.told' : 'companyMap.watched.tried.fine', { rule: ruleWords(t, rule, unit) }) }
}

/** How a goal stands that the number measures: its value, what it is to be, and how far it has come from where it began, from 0 to 1. */
export function goalWords(t: TFunction, { way, target, until, unit, first, value }: Pick<NumberGoal, 'way' | 'target' | 'until' | 'unit' | 'first' | 'value'>): { value: string | null; target: string; began: string | null; share: number | null; isReached: boolean } {
  const of = unit || null
  const [now, begun] = [Number(value), Number(first)]
  const isReached = value !== null && (way === 'over' ? now > target : now < target)
  const held = (one: string) => heldWords(one, { is: way, limit: String(target) }, of)
  const words = besideUnit(exactInWords(String(target), of, activeLanguage()), of)
  return {
    value: value === null ? null : held(value), began: first === null ? null : held(first), isReached,
    target: until === null
      ? t(way === 'over' ? 'companyMap.watched.goal.over' : 'companyMap.watched.goal.under', { value: words })
      : t(way === 'over' ? 'companyMap.watched.goal.overUntil' : 'companyMap.watched.goal.underUntil', { value: words, day: formatDay(until) }),
    share: value === null || first === null ? null : isReached ? 1 : begun === target ? 0 : Math.min(1, Math.max(0, (now - begun) / (target - begun))),
  }
}

/** Why it was not saved, and what to do. */
export function watchProblem(error: unknown): DataProblem {
  const problem = dataProblem(error)
  const { reason } = detailsOf(error)
  if (reason === 'version_conflict') return { key: 'companyMap.watched.refused.changed', isOld: true }
  if (reason === 'paused') return { key: 'companyMap.watched.refused.paused', isOld: true }
  if (codeOf(error) === 'limit_reached') return { ...problem, key: 'companyMap.watched.refused.tooMany' }
  if (problem.gone) return { ...problem, key: 'companyMap.watched.refused.gone' }
  if (problem.notAllowed) return { ...problem, key: 'companyMap.watched.refused.notAllowed' }
  if (codeOf(error) !== 'validation_failed') return problem
  const paths = invalidPaths(error)
  const is = (name: string) => paths.some((path) => path === name || path.startsWith(`${name}.`))
  // with a number behind it: somebody who is gone. Without: nobody else can hear this number
  if (paths.includes('people') || paths.includes('rooms')) return { key: 'companyMap.watched.refused.ownRows' }
  if (is('people')) return { key: 'companyMap.watched.refused.person' }
  if (is('rooms')) return { key: 'companyMap.watched.refused.room' }
  if (is('numberId') || is('isPaused')) return { key: 'companyMap.watched.refused.number' }
  if (is('isRight')) return { key: 'companyMap.watched.refused.meaning', isOld: true }
  if (is('days')) return { key: 'companyMap.watched.refused.days' }
  if (is('leastRows')) return { key: 'companyMap.watched.refused.leastRows' }
  return { key: 'companyMap.watched.refused.fields' }
}
