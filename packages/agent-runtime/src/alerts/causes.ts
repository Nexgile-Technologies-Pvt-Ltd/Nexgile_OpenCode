/**
 * What an alert asks about, looked at now (OBS-4). Each question has an answer from the tables that the pages of the Console show too, so an alert never
 * says something that nobody finds there. docs/agents/alerts.md has a table of them.
 */
import { fromSeverity } from '@nexgile/agent-spec/content-rules'
import { rankOf } from '@nexgile/agent-spec/judges'
import { SEVERITIES } from '@nexgile/agent-spec/schema'
import type { BudgetToSee } from '../budgets/index.ts'
import type { ConnectionTest, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf, hourOfDay } from '../ledger/index.ts'
import { ASKED_WITHIN_MS } from '../models/states.ts'
import { changesOfVersions } from '../models/versions.ts'
import { nameOfFind } from '../people/rules.ts'
import { type DayOfAgent, finishedDays, isUnder } from '../quality/numbers.ts'
import { CALL_PACKAGE, USUAL_FAILED } from '../schedules/index.ts'
import { RENEW_TROUBLE } from '../secrets/index.ts'
import {
  type AreaTx, countFailedRuns, countOpenAsks, countQueuedRuns, type FoundByJudge, getUnknownActions, type KeptTest, type KindDayRow, lastDayTold, listCallsWrong, listConnections, listConnectionTests, listDangerReports, listEndingThings, listFoundByJudges, listFoundByRules, listKindDays, listLateSchedules, listLettersBackOfDays, listModelTroubles, listModelVersions, listPromisesDue, listQualityDays, listRequestsDue, listSlowRuns, listTriesToTell, listWaitingApprovals, sumCostSince,
  type TriesToTell,
} from '../store/index.ts'
import type { AlertWhen } from './rule.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** One cause that is there now. */
export interface Cause {
  /** What it is about, by its names: one alert at a time for each. */
  about: Record<string, string>
  /** The numbers, as a message and a page say them. */
  found: JsonObject
  /** Since when, where the tables say it. Null: since the alert has seen it. */
  since: Date | null
  /** Until when somebody knows that it lasts. Left out: until now. */
  seenUntil?: Date
  /** It is below the limit again, and not by much: what is open stays open, and nothing new begins. */
  isNear?: true
  /** It is told by itself, however many others there are. */
  isApart?: true
}

export interface Causes {
  there: Cause[]
  /** Of these nobody can say anything now, so what was said of them stays. `all`: of nothing. */
  unknown: 'all' | Array<Record<string, string>>
}

/** What has to be asked elsewhere than in the transaction. */
export interface AroundCauses {
  /** The name of the alert, in the settings. */
  alert: string
  timeZone: string
  budgets: readonly BudgetToSee[]
  /** A person holds the whole area: what waits then, waits because of that. */
  isStopped: boolean
}

/** A value has to come so far below its limit until it counts as fine: else it would jump around it all day. */
const FINE_BELOW = 0.8
/** A run that was too slow counts for so long after its end. */
const SLOW_WITHIN_MS = 60 * MINUTE
/** Tries that are over stay on the page of the alerts for a day: whoever comes in the morning sees the night. */
const TRIES_WITHIN_MS = DAY
/** So does a model that another one has replaced behind its name. */
const CHANGED_WITHIN_MS = DAY
/** Calls that go wrong are counted so far back: longer than an alert can wait before it tells somebody. */
const CALLS_WITHIN_MS = 31 * DAY
/** A test of a connection says nothing about now when it is older. */
export const TEST_COUNTS_MS = 5 * MINUTE
/** Over so many days the judges' scores are looked at, as on the page Quality. */
const SCORE_DAYS = 20
/** For so long after the last one a critical finding is there. The judges look at the runs of a day in the night after it, so two nights belong together. */
export const FOUND_WITHIN_MS = 36 * 60 * MINUTE
/** At this hour of the area, what is not critical is told in one message. */
export const TOLD_AT_HOUR = 8
/** After quiet days, or when the Runtime was off, one message says what was found in up to so many days. */
const MOST_DAYS_TOLD = 7
/** More letters than this at one time are one alert anyway. */
const MOST_DANGERS = 50
/** That message names so many of them, and counts the others. */
const MOST_NAMED = 5
/** So long a promise whose day is over is told again. After that it stands on its page alone. */
const PROMISES_LATE_DAYS = 14
/** And so long what came back. */
const CAME_BACK_WITHIN_MS = 14 * 24 * 60 * 60_000

