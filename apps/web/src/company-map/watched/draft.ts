/** What somebody has typed into the form of a watched number (USE-6, docs/cloud/company-map-watched-numbers.md), and what of it goes to the platform. */
import { NUMBER_WATCH_LIMITS, type NumberWatch, type NumberWatchBody, type NumberWatchIs, type NumberWatchRule, type NumberWatchTryBody, type NumberWatchWhen } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, numberFormat, typedNumber } from '../../format'

const L = NUMBER_WATCH_LIMITS
export const EVERY = ['day', 'week', 'month', 'hour'] as const
export type Every = (typeof EVERY)[number]
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const
/** The days that a value can be over in the list. Another number of them, which a program set, is there as well. */
export const DAYS = [1, 7, 30, 90, 365] as const

export interface Person { id: string; name: string; mayAsk: boolean }
export interface Task { workspaceId: string; workspace: string; taskId: string; name: string }
export interface Draft {
  is: NumberWatchIs
  /** As it is typed: of `under` and `over` the limit, of `changes` the percentage. */
  limit: string
  percent: string
  days: number | null
  hasLeast: boolean
  least: string
  twice: boolean
  quietDays: string
  every: Every
  weekDays: number[]
  monthDay: number
  time: string
  timeZone: string
  me: boolean
  people: readonly Person[]
  rooms: readonly string[]
  tasks: readonly Task[]
}

export const taskKey = ({ workspaceId, taskId }: Pick<Task, 'workspaceId' | 'taskId'>): string => `${workspaceId}/${taskId}`

/** `noDays`: this number has one value, over everything. */
export function draftOf(before: NumberWatch | null, { noDays }: { noDays: boolean }): Draft {
  if (!before) {
    return {
      is: 'under', limit: '', percent: '10', days: noDays ? null : 1, hasLeast: false, least: '20', twice: false, quietDays: '3', every: 'day', weekDays: [1, 2, 3, 4, 5], monthDay: 1, time: '07:00',
      timeZone: browserTimeZone() ?? 'UTC', me: true, people: [], rooms: [], tasks: [],
    }
  }
  const { rule, when, leastRows } = before
  const weekDays = 'days' in when ? when.days : null
  return {
    is: rule.is, limit: 'limit' in rule ? shown(rule.limit) : '', percent: rule.is === 'changes' ? shown(String(rule.percent)) : '10', days: before.days, hasLeast: leastRows !== null, least: String(leastRows ?? 20),
    twice: before.twice, quietDays: String(before.quietDays), every: 'each' in when ? 'hour' : weekDays === null ? 'month' : weekDays.length === 7 ? 'day' : 'week',
    weekDays: weekDays !== null && weekDays.length < 7 ? weekDays : [1, 2, 3, 4, 5], monthDay: 'monthDay' in when ? when.monthDay : 1, time: before.time, timeZone: before.timeZone,
    me: before.me, people: before.people, rooms: before.rooms.map(({ id }) => id), tasks: before.tasks,
  }
}
/** As people write it in the language of the page. Three digits behind the sign would read as thousands (`decimalIn`), so a fourth one stands there. */
function shown(limit: string): string {
  const [whole, rest] = (limit.includes('.') ? limit.replace(/\.?0+$/, '') : limit).split('.')
  if (rest === undefined) return whole!
  const sign = numberFormat(activeLanguage()).formatToParts(1.5).find(({ type }) => type === 'decimal')?.value
  return `${whole}${sign === ',' ? ',' : '.'}${rest}${rest.length === 3 ? '0' : ''}`
}

/**
 * What somebody typed as a number: "95", "95,5", "-0.5 %". `many`: a sign stands where thousands can be meant as well, so "412,300" is no answer: nobody would see that it was read as 412.3.
 */
