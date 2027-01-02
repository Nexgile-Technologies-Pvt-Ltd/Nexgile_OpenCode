/** What the pages say about alerts, in the words of the reader (docs/agents/alerts.md). The messages of the Runtime say the same in English. */
import { SEVERITIES, type Severity } from '@nexgile/agent-spec/severity'
import { WORK_KINDS, type WorkKind } from '@nexgile/agent-spec/work-kinds'
import { serverNow } from '@nexgile/ui/server-clock'
import { dollarsIn } from '../agents/words.ts'
import type { Answer } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import { plainWord, type TextKey, type Texts } from '../i18n/index.ts'
import { keyOfRule, nameOfAny, nameOfRule } from '../rules/names.ts'
import { FOLLOWED } from '../rules/words.ts'
import { seconds } from '../schedules/clock.ts'
import { visible } from '../ui/outside.ts'
import { failedWords, type Failed } from '../tries/why.ts'
import { clearly, dayOf, nearDayIn } from '../ui/time.ts'
import { roleTitle } from './shared.ts'

export type AlertsOfArea = Answer<'alerts.list'>
export type Alert = AlertsOfArea['alerts'][number]
export type Kind = AlertsOfArea['kinds'][number]
export type ToldPage = Answer<'alerts.told'>
export type Told = ToldPage['entries'][number]
export type Message = Told['messages'][number]
export type By = Message['by']

/** What an alert asks, as the settings write it. What is there depends on `kind`. */
export interface When {
  kind: Kind
  package?: string
  agent?: string
  percent?: number
  withinMinutes?: number
  atLeast?: number
  seconds?: number
  usd?: string
  per?: 'day' | 'month'
  budget?: string
  under?: number
  connection?: string
  role?: string
  runs?: number
  days?: number
  /** Of what judges find, and of the rules for texts: from this severity on. */
  from?: Severity
  /** Of the rules for texts: this one alone, by its id or its name. */
  rule?: string
  /** Of the scores and of what judges find: of this kind of work alone (EVA-3). */
  work?: WorkKind
}
export type Way =
  | { by: 'email'; roles?: string[]; people?: string[]; owner?: boolean; group?: boolean; onlyIfFailed?: boolean }
  | { by: 'teams' | 'slack'; name: string; onlyIfFailed?: boolean }
  | { by: 'webhook'; address: string; onlyIfFailed?: boolean }
export interface Rule {
  when: When
  forMinutes: number
  tell: Way[]
  /** Null: it is told once. */
  againMinutes: number | null
  quiet?: { from?: string; to?: string; weekends?: boolean }
  on: boolean
}
/** The Runtime has read it, so it has everything that goes without saying. */
export const ruleOf = ({ rule }: { rule: Record<string, unknown> }): Rule => rule as unknown as Rule

/** Here the time says it all, so there is always one. */
export const TIMED: ReadonlySet<Kind> = new Set(['connection_away', 'model_away', 'approval_waits', 'schedule_late', 'action_unknown'])
/** Here there is none: it is told at once, or at the hour of the day. */
export const UNTIMED: ReadonlySet<Kind> = new Set(['ends_soon', 'finding', 'rule_found', 'model_changed', 'request_due', 'promise_due', 'danger_reported', 'came_back'])

const UNITS = [['day', 86_400], ['hour', 3600], ['minute', 60], ['second', 1]] as const
/** `10 minutes`, `1 day 2 hours`: the two largest parts, and of two days no minutes. */
export function lasting({ language }: Pick<Texts, 'language'>, seconds: number): string {
  let rest = Math.max(0, Math.round(seconds))
  const parts = UNITS.flatMap(([unit, size]) => {
    const count = Math.floor(rest / size)
    rest -= count * size
    return count === 0 ? [] : [{ unit, count }]
  })
  const [first = { unit: 'second', count: 0 } as const, second] = parts
  const isNear = second && UNITS.findIndex(([unit]) => unit === second.unit) === UNITS.findIndex(([unit]) => unit === first.unit) + 1
  const say = ({ unit, count }: { unit: string; count: number }): string => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'unit', unit, unitDisplay: 'long' }).format(count)
  return isNear ? `${say(first)} ${say(second)}` : say(first)
}
export const minutesIn = (texts: Pick<Texts, 'language'>, minutes: number): string => lasting(texts, minutes * 60)
/** Between two moments, short and as people say it: `40 min`, `13 hr`, `3 days`. The number and its unit stay in one line. The exact moments stand on the page of the alert. */
export function between({ language }: Pick<Texts, 'language'>, from: string, to: string): string {
  const minutes = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  const [unit, count] = minutes <= 90 ? (['minute', minutes] as const) : minutes <= 36 * 60 ? (['hour', minutes / 60] as const) : (['day', minutes / 1440] as const)
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(count).replaceAll(' ', '\u00a0')
}

