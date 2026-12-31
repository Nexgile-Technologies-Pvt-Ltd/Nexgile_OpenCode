/**
 * Rounds of judging (EVA-4, #2189): somebody chooses runs that are over and the judges for them, and they are judged now, beside everything else.
 * docs/agents/quality.md#judge-the-runs-that-you-choose is the page.
 *
 * It asks its judges as the daily sample does (`desk.ts`), and shares nothing else with it: no lot, no numbers of a day, no warning, and money of its own.
 * Each judgement is written down as soon as it is there. A program that is killed is followed by another one after a minute, which asks only the judges
 * that have not answered yet.
 */
import { worstOf } from '@nexgile/agent-spec/judges'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type CodeDesk, judgesInBox } from '../code/index.ts'
import { withTextsOf } from '../classes/index.ts'
import { type Clock, type ContentChecks, type Decimal, type JsonObject, type ModelClient, NotNow, type Stops } from '../contracts/index.ts'
import { CannotTest, type JudgingPrices } from '../evals/index.ts'
import { dayOf, endOfDay } from '../ledger/window.ts'
import { addAreaEvent, readCaseKey } from '../record/index.ts'
import {
  addNotices, addRound, type AgentOfPackage, type AreaTx, chooseRunsToJudge, closeRound, countRoundWaiting, deleteRound, endRoundWork, getArea, getRound, goOnWithRound, holdRoundMoney, isRunDeleted, keepRoundWork, type LeftOutRuns, letRoundWorkWait, listKnownCosts, listOpenRounds,
  listRoundJudges, listWorkInRuns, type NewRoundJudge, pauseRound, payForRound, putRoundScore, renameRound, roundMoneySpent, type RoundJudgeRow, type RoundMaker, type RoundRow, type RoundWork, type RunsToChoose, type SaidInRound, stopRound, takeRoundWork, type WorkInRun,
} from '../store/index.ts'
import { howOfJudge, judgeWork, PASSES } from './judge-work.ts'
import { meanOf, scoreOn } from './numbers.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from './purse.ts'
import { closeWords } from './reasons.ts'
import { type AgentNow, type CostsToExpect, expectedOf, type JudgeOfRound, type JudgeOfWork, judgesOfWork, keyInRound, withJudgeOf } from './round-judges.ts'
import type { Quality } from './setting.ts'
import { workOfAgent, type WorkOptions } from './work-of-run.ts'

/** So many runs one round has at most. From more, a lot draws them. */
export const MOST_ROUND_RUNS = 500
/** So many pieces of work one program judges at the same time in an area. */
export const ROUND_AT_ONCE = 4
/** For so long a piece of work belongs to the program that judges it. It says again and again that it goes on. */
const LEASE_MS = 60_000
/** When the model that judges is away, nobody has set one up, or something broke. Somebody waits for it, so it looks more often than the daily sample. */
const PAUSES_MS = [15_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000] as const
const pauseAfter = (times: number): number => PAUSES_MS[Math.min(times, PAUSES_MS.length - 1)]!
/** Somebody has stopped the agents of a round. It looks so often whether they may go on. */
const STOPPED_MS = 10_000
/** So often something may break with one piece of work. Then it has no result. */
const MOST_TRIES = 5
/** One long case can need more than what is left of the money of a day. After so many there is too little for any. */
const MOST_TOO_DEAR = 3
/** For what judges are going to cost, so many of the chosen pieces are looked at. */
const SAMPLES = 10
/** What a judge has cost the last times says something about the next ones, but not for ever. */
const KNOWN_DAYS = 30
const KNOWN_TIMES = 50

