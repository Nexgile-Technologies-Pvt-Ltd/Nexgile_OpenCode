/**
 * The scores of real work (QUA-2, #2042): once a day a lot takes a sample of the runs that ended the day before, judges look at each of them, and
 * somebody is warned when the work got worse. All of it is after the runs, with money of its own, so no case waits for it or pays for it.
 * docs/agents/quality.md is the page.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type Clock, type ContentChecks, type ModelClient, NotNow, type Stops } from '../contracts/index.ts'
import { dayAfter, dayOf, endOfDay } from '../ledger/window.ts'
import { addAreaEvent, readCaseKey } from '../record/index.ts'
import {
  type AgentOfPackage, endJudging, getArea, hasTrouble, holdJudgingMoney, type JudgeScore, judgingMoneySpent, letJudgingWait, listQualityDays, noteWarned, payForJudging, putScore, type RunToJudgeRow, settleTroubles, takeRunToJudge, takeSample, takeWrongRuns,
} from '../store/index.ts'
import { howOfJudge, judgeWork, PASSES } from './judge-work.ts'
import { DAYS_LOOKED_AT, meanOf, type QualityWarning, round1, scoreOn, warningsOf } from './numbers.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from './purse.ts'
import { closeWords } from './reasons.ts'
import { keyOfJudge, type Quality, type QualityOfArea, twiceIn } from './setting.ts'
import type { WordsOptions } from './words.ts'
import { workOfAgent, type WorkOptions } from './work-of-run.ts'

/** The runs of a day are chosen a little after its end, when the last one has written down that it is over. */
const AFTER_MIDNIGHT_MS = 10 * 60_000
/** For so long a run belongs to the program that judges it. After each judge the time begins anew. */
const LEASE_MS = 15 * 60_000
/** When the model that judges is away, or nobody has set one up. */
const PAUSES_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const
/** So often something may break with one run. Then it has no result. */
const MOST_TRIES = 5
/** One long case can need more than what is left of the money of a day. After so many there is too little for any. */
const MOST_TOO_DEAR = 3
/** In one round. The others come in the next one. */
const MOST_WRONG = 100

export interface QualityDeskOptions extends WorkOptions {
  clock: Clock
  /** Null: nobody has switched this on in this area, and nothing happens. */
  qualityOf(areaId: string): QualityOfArea | null
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  stops: Pick<Stops, 'covering'>
  content: Pick<ContentChecks, 'check' | 'reveal'>
  models: Pick<ModelClient, 'call' | 'highestCost'>
  modelOf(areaId: string, role: string): string | null
  /** The number of this program, so that another one does not take what it judges. */
  program: string
  leaseMs?: number
  /** Something broke while a run was judged. It is tried again a few times. */
  onError?(error: unknown, run: { areaId: string; runId: string; agent: string }): void
}

export interface Sampled extends AgentOfPackage {
  day: string
  runs: number
  chosen: number
}
export interface Warned extends AgentOfPackage {
  warning: QualityWarning
}

const nameOf = ({ package: name, agent }: AgentOfPackage): string => `${name}/${agent}`

export class QualityDesk {
  /** Agents for which no judge can work now: since when, why, and with which setting. Only a hint: each program finds it out by itself. */
  private readonly rests = new Map<string, { until: number; setting: string; tries: number }>()
  /** How many runs one after the other were too dear for what is left of the money of the day. */
  private readonly tooDear = new Map<string, number>()

  /** What people think of a run, and what is written about one: `markRun`, `marksWithWords` and `reasonsOf` take it. It is there also where nothing is judged. */
  readonly words: WordsOptions & Pick<QualityDeskOptions, 'releases'>

  constructor(private readonly options: QualityDeskOptions) {
    const { store, keys, clock, releases } = options
    this.words = { store, keys, clock, releases }
  }

  /** The agents of an area whose work is judged, each once. */
  settingsOf(areaId: string): Quality[] {
    const all = this.options.qualityOf(areaId)
    if (!all) return []
    const twice = new Set(twiceIn(all).map(({ key }) => key))
    return Object.entries(all).filter(([key]) => !twice.has(key)).map(([, one]) => one)
  }