/** `28 Dec, 08:41`, by the clock of the area. Of another year with the year. */
export function whenIn({ language }: Pick<Texts, 'language'>, at: string, now: number, timeZone: string): string {
  const yearOf = (moment: number): string => new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone }).format(moment)
  const isOther = yearOf(Date.parse(at)) !== yearOf(now)
  return clearly(new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'short', ...(isOther && { year: 'numeric' }), hour: '2-digit', minute: '2-digit', timeZone }), Date.parse(at))
}

/** `4.0`, `3.95`: a score with at least one place behind the point. */
const scoreIn = (language: Texts['language'], score: number): string => new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(score)
const quoted = ({ t }: Pick<Texts, 't'>, text: string): string => t('runs.quoted', { text: visible(text) })

type Names = Readonly<Record<string, string>>
/** `Agent Clerk of Refunds`, `Package Refunds`, or null for the whole area. */
function whose({ t }: Pick<Texts, 't'>, { package: name, agent }: { package?: string | undefined; agent?: string | undefined }, titles: Names): string | null {
  if (name === undefined) return null
  const title = visible(titles.package ?? name)
  return agent === undefined ? t('alerts.of.package', { package: title }) : t('alerts.of.agent', { agent: visible(titles.agent ?? agent), package: title })
}

/** `Conversations`, and of calls the tool when it is about one: `Calls of “Book a refund”`. Null: of all of its work. */
function workWords(texts: Texts, { work, tool }: { work?: string | undefined; tool?: string | undefined }, titles: Names = {}): string | null {
  const known = WORK_KINDS.find((one) => one === work)
  return known === undefined ? null : tool === undefined ? texts.t(`alerts.work.${known}`) : texts.t('alerts.work.tool', { tool: quoted(texts, titles.tool ?? tool.slice(tool.indexOf(':') + 1)) })
}

/** What it asks, in one sentence without its end: `More than 5 % of runs fail`. */
export function whenTitle(texts: Texts, when: When): string {
  const { t, language } = texts
  switch (when.kind) {
    case 'runs_failed': return t('alerts.when.runs_failed', { percent: when.percent! })
    case 'run_slow': return t('alerts.when.run_slow', { time: lasting(texts, when.seconds!) })
    case 'cost': return t(`alerts.when.cost.${when.per!}`, { amount: dollarsIn(language, when.usd!) })
    case 'budget': return when.budget === undefined ? t('alerts.when.budget', { percent: when.percent! }) : t('alerts.when.budget.one', { budget: quoted(texts, when.budget), percent: when.percent! })
    case 'score': return t('alerts.when.score', { score: scoreIn(language, when.under!) })
    case 'finding': return t(`alerts.when.finding.${when.from!}`)
    case 'rule_found': return when.rule === undefined ? t(`alerts.when.rule_found.${when.from!}`) : t('alerts.when.rule_found.one', { rule: quoted(texts, nameOfAny(texts, when.rule)) })
    case 'connection_away': return when.connection === undefined ? t('alerts.when.connection_away') : t('alerts.when.connection_away.one', { connection: visible(when.connection) })
    case 'model_away': return t('alerts.when.model_away')
    case 'model_changed': return t('alerts.when.model_changed')
    case 'approval_waits': return when.role === undefined ? t('alerts.when.approval_waits') : t('alerts.when.approval_waits.one', { role: roleTitle(texts, when.role) })
    case 'schedule_late': return t('alerts.when.schedule_late')
    case 'queue_long': return t('alerts.when.queue_long', { count: when.runs! })
    case 'ends_soon': return t('alerts.when.ends_soon')
    case 'request_due': return t('alerts.when.request_due')
    case 'promise_due': return t('alerts.when.promise_due')
    case 'danger_reported': return t('alerts.when.danger_reported')
    case 'came_back': return t('alerts.when.came_back')
    case 'action_unknown': return t('alerts.when.action_unknown')
    case 'tries_over': return t('alerts.when.tries_over')
    case 'calls_wrong': return t('alerts.when.calls_wrong')
    default: return plainWord(when.kind)
  }
}

