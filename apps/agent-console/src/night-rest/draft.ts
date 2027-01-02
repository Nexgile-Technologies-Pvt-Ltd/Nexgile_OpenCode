/** From when until when agents may make a telephone ring, as somebody writes it in the fields, and what is wrong with it. The rules are those of the Runtime (`packages/agent-runtime/src/night-rest/rule.ts`). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'

export type NightRestNow = Answer<'night_rest.get'>
export type Action = NightRestNow['actions'][number]
export type FreeDay = NightRestNow['freeDays'][number]
export const FREE_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'holidays'] as const satisfies readonly FreeDay[]

export interface NightRestDraft {
  /** As long as this is off, everything goes out as soon as it is ready. */
  isSaid: boolean
  /** As the field of the browser has it: `08:00`, or nothing. */
  from: string
  /** `00:00` is the end of the day. */
  until: string
  freeDays: readonly FreeDay[]
  isEmails: boolean
  /** Packages, and single actions as `package/action`. */
  always: readonly string[]
  counts: readonly string[]
  /** One on each line, as somebody writes it. */
  numbers: string
}
/** What the setting `nightRest` holds. */
interface Written {
  hours?: string
  freeDays?: readonly FreeDay[]
  emails?: boolean
  always?: readonly string[]
  counts?: readonly string[]
  numbers?: readonly string[]
}
export type NightRestField = 'hours' | 'freeDays' | 'numbers'

const MIDNIGHT = '00:00'
const USUAL = { hours: '08:00-20:00', freeDays: ['sun', 'holidays'] } as const
export const nameOf = ({ package: of, action }: Pick<Action, 'package' | 'action'>): string => `${of}/${action}`
export const linesOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
const inOrder = (days: readonly FreeDay[]): FreeDay[] => FREE_DAYS.filter((day) => days.includes(day))

export function draftOf(value: unknown): NightRestDraft {
  const { hours, freeDays = USUAL.freeDays, emails = false, always = [], counts = [], numbers = [] } = (value ?? {}) as Written
  const [from = '', until = ''] = (hours ?? USUAL.hours).split('-')
  return { isSaid: hours !== undefined, from, until: until === '24:00' ? MIDNIGHT : until, freeDays: inOrder(freeDays), isEmails: emails, always, counts, numbers: numbers.join('\n') }
}

/** Only what is different from the usual stands in the setting, but for the days: whoever reads the change sees them. */
export const valueOfDraft = ({ isSaid, from, until, freeDays, isEmails, always, counts, numbers }: NightRestDraft): Written =>
  isSaid
    ? {
        hours: `${from}-${until === MIDNIGHT ? '24:00' : until}`, freeDays: inOrder(freeDays), ...(isEmails && { emails: true }), ...(always.length > 0 && { always: [...always].sort() }), ...(counts.length > 0 && { counts: [...counts].sort() }),
        ...(linesOf(numbers).length > 0 && { numbers: linesOf(numbers) }),
      }
    : {}

export const isSameDraft = (a: NightRestDraft, b: NightRestDraft): boolean => JSON.stringify(valueOfDraft(a)) === JSON.stringify(valueOfDraft(b))

/** Of a package, or of an action by itself. */
export const isNamed = (names: readonly string[], action: Pick<Action, 'package' | 'action'>): boolean => names.includes(action.package) || names.includes(nameOf(action))

/** Lets an action in or out. Where the whole package stands in the list, its other actions stand there by themselves from then on. */
export function withAction(names: readonly string[], action: Action, isOn: boolean, all: readonly Action[]): string[] {
  const others = names.filter((name) => name !== nameOf(action) && name !== action.package)
  if (isOn) return [...others, ...names.filter((name) => name === action.package), ...(names.includes(action.package) ? [] : [nameOf(action)])]
  const beside = names.includes(action.package) ? all.filter((one) => one.package === action.package && one.action !== action.action).map(nameOf) : []
  return [...new Set([...others, ...beside])]
}

const PHONE = /^(?:\+|00)[1-9][\d\s().\/-]*$/
/** With its country. */
export const isPhone = (text: string): boolean => PHONE.test(text) && ((digits) => digits >= 7 && digits <= 15)(text.replace(/^00/, '').replace(/\(0\)/, '').replace(/\D/g, '').length)

/** What is wrong, by the field in which it stands. `line`: which telephone. */
export function problemsOfDraft({ isSaid, from, until, freeDays, numbers }: NightRestDraft): ReadonlyMap<NightRestField, { text: TextKey; line?: string }> {
  const problems = new Map<NightRestField, { text: TextKey; line?: string }>()
  if (!isSaid) return problems
  if (from === '' || until === '') problems.set('hours', { text: 'nightRest.hours.missing' })
  else if (until !== MIDNIGHT && until <= from) problems.set('hours', { text: 'nightRest.hours.order' })
  if (FREE_DAYS.every((day) => day === 'holidays' || freeDays.includes(day))) problems.set('freeDays', { text: 'nightRest.days.all' })
  const wrong = linesOf(numbers).find((line) => !isPhone(line))
  if (wrong !== undefined) problems.set('numbers', { text: 'nightRest.numbers.wrong', line: wrong })
  return problems
}