const nothing: Causes = { there: [], unknown: [] }
const known = (there: Cause[]): Causes => ({ there, unknown: [] })
const named = ({ package: name, agent }: { package?: string | undefined; agent?: string | undefined }): Record<string, string> => ({ ...(name !== undefined && { package: name }), ...(agent !== undefined && { agent }) })
const round1 = (value: number): number => Math.round(value * 10) / 10

/** Whether calls over the connection cannot work, as its test says. */
export function isAwayIn({ steps, code, old }: Pick<ConnectionTest, 'steps' | 'code' | 'old'>): boolean {
  // nothing could be asked: its settings or its secret are not right
  if (steps.length === 0) return code !== undefined
  // calls go on with the secret of before
  return old?.works !== true && steps.some(({ question, state }) => state === 'no' && (question === 'reached' || question === 'certificate' || question === 'sign_in'))
}

/** It answers, and does not take the sign-in of the Runtime. */
const isRefusedNow = ({ test, refusedSince }: Pick<KeptTest, 'test' | 'refusedSince'>): boolean => refusedSince !== null || test.steps.some(({ question, state }) => question === 'sign_in' && state === 'no')

/** What the last test says about now. Null: nothing. */
export const answersNow = ({ test, at, refusedSince }: Pick<KeptTest, 'test' | 'at' | 'refusedSince'>, now: Date): boolean | null =>
  refusedSince !== null ? false : now.getTime() - at.getTime() > TEST_COUNTS_MS ? null : !isAwayIn(test)