/** Below it: of whom, within how long, for how long, and when nobody is told. */
export function whenMore(texts: Texts, { when, forMinutes, quiet }: Pick<Rule, 'when' | 'forMinutes' | 'quiet'>, titles: Names = {}): string {
  const { t } = texts
  const time = minutesIn(texts, forMinutes)
  const of = whose(texts, when, titles)
  return [
    ...(of === null ? [] : [of]),
    ...(when.work === undefined ? [] : [workWords(texts, when) ?? '']),
    ...(when.kind === 'runs_failed' ? [t('alerts.within', { time: minutesIn(texts, when.withinMinutes!) }), ...(when.atLeast! > 1 ? [t('alerts.atLeast', { count: when.atLeast! })] : [])] : []),
    ...(when.kind === 'finding' ? [t(when.from === 'critical' ? 'alerts.finding.atOnce' : 'alerts.finding.daily')] : []),
    ...(when.kind === 'rule_found' ? [...(when.rule !== undefined && when.from !== 'low' ? [t(`alerts.form.from.rule.${when.from!}`)] : []), t('alerts.within', { time: minutesIn(texts, when.withinMinutes!) }), ...(when.atLeast! > 1 ? [t('alerts.atLeast.rule', { count: when.atLeast! })] : [])] : []),
    ...(when.kind === 'ends_soon' || when.kind === 'request_due' || when.kind === 'promise_due' ? [t('alerts.before', { time: minutesIn(texts, when.days! * 1440) })] : []),
    ...(when.kind === 'approval_waits' ? [t('alerts.for.approval_waits', { time })] : when.kind === 'schedule_late' ? [t('alerts.for.schedule_late', { time })] : forMinutes > 0 ? [t('alerts.for', { time })] : []),
    ...(quiet?.from !== undefined ? [t('alerts.quiet.between', { from: quiet.from, to: quiet.to! })] : []),
    ...(quiet?.weekends ? [t('alerts.quiet.weekends')] : []),
  ].join(' · ')
}

/** The host says where a call goes, and the path may be long. */
export const hostOf = (address: string): string => visible(URL.parse(address)?.host || address)

const FEW_PEOPLE = 2
/** Whom one way tells: `Operator and Administrator by email`, `Teams “Finance agents”`, `Webhook to oncall.acme.test`. */
export function wayWords(texts: Texts, way: Way): string {
  const { t, language } = texts
  if (way.by === 'webhook') return t('alerts.tells.webhook', { host: hostOf(way.address) })
  // a way that is newer than this page may have no name
  if (way.by !== 'email') return t(`alerts.tells.${way.by}`, { name: quoted(texts, (way.name as string | undefined) ?? way.by) })
  const people = way.people ?? []
  const who = [
    ...(way.owner ? [t('alerts.tells.owner')] : []), ...(way.group ? [t('alerts.tells.group')] : []), ...(way.roles ?? []).map((role) => roleTitle(texts, role)), ...people.slice(0, FEW_PEOPLE).map(visible),
    ...(people.length > FEW_PEOPLE ? [t('alerts.tells.more', { count: people.length - FEW_PEOPLE })] : []),
  ]
  return t('alerts.tells.email', { who: new Intl.ListFormat(language).format(who) })
}
export const tellWords = (texts: Texts, tell: readonly Way[]): string[] => tell.map((way) => (way.onlyIfFailed ? texts.t('alerts.tells.ifFailed', { way: wayWords(texts, way) }) : wayWords(texts, way)))

