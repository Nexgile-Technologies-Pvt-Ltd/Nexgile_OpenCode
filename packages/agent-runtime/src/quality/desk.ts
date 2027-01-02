/**
 * The scores of real work (QUA-2, #2042): once a day a lot takes a sample of the runs that ended the day before, judges look at each of them, and
 * somebody is warned when the work got worse. Answers, whole conversations and single calls of tools have a lot of their own where the settings say so (EVA-3). All of it is after the runs, with money of its own, so no case waits for it or pays for it.
 * docs/agents/quality.md is the page.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import { type CodeDesk, judgesInBox } from '../code/index.ts'
import { withTextsOf } from '../classes/index.ts'
import { type Clock, type ContentChecks, type ModelClient, NotNow, type Stops } from '../contracts/index.ts'
import { dayAfter, dayOf, endOfDay } from '../ledger/window.ts'
import { addAreaEvent, readCaseKey } from '../record/index.ts'
import {
  type AgentOfPackage, type AreaTx, endJudging, getArea, hasTrouble, holdJudgingMoney, type JudgeScore, judgingMoneySpent, letJudgingWait, listKindDays, listQualityDays, noteWarned, payForJudging, putScore, settleTroubles, takeCalls, type TakenSample, takeSample, takeTalks, takeWorkToJudge,
  takeWrongRuns, type WorkToJudge,
} from '../store/index.ts'
import { howOfJudge, judgeWork, PASSES } from './judge-work.ts'
import type { ModelChange } from './model-changes.ts'
import { DAYS_LOOKED_AT, isTogether, meanOf, type QualityWarning, round1, scoreOn, warningsOfLot } from './numbers.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from './purse.ts'
import { closeWords, writerOf } from './reasons.ts'
import { keyOfJudge, type LotOfSetting, lotsOf, type JudgeOfSetting, type Quality, type QualityOfArea, twiceIn } from './setting.ts'
import type { WordsOptions } from './words.ts'
import { workOfAgent, type WorkOptions } from './work-of-run.ts'
import { workOfTalk } from './work-of-talk.ts'

/** The runs of a day are chosen a little after its end, when the last one has written down that it is over. */
const AFTER_MIDNIGHT_MS = 10 * 60_000
/** For so long a run belongs to the program that judges it. After each judge the time begins anew. */
const LEASE_MS = 15 * 60_000
/** When the model that judges is away, or nobody has set one up, and when a program finds no box. */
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
  /** The boxes, for the judges that are programs. */
  code: CodeDesk
  models: Pick<ModelClient, 'call' | 'highestCost'>
  modelOf(areaId: string, role: string): string | null
  /** On which days another model began to answer for an agent, or for its judges. Without it nobody knows it. */
  modelChanges?(areaId: string): Promise<(of: AgentOfPackage, judges: readonly JudgeOfSetting[]) => ModelChange[]>
  /** The number of this program, so that another one does not take what it judges. */
  program: string
  leaseMs?: number
  /** Something broke while a run was judged. It is tried again a few times. */
  onError?(error: unknown, run: { areaId: string; runId: string; agent: string }): void
}

export interface Sampled extends AgentOfPackage {
  day: string
  kind: WorkKind
  /** So many there were, of this kind. */
  runs: number
  chosen: number
}
export interface Warned extends AgentOfPackage {
  kind: WorkKind
  /** Of a call, the tool that is meant. */
  tool?: string
  warning: QualityWarning
}

const nameOf = ({ package: name, agent }: AgentOfPackage): string => `${name}/${agent}`
const restOf = (areaId: string, of: AgentOfPackage): string => `${areaId} ${nameOf(of)}`

export class QualityDesk {
  /** Agents, or one kind of their work, for which no judge can work now: since when, why, and with which setting. Only a hint: each program finds it out by itself. */
  private readonly rests = new Map<string, { until: number; setting: string; tries: number }>()
  /** How many pieces of a kind one after the other were too dear for what is left of the money of the day. */
  private readonly tooDear = new Map<string, number>()
  /** The kind of work that was judged last, for each agent. The others come before it, so that a day with little money sees something of each. */
  private readonly lastKind = new Map<string, WorkKind>()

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

