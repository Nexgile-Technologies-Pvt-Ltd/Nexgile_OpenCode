/**
 * Money, times, durations and expressions as they stand in a file.
 *
 * An amount of money is a text: 0.1 + 0.2 is not 0.3 for a computer that calculates with floating point numbers, and `5000.00` in YAML
 * comes back as `5000`. An expression is only a text with a length here; packages/agent-spec/src/expr gives it its meaning (PKG-3).
 */
import { z } from 'zod'
import { startOf } from '../cut/index.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DECIMAL_PATTERN, TIME_PATTERN } from './patterns.ts'
import { textProblem } from './text.ts'

export { DECIMAL_PATTERN, TIME_PATTERN } from './patterns.ts'

/** As many as a number of JavaScript holds, whichever they are. */
const EXACT_DIGITS = 15
/** A number as the text that should have been written: 0.1 becomes "0.10". Null when it cannot be said. */
export function decimalSuggestion(value: number): string | null {
  if (!Number.isFinite(value)) return null
  const [whole, fraction = ''] = String(value).split('.')
  // somebody has written `1234567890123456.78`, and this is what is left of it: to suggest it would be to suggest another amount
  if (`${whole}${fraction}`.replace(/^-?0*/, '').length > EXACT_DIGITS) return null
  const suggestion = `${whole}.${fraction.padEnd(2, '0')}`
  return DECIMAL_PATTERN.test(suggestion) ? suggestion : null
}