export interface RoundDeskOptions extends WorkOptions {
  clock: Clock
  /** What all rounds of the area may cost on a day, in US dollars. */
  moneyOf(areaId: string): Decimal
  /** The agents of this work as they are now. One that cannot be read any more is not in it. */
  agentsOf(areaId: string, works: readonly WorkInRun[]): Promise<AgentNow[]>
  /** What the settings say about the daily sample of these agents: a round begins with its judges. */
  settingsOf(areaId: string): readonly Quality[]
  pricesOf(areaId: string): JudgingPrices
  modelOf(areaId: string, role: string): string | null
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  stops: Pick<Stops, 'covering'>
  content: Pick<ContentChecks, 'check' | 'reveal'>
  /** The boxes, for the judges that are programs. */
  code: CodeDesk
  models: Pick<ModelClient, 'call' | 'highestCost'>
  /** The number of this program, so that another one does not take what it judges. */
  program: string
  leaseMs?: number
  /** Something broke while a run was judged. It is tried again a few times. */
  onError?(error: unknown, run: { areaId: string; runId: string; agent: string }): void
  /** After a round is over, for the log. */
  onEnd?(round: RoundRow, areaId: string): void
}

/** A judge that somebody can choose for these runs. */
export interface JudgeToChoose extends JudgeOfWork {
  /** The model that is asked now. Null: a program judges, or nobody has set one up. */
  model: string | null
  /** Why nobody can choose it: there is no model for its role, or nobody has set a price for it. Of a program: the area has no sealed box, or nobody has allowed code there. */
  problem: 'no_judge' | 'no_price' | 'no_box' | null
  /** For all of the work at which it looks. Null: nobody can say it. */
  usd: number | null
  ms: number
  works: number
}
export interface RoundLook {
  found: number
  /** Of these, so many can be judged. */
  able: number
  leftOut: LeftOutRuns
  works: WorkInRun[]
  agents: Array<AgentOfPackage & { title: string; works: number }>
  judges: JudgeToChoose[]
  /** Of this day, for all rounds of the area. */
  money: { limit: Decimal; spent: Decimal }
}
export interface NewRoundAsked {
  /** Of whoever asks: the same number twice is one round. */
  id: string
  name: string
  maker: RoundMaker
  runs: RunsToChoose
  /** What was chosen, in words that the page can say again. Never what somebody searched for in the texts. */
  chosen: JsonObject
  judges: readonly JudgeOfRound[]
}
export type StartedRound = { kind: 'started' | 'was_there'; round: RoundRow } | { kind: 'nothing' } | { kind: 'taken' } | { kind: 'not_this_judge'; judge: string; why: 'does_not_fit' | NonNullable<JudgeToChoose['problem']> }

export class RoundDesk {
  private readonly wakes = new Map<string, Set<() => void>>()
  /** The round of an area out of which something was taken last, so that a small one does not wait for a large one. */
  private readonly last = new Map<string, string>()
  /** How many pieces one after the other were too dear for what is left of the money of the day, for each round. */
  private readonly tooDear = new Map<string, number>()

  constructor(private readonly options: RoundDeskOptions) {}

  // --- Before it begins ---------------------------------------------------------------------------------------------------------------------------