  isOn(areaId: string): boolean {
    return this.options.qualityOf(areaId) !== null
  }

  // --- Which runs are judged ----------------------------------------------------------------------------------------------------------------

  /** Takes the sample of yesterday where it is not taken yet, and looks whether somebody has to be warned. It asks no model. */
  async round(areaId: string): Promise<{ sampled: Sampled[]; warned: Warned[] }> {
    if (!this.isOn(areaId)) return { sampled: [], warned: [] }
    const { store, clock } = this.options
    const settings = this.settingsOf(areaId)
    const now = clock.now()
    const timeZone = await this.timeZoneOf(areaId)
    const yesterday = dayAfter(dayOf(new Date(now.getTime() - AFTER_MIDNIGHT_MS), timeZone), -1)
    const sampled: Sampled[] = []
    for (const setting of settings) {
      const { package: name, agent } = setting
      const of = { package: name, agent }
      await store.inArea(areaId, async (tx) => {
        const taken = await takeSample(tx, of, yesterday, setting, now)
        if (taken) {
          sampled.push({ ...of, day: yesterday, ...taken })
          if (taken.chosen > 0) await addAreaEvent(tx, clock, { type: 'quality.sampled', v: 1, actor: { kind: 'system' }, details: { package: name, agent, day: yesterday, runs: taken.runs, chosen: taken.chosen } })
        }
        await takeWrongRuns(tx, of, { from: dayAfter(yesterday, -1), to: yesterday, most: MOST_WRONG, at: now })
      }, 'quality.sample')
      // the new day has new money
      if (sampled.some((one) => nameOf(one) === nameOf(of))) this.rests.delete(`${areaId} ${nameOf(of)}`)
    }
    return { sampled, warned: await this.warn(areaId, settings, yesterday, now) }
  }

  private readonly timeZones = new Map<string, string>()
  private async timeZoneOf(areaId: string): Promise<string> {
    const known = this.timeZones.get(areaId)
    if (known !== undefined) return known
    const { timeZone } = (await this.options.store.inArea(areaId, getArea, 'quality.area'))!
    this.timeZones.set(areaId, timeZone)
    return timeZone
  }

  // --- When somebody is warned --------------------------------------------------------------------------------------------------------------