export const againWords = (texts: Texts, minutes: number | null): string => (minutes === null ? texts.t('alerts.again.never') : texts.t('alerts.again.after', { time: minutesIn(texts, minutes) }))

// --- What was told ----------------------------------------------------------------------------------------------------------------------------

type ToldAbout = Pick<Told, 'about' | 'titles' | 'asked' | 'found'>

const ENDS = { secret: 'connection', named_secret: 'named', certificate: 'connection', access_key: 'key', release_key: 'name', model: 'model', agent: 'agent', bot_certificate: 'channel', model_certificate: 'connection', sender_certificate: 'certificate', setting: 'setting' } as const
const isEnding = (what: string | undefined): what is keyof typeof ENDS => what !== undefined && Object.hasOwn(ENDS, what)

const MODEL_SAYS = ['away', 'slow', 'limit', 'refused', 'gone'] as const

/** What judges found on a day is one message, and nothing that goes on: it is told once. */
export const isOfDay = ({ about }: Pick<Told, 'about'>): boolean => about.day !== undefined
/** One line of that message. */
interface FoundOnDay {
  package: string
  agent: string
  title: string
  severity: Severity
  findings: number
}

/** What was wrong, in one sentence without its end: `orders-old does not answer`, `6.1 % of the runs failed`. */
export function foundTitle(texts: Texts, told: ToldAbout, timeZone: string): string {
  const { t, language } = texts
  const { about, titles, found } = told
  if (about.several !== undefined) return t('alerts.found.several', { first: foundTitle(texts, { ...told, about: found.first as Record<string, string> }, timeZone), count: Number(found.count) - 1 })
  const when = told.asked.when as unknown as When
  const number = (name: string): number => Number(found[name])
  const text = (name: string): string => visible(about[name] ?? '')
  const [whom, work] = [whose(texts, about, titles), workWords(texts, about, titles)]
  const of = whom === null || work === null ? (whom ?? work) : t('alerts.of.work', { whose: whom, work })
  switch (when.kind) {
    case 'runs_failed': return of === null ? t('alerts.found.runs_failed', { percent: number('percent') }) : t('alerts.found.runs_failed.of', { percent: number('percent'), whose: of })
    case 'run_slow': return t('alerts.found.run_slow', { count: number('runs'), workflow: visible(titles.workflow ?? about.workflow ?? ''), time: lasting(texts, when.seconds!) })
    case 'cost': {
      const said = t(`alerts.found.cost.${when.per!}`, { amount: dollarsIn(language, String(found.usd)) })
      return of === null ? said : t('alerts.found.cost.of', { said, whose: of })
    }
    case 'budget': return t(number('percent') >= 100 && found.subjects === undefined ? 'alerts.found.budget.used_up' : 'alerts.when.budget.one', { budget: quoted(texts, about.budget ?? ''), percent: number('percent') })
    // the page Quality has that of a week, so this one says of which days it is
    case 'score': return t(found.days === undefined ? 'alerts.found.score' : 'alerts.found.score.days', { whose: of ?? '', score: scoreIn(language, number('score')), days: number('days') })
    case 'finding': {
      if (!isOfDay(told)) return t('alerts.found.finding.critical', { whose: of ?? '', judge: quoted(texts, String(found.title ?? about.judge)) })
      const some = SEVERITIES.flatMap((word) => (found[word] === undefined ? [] : [t('alerts.found.finding.some', { number: number(word).toLocaleString(language), severity: t(`severity.${word}`) })]))
      const said = t('alerts.found.finding.day', { count: number('findings'), by: new Intl.ListFormat(language).format(some) })
      return of === null ? said : t('alerts.found.finding.of', { whose: of, said })
    }
    case 'rule_found': {
      const [runs, texts_] = [number('runs'), number('notLetIn')]
      const where = [...(runs > 0 ? [t('alerts.found.rule.runs', { count: runs })] : []), ...(texts_ > 0 ? [t('alerts.found.rule.texts', { count: texts_ })] : [])]
      const said = t('alerts.found.rule', { rule: quoted(texts, nameOfRule(texts, { what: about.what ?? '', rule: about.rule ?? '' })), severity: t(`severity.${SEVERITIES.find((one) => one === found.severity) ?? 'high'}`), where: new Intl.ListFormat(language).format(where) })
      return of === null ? said : t('alerts.found.finding.of', { whose: of, said })
    }
    case 'model_away': return t(`alerts.found.model.${MODEL_SAYS.find((one) => one === found.reason) ?? 'away'}`, { model: text('model') })
    case 'model_changed': return t('alerts.found.model_changed', { model: text('model'), version: text('version') })
    case 'connection_away': return t(found.refused === true ? 'alerts.found.connection_refused' : 'alerts.when.connection_away.one', { connection: text('connection') })
    case 'approval_waits': return t('alerts.found.approval_waits', { count: number('waiting'), role: roleTitle(texts, about.role ?? '') })
    case 'schedule_late': return t('alerts.found.schedule_late', { schedule: typeof found.title === 'string' ? visible(found.title) : text('schedule') })
    case 'queue_long': return t('alerts.found.queue_long', { count: number('runs') })
    case 'ends_soon': {
      const what = isEnding(about.what) ? about.what : null
      const name = what === null ? Object.values(about).filter((one) => one !== about.what).map(visible).join(', ') : visible(about[ENDS[what]] ?? about.workflow ?? about.package ?? '')
      const day = found.until === null ? null : nearDayIn(language, dayOf(Date.parse(String(found.until)), timeZone), dayOf(serverNow(), timeZone))
      const thing = t(`alerts.thing.${what ?? 'other'}`, { name })
      return day === null ? t('alerts.found.ends_soon', { thing }) : t('alerts.found.ends_soon.on', { thing, day })
    }
    case 'promise_due': {
      const today = dayOf(serverNow(), timeZone)
      const isLate = about.due! < today
      return t(about.of === 'them' ? (isLate ? 'alerts.found.promise_due.wanted_late' : 'alerts.found.promise_due.wanted') : isLate ? 'alerts.found.promise_due.late' : 'alerts.found.promise_due.by', { count: number('promises'), day: nearDayIn(language, about.due!, today) })
    }
    case 'request_due': {
      const today = dayOf(serverNow(), timeZone)
      if (about.what === 'may_have_come') return t('alerts.found.request_due.may', { count: number('asks'), day: nearDayIn(language, String(found.came), today) })
      return t(String(found.due) < today ? 'alerts.found.request_due.late' : 'alerts.found.request_due.by', { number: text('request'), day: nearDayIn(language, String(found.due), today) })
    }
    case 'danger_reported': return inWords(t, MAY_SAY, String(found.says), { day: nearDayIn(language, String(found.came), dayOf(serverNow(), timeZone)) })
    case 'came_back': return t('alerts.found.came_back', { count: number('letters'), workflow: visible(titles.workflow ?? about.workflow ?? ''), day: nearDayIn(language, about.came!, dayOf(serverNow(), timeZone)) })
    case 'action_unknown': return t('alerts.found.action_unknown', { count: number('actions') })
    case 'tries_over': {
      const tries = triesIn(found)
      const title = quoted(texts, String(found.title))
      const run = found.isSchedule === true ? t('alerts.found.tries.of', { title, at: clockIn(texts, String(found.planned), timeZone) }) : t('alerts.found.tries.run', { title })
      if (about.try !== undefined) return t('alerts.found.tries.again', { run })
      return found.state === 'asks' ? t('alerts.found.tries.asks', { run }) : t('alerts.found.tries.over', { run, count: tries.length })
    }
    case 'calls_wrong': {
      const title = quoted(texts, String(found.title))
      return about.what === 'slow' ? t('alerts.found.calls_slow', { title, time: seconds(texts, number('tookMs')) }) : t(found.isMore === true ? 'alerts.found.calls_wrong_least' : 'alerts.found.calls_wrong', { title, count: number('times') })
    }
    default: return plainWord(when.kind)
  }
}