/** What is wrong with the text of a decimal number, or null. */
export function decimalProblem(value: string): string | null {
  if (DECIMAL_PATTERN.test(value)) return null
  if (/^-?[0-9]{1,3}([.,' ][0-9]{3})*[.,][0-9]{1,2}$/.test(value) || value.includes(',')) return 'Write a number with a point and without a separator for thousands. For example "5000.00".'
  return 'Write a decimal number, with at most 18 digits before the point and 6 after it. For example "5000.00".'
}

function decimal(options: { positive: boolean }) {
  return z
    .string({
      error: (issue) => {
        if (typeof issue.input !== 'number') return undefined
        const suggestion = decimalSuggestion(issue.input)
        return `An amount is a text in quotes, so that no digit is lost. Write ${suggestion ? `"${suggestion}"` : 'it in quotes, for example "5000.00"'}.`
      },
    })
    .superRefine((value, ctx) => {
      const problem = decimalProblem(value)
      if (problem) ctx.addIssue({ code: 'custom', message: problem })
      else if (options.positive && (value.startsWith('-') || /^0(\.0+)?$/.test(value))) ctx.addIssue({ code: 'custom', message: 'This amount has to be more than zero.' })
    })
    .meta({ pattern: options.positive ? '^(0|[1-9][0-9]{0,17})(\\.[0-9]{1,6})?$' : DECIMAL_PATTERN.source })
}

/** An exact decimal number in quotes, such as "5000.00". */
export const DecimalSchema = decimal({ positive: false })
export const PositiveDecimalSchema = decimal({ positive: true })

const SIGNS_OF_MONEY: Readonly<Record<string, string>> = { '€': 'EUR', EURO: 'EUR', EUROS: 'EUR', $: 'USD', US$: 'USD', '£': 'GBP' }
function currencyMeant(written: string): string {
  const letters = written.trim().toUpperCase()
  const meant = Object.hasOwn(SIGNS_OF_MONEY, letters) ? SIGNS_OF_MONEY[letters] : /^[A-Z]{3}$/.test(letters) ? letters : undefined
  return meant === undefined ? 'For example "EUR".' : `Did you mean "${meant}"?`
}

/** Whether the tax is in an amount. Both kinds are money of one currency, and a sum of the two is a number that nobody has. */
export const TAXES = ['included', 'excluded', 'alone'] as const
export type Tax = (typeof TAXES)[number]
export const TaxSchema = z.enum(TAXES)

/** How a source keeps a number that it does not keep as somebody would say it: whole cents, thousands of euros, 万 of yen, millionths of a dollar. */
export const KEPT_IN = ['minor_units', 'millionths', 'ten_thousandths', 'thousandths', 'hundredths', 'hundreds', 'thousands', 'ten_thousands', 'hundred_thousands', 'millions', 'ten_millions', 'hundred_millions', 'billions'] as const
export type KeptIn = (typeof KEPT_IN)[number]
export const KeptInSchema = z.enum(KEPT_IN)

export const CurrencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, { error: ({ input }) => `A currency has three capital letters, as in ISO 4217. ${currencyMeant(String(input))}` })
  .describe('The currency, with three capital letters: EUR, USD.')

export const MoneySchema = z.strictObject({
  amount: PositiveDecimalSchema.describe('How much, in quotes: "0.10".'),
  currency: CurrencySchema,
})
export type Money = z.infer<typeof MoneySchema>

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const
const DURATION_PATTERN = /^([1-9][0-9]{0,6})([smhd])$/

/** The milliseconds of a duration such as `48h`. A day has 24 hours here. Null when the text is no duration. */
export function durationMs(value: string): number | null {
  const match = DURATION_PATTERN.exec(value)
  if (!match) return null
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
}

/** For a question to a person: it ends later than its deadline, or the stand-in is never asked. And its times are ones of its clock. */
export const giveUpAfterDeadline = (value: TimesOfAnswer, ctx: z.core.$RefinementCtx<unknown>) => {
  hoursOfWork(value, ctx)
  const [deadline, giveUp] = [durationMs(value.deadline), value.give_up === undefined ? null : durationMs(value.give_up)]
  if (deadline !== null && giveUp !== null && giveUp <= deadline) ctx.addIssue({ code: 'custom', message: `This has to be longer than the deadline (${value.deadline}).`, path: ['give_up'] })
}

/** The latest moment for something: a time of the day, or how long after its beginning. */
export const TIME_OR_DURATION_PATTERN = /^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|[1-9][0-9]{0,6}[smhd])$/
/** "2 hours" and "30 min" are clear to everybody, and the format has one way to write them. */
function durationMeant(written: string): string {
  const [, number, unit] = /^\s*(\d{1,7})\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)\.?\s*$/i.exec(written) ?? []
  const meant = number === undefined ? null : `${Number(number)}${unit![0]!.toLowerCase()}`
  return meant === null || durationMs(meant) === null ? 'For example "48h".' : `Did you mean "${meant}"?`
}
export const DurationSchema = z
  .string({ error: (issue) => (typeof issue.input === 'number' ? `Say the unit too: "${issue.input}m" for minutes, "${issue.input}h" for hours, "${issue.input}d" for days.` : undefined) })
  .superRefine((value, ctx) => {
    const ms = durationMs(value)
    if (ms === null) ctx.addIssue({ code: 'custom', message: `Write a whole number and s, m, h or d (seconds, minutes, hours, days). ${durationMeant(value)}` })
    else if (ms > PACKAGE_LIMITS.days * UNIT_MS.d) ctx.addIssue({ code: 'custom', message: `A duration is at most ${PACKAGE_LIMITS.days} days.` })
  })
  .meta({ pattern: DURATION_PATTERN.source })

/** A time for which something is kept, where nobody counts hours: "30d". */
export const WholeDaysSchema = DurationSchema.superRefine((value, ctx) => {
  if (durationMs(value) !== null && !value.endsWith('d')) ctx.addIssue({ code: 'custom', message: 'Write whole days. For example "30d".' })
}).meta({ pattern: '^[1-9][0-9]{0,6}d$' })

