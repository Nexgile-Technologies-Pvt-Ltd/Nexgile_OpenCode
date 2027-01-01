/**
 * Makes the reports of the use of an area for any days (SEE-4, #2197): the page, the files, finance programs and the reports that are sent by
 * themselves all take them from here, so all of them say the same. docs/agents/usage.md is the page.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { knownUse, type Store, sumUse, type UseBy, type UseDays, type UseKnown, type UseQuestion, type UseReport } from '@nexgile/agent-runtime/store'
import {
  asksOf, daysBeside, daysOf, daysOfMonth, firstDayOf, monthOf, monthsAfter, USE_COLUMNS, type UsageRules, type UseBeside, type UseColumn, type UseTime,
} from '@nexgile/agent-runtime/usage'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import { HttpError } from '../http/errors.ts'
import { type Asked, BeingMade, type BeingMadeOptions } from './being-made.ts'

/** A name of a time, a month of the calendar, or two days with both of them. */
export type AskedTime = { time: UseTime } | { month: string } | { from: string; to: string }
export interface ReportAsk {
  about: AskedTime
  beside: UseBeside | null
  by: UseBy
  then: UseBy | null
  /** What of it is read. The rest is null and costs no time. */
  columns: readonly UseColumn[]
}

export interface MadeReport extends UseReport {
  days: UseDays
  /** `isKnown` false: these days are older than what is kept or counted here, so nothing stands beside. */
  beside: { days: UseDays; isKnown: boolean } | null
  /** The report was made at this moment. */
  madeAt: Date
}
/** What is said about a report before it is made. */
export interface AboutReport {
  today: string
  timeZone: string
  days: UseDays
  beside: { days: UseDays; isKnown: boolean } | null
  /** The first day whose sums are still here. */
  keptFrom: string
  /** The report begins there, although it was asked for earlier days too. */
  isCut: boolean
  /** The record from before is still being counted in these days: the numbers grow. */
  isComplete: boolean
  /** Vendors were asked from this day on how many tokens went into thinking. Null: always. */
  thinkingSince: string | null
  rules: Pick<UsageRules, 'byPerson' | 'saves'>
}

/** Whoever asked for it is told that it is being made, so it may take this long. */
const PATIENCE_MS = 120_000

const wrong = (field: string, message: string, whole: string): HttpError => new HttpError('bad_request', whole, { fields: [{ field, message }] })
/** The days that somebody asks for. Those that have not begun yet are no days of a report. */
function daysFor(about: AskedTime, today: string): UseDays {
  if ('time' in about) return daysOf(about.time, today)
  if ('month' in about) {
    if (about.month > monthOf(today)) throw wrong('month', 'has not begun', `The month ${about.month} has not begun.`)
    return daysOfMonth(about.month, today)
  }
  if (about.from > about.to) throw wrong('to', 'is before "from"', `${about.to} is before ${about.from}.`)
  if (about.from > today) throw wrong('from', 'has not begun', `The day ${about.from} has not begun.`)
  return { from: about.from, to: about.to < today ? about.to : today }
}

export class UseReports {
  private readonly being: BeingMade<MadeReport>
  constructor(private readonly options: { store: Store; clock: Clock; areaSettings: AreaSettingsNow } & Omit<BeingMadeOptions, 'clock'>) {
    this.being = new BeingMade(options)
  }

  /** What the report is about, and whether it can be made. `at`: as if somebody had asked then. `mayCut`: days that are not kept any more are left out, and else it is refused. */
  async about(area: string, { about, beside: kind }: Pick<ReportAsk, 'about' | 'beside'>, { mayCut, at }: { mayCut: boolean; at?: Date }): Promise<AboutReport> {
    const { store, clock, areaSettings } = this.options
    const { months, byPerson, saves } = areaSettings.of(area, 'usage')
    const known = await store.inArea(area, (tx) => knownUse(tx), 'usage.known')
    // the program begins to count in the first moments after the area got this part
    if (!known) throw new HttpError('unavailable', 'This area has the reports of its use since a moment ago, and the Runtime is only beginning to count. Ask again in a minute.', { headers: { 'retry-after': '60' }, reason: 'still_counting' })
    const { timeZone, thinkingSince } = known
    const today = dayOf(at ?? clock.now(), timeZone)
    const wanted = daysFor(about, today)
    const keptFrom = firstDayOf(monthsAfter(monthOf(today), -months))
    const isCut = wanted.from < keptFrom
    if (wanted.to < keptFrom || (isCut && !mayCut)) {
      throw new HttpError('not_found', `The sums of the days before ${keptFrom} are gone: this area keeps them for ${months} ${months === 1 ? 'month' : 'months'}. ${wanted.to < keptFrom ? '' : 'Ask for a report from that day on.'}`.trim(), { reason: 'too_old' })
    }
    const days = isCut ? { from: keptFrom, to: wanted.to } : wanted
    const before = kind && daysBeside(kind, 'time' in about ? about.time : null, wanted, today)
    return {
      today, timeZone, days, keptFrom, isCut, isComplete: isCounted(known, days), thinkingSince, rules: { byPerson, saves },
      // of a report that lacks its first days, nothing stands beside it that is as long
      beside: before && { days: before, isKnown: !isCut && before.from >= keptFrom && known.firstDay !== null && known.firstDay <= before.to && isCounted(known, before) },
    }
  }

  /** The report, or since when it is being made. */
  async ask(area: string, ask: ReportAsk, about: AboutReport): Promise<Asked<MadeReport>> {
    const question = questionOf(ask, about)
    // whether the area names people is in the numbers, so a report from before is another one
    const key = JSON.stringify([area, question, about.rules.byPerson])
    const asked = await this.being.ask(key, () => this.make(area, question, about))
    if (!asked) throw new HttpError('unavailable', 'Others wait for long reports at this moment, and this Runtime makes only a few of them at the same time. Ask again in a minute.', { headers: { 'retry-after': '60' }, reason: 'reports_wait' })
    return asked
  }

  /** The report, however long it takes. For whoever sends it. */
  makeNow = (area: string, ask: ReportAsk, about: AboutReport): Promise<MadeReport> => this.make(area, questionOf(ask, about), about)

  private async make(area: string, question: UseQuestion, { days, beside }: AboutReport): Promise<MadeReport> {
    const { store, clock } = this.options
    const madeAt = clock.now()
    const report = await store.inArea(area, (tx) => sumUse(tx, question), 'usage.report', { patienceMs: PATIENCE_MS })
    return { ...report!, days, beside, madeAt }
  }
}

const isCounted = ({ countingUntil }: UseKnown, { from }: UseDays): boolean => countingUntil === null || from > countingUntil
const questionOf = ({ by, then, columns }: ReportAsk, { days, beside, rules }: AboutReport): UseQuestion => ({ days, beside: beside?.isKnown ? beside.days : null, by, then, saves: rules.saves, asks: asksOf(columns) })

/** What each person has used is in a report by person, and in one within which people stand. */
export const namesPeople = ({ by, then }: Pick<ReportAsk, 'by' | 'then'>): boolean => by === 'person' || then === 'person'
export const ALL_COLUMNS: readonly UseColumn[] = USE_COLUMNS