/** Each try with its time and why it failed (`packages/agent-runtime/src/alerts/causes.ts`). */
const triesIn = (found: Told['found']): Array<Failed & { at: string }> =>
  (Array.isArray(found.tries) ? (found.tries as Array<{ at: string; as: Failed['as']; step?: string; system?: string }>) : []).map(({ at, as, step = null, system = null }) => ({ at, as, step, system }))
/** `12 Jan, 02:00`: also on another day it is about that night. */
const clockIn = ({ language }: Pick<Texts, 'language'>, at: string, timeZone: string): string =>
  clearly(new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }), Date.parse(at))

/** What stands beside the sentence on the page of one alert. */
export function foundMore(texts: Texts, { about, asked, found, titles }: Pick<Told, 'about' | 'asked' | 'found' | 'titles'>, timeZone: string, now: number): Array<{ name: TextKey; text: string }> {
  const { t } = texts
  const when = asked.when as unknown as When
  const moment = (name: string): string => whenIn(texts, String(found[name]), now, timeZone)
  if (Array.isArray(found.among)) return [{ name: 'alerts.fact.among', text: found.among.map((one) => visible(String(one))).join(', ') }]
  switch (when.kind) {
    case 'runs_failed': return [{ name: 'alerts.fact.failed', text: t('alerts.fact.failed.of', { failed: Number(found.failed), count: Number(found.ended) }) }, ...(found.most === undefined ? [] : [{ name: 'alerts.fact.most' as const, text: visible(titles.workflow ?? String(found.most)) }])]
    case 'run_slow': return [{ name: 'alerts.fact.slowest', text: lasting(texts, Number(found.slowestSeconds)) }]
    case 'budget': {
      const end = (['slow', 'wait', 'refuse', 'warn'] as const).find((one) => one === found.atEnd)
      return [...(end === undefined ? [] : [{ name: 'budgets.column.end' as const, text: t(`budgets.end.${end}`) }]), ...(found.until === undefined ? [] : [{ name: 'alerts.fact.until' as const, text: moment('until') }])]
    }
    case 'score': return [{ name: about.work === undefined ? 'alerts.fact.judged' : 'alerts.fact.judged.work', text: String(found.judged) }]
    case 'finding': {
      if (!isOfDay({ about })) return [{ name: 'alerts.fact.findings', text: Number(found.findings).toLocaleString(texts.language) }, { name: 'alerts.fact.last', text: moment('last') }]
      const worst = (found.worst as FoundOnDay[]).map((one) => t('alerts.fact.worst.one', { count: one.findings, judge: quoted(texts, one.title), severity: t(`severity.${one.severity}`), whose: whose(texts, one, {}) ?? '' }))
      return [
        { name: 'alerts.fact.worst', text: [...worst, ...(Number(found.more) > 0 ? [t('alerts.fact.worst.more', { number: Number(found.more).toLocaleString(texts.language) })] : [])].join('; ') },
        { name: 'alerts.fact.between', text: t('alerts.fact.between.of', { from: moment('from'), until: moment('until') }) },
      ]
    }
    case 'rule_found': return [{ name: 'alerts.fact.followed', text: t(FOLLOWED[(Object.keys(FOLLOWED) as Array<keyof typeof FOLLOWED>).find((one) => one === found.follows) ?? 'note']) }, { name: 'alerts.fact.last', text: moment('last') }]
    case 'model_changed': return [{ name: 'alerts.fact.before', text: visible(String(found.before)) }]
    case 'approval_waits': return [{ name: 'alerts.fact.oldest', text: moment('oldest') }]
    case 'request_due': return found.asked === undefined ? [] : [{ name: 'alerts.fact.asked', text: inWords(t, ASKED_FOR, String(found.asked)) }]
    case 'schedule_late': return [{ name: 'alerts.fact.due', text: moment('due') }]
    case 'tries_over': return [
      { name: 'alerts.fact.tries', text: triesIn(found).map((one) => t('alerts.fact.tries.one', { at: whenIn(texts, one.at, now, timeZone), why: failedWords(texts, one) })).join('; ') },
      ...(found.next === undefined ? [] : [{ name: 'alerts.fact.next' as const, text: moment('next') }]),
    ]
    case 'calls_wrong': return [
      { name: 'alerts.fact.answer', text: found.status === undefined ? t('alerts.fact.answer.none') : `HTTP ${Number(found.status)}` },
      ...(found.tookMs === undefined ? [] : [{ name: 'alerts.fact.took' as const, text: seconds(texts, Number(found.tookMs)) }]),
    ]
    default: return []
  }
}

