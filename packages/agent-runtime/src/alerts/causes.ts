/**
 * What an alert asks about, looked at now (OBS-4). Each question has an answer from the tables that the pages of the Console show too, so an alert never
 * says something that nobody finds there. docs/agents/alerts.md has a table of them.
 */
import type { BudgetToSee } from '../budgets/index.ts'
import type { ConnectionTest, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf } from '../ledger/index.ts'
import { ASKED_WITHIN_MS } from '../models/states.ts'
import { finishedDays, isUnder } from '../quality/numbers.ts'
import {
  type AreaTx, countFailedRuns, countQueuedRuns, getUnknownActions, type KeptTest, listConnections, listConnectionTests, listEndingThings, listLateSchedules, listModelTroubles, listQualityDays, listSlowRuns, listWaitingApprovals, sumCostSince,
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
}

export interface Causes {
  there: Cause[]
  /** Of these nobody can say anything now, so what was said of them stays. `all`: of nothing. */
  unknown: 'all' | Array<Record<string, string>>
}

/** What has to be asked elsewhere than in the transaction. */
export interface AroundCauses {
  timeZone: string
  budgets: readonly BudgetToSee[]
  /** A person holds the whole area: what waits then, waits because of that. */
  isStopped: boolean
}

/** A value has to come so far below its limit until it counts as fine: else it would jump around it all day. */
const FINE_BELOW = 0.8
/** A run that was too slow counts for so long after its end. */
const SLOW_WITHIN_MS = 60 * MINUTE
/** A test of a connection says nothing about now when it is older. */
export const TEST_COUNTS_MS = 5 * MINUTE
/** Over so many days the judges' scores are looked at, as on the page Quality. */
const SCORE_DAYS = 20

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

export async function causesOf(tx: AreaTx, when: AlertWhen, now: Date, { timeZone, budgets, isStopped }: AroundCauses): Promise<Causes> {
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
      const rows = await listQualityDays(tx, { from: dayAfter(yesterday, -SCORE_DAYS), to: yesterday, ...(of && { of }) })
      const agents = Map.groupBy(rows.filter((row) => when.package === undefined || row.package === when.package), (row) => JSON.stringify([row.package, row.agent]))
      return known([...agents].flatMap(([key, days]) => {
        const low = isUnder(finishedDays(days), when.under)
        const [name, agent] = JSON.parse(key) as [string, string]
        return low === null ? [] : [{ about: { package: name, agent }, found: { score: round1(low.average), judged: low.judged }, since: null }]
      }))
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
        until !== null && until.getTime() - now.getTime() >= when.days * DAY ? [] : [{ about: { what: WHAT_ENDS[code] ?? code, ...about }, found: { until: until?.toISOString() ?? null }, since: null }])))
    case 'action_unknown': {
      const unknown = await getUnknownActions(tx)
      return known(unknown ? [{ about: {}, found: { actions: unknown.open, oldest: unknown.since.toISOString() }, since: unknown.since }] : [])
    }
  }
}

const WHAT_ENDS: Record<string, string> = { 'connection.secret_ends': 'secret', 'connection.certificate_ends': 'certificate', 'key.ends_soon': 'access_key', 'release.key_ends_soon': 'release_key', 'model.ends_soon': 'model', 'identity.ends_soon': 'agent' }