/** The time that a person has for an answer: from one minute to 366 days. */
export const AnswerTimeSchema = DurationSchema.superRefine((value, ctx) => {
  const ms = durationMs(value)
  if (ms !== null && (ms < UNIT_MS.m || ms > PACKAGE_LIMITS.answerDays * UNIT_MS.d)) ctx.addIssue({ code: 'custom', message: `A person has between one minute ("1m") and ${PACKAGE_LIMITS.answerDays} days ("${PACKAGE_LIMITS.answerDays}d") for an answer.` })
})

/** Which part of the time counts for an answer. When people work says the area (`work-times`). */
export const ANSWER_CLOCKS = ['working_days', 'working_hours'] as const
export type AnswerClock = (typeof ANSWER_CLOCKS)[number]
export const AnswerClockSchema = z
  .enum(ANSWER_CLOCKS, { error: 'Write "working_days" or "working_hours". Without this field all of the time counts, also nights and weekends.' })
  .describe('Which part of the time counts for the times here: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so "16h" are two days of eight hours. Without it all of the time counts, also nights and weekends.')

interface TimesOfAnswer {
  clock?: AnswerClock | undefined
  deadline: string
  give_up?: string | undefined
  outside?: { remind?: string | undefined; end?: string | undefined } | undefined
}
/** A day of work has no 24 hours: whoever writes "2d" of working hours means two days, and would get six. */
export function hoursOfWork({ clock, deadline, give_up, outside }: TimesOfAnswer, ctx: z.core.$RefinementCtx<unknown>): void {
  if (clock !== 'working_hours') return
  for (const [path, value] of [[['deadline'], deadline], [['give_up'], give_up], [['outside', 'remind'], outside?.remind], [['outside', 'end'], outside?.end]] as const) {
    const ms = value === undefined ? null : durationMs(value)
    if (ms === null) continue
    if (value!.endsWith('d')) ctx.addIssue({ code: 'custom', message: `With "clock: working_hours" write hours, because a day of work has not 24 of them: "${Number.parseInt(value!, 10) * 8}h" ${value === '1d' ? 'is one day' : `are ${value!.slice(0, -1)} days`} of eight hours. Or write "clock: working_days".`, path: [...path] })
    else if (ms > PACKAGE_LIMITS.answerWorkHours * UNIT_MS.h) ctx.addIssue({ code: 'custom', message: `A person has at most ${PACKAGE_LIMITS.answerWorkHours} hours of work for an answer.`, path: [...path] })
  }
}

const DATE_PATTERN = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/

/** True for a day that exists: 2028-02-29 does, 2027-02-29 does not. */
export function isRealDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
}

/** What is wrong with the text of a day, or null. */
export function dateProblem(value: string): string | null {
  if (!DATE_PATTERN.test(value)) return 'Write a day as year, month and day. For example 2027-01-31.'
  return isRealDate(value) ? null : `There is no day ${value} in the calendar.`
}

export const DateSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = dateProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ format: 'date' })
/** `90 days`, `12 months`: a length of time that ends with some day. */
export const LENGTH_OF_TIME = /^([1-9]\d{0,3}) (day|week|month|quarter|year)s?$/
export const LengthOfTimeSchema = z.string().regex(LENGTH_OF_TIME, 'Write a whole number and one of day, week, month, quarter and year: "90 days" or "12 months".')

const ZONE_PATTERN = /(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$/

/** What is wrong with a time of day, or null. */
export function timeOfDayProblem(value: string): string | null {
  return TIME_PATTERN.test(value) ? null : 'Write a time of day with hours and minutes. For example "14:30".'
}

/** What is wrong with a moment (a day, a time and a zone), or null. */
export function momentProblem(value: string): string | null {
  const [day = '', rest = ''] = [value.slice(0, 10), value.slice(10)]
  const zone = ZONE_PATTERN.exec(rest)
  if (rest.startsWith('T') && !zone && TIME_PATTERN.test(rest.slice(1))) return `Say the time zone too: "${value}Z" for UTC, or "${value}+01:00".`
  if (!zone || !rest.startsWith('T') || !TIME_PATTERN.test(rest.slice(1, zone.index))) return 'Write a moment as day, time and time zone. For example "2027-01-31T14:30:00Z".'
  return dateProblem(day)
}

export const MomentSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = momentProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ format: 'date-time' })