/** What the letter may say. */
const MAY_SAY = {
  hurt: 'alerts.found.danger.hurt', gas: 'alerts.found.danger.gas', fire: 'alerts.found.danger.fire', shock: 'alerts.found.danger.shock', could: 'alerts.found.danger.could', data: 'alerts.found.danger.data',
} as const satisfies Record<string, TextKey>
/** What a person asks about their data. */
const ASKED_FOR = {
  know: 'alerts.fact.asked.know', copy: 'alerts.fact.asked.copy', correct: 'alerts.fact.asked.correct', delete: 'alerts.fact.asked.delete', limit: 'alerts.fact.asked.limit', no_sale: 'alerts.fact.asked.no_sale',
  no_automation: 'alerts.fact.asked.no_automation', explain: 'alerts.fact.asked.explain',
} as const satisfies Record<string, TextKey>

/** The one name for what a cause is about, on a small mark. Null: it is about the area. */
export const shortAbout = (about: Told['about']): string | null => {
  const name = about.model ?? about.connection ?? about.budget ?? about.schedule ?? about.role ?? about.agent ?? about.workflow ?? about.package ?? about.key ?? about.name ?? about.request ?? about.due
  return name === undefined ? null : visible(name)
}

export interface Reached {
  text: string
  tone: 'good' | 'bad' | 'waits'
}
/** Whom it has reached and how, the newest message of each way: `Webhook 200, after 2 tries`, `Email to 2 people`. */
export function reachedOf(texts: Texts, messages: readonly Message[]): Reached[] {
  const { t } = texts
  const newest = new Map<string, Message>()
  for (const one of messages) if (one.state !== 'not_needed' || !newest.has(`${one.by} ${one.to}`)) newest.set(`${one.by} ${one.to}`, one)
  const all = [...newest.values()].filter(({ state }) => state !== 'not_needed')
  const mails = Map.groupBy(all.filter(({ by }) => by === 'email'), ({ state }) => state)
  const tone = (state: Message['state']): Reached['tone'] => (state === 'sent' ? 'good' : state === 'failed' ? 'bad' : 'waits')
  return [
    ...[...mails].map(([state, those]): Reached => {
      const to = those.length === 1 ? visible(those[0]!.to) : t('alerts.reached.people', { count: those.length })
      return { text: t(`alerts.reached.email.${state as 'sent' | 'failed' | 'waits'}`, { to }), tone: tone(state) }
    }),
    ...all.filter(({ by }) => by !== 'email').map((one): Reached => ({ text: messageWords(texts, one), tone: tone(one.state) })),
  ]
}