  /** What a round over these runs would look at, which judges can look at it, and what each of them costs. Nothing is written down, and no model is asked. `wanted`: judges that somebody has named. */
  async look(areaId: string, asked: RunsToChoose, signal: AbortSignal, wanted?: readonly JudgeOfRound[]): Promise<RoundLook> {
    const { store, clock, agentsOf, settingsOf, pricesOf, modelOf, moneyOf, releases } = this.options
    const { chosen, all, spent } = await store.inArea(areaId, async (tx) => {
      const chosen = await chooseRunsToJudge(tx, asked)
      return { chosen, all: await listWorkInRuns(tx, chosen.runs, asked.agents), spent: await roundMoneySpent(tx, await this.today(tx)) }
    }, 'quality.look')
    const now = await agentsOf(areaId, all)
    const readable = new Set<string>()
    await Promise.all([...new Set(all.map(({ releaseDigest }) => releaseDigest))].map(async (digest) => void ((await releases.load(areaId, digest)) && readable.add(digest))))
    const works = all.filter((work) => readable.has(work.releaseDigest) && now.some((one) => one.package === work.package && one.agent === work.agent))
    const [before, after] = [new Set(all.map(({ runId }) => runId)).size, new Set(works.map(({ runId }) => runId)).size]
    const leftOut: LeftOutRuns = { ...chosen.leftOut, ...(after < before && { no_release: before - after }) }
    const agents = now.flatMap(({ package: name, agent, title }) => {
      const its = works.filter((work) => work.package === name && work.agent === agent).length
      return its === 0 ? [] : [{ package: name, agent, title, works: its }]
    }).toSorted((a, b) => b.works - a.works)
    const judges = judgesOfWork(now, works, settingsOf(areaId), wanted).filter(({ key }) => wanted === undefined || wanted.some((one) => keyInRound(one) === key))
    const [known, samples] = await Promise.all([
      judges.length === 0 ? [] : store.inArea(areaId, (tx) => listKnownCosts(tx, agents, { from: new Date(clock.now().getTime() - KNOWN_DAYS * 86_400_000), most: KNOWN_TIMES }), 'quality.known_costs'),
      judges.some(({ role }) => role !== null) ? this.samplesOf(areaId, works, signal) : [],
    ])
    const costs: CostsToExpect = { known, samples, pricesOf: pricesOf(areaId), modelOf: (role) => modelOf(areaId, role), load: (digest) => releases.load(areaId, digest) }
    const hasBox = judges.some(({ program }) => program !== null) && (await this.options.code.whyOff(areaId)) === null
    return {
      found: chosen.found, able: chosen.able - (before - after), leftOut, works, agents, money: { limit: moneyOf(areaId), spent },
      judges: await Promise.all(judges.map(async (judge): Promise<JudgeToChoose> => {
        const model = judge.role === null ? null : modelOf(areaId, judge.role)
        const { hasPrice, ...expected } = await expectedOf(judge, costs, signal)
        return { ...judge, ...expected, model, problem: judge.program !== null && !hasBox ? 'no_box' : judge.role === null ? null : model === null ? 'no_judge' : hasPrice ? null : 'no_price' }
      })),
    }
  }

  /** A few of the chosen pieces as the judges would see them, some of each agent. One that cannot be read is no reason to say nothing. */
  private async samplesOf(areaId: string, works: readonly WorkInRun[], signal: AbortSignal): Promise<CostsToExpect['samples']> {
    const groups = [...Map.groupBy(works, ({ package: name, agent, kind }) => JSON.stringify([name, agent, kind])).values()]
    const chosen = Array.from({ length: SAMPLES }, (_, place) => groups.flatMap((its) => its[place] ?? [])).flat().slice(0, Math.max(SAMPLES, groups.length))
    return (await Promise.all(chosen.map(async (work) => {
      const pkg = await this.options.releases.load(areaId, work.releaseDigest)
      if (!pkg) return []
      return workOfAgent(pkg, { ...work, event: null }, areaId, this.options, signal).then((seen) => [{ work, pkg, seen }], (error: unknown) => {
        if (signal.aborted) throw error
        return []
      })
    }))).flat()
  }