  private async warn(areaId: string, settings: readonly Quality[], yesterday: string, now: Date): Promise<Warned[]> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const rows = settings.length === 0 ? [] : await listQualityDays(tx, { from: dayAfter(yesterday, -DAYS_LOOKED_AT), to: yesterday })
      const found = settings.flatMap(({ package: name, agent, warnUnder }) => {
        const of = { package: name, agent }
        return warningsOf(rows.filter((row) => nameOf(row) === nameOf(of)), { warnUnder }).map((warning) => ({ ...of, warning }))
      })
      const warned: Warned[] = []
      // a day keeps one warning, and the release that made the work worse says more than the low score that followed
      for (const why of ['fell', 'under'] as const) {
        const its = found.filter(({ warning }) => warning.why === why).map((one) => {
          const { package: name, agent, warning } = one
          return { ...one, trouble: { code: CODES[why], about: { package: name, agent, ...(why === 'fell' && { version: warning.version }) }, message: sentenceOf(one, warning) } }
        })
        // it is told once as long as it lasts
        const isNew = new Set<object>()
        for (const one of its) if (!(await hasTrouble(tx, one.trouble))) isNew.add(one)
        await settleTroubles(tx, CODES[why], its.map(({ trouble }) => trouble), now, { firstWordsStay: true })
        for (const one of its.filter((its) => isNew.has(its))) {
          const { package: name, agent, warning } = one
          const of = { package: name, agent }
          await noteWarned(tx, { ...of, day: warning.day, version: warning.version }, why)
          await addAreaEvent(tx, clock, { type: 'quality.warned', v: 1, actor: { kind: 'system' }, details: { ...of, why, day: warning.day, version: warning.version, average: round1(warning.average), judged: warning.judged, ...(warning.why === 'under' ? { limit: warning.limit } : { before: round1(warning.before) }) } })
          warned.push({ ...of, warning })
        }
      }
      return warned
    }, 'quality.warn')
  }

  // --- How a run is judged ------------------------------------------------------------------------------------------------------------------

  /** Judges one run that waits. `nothing`: none does that could be judged now. Rejects with the reason of `signal`, and then the run waits on. */
  async judgeNext(areaId: string, signal: AbortSignal): Promise<'judged' | 'waits' | 'nothing'> {
    const { store, clock, stops, program, leaseMs = LEASE_MS } = this.options
    for (const setting of this.settingsOf(areaId)) {
      signal.throwIfAborted()
      const { package: name, agent, money } = setting
      const of = { package: name, agent }
      const key = `${areaId} ${nameOf(of)}`
      const written = JSON.stringify(setting)
      const now = clock.now()
      const rest = this.rests.get(key)
      if (rest && rest.until > now.getTime() && rest.setting === written) continue
      // whoever stops an area or an agent wants to see nothing at work there
      if (await stops.covering({ areaId, agentId: agent })) continue
      const today = dayOf(now, await this.timeZoneOf(areaId))
      const run = await store.inArea(areaId, async (tx) => (Number(await judgingMoneySpent(tx, of, today)) >= Number(money) ? 'no_money' : await takeRunToJudge(tx, of, { program, today, at: now, until: new Date(now.getTime() + leaseMs) })), 'quality.take')
      if (run === 'no_money') {
        this.rest(key, written, await this.nextDay(areaId, now))
        continue
      }
      if (!run) continue
      const problem = await this.judge(areaId, run, setting, today, signal).catch(async (error: unknown) => {
        if (signal.aborted) {
          await this.wait(areaId, run, null, clock.now()).catch(() => {})
          throw error
        }
        this.options.onError?.(error, { areaId, runId: run.runId, agent })
        return NotNow.is(error) ? 'not_now' : 'broken'
      })
      if (problem === null) {
        this.rests.delete(key)
        this.tooDear.delete(key)
        return 'judged'
      }
      const at = clock.now()
      if (problem === 'not_now') {
        // something that comes back is away, such as the service for old files. That is no attempt
        await this.wait(areaId, run, 'broken', new Date(at.getTime() + PAUSES_MS[1]), false)
        return 'waits'
      }
      if (problem === 'broken') {
        if (run.tries + 1 >= MOST_TRIES) await this.end(areaId, run, null, [], 'broken')
        else await this.wait(areaId, run, 'broken', new Date(at.getTime() + PAUSES_MS[Math.min(run.tries, PAUSES_MS.length - 1)]!))
        return 'waits'
      }
      // it is no matter of this run, so the run itself waits for nothing: whoever comes next, or a new setting, takes it at once
      await this.wait(areaId, run, problem, at)
      if (problem === 'no_money') {
        const dear = (this.tooDear.get(key) ?? 0) + 1
        this.tooDear.set(key, dear % MOST_TOO_DEAR)
        if (dear >= MOST_TOO_DEAR) this.rest(key, written, await this.nextDay(areaId, at))
        return 'waits'
      }
      const tries = rest?.setting === written ? rest.tries + 1 : 0
      this.rest(key, written, new Date(at.getTime() + PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)]!), tries)
      return 'waits'
    }
    return 'nothing'
  }

  private async wait(areaId: string, run: RunToJudgeRow, problem: string | null, nextAt: Date, isAttempt = problem === 'broken'): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => letJudgingWait(tx, run, { program: this.options.program, problem, nextAt, isBroken: isAttempt }), 'quality.wait')
  }
  private async end(areaId: string, run: RunToJudgeRow, score: number | null, scores: JudgeScore[], problem: string | null): Promise<void> {
    const { store, clock, program } = this.options
    await store.inArea(areaId, (tx) => endJudging(tx, run, { program, score: score === null ? null : String(score), scores, problem, at: clock.now() }), 'quality.end')
  }
  private rest(key: string, setting: string, until: Date, tries = 0): void {
    this.rests.set(key, { until: until.getTime(), setting, tries })
  }
  private async nextDay(areaId: string, at: Date): Promise<Date> {
    const timeZone = await this.timeZoneOf(areaId)
    return endOfDay(dayOf(at, timeZone), timeZone)
  }

  /** Null: it is judged, or nobody can ever judge it. Else why it has to wait. */
  private async judge(areaId: string, run: RunToJudgeRow, setting: Quality, today: string, signal: AbortSignal): Promise<string | null> {
    const { store, clock, keys, content, releases, models, modelOf, program, leaseMs = LEASE_MS } = this.options
    const { runId, caseId, agent, workflow } = run
    const pkg = await releases.load(areaId, run.releaseDigest)
    const work = pkg && (await workOfAgent(pkg, run, areaId, this.options, signal))
    if (!work) {
      await this.end(areaId, run, null, [], 'gone')
      return null
    }
    const said = new Map(run.said.map((one) => [one.judge, one]))
    for (const judge of setting.judges) {
      const id = keyOfJudge(judge)
      if (said.has(id)) continue
      signal.throwIfAborted()
      const how = howOfJudge(pkg, judge)
      const purse = new Purse({
        models, atOnce: how?.kind === 'model' ? how.judges : 1,
        hold: (most) => store.inArea(areaId, (tx) => holdJudgingMoney(tx, run, { program, today, most, limit: setting.money, at: clock.now() }), 'quality.hold'),
      })
      const role = how?.kind === 'model' ? how.role : null
      const found = await judgeWork(pkg, judge, work, { areaId, caseId, runId, agent, workflow, models: purse, modelOf: (asked) => modelOf(areaId, asked), content }, signal).catch((error: unknown) => {
        if (error instanceof NoMoneyLeft) return 'no_money' as const
        if (error instanceof PriceUnknown) return 'no_price' as const
        return { error }
      })
      const { held, spent } = await purse.count()
      if (Number(held) > 0 || Number(spent) > 0) await store.inArea(areaId, (tx) => payForJudging(tx, run, { program, today, held, spent }), 'quality.pay')
      if (typeof found === 'string') return found
      if ('error' in found) throw found.error
      if (found.problem !== null && PASSES.has(found.problem)) return found.problem
      const { reason, ...score } = found
      const isMine = await store.inArea(areaId, async (tx) => {
        const at = clock.now()
        const closed = reason === null ? null : await closeWords(store.objects, { areaId, runId }, { agent, judge: id }, await readCaseKey(keys, tx, { areaId, caseId }), reason)
        return putScore(tx, run, { ...score, judge: id, model: role === null || score.result === null ? null : modelOf(areaId, role), reason: closed }, { program, at, until: new Date(at.getTime() + leaseMs) })
      }, 'quality.score')
      // it took so long that another program has it
      if (!isMine) return null
      said.set(id, { judge: id, ...score })
    }
    const scores = setting.judges.flatMap((judge): Array<JudgeScore & { value: number }> => {
      const one = said.get(keyOfJudge(judge))
      if (!one || one.result === null) return []
      const value = scoreOn(one.result, one)
      return [{ judge: one.judge, title: one.title, score: String(value), isLow: one.result < one.goodFrom, severity: one.severity, value }]
    })
    if (scores.length === 0) await this.end(areaId, run, null, [], [...said.values()].find(({ problem }) => problem !== null)?.problem ?? 'nothing_there')
    else await this.end(areaId, run, meanOf(scores.map(({ value }) => value)), scores.map(({ value: _, ...one }) => one), null)
    return null
  }
}

/** The names of the two problems in the list of an area. */
export const CODES = { under: 'quality.low', fell: 'quality.fell' } as const

function sentenceOf({ package: name, agent }: AgentOfPackage, warning: QualityWarning): string {
  const who = `The work of the agent "${agent}" (${name})`
  const { average, judged } = warning
  if (warning.why === 'under') return `${who} has ${average.toFixed(1)} of 5 on average in the last ${warning.days} days, and ${warning.limit.toFixed(1)} is the limit. ${judged} runs were judged.`
  return `${who} got worse with release ${warning.version}: ${average.toFixed(1)} of 5 on average, and ${warning.before.toFixed(1)} before it. ${judged} runs were judged since then.`
}