export async function causesOf(tx: AreaTx, when: AlertWhen, now: Date, { alert, timeZone, budgets, isStopped }: AroundCauses): Promise<Causes> {
  const ago = (ms: number): Date => new Date(now.getTime() - ms)
  switch (when.kind) {
    case 'runs_failed': {
      const { ended, failed, most } = await countFailedRuns(tx, when, { from: ago(when.withinMinutes * MINUTE), to: now })
      if (failed < when.atLeast) return nothing
      const percent = (100 * failed) / ended
      if (percent <= when.percent * FINE_BELOW) return nothing
      const found = { percent: round1(percent), failed, ended, ...(most && { most: `${most.package}.${most.workflow}` }) }
      return known([{ about: named(when), found, since: null, ...(percent <= when.percent && { isNear: true as const }) }])
    }
    case 'rule_found': {
      const found = await listFoundByRules(tx, { from: ago(when.withinMinutes * MINUTE), to: now, severities: fromSeverity(when.from), package: when.package, agent: when.agent })
      return known(found.filter((one) => (when.rule === undefined || nameOfFind(one) === when.rule || one.rule === when.rule) && one.runs + one.notLetIn >= when.atLeast).map((one): Cause => ({
        about: { ...named(when), what: one.what, rule: one.rule }, since: one.firstAt,
        found: { name: nameOfFind(one), severity: one.severity, follows: one.follows, runs: one.runs, notLetIn: one.notLetIn, last: one.lastAt.toISOString(), ...(one.lastRun !== null && { run: one.lastRun }) },
      })))
    }
    case 'run_slow': {
      const slow = await listSlowRuns(tx, when, { from: ago(SLOW_WITHIN_MS), now, limitMs: when.seconds * 1000 })
      return known(slow.map(({ package: name, workflow, runs, slowestMs }) => ({ about: { package: name, workflow, ...(when.agent !== undefined && { agent: when.agent }) }, found: { runs, slowestSeconds: Math.round(slowestMs / 1000) }, since: null })))
    }
    case 'cost': {
      const today = dayOf(now, timeZone)
      const usd = await sumCostSince(tx, when, when.per === 'day' ? today : `${today.slice(0, 7)}-01`)
      return known(Number(usd) > Number(when.usd) ? [{ about: named(when), found: { usd: Number(usd).toFixed(2) }, since: null }] : [])
    }
    case 'budget':
      return known(
        budgets.filter(({ id }) => when.budget === undefined || id === when.budget).flatMap(({ id, budget, all, each, window, rolls, asksCalls }) => {
          // of a budget for each person, whoever has used the most. Nobody reads here who that is
          const those = (all ? [all] : (each?.those ?? [])).map(({ used, limit, roomAt }) => ({ percent: Number(limit) > 0 ? (100 * Number(used)) / Number(limit) : 0, roomAt }))
          const most = those.reduce((most, one) => (one.percent > most.percent ? one : most), { percent: 0, roomAt: null as Date | null })
          const over = those.filter(({ percent }) => percent >= when.percent - 1e-9).length
          // what rolls has no end: there is room when enough of it has left
          const until = rolls ? most.roomAt : window.end
          return over === 0 ? [] : [{ about: { budget: id }, found: { percent: Math.floor(most.percent + 1e-9), ...(until && { until: until.toISOString() }), atEnd: budget.atEnd, ...(asksCalls && { asksCalls }), ...(each && { subjects: over }) }, since: null }]
        }),
      )
    case 'score': {
      const yesterday = dayAfter(dayOf(now, timeZone), -1)
      const of = when.package !== undefined && when.agent !== undefined ? { package: when.package, agent: when.agent } : undefined
      const span = { from: dayAfter(yesterday, -SCORE_DAYS), to: yesterday, ...(of && { of }) }
      const { work } = when
      const rows: Array<DayOfAgent & Pick<KindDayRow, 'package' | 'agent'> & { tool?: string }> = work === undefined ? await listQualityDays(tx, span) : await listKindDays(tx, { ...span, kind: work })
      // a tool that is used rarely would be lost among the calls of the others
      const agents = Map.groupBy(rows.filter((row) => when.package === undefined || row.package === when.package), (row) => JSON.stringify([row.package, row.agent, work === 'call' ? row.tool : '']))
      return known([...agents].flatMap(([key, days]) => {
        const low = isUnder(finishedDays(days), when.under)
        const [name, agent, tool] = JSON.parse(key) as [string, string, string]
        return low === null ? [] : [{ about: { package: name, agent, ...(work !== undefined && { work }), ...(tool !== '' && { tool }) }, found: { score: round1(low.average), judged: low.judged, days: low.days }, since: null }]
      }))
    }
    case 'finding': {
      const critical = Map.groupBy((await listFoundByJudges(tx, { package: when.package, agent: when.agent, kind: when.work, from: ago(FOUND_WITHIN_MS), to: now })).filter(({ severity }) => severity === 'critical'), (one) => JSON.stringify([one.package, one.agent, one.judge]))
      const each = [...critical.values()].map(([one]): Cause => {
        const { package: name, agent, judge, title, findings, first, last } = one!
        return { about: { package: name, agent, judge, ...(when.work !== undefined && { work: when.work }) }, found: { title, findings, last: last.toISOString() }, since: first }
      })
      const day = when.from === 'critical' ? null : await ofTheDay(tx, when, now, { alert, timeZone })
      return known([...each, ...(day ? [day] : [])])
    }
    case 'connection_away': {
      const tests = new Map((await listConnectionTests(tx)).map((one) => [one.connection, one]))
      const looked = (await listConnections(tx)).filter(({ name }) => when.connection === undefined || name === when.connection).map(({ name }) => {
        const kept = tests.get(name)
        return { name, kept, answers: kept ? answersNow(kept, now) : null }
      })
      return {
        there: looked.flatMap(({ name, kept, answers }) => (answers === false ? [{ about: { connection: name }, found: { refused: isRefusedNow(kept!), ...(kept!.test.code !== undefined && { code: kept!.test.code }) }, since: null }] : [])),
        unknown: looked.flatMap(({ name, answers }) => (answers === null ? [{ connection: name }] : [])),
      }
    }
    case 'model_away':
      return known((await listModelTroubles(tx, ago(ASKED_WITHIN_MS))).map(({ connection, model, reason, since, triedAt }) => ({ about: { connection, model }, found: { reason }, since, seenUntil: triedAt })))
    case 'model_changed': {
      const of = Map.groupBy(await listModelVersions(tx), ({ connection, model }) => JSON.stringify([connection, model]))
      // the version belongs to what it is about: two changes on one day are two alerts
      return known([...of].flatMap(([key, rows]) => {
        const [connection, model] = JSON.parse(key) as [string, string]
        return changesOfVersions(rows).filter(({ at }) => at >= ago(CHANGED_WITHIN_MS)).map(({ at, version, before }): Cause => ({ about: { connection, model, version }, found: { before }, since: at }))
      }))
    }
    case 'approval_waits':
      return known((await listWaitingApprovals(tx)).filter(({ role }) => when.role === undefined || role === when.role).map(({ role, waiting, since }) => ({ about: { role }, found: { waiting, oldest: since.toISOString() }, since })))
    case 'schedule_late':
      return known((await listLateSchedules(tx, now)).map(({ id, title, since }) => ({ about: { schedule: id }, found: { due: since.toISOString(), ...(title !== null && { title }) }, since })))
    case 'queue_long': {
      if (isStopped) return { there: [], unknown: 'all' }
      const runs = await countQueuedRuns(tx)
      return known(runs > when.runs * FINE_BELOW ? [{ about: {}, found: { runs }, since: null, ...(runs <= when.runs && { isNear: true as const }) }] : [])
    }
    case 'ends_soon':
      return known((await listEndingThings(tx, new Date(now.getTime() + when.days * DAY))).flatMap(({ code, about, until }) => (
        // of what has a day that somebody wrote down people hear 30, 7 and 1 days before, whatever the alert says of the others (TOL-1)
        code !== RENEW_TROUBLE && about.days === undefined && until !== null && until.getTime() - now.getTime() >= when.days * DAY ? [] : [{ about: { what: WHAT_ENDS[code] ?? code, ...about }, found: { until: until?.toISOString() ?? null }, since: null }])))
    case 'request_due': {
      // the month runs from the day on which it came, so what nobody has looked at yet is told at once, whatever `days` says
      const { open, oldest, oldestOn, since } = await countOpenAsks(tx, { died: false })
      const until = dayAfter(dayOf(now, timeZone), when.days)
      return known([
        ...(open === 0 ? [] : [{ about: { what: 'may_have_come' }, found: { asks: open, came: oldestOn ?? dayOf(oldest!, timeZone) }, since }]),
        ...(await listRequestsDue(tx, until)).map(({ number, what, dueOn }): Cause => ({ about: { what: 'noted', request: String(number) }, found: { asked: what, due: dueOn }, since: null })),
      ])
    }
    case 'promise_due': {
      const today = dayOf(now, timeZone)
      const days = await listPromisesDue(tx, { from: dayAfter(today, -PROMISES_LATE_DAYS), until: dayAfter(today, when.days), today })
      // all of one day in one message: whoever gets it opens the page, and there is each of them
      return known(days.map(({ dueOn, fromThem, count }): Cause => ({ about: { due: dueOn, ...(fromThem && { of: 'them' }) }, found: { promises: count }, since: null })))
    }
    case 'danger_reported':
      // each letter by itself, and never a word of it
      return known((await listDangerReports(tx, { state: 'open', limit: MOST_DANGERS })).map(({ id, kinds, cameAt, foundAt }) => ({ about: { report: id }, found: { says: kinds[0]!, came: dayOf(cameAt, timeZone) }, since: foundAt })))
    case 'came_back':
      // what comes back on the next day is another message, and until somebody has seen to the ones of a day they are told again
      return known((await listLettersBackOfDays(tx, { since: ago(CAME_BACK_WITHIN_MS), timeZone })).map(({ package: name, workflow, day, count, first }) => ({ about: { package: name, workflow, came: day }, found: { letters: count }, since: first })))
    case 'action_unknown': {
      const unknown = await getUnknownActions(tx)
      return known(unknown ? [{ about: {}, found: { actions: unknown.open, oldest: unknown.since.toISOString() }, since: unknown.since }] : [])
    }
    case 'tries_over':
      return known((await listTriesToTell(tx, ago(TRIES_WITHIN_MS))).map((one) => ({ about: { run: one.run, ...(one.of !== null && { try: String(one.of) }) }, found: foundOfTries(one), since: one.at })))
    case 'calls_wrong':
      return known((await listCallsWrong(tx, { usual: USUAL_FAILED, package: CALL_PACKAGE, from: ago(CALLS_WITHIN_MS) })).map(({ triggerId, what, title, times, isMore, problem, status, tookMs, since }) => ({
        about: { schedule: triggerId, what },
        found: { title, ...(what === 'failed' && { times, ...(isMore && { isMore: true }) }), ...(what === 'failed' && problem !== null && { problem }), ...(status !== null && { status }), ...(tookMs !== null && { tookMs }) },
        since,
      })))
  }
}