  /** Begins a round. It stands in the record of the area who had which runs judged by whom, and never how they called it. */
  async start(areaId: string, { id, name, maker, runs, chosen, judges }: NewRoundAsked, signal: AbortSignal): Promise<StartedRound> {
    const { store, clock } = this.options
    const there = await this.get(areaId, id)
    const same = (round: RoundRow): StartedRound => (round.maker.kind === maker.kind && round.maker.id === maker.id ? { kind: 'was_there', round } : { kind: 'taken' })
    if (there) return same(there)
    const look = await this.look(areaId, runs, signal, judges)
    if (look.works.length === 0) return { kind: 'nothing' }
    const its: JudgeToChoose[] = []
    for (const asked of judges) {
      const key = keyInRound(asked)
      const found = look.judges.find((one) => one.key === key)
      if (!found) return { kind: 'not_this_judge', judge: key, why: 'does_not_fit' }
      if (found.problem) return { kind: 'not_this_judge', judge: key, why: found.problem }
      const { severity: _, values: __, ...judge } = found.judge
      its.push({ ...found, judge: { ...judge, ...(asked.severity && { severity: asked.severity }), ...(asked.values && { values: asked.values }) } })
    }
    const usd = its.some((one) => one.usd === null) ? null : its.reduce((sum, one) => sum + one.usd!, 0)
    const round = await store.inArea(areaId, async (tx) => {
      const isNew = await addRound(tx, {
        id, name, maker, chosen, askedAt: clock.now(), found: look.found, leftOut: look.leftOut, works: look.works, expectedUsd: usd === null ? null : usd.toFixed(6), expectedMs: its.reduce((sum, one) => sum + one.ms, 0) / ROUND_AT_ONCE,
        judges: its.map(({ key, judge, title, scale }): NewRoundJudge => ({ judge: key, asked: { ...judge }, title, least: scale.least, most: scale.most, goodFrom: scale.goodFrom })),
      })
      if (isNew) await addAreaEvent(tx, clock, { type: 'quality.round_started', v: 1, actor: maker, details: { round: id, runs: new Set(look.works.map(({ runId }) => runId)).size, found: look.found, judges: its.map(({ key }) => key) } })
      return { ...(await getRound(tx, id))!, isNew }
    }, 'quality.start_round')
    if (!round.isNew) return same(round)
    this.wake(areaId)
    return { kind: 'started', round }
  }

  /** What all rounds of the area may cost on a day, and what they have cost today. */
  limitOf(areaId: string): Decimal {
    return this.options.moneyOf(areaId)
  }
  async spentToday(tx: AreaTx): Promise<Decimal> {
    return roundMoneySpent(tx, await this.today(tx))
  }

  // --- What somebody does with it -------------------------------------------------------------------------------------------------------------------

  get(areaId: string, id: string): Promise<RoundRow | null> {
    return this.options.store.inArea(areaId, (tx) => getRound(tx, id), 'quality.round')
  }

  /** Nothing new is judged any more, and what is there stays. False: it is over already, or stopped. */
  async stop(areaId: string, id: string, by: RoundMaker): Promise<boolean> {
    const { store, clock } = this.options
    const { isStopped, ended } = await store.inArea(areaId, async (tx) => {
      const isStopped = await stopRound(tx, id, { by: by.id, at: clock.now() })
      if (isStopped) await addAreaEvent(tx, clock, { type: 'quality.round_stopped', v: 1, actor: by, details: { round: id } })
      return { isStopped, ended: isStopped ? await this.close(tx, id) : null }
    }, 'quality.stop_round')
    if (ended) this.options.onEnd?.(ended, areaId)
    this.wake(areaId)
    return isStopped
  }

  rename(areaId: string, id: string, names: { name: string; was: string }): Promise<'done' | 'changed' | 'gone'> {
    return this.options.store.inArea(areaId, (tx) => renameRound(tx, id, names), 'quality.rename_round')
  }