/** True for a name of the time zone database that this program knows. */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const TimeZoneSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (!isTimeZone(value)) ctx.addIssue({ code: 'custom', message: `"${startOf(value, 60)}" is not a known time zone. Write its place, for example "Europe/Berlin", or "UTC".` })
  })
  .describe('The time zone, by its place: Europe/Berlin.')

/** An expression that is true or false, or that gives a value. PKG-3 checks what is in it. */
export const ExpressionSchema = z
  .string({
    error: (issue) => (typeof issue.input === 'boolean' || typeof issue.input === 'number' ? `An expression is a text. Put it in quotes: "${issue.input}".` : undefined),
  })
  .superRefine((value, ctx) => {
    if (value.trim() === '') ctx.addIssue({ code: 'custom', message: 'This expression is empty.' })
    if (value.length > PACKAGE_LIMITS.expression) ctx.addIssue({ code: 'custom', message: `An expression has at most ${PACKAGE_LIMITS.expression} characters. This one has ${value.length}. Make a rule of it, or two steps.` })
    const problem = textProblem(value, 'many')
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ minLength: 1, maxLength: PACKAGE_LIMITS.expression })

/** A text that may hold references: "Refund for ${input.invoiceId}". */
export const TemplateSchema = z
  .string()
  .superRefine((value, ctx) => {
    if (value.trim() === '') ctx.addIssue({ code: 'custom', message: 'This text is empty.' })
    if (value.length > PACKAGE_LIMITS.template) ctx.addIssue({ code: 'custom', message: `This text has at most ${PACKAGE_LIMITS.template} characters. It has ${value.length}.` })
    const problem = textProblem(value, 'many')
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ minLength: 1, maxLength: PACKAGE_LIMITS.template })

export const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/
export const Sha256Schema = z.string().regex(SHA256_PATTERN, { error: 'Write "sha256:" and 64 digits from 0 to 9 and a to f.' })

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Puts every problem of a free value into a list: what is not JSON, texts that are too long, and numbers that lose digits. */
export function jsonProblems(value: unknown, path: (string | number)[] = [], longestText: number = PACKAGE_LIMITS.template): { path: (string | number)[]; message: string }[] {
  if (value === null || typeof value === 'boolean') return []
  if (typeof value === 'string') {
    if (value.length > longestText) return [{ path, message: `This text has at most ${longestText} characters. It has ${value.length}.` }]
    const problem = textProblem(value, 'many')
    return problem ? [{ path, message: problem }] : []
  }
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) return []
    const suggestion = decimalSuggestion(value)
    return [{ path, message: `A number with a point, or with more than 15 digits, is a text in quotes, so that no digit is lost.${suggestion ? ` Write "${suggestion}".` : ''}` }]
  }
  if (Array.isArray(value)) return value.flatMap((item, index) => jsonProblems(item, [...path, index], longestText))
  if (typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => jsonProblems(item, [...path, key], longestText))
  return [{ path, message: 'This value cannot be written in a file.' }]
}

const json = (longestText: number) =>
  z.unknown().superRefine((value, ctx) => {
    if (value === undefined) {
      ctx.addIssue({ code: 'custom', message: 'This value is missing.' })
      return
    }
    for (const { path, message } of jsonProblems(value, [], longestText)) ctx.addIssue({ code: 'custom', message, path })
  }) as unknown as z.ZodType<Json>

/** A free value: texts may hold references, and numbers are whole. */
export const JsonSchema = json(PACKAGE_LIMITS.template)
/** A free value that a test brings along: a text in it can be that of a document, of a file or of a letter. */
export const BroughtJsonSchema = json(PACKAGE_LIMITS.documentText)