/** The tries with their reasons, as the message and the page say them. The step is its name in the workflow, and never a text of a case. */
const foundOfTries = ({ title, plannedAt, why, state, isSchedule, tries, nextAt }: TriesToTell): JsonObject => ({
  title, planned: plannedAt.toISOString(), isSchedule, state, ...(why !== null && { why }), ...(nextAt && { next: nextAt.toISOString() }),
  tries: tries.map(({ number, at, failedAs, step, system }) => ({ number, at: at.toISOString(), as: failedAs ?? 'other', ...(step !== null && { step }), ...(system !== null && { system }) })),
})

const WHAT_ENDS: Record<string, string> = { [RENEW_TROUBLE]: 'named_secret', 'connection.secret_ends': 'secret', 'connection.certificate_ends': 'certificate', 'key.ends_soon': 'access_key', 'release.key_ends_soon': 'release_key', 'model.ends_soon': 'model', 'identity.ends_soon': 'agent', 'channel.certificate_ends': 'bot_certificate', 'model.certificate_ends': 'model_certificate', 'event_address.certificate_ends': 'sender_certificate', 'settings.ends_soon': 'setting' }

/** What judges found since the last message of a day, without what is critical: that was told at once. Null: nothing, or it is too early. The cause is there until the end of the day, so that a program that starts late tells it too. */
async function ofTheDay(tx: AreaTx, when: Extract<AlertWhen, { kind: 'finding' }>, now: Date, { alert, timeZone }: Pick<AroundCauses, 'alert' | 'timeZone'>): Promise<Cause | null> {
  const today = dayOf(now, timeZone)
  const until = hourOfDay(today, TOLD_AT_HOUR, timeZone)
  if (now < until) return null
  const told = await lastDayTold(tx, alert, today)
  const earliest = dayAfter(today, -MOST_DAYS_TOLD)
  const from = hourOfDay(told === null ? dayAfter(today, -1) : told < earliest ? earliest : told, TOLD_AT_HOUR, timeZone)
  const found = (await listFoundByJudges(tx, { package: when.package, agent: when.agent, kind: when.work, from, to: until })).filter(({ severity }) => severity !== 'critical' && rankOf(severity) <= rankOf(when.from))
  if (found.length === 0) return null
  const count = (rows: readonly FoundByJudge[]): number => rows.reduce((sum, { findings }) => sum + findings, 0)
  const counts = Object.fromEntries(SEVERITIES.flatMap((word) => {
    const its = found.filter(({ severity }) => severity === word)
    return its.length === 0 ? [] : [[word, count(its)]]
  }))
  const worst = found.slice(0, MOST_NAMED).map(({ package: name, agent, judge, title, severity, findings }) => ({ package: name, agent, judge, title, severity, findings }))
  return { about: { ...named(when), ...(when.work !== undefined && { work: when.work }), day: today }, found: { findings: count(found), ...counts, from: from.toISOString(), until: until.toISOString(), worst, more: found.length - worst.length }, since: until, isApart: true }
}

/** One message of a day about what judges found: nobody hears of it again, and nobody hears that it is over. */
export const isOfDay = ({ about }: { about: Readonly<Record<string, string>> }): boolean => about.day !== undefined