  delete(areaId: string, id: string, by: RoundMaker): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const isGone = await deleteRound(tx, id)
      if (isGone) await addAreaEvent(tx, clock, { type: 'quality.round_deleted', v: 1, actor: by, details: { round: id } })
      return isGone
    }, 'quality.delete_round')
  }

  // --- The work on them ---------------------------------------------------------------------------------------------------------------------------

  private wake(areaId: string): void {
    for (const wake of this.wakes.get(areaId) ?? []) wake()
  }
  /** Until somebody begins or stops a round, or for so long. */
  waitFor(areaId: string, ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wakes = this.wakes.get(areaId) ?? new Set()
      this.wakes.set(areaId, wakes)
      const end = (): void => {
        clearTimeout(timer)
        wakes.delete(end)
        signal.removeEventListener('abort', end)
        resolve()
      }
      const timer = setTimeout(end, ms)
      wakes.add(end)
      signal.addEventListener('abort', end)
    })
  }

  /** Judges one piece of work of a round. `nothing`: none waits that could be judged now. Rejects with the reason of `signal`, and then the piece waits on. */
  async work(areaId: string, signal: AbortSignal): Promise<'worked' | 'nothing'> {
    const { store, clock, moneyOf } = this.options
    signal.throwIfAborted()
    const rounds = await store.inArea(areaId, (tx) => listOpenRounds(tx, { at: clock.now(), limit: moneyOf(areaId) }), 'quality.open_rounds')
    const at = rounds.findIndex(({ id }) => id === this.last.get(areaId))
    for (const round of [...rounds.slice(at + 1), ...rounds.slice(0, at + 1)]) {
      signal.throwIfAborted()
      if (round.stoppedAt === null && (await this.workIn(areaId, round, signal))) return 'worked'
      if (round.stoppedAt !== null) await this.end(areaId, round.id)
    }
    return 'nothing'
  }

  private async workIn(areaId: string, round: OpenRound, signal: AbortSignal): Promise<boolean> {
    const { store, clock, stops, program, leaseMs = LEASE_MS } = this.options
    // whoever stops an area or an agent wants to see nothing at work there
    const but: AgentOfPackage[] = []
    for (const { package: name, agent } of round.agents) if (await stops.covering({ areaId, agentId: agent })) but.push({ package: name, agent })
    const now = clock.now()
    const found = await store.inArea(areaId, async (tx) => {
      const today = await this.today(tx)
      const work = await takeRoundWork(tx, round.id, { program, at: now, until: new Date(now.getTime() + leaseMs), today, but })
      if (work) return { work, today, judges: (await listRoundJudges(tx, [round.id])).get(round.id) ?? [] }
      const { waits, taken } = await countRoundWaiting(tx, round.id, now)
      if (waits === 0) return 'over'
      if (taken === 0 && but.length > 0) await pauseRound(tx, round.id, { problem: 'stopped', at: now, nextAt: new Date(now.getTime() + STOPPED_MS) })
      return null
    }, 'quality.take_round')
    if (found === null) return false
    if (found === 'over') {
      await this.end(areaId, round.id)
      return false
    }
    this.last.set(areaId, round.id)
    await this.judgeOne(areaId, round, found, signal)
    return true
  }

  private noMoney(areaId: string, round: string, limit: Decimal): Promise<void> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const { timeZone } = (await getArea(tx))!
      const at = clock.now()
      await pauseRound(tx, round, { problem: 'no_money', at, nextAt: endOfDay(dayOf(at, timeZone), timeZone), shortOf: limit })
    }, 'quality.no_money')
  }

  private async judgeOne(areaId: string, round: OpenRound, taken: TakenWork, signal: AbortSignal): Promise<void> {
    const { store, clock, program, moneyOf, leaseMs = LEASE_MS } = this.options
    const { work } = taken
    // it says again and again that it goes on, so that a long answer is not asked for twice, and work of a program that died waits only a short time
    const lost = new AbortController()
    const beat = setInterval(() => {
      const until = new Date(clock.now().getTime() + leaseMs)
      // a database that is away for a moment is no sign that somebody else has it
      void store.inArea(areaId, (tx) => keepRoundWork(tx, work, { program, until }), 'quality.keep_round').then((isMine) => isMine || lost.abort(new NotMine('Another program has this work, or it is gone.')), () => {})
    }, leaseMs / 4)
    const limit = moneyOf(areaId)
    const wait = (problem: string | null, nextAt: Date | null, isBroken: boolean): Promise<void> => store.inArea(areaId, (tx) => letRoundWorkWait(tx, work, { program, problem, nextAt, isBroken }), 'quality.round_waits')
    try {
      const problem = await withTextsOf({ runId: taken.work.runId }, () => this.judge(areaId, taken, limit, AbortSignal.any([signal, lost.signal])))
      if (problem === null) {
        this.tooDear.delete(round.id)
        if (round.problem !== null || round.pauses > 0) await store.inArea(areaId, (tx) => goOnWithRound(tx, round.id), 'quality.round_goes_on')
        return
      }
      await wait(problem, null, false)
      if (problem === 'no_money') {
        const dear = (this.tooDear.get(round.id) ?? 0) + 1
        this.tooDear.set(round.id, dear % MOST_TOO_DEAR)
        if (dear >= MOST_TOO_DEAR) await this.noMoney(areaId, round.id, limit)
        return
      }
      const at = clock.now()
      await store.inArea(areaId, (tx) => pauseRound(tx, round.id, { problem, at, nextAt: new Date(at.getTime() + (problem === 'stopped' ? STOPPED_MS : pauseAfter(round.pauses))) }), 'quality.pause_round')
    } catch (error) {
      if (signal.aborted) {
        await wait(null, null, false).catch(() => {})
        throw error
      }
      if (lost.signal.aborted) return
      this.options.onError?.(error, { areaId, runId: work.runId, agent: work.agent })
      const at = clock.now().getTime()
      // something that comes back is away, such as the service for old files. That is no attempt
      if (NotNow.is(error)) await wait('broken', new Date(at + PAUSES_MS[2]), false)
      else if (work.tries + 1 >= MOST_TRIES) await this.endWork(areaId, taken, [], 'broken')
      else await wait('broken', new Date(at + pauseAfter(work.tries)), true)
    } finally {
      clearInterval(beat)
    }
  }

  /** Null: it is judged, or nobody can ever judge it. Else why it has to wait. */
  private async judge(areaId: string, { work, judges, today }: TakenWork, limit: Decimal, signal: AbortSignal): Promise<string | null> {
    const { store, clock, keys, content, releases, models, modelOf, code, stops, program, leaseMs = LEASE_MS } = this.options
    const { round, runId, caseId, agent, workflow, kind } = work
    const pkg = await releases.load(areaId, work.releaseDigest)
    const nothing = (problem: string): Promise<null> => this.endWork(areaId, { work, judges, today }, [], problem)
    if (!pkg) return nothing('no_release')
    const seen = await workOfAgent(pkg, { ...work, event: null }, areaId, this.options, signal)
    if (!seen) return nothing((await store.inArea(areaId, (tx) => isRunDeleted(tx, runId), 'quality.is_deleted')) ? 'deleted' : 'nothing_written')

    const said: SaidInRound[] = []
    const add = ({ judge, result, least, most, goodFrom, severity, problem, tookMs }: Omit<RoundWork['said'][number], 'title'>): void =>
      void said.push({ judge, score: result === null ? null : scoreOn(result, { least, most }), isLow: result !== null && result < goodFrom, severity, isNotFor: false, problem, tookMs })
    const known = new Map(work.said.map((one) => [one.judge, one]))
    for (const { judge: id, asked } of judges) {
      const before = known.get(id)
      if (before) {
        add(before)
        continue
      }
      signal.throwIfAborted()
      if (said.length > 0 && (await stops.covering({ areaId, agentId: agent }))) return 'stopped'
      const judge = asked as unknown as JudgeOfRound
      const notFor = (): void => void said.push({ judge: id, score: null, isLow: false, severity: null, isNotFor: true, problem: null, tookMs: 0 })
      if (judge.judge !== undefined && judge.package !== work.package) {
        notFor()
        continue
      }
      const own = await withJudgeOf(pkg, judge, (digest) => releases.load(areaId, digest))
      const how = own && howOfJudge(own, judge)
      if (!own || !how) {
        add({ judge: id, result: null, least: 0, most: 1, goodFrom: 1, severity: null, problem: 'no_such_judge', tookMs: 0 })
        continue
      }
      const purse = new Purse({
        models, atOnce: how.kind === 'model' ? how.judges : 1,
        hold: (most) => store.inArea(areaId, (tx) => holdRoundMoney(tx, work, { program, today, most, limit }), 'quality.hold_round'),
      })
      const role = how.kind === 'model' ? how.role : null
      const began = performance.now()
      const found = await judgeWork(own, judge, seen, { areaId, caseId, runId, agent, workflow, kind, models: purse, modelOf: (asked) => modelOf(areaId, asked), content, judgeByProgram: judgesInBox(code, { areaId, runId, caseId, releaseDigest: work.releaseDigest }, { workflowId: workflow, key: `round:${round}:${id}` }) }, signal).catch((error: unknown) => {
        if (error instanceof NoMoneyLeft) return 'no_money' as const
        if (error instanceof PriceUnknown) return 'no_price' as const
        // the file of the judge names something that the work of this agent does not have
        if (error instanceof CannotTest && error.code === 'bad_test') return 'does_not_fit' as const
        return { error }
      })
      const tookMs = performance.now() - began
      const { held, spent } = await purse.count()
      if (Number(held) > 0 || Number(spent) > 0) await store.inArea(areaId, (tx) => payForRound(tx, work, { program, today, judge: id, held, spent }), 'quality.pay_round')
      if (found === 'does_not_fit' || (typeof found === 'object' && 'problem' in found && (found.problem === 'does_not_fit' || found.problem === 'not_at_end'))) {
        notFor()
        continue
      }
      if (typeof found === 'string') return found
      if ('error' in found) throw found.error
      if (found.problem !== null && PASSES.has(found.problem)) return found.problem
      const { reason, ...score } = found
      const isMine = await store.inArea(areaId, async (tx) => {
        const at = clock.now()
        const closed = reason === null ? null : await closeWords(store.objects, { areaId, runId }, { round, agent, judge: id }, await readCaseKey(keys, tx, { areaId, caseId }), reason)
        return putRoundScore(tx, work, { ...score, judge: id, model: role === null || score.result === null ? null : modelOf(areaId, role), reason: closed, tookMs }, { program, at, until: new Date(at.getTime() + leaseMs) })
      }, 'quality.round_score')
      // it took so long that another program has it, or the round is gone
      if (!isMine) return null
      add({ ...score, judge: id, tookMs })
    }
    return this.endWork(areaId, { work, judges, today }, said, said.find(({ problem }) => problem !== null)?.problem ?? (said.every(({ isNotFor }) => isNotFor) ? 'does_not_fit' : 'nothing_there'))
  }

  /** Writes down what came of it. `problem`: why there is no result, when there is none. */
  private async endWork(areaId: string, { work }: TakenWork, said: readonly SaidInRound[], problem: string): Promise<null> {
    const { store, clock, program } = this.options
    const scores = said.flatMap(({ score }) => (score === null ? [] : [score]))
    const severity = worstOf(said.map((one) => one.severity))
    await store.inArea(areaId, (tx) => endRoundWork(tx, work, { program, said, severity, problem, score: scores.length === 0 ? null : String(meanOf(scores)), at: clock.now() }), 'quality.end_round_work')
    return null
  }

  // --- The end ---------------------------------------------------------------------------------------------------------------------------------------

  private async end(areaId: string, id: string): Promise<void> {
    const ended = await this.options.store.inArea(areaId, (tx) => this.close(tx, id), 'quality.end_round')
    if (ended) this.options.onEnd?.(ended, areaId)
  }
  /** Ends it when nothing waits any more, and tells whoever began it. Whoever has stopped it knows that. */
  private async close(tx: AreaTx, id: string): Promise<RoundRow | null> {
    const { clock } = this.options
    const at = clock.now()
    const round = await closeRound(tx, id, at)
    if (!round) return null
    const { maker, state, stoppedBy, judged, noResult, leftOver, low } = round
    await addAreaEvent(tx, clock, { type: 'quality.round_ended', v: 1, actor: { kind: 'system' }, details: { round: id, state, judged, noResult, leftOver, low } })
    if (maker.kind === 'person' && stoppedBy !== maker.id) await addNotices(tx, { about: 'round', id }, 'over', [maker.id], at)
    this.tooDear.delete(id)
    return round
  }

  private async today(tx: AreaTx): Promise<string> {
    return dayOf(this.options.clock.now(), (await getArea(tx))!.timeZone)
  }
}

type OpenRound = Awaited<ReturnType<typeof listOpenRounds>>[number]
interface TakenWork {
  work: RoundWork
  judges: readonly RoundJudgeRow[]
  today: string
}
class NotMine extends Error {
  override readonly name = 'NotMine'
}