const TRIES_SAID = 2
/** `Webhook 200, after 2 tries`, `Teams “on-call”`, `Slack “#agents” did not take it`. */
export function messageWords(texts: Texts, { by, to, state, status, tries }: Message): string {
  const { t } = texts
  const name = by === 'webhook' ? t('alerts.reached.webhook', { host: hostOf(to) }) : by === 'email' ? visible(to) : t(`alerts.tells.${by}`, { name: quoted(texts, to) })
  const said = state === 'waits' ? t('alerts.reached.waits', { way: name }) : status === null ? name : t('alerts.reached.status', { way: name, status: String(status) })
  const after = tries >= TRIES_SAID ? t('alerts.reached.tries', { said, count: tries }) : said
  return state === 'failed' ? t('alerts.reached.failed', { said: after }) : after
}

export interface StateOfTold {
  text: string
  tone: 'good' | 'bad' | 'info' | 'none'
}
/** `Now`, `Taken by Adam`, `Over after 40 minutes`. */
export function stateOfTold(texts: Texts, { about, taken, overAt, overWhy, since }: Pick<Told, 'about' | 'taken' | 'overAt' | 'overWhy' | 'since'>): StateOfTold {
  const { t } = texts
  if (isOfDay({ about }) && (taken === null || overAt !== null)) return { text: t('alerts.state.day'), tone: 'info' }
  if (overAt === null) return taken === null ? { text: t('alerts.state.now'), tone: 'bad' } : { text: t('alerts.state.taken', { who: visible(taken.by.name ?? t('shell.somebody')) }), tone: 'info' }
  return overWhy === 'off' || overWhy === 'removed' ? { text: t(`alerts.state.${overWhy}`), tone: 'none' } : { text: t('alerts.state.over', { time: between(texts, since, overAt) }), tone: 'good' }
}