  // --- Which work is judged ----------------------------------------------------------------------------------------------------------------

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
      const its: Sampled[] = []
      // Each lot for itself: it names conversations, or runs, and whoever deletes the data of a case holds the conversation before the runs
      for (const lot of lotsOf(setting)) {
        const { kind } = lot
        const taken = await store.inArea(areaId, async (tx) => {
          const taken = await this.take(tx, of, yesterday, lot, now)
          if (lot.covers.some((one) => one === 'run' || one === 'answer')) await takeWrongRuns(tx, of, { from: dayAfter(yesterday, -1), to: yesterday, most: MOST_WRONG, at: now, lot })
          // the area is the last row that anybody asks for
          if (taken && taken.chosen > 0) await addAreaEvent(tx, clock, { type: 'quality.sampled', v: 1, actor: { kind: 'system' }, details: { package: name, agent, day: yesterday, runs: taken.runs, chosen: taken.chosen, ...(kind !== 'run' && { kind }) } })
          return taken
        }, 'quality.sample')
        if (taken) its.push({ ...of, day: yesterday, kind, runs: taken.runs, chosen: taken.chosen })
      }
      sampled.push(...its)
      // the new day has new money
      if (its.length > 0) for (const key of [...this.rests.keys()]) if (key === restOf(areaId, of) || key.startsWith(`${restOf(areaId, of)} `)) this.rests.delete(key)
    }
    return { sampled, warned: await this.warn(areaId, settings, yesterday, now) }
  }

  private take(tx: AreaTx, of: AgentOfPackage, day: string, lot: LotOfSetting, now: Date): Promise<TakenSample | null> {
    if (lot.kind === 'talk') return takeTalks(tx, of, day, lot, now)
    if (lot.kind === 'call') return takeCalls(tx, of, day, lot, now)
    return takeSample(tx, of, day, lot, now, lot)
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
    const lots = settings.flatMap((setting) => lotsOf(setting).map((lot) => ({ of: { package: setting.package, agent: setting.agent }, lot })))
    const changesOf = lots.length === 0 ? undefined : await this.options.modelChanges?.(areaId)
    return store.inArea(areaId, async (tx) => {
      const span = { from: dayAfter(yesterday, -DAYS_LOOKED_AT), to: yesterday }
      const together = lots.some(({ lot }) => isTogether(lot)) ? await listQualityDays(tx, span) : []
      const apart = lots.some(({ lot }) => !isTogether(lot)) ? await listKindDays(tx, span) : []
      const found = lots.flatMap(({ of, lot }) =>
        warningsOfLot(lot, { together: together.filter((row) => nameOf(row) === nameOf(of)), apart: apart.filter((row) => nameOf(row) === nameOf(of)), changes: changesOf?.(of, lot.judges) ?? [] })
          .map(({ about, warning }) => ({ ...of, about, kind: lot.kind, ...(about.tool !== undefined && { tool: about.tool }), warning })))
      const warned: Warned[] = []
      // a day keeps one warning, and the release that made the work worse says more than the low score that followed
      for (const why of ['fell', 'under'] as const) {
        const its = found.filter(({ warning }) => warning.why === why).map((one) => {
          const { package: name, agent, about, warning } = one
          return { ...one, trouble: { code: CODES[why], about: { package: name, agent, ...about, ...(warning.why === 'fell' && { version: warning.version, ...(warning.model && { model: warning.model.model, answers: warning.model.version }) }) }, message: sentenceOf(one, warning) } }
        })
        // it is told once as long as it lasts
        const isNew = new Set<object>()
        for (const one of its) if (!(await hasTrouble(tx, one.trouble))) isNew.add(one)
        await settleTroubles(tx, CODES[why], its.map(({ trouble }) => trouble), now, { firstWordsStay: true })
        for (const one of its.filter((its) => isNew.has(its))) {
          const { package: name, agent, about, kind, tool, warning } = one
          const of = { package: name, agent }
          await noteWarned(tx, { ...of, ...about, day: warning.day, version: warning.version }, why)
          await addAreaEvent(tx, clock, { type: 'quality.warned', v: 1, actor: { kind: 'system' }, details: { ...of, ...about, why, day: warning.day, version: warning.version, average: round1(warning.average), judged: warning.judged, ...(warning.why === 'under' ? { limit: warning.limit } : { before: round1(warning.before), ...(warning.model && { model: warning.model.model, answers: warning.model.version, answeredBefore: warning.model.before, judges: warning.model.judges }) }) } })
          warned.push({ ...of, kind, ...(tool !== undefined && { tool }), warning })
        }
      }
      return warned
    }, 'quality.warn')
  }

  // --- How it is judged -------------------------------------------------------------------------------------------------------------------------

  /** Judges one piece of work that waits. `nothing`: none does that could be judged now. Rejects with the reason of `signal`, and then it waits on. */
  async judgeNext(areaId: string, signal: AbortSignal): Promise<'judged' | 'waits' | 'nothing'> {
    for (const setting of this.settingsOf(areaId)) {
      const found = await this.judgeNextOf(areaId, setting, signal)
      if (found !== 'nothing') return found
    }
    return 'nothing'
  }

  private async judgeNextOf(areaId: string, setting: Quality, signal: AbortSignal): Promise<'judged' | 'waits' | 'nothing'> {
    const { store, clock, stops, program, leaseMs = LEASE_MS } = this.options
    signal.throwIfAborted()
    const { package: name, agent, money } = setting
    const of = { package: name, agent }
    const all = restOf(areaId, of)
    const written = JSON.stringify(setting)
    if (this.isResting(all, written, clock.now())) return 'nothing'
    // whoever stops an area or an agent wants to see nothing at work there
    if (await stops.covering({ areaId, agentId: agent })) return 'nothing'
    const lots = lotsOf(setting)
    const last = lots.findIndex(({ kind }) => kind === this.lastKind.get(all))
    for (const lot of [...lots.slice(last + 1), ...lots.slice(0, last + 1)]) {
      signal.throwIfAborted()
      const now = clock.now()
      const key = `${all} ${lot.kind}`
      if (this.isResting(key, written, now)) continue
      // before anything is waited for, so that several that begin at the same moment do not all take the same kind
      this.lastKind.set(all, lot.kind)
      const today = dayOf(now, await this.timeZoneOf(areaId))
      const work = await store.inArea(areaId, async (tx) => {
        if (Number(await judgingMoneySpent(tx, of, today)) >= Number(money)) return 'no_money'
        if (lot.money !== null && Number(await judgingMoneySpent(tx, of, today, lot.kind)) >= Number(lot.money)) return 'no_money_of_kind'
        return takeWorkToJudge(tx, of, { program, today, at: now, until: new Date(now.getTime() + leaseMs), lot })
      }, 'quality.take')
      if (work === 'no_money') {
        this.rest(all, written, await this.nextDay(areaId, now))
        return 'nothing'
      }
      if (work === 'no_money_of_kind') {
        this.rest(key, written, await this.nextDay(areaId, now))
        continue
      }
      if (!work) continue
      return this.judgeOne(areaId, work, { setting, lot, key, written, today }, signal)
    }
    return 'nothing'
  }

  private async judgeOne(areaId: string, work: WorkToJudge, { setting, lot, key, written, today }: { setting: Quality; lot: LotOfSetting; key: string; written: string; today: string }, signal: AbortSignal): Promise<'judged' | 'waits'> {
    const { clock } = this.options
    const rest = this.rests.get(key)
    // the class of the case can go up while it is read, so each question to a model asks for it once more
    const problem = await withTextsOf({ runId: work.runId }, () => this.judge(areaId, work, { setting, lot, today }, signal)).catch(async (error: unknown) => {
      if (signal.aborted) {
        await this.wait(areaId, work, null, clock.now()).catch(() => {})
        throw error
      }
      this.options.onError?.(error, { areaId, runId: work.runId, agent: work.agent })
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
      await this.wait(areaId, work, 'broken', new Date(at.getTime() + PAUSES_MS[1]), false)
      return 'waits'
    }
    if (problem === 'broken') {
      if (work.tries + 1 >= MOST_TRIES) await this.end(areaId, work, null, [], 'broken')
      else await this.wait(areaId, work, 'broken', new Date(at.getTime() + PAUSES_MS[Math.min(work.tries, PAUSES_MS.length - 1)]!))
      return 'waits'
    }
    // it is no matter of this piece of work, so it waits for nothing itself: whoever comes next, or a new setting, takes it at once
    await this.wait(areaId, work, problem, at)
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

  private async wait(areaId: string, work: WorkToJudge, problem: string | null, nextAt: Date, isAttempt = problem === 'broken'): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => letJudgingWait(tx, work, { program: this.options.program, problem, nextAt, isBroken: isAttempt }), 'quality.wait')
  }
  private async end(areaId: string, work: WorkToJudge, score: number | null, scores: JudgeScore[], problem: string | null): Promise<void> {
    const { store, clock, program } = this.options
    await store.inArea(areaId, (tx) => endJudging(tx, work, { program, score: score === null ? null : String(score), scores, problem, at: clock.now() }), 'quality.end')
  }
  private rest(key: string, setting: string, until: Date, tries = 0): void {
    this.rests.set(key, { until: until.getTime(), setting, tries })
  }
  private isResting(key: string, setting: string, now: Date): boolean {
    const rest = this.rests.get(key)
    return rest !== undefined && rest.until > now.getTime() && rest.setting === setting
  }
  private async nextDay(areaId: string, at: Date): Promise<Date> {
    const timeZone = await this.timeZoneOf(areaId)
    return endOfDay(dayOf(at, timeZone), timeZone)
  }

  /** Null: it is judged, or nobody can ever judge it. Else why it has to wait. */
  private async judge(areaId: string, work: WorkToJudge, { setting, lot, today }: { setting: Quality; lot: LotOfSetting; today: string }, signal: AbortSignal): Promise<string | null> {
    const { store, clock, keys, content, releases, models, modelOf, code, program, leaseMs = LEASE_MS } = this.options
    const { runId, caseId, agent, workflow, kind, piece } = work
    const pkg = await releases.load(areaId, work.releaseDigest)
    const seen = pkg && (await (kind === 'talk' ? workOfTalk(pkg, work, areaId, this.options, signal) : workOfAgent(pkg, work, areaId, this.options, signal)))
    if (!seen) {
      await this.end(areaId, work, null, [], 'gone')
      return null
    }
    const said = new Map(work.said.map((one) => [one.judge, one]))
    for (const judge of lot.judges) {
      const id = keyOfJudge(judge)
      if (said.has(id)) continue
      signal.throwIfAborted()
      const how = howOfJudge(pkg, judge)
      const purse = new Purse({
        models, atOnce: how?.kind === 'model' ? how.judges : 1,
        hold: (most) => store.inArea(areaId, (tx) => holdJudgingMoney(tx, work, { program, today, most, limit: setting.money, limitOfKind: lot.money }), 'quality.hold'),
      })
      const role = how?.kind === 'model' ? how.role : null
      const found = await judgeWork(pkg, judge, seen, { areaId, caseId, runId, agent, workflow, kind, models: purse, modelOf: (asked) => modelOf(areaId, asked), content, judgeByProgram: judgesInBox(code, { areaId, runId, caseId, releaseDigest: work.releaseDigest }, { workflowId: workflow, key: `quality:${id}` }) }, signal).catch((error: unknown) => {
        if (error instanceof NoMoneyLeft) return 'no_money' as const
        if (error instanceof PriceUnknown) return 'no_price' as const
        return { error }
      })
      const { held, spent } = await purse.count()
      if (Number(held) > 0 || Number(spent) > 0) await store.inArea(areaId, (tx) => payForJudging(tx, work, { program, today, held, spent }), 'quality.pay')
      if (typeof found === 'string') return found
      if ('error' in found) throw found.error
      if (found.problem !== null && PASSES.has(found.problem)) return found.problem
      const { reason, ...score } = found
      const isMine = await store.inArea(areaId, async (tx) => {
        const at = clock.now()
        const closed = reason === null ? null : await closeWords(store.objects, { areaId, runId }, writerOf(piece, agent, id), await readCaseKey(keys, tx, { areaId, caseId }), reason)
        return putScore(tx, work, { ...score, judge: id, model: role === null || score.result === null ? null : modelOf(areaId, role), reason: closed }, { program, at, until: new Date(at.getTime() + leaseMs) })
      }, 'quality.score')
      // it took so long that another program has it
      if (!isMine) return null
      said.set(id, { judge: id, ...score })
    }
    const scores = lot.judges.flatMap((judge): Array<JudgeScore & { value: number }> => {
      const one = said.get(keyOfJudge(judge))
      if (!one || one.result === null) return []
      const value = scoreOn(one.result, one)
      return [{ judge: one.judge, title: one.title, score: String(value), isLow: one.result < one.goodFrom, severity: one.severity, value }]
    })
    if (scores.length === 0) await this.end(areaId, work, null, [], [...said.values()].find(({ problem }) => problem !== null)?.problem ?? 'nothing_there')
    else await this.end(areaId, work, meanOf(scores.map(({ value }) => value)), scores.map(({ value: _, ...one }) => one), null)
    return null
  }
}