export function decimalIn(typed: string): string | 'none' | 'many' {
  const plain = typedNumber(typed).replace(/[\u2212\u2013]/g, '-').replace(/\s*%$/, '').replace(/[\s\u00a0\u202f'’]/g, '')
  const found = /^(-?)(\d{1,18})(?:[.,](\d{1,6}))?$/.exec(plain)
  if (!found) return /^-?\d{1,3}([.,]\d{3})+([.,]\d+)?$/.test(plain) ? 'many' : 'none'
  const [, sign, whole, rest] = found
  if (rest?.length === 3 && whole!.length <= 3 && !/^0+$/.test(whole!)) return 'many'
  const digits = whole!.replace(/^0+(?=\d)/, '')
  return `${/^0+$/.test(`${digits}${rest ?? ''}`) ? '' : sign}${digits}${rest === undefined ? '' : `.${rest}`}`
}
const wholeIn = (typed: string, most: number): number | null => {
  const plain = typedNumber(typed)
  return /^\d{1,9}$/.test(plain) && Number(plain) >= 1 && Number(plain) <= most ? Number(plain) : null
}

export type Wrong = 'limit' | 'limitMany' | 'percent' | 'least' | 'quiet' | 'weekDays' | 'time' | 'nobody'
/** What has to be put right first, in the order of the form. Null: nothing. */
export function wrongIn(draft: Draft): Wrong | null {
  if (draft.is === 'under' || draft.is === 'over') {
    const limit = decimalIn(draft.limit)
    if (limit === 'many') return 'limitMany'
    if (limit === 'none') return 'limit'
  }
  if (draft.is === 'changes' && percentIn(draft.percent) === null) return 'percent'
  if (draft.hasLeast && wholeIn(draft.least, L.leastRows) === null) return 'least'
  if (draft.every === 'week' && draft.weekDays.length === 0) return 'weekDays'
  if (!/^\d\d:\d\d$/.test(draft.time)) return 'time'
  if (!draft.me && draft.people.length + draft.rooms.length + draft.tasks.length === 0) return 'nobody'
  return wholeIn(draft.quietDays, L.quietDays) === null ? 'quiet' : null
}
function percentIn(typed: string): number | null {
  const plain = decimalIn(typed)
  if (!/^\d+(?:\.\d)?$/.test(plain)) return null
  return Number(plain) > 0 && Number(plain) <= L.percent ? Number(plain) : null
}

/** Of a draft in which nothing is wrong. */
export const ruleOf = ({ is, limit, percent }: Draft): NumberWatchRule => (is === 'no_value' ? { is } : is === 'changes' ? { is, percent: percentIn(percent)! } : { is, limit: decimalIn(limit) })
export const whenOf = ({ every, weekDays, monthDay }: Pick<Draft, 'every' | 'weekDays' | 'monthDay'>): NumberWatchWhen =>
  every === 'hour' ? { each: 'hour' } : every === 'month' ? { monthDay } : { days: every === 'day' ? [...ALL_DAYS] : weekDays }
/** Whether more than one value in a row can be asked for: each look of a change has another one beside it. */
export const mayBeTwice = ({ is }: Pick<Draft, 'is'>): boolean => is !== 'changes'

export function bodyOf(draft: Draft): Omit<NumberWatchBody, 'id' | 'numberId'> {
  return {
    days: draft.days, rule: ruleOf(draft), leastRows: draft.hasLeast ? wholeIn(draft.least, L.leastRows) : null, twice: draft.twice && mayBeTwice(draft), quietDays: wholeIn(draft.quietDays, L.quietDays)!,
    when: whenOf(draft), time: draft.time, timeZone: draft.timeZone, me: draft.me, people: draft.people.map(({ id }) => id), rooms: [...draft.rooms],
  }
}
/** What a try needs of it. Null: that is not whole yet. */
export function tryOf(numberId: string, draft: Draft): NumberWatchTryBody | null {
  const wrong = wrongIn({ ...draft, me: true, quietDays: '1', weekDays: [1], time: '07:00' })
  if (wrong !== null) return null
  const { days, rule, leastRows, timeZone } = bodyOf({ ...draft, quietDays: '1' })
  return { numberId, days, rule, leastRows, timeZone, isHourly: draft.every === 'hour', hasOthers: draft.people.length + draft.rooms.length + draft.tasks.length > 0 }
}

/** What is different from the watch of before: only that is sent, so that nothing of somebody's other window goes back. */
export function changesOf(before: NumberWatch, draft: Draft): Partial<Omit<NumberWatchBody, 'id' | 'numberId'>> {
  const was = bodyOf(draftOf(before, { noDays: false }))
  const sorted = (value: unknown) => JSON.stringify(Array.isArray(value) ? [...value].sort() : value)
  return Object.fromEntries(Object.entries(bodyOf(draft)).filter(([name, value]) => sorted(value) !== sorted(was[name as keyof typeof was])))
}
/** It was changed in another window while somebody typed here: what they touched stays, and everything else is what it is now. */
export function mergedWith(draft: Draft, was: Draft, now: Draft): Draft {
  const isSame = (name: keyof Draft) => JSON.stringify(draft[name]) === JSON.stringify(was[name])
  return Object.fromEntries((Object.keys(draft) as Array<keyof Draft>).map((name) => [name, isSame(name) ? now[name] : draft[name]])) as unknown as Draft
}
/** The starts of tasks that are to be added, and those that are to go. */
export function startsOf(before: NumberWatch | null, { tasks }: Pick<Draft, 'tasks'>): { add: Task[]; remove: NumberWatch['tasks'] } {
  const wanted = new Set(tasks.map(taskKey))
  const there = new Set((before?.tasks ?? []).map(taskKey))
  return { add: tasks.filter((task) => !there.has(taskKey(task))), remove: (before?.tasks ?? []).filter((task) => !wanted.has(taskKey(task))) }
}