/** Where somebody looks after it: the parts of the page below the area. Null: there is no such page. */
export function placeOf({ about, asked, found }: Pick<Told, 'about' | 'asked' | 'found'>): { parts: string[]; /** What the list there shows. */ query?: string; text: TextKey } | null {
  const { kind } = asked.when as unknown as When
  const known = about.several === undefined
  switch (kind) {
    case 'runs_failed': return { parts: ['runs'], query: 'state=failed', text: 'alerts.to.runs.failed' }
    case 'run_slow':
    case 'queue_long': return { parts: ['runs'], text: 'alerts.to.runs' }
    case 'cost': return { parts: ['cost'], text: 'alerts.to.cost' }
    case 'budget': return { parts: ['limits'], ...(known && about.budget && { query: new URLSearchParams({ open: about.budget }).toString() }), text: 'alerts.to.budgets' }
    case 'finding':
    case 'score': {
      const work = new URLSearchParams({ ...(known && about.work !== undefined && { kind: about.work }), ...(known && about.tool !== undefined && { tool: about.tool }) }).toString()
      return { parts: ['quality', ...(known && about.package && about.agent ? [about.package, about.agent] : [])], ...(work !== '' && { query: work }), text: 'alerts.to.quality' }
    }
    // texts that were not let in made no run
    case 'rule_found': return known && about.what !== undefined && about.rule !== undefined && Number(found.runs) > 0 ? { parts: ['runs'], query: new URLSearchParams({ rule: keyOfRule({ what: about.what, rule: about.rule }) }).toString(), text: 'alerts.to.runs.found' } : { parts: ['problems', 'rules'], text: 'alerts.to.rules' }
    case 'connection_away': return { parts: ['connections', ...(known && about.connection ? ['all', about.connection] : [])], text: 'alerts.to.connection' }
    case 'approval_waits':
    case 'action_unknown': return { parts: ['inbox'], text: 'alerts.to.inbox' }
    case 'schedule_late': return { parts: ['starts', 'clock'], text: 'alerts.to.starts' }
    case 'calls_wrong': return { parts: ['starts', 'clock'], ...(known && about.schedule && { query: new URLSearchParams({ open: about.schedule }).toString() }), text: 'alerts.to.starts' }
    case 'tries_over': return known && about.run ? { parts: ['runs', about.run], text: 'alerts.to.run' } : { parts: ['runs'], query: 'state=failed', text: 'alerts.to.runs.failed' }
    case 'promise_due': return { parts: ['promises'], text: 'alerts.to.promises' }
    case 'request_due': return { parts: ['requests', ...(known && about.request !== undefined ? [about.request] : [])], text: 'alerts.to.requests' }
    case 'danger_reported': return { parts: ['danger', ...(known && about.report !== undefined ? [about.report] : [])], text: 'alerts.to.danger' }
    case 'came_back': return { parts: ['came-back'], text: 'alerts.to.cameBack' }
    case 'model_changed': return { parts: ['models'], text: 'alerts.to.models' }
    // it stands there with what the vendor has said, and with the way to the page "Models"
    case 'model_away':
    case 'ends_soon': return { parts: ['problems'], text: 'alerts.to.problems' }
    default: return null
  }
}