/** The names of the two problems in the list of an area. */
export const CODES = { under: 'quality.low', fell: 'quality.fell' } as const

const WHAT: Readonly<Record<WorkKind, string>> = { run: 'runs', answer: 'answers', talk: 'conversations', call: 'calls' }
function sentenceOf({ package: name, agent, about }: AgentOfPackage & { about: { kind?: WorkKind; tool?: string } }, warning: QualityWarning): string {
  const { kind, tool } = about
  const whose = `the agent "${agent}" (${name})`
  const who = kind === undefined || kind === 'run' ? `The work of ${whose}` : kind === 'call' ? `What ${whose} does with the tool "${tool!.slice(tool!.indexOf(':') + 1)}"` : `${kind === 'answer' ? 'The answers' : 'The conversations'} of ${whose}`
  const isMany = kind === 'answer' || kind === 'talk'
  const { average, judged } = warning
  const what = WHAT[kind ?? 'run']
  if (warning.why === 'under') return `${who} ${isMany ? 'have' : 'has'} ${average.toFixed(1)} of 5 on average in the last ${warning.days} days, and ${warning.limit.toFixed(1)} is the limit. ${judged} ${what} were judged.`
  const { model } = warning
  if (model?.judges) return `The judges give ${whose} a lower score since ${warning.since}: ${average.toFixed(1)} of 5 on average${kind === undefined || kind === 'run' ? '' : ` for its ${what}`}, and ${warning.before.toFixed(1)} before. Since that day another model answers them behind the same name: "${model.model}" was "${model.before}", and is "${model.version}" now. So look first whether they judge more strictly, or whether the work is worse. ${judged} ${what} were judged since then.`
  if (model) return `${who} got worse since ${warning.since}: ${average.toFixed(1)} of 5 on average, and ${warning.before.toFixed(1)} before. Since that day another model answers behind the same name: "${model.model}" was "${model.before}", and is "${model.version}" now. ${judged} ${what} were judged since then.`
  return `${who} got worse with release ${warning.version}: ${average.toFixed(1)} of 5 on average, and ${warning.before.toFixed(1)} before it. ${judged} ${what} were judged since then.`
}
