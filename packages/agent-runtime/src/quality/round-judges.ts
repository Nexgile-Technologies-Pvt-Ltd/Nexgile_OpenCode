/**
 * The judges of a round (EVA-4, #2189): which ones can look at the chosen work, and what each of them is going to cost. docs/agents/quality.md#judge-the-runs-that-you-choose is the page.
 *
 * What a judge has cost the last times says it best. Where nobody knows that, the questions are made as for the model, for a few of the chosen runs, and counted: no model is asked.
 */
import { CHARACTERS_OF_TOKEN, TOKENS_SAID } from '@nexgile/agent-spec/judges'
import type { AgentPackage, PackageJudge } from '@nexgile/agent-spec/schema'
import type { ModelClient, ModelUsage } from '../contracts/index.ts'
import type { JudgingPrices } from '../evals/index.ts'
import { costOf } from '../models/prices.ts'
import type { AgentOfPackage, KnownCost, WorkInRun } from '../store/index.ts'
import { type JudgeChoice, judgesFor, scaleOfJudge } from './choices.ts'
import { fileOfJudge, howOfJudge, judgeWork } from './judge-work.ts'
import { type JudgeOfSetting, keyOfJudge, type Quality } from './setting.ts'
import type { WorkOfAgent } from './work-of-run.ts'

/** A judge as a round keeps it. A judge of a package goes with the package that has it, and with the release whose file counts for all runs of the round, whatever their own release says. */
export interface JudgeOfRound extends JudgeOfSetting {
  package?: string | undefined
  release?: string | undefined
}
/** `ready:tone@1`, `judge:refunds/letter-complete`: two packages can each have a judge with the same name. */
export const keyInRound = (judge: JudgeOfRound): string => (judge.judge === undefined ? keyOfJudge(judge) : `judge:${judge.package}/${judge.judge}`)
/** The judge of an agent, as a setting names it, in a round. */
export const inRound = ({ package: name }: Pick<AgentOfPackage, 'package'>, judge: JudgeOfSetting): JudgeOfRound => (judge.judge === undefined ? judge : { ...judge, package: name })
/** The same name as the daily sample calls it, and in which package. Null: in any. */
export const inSample = (judge: JudgeOfRound): { judge: string; package: string | null } => ({ judge: keyOfJudge(judge), package: judge.judge === undefined ? null : judge.package! })

/** An agent as it is now: in the release in use, or, when that does not have it any more, in one that has worked. */
export interface AgentNow extends AgentOfPackage {
  title: string
  pkg: AgentPackage
  digest: string
  workflows: readonly string[]
}

/** A judge that can look at some of the chosen work. */
export interface JudgeOfWork extends Omit<JudgeChoice, 'judge' | 'kinds' | 'fits'> {
  key: string
  judge: JudgeOfRound
  /** The settings of the area name it for one of these agents. */
  isOfArea: boolean
  /** Null: a judge of a package, or it fits only some of the agents. */
  fits: JudgeChoice['fits']
  /** So much of the chosen work it looks at, of whom. */
  looksAt: Array<AgentOfPackage & { kinds: JudgeChoice['kinds']; works: number }>
}

/** Another version of a ready judge than the newest one, for the same work: the settings of an area can name it as long as this program knows it. */
function inVersion(choices: readonly JudgeChoice[], judge: JudgeOfSetting): JudgeChoice[] {
  const same = judge.ready === undefined ? undefined : choices.find((one) => one.judge.ready === judge.ready)
  const how = same && howOfJudge({ judges: {} }, judge)
  return same && how ? [{ ...same, judge: { ready: judge.ready, version: judge.version }, title: how.title, role: how.kind === 'model' ? how.role : null, scale: scaleOfJudge(how) }] : []
}

/** Every judge that sees something in this work, those of the area first. `wanted`: also these, when they do. */
export function judgesOfWork(agents: readonly AgentNow[], works: readonly WorkInRun[], settings: readonly Quality[], wanted: readonly JudgeOfRound[] = []): JudgeOfWork[] {
  const found = new Map<string, JudgeOfWork>()
  for (const { package: name, agent, pkg, digest, workflows } of agents) {
    const its = works.filter((work) => work.package === name && work.agent === agent)
    const setting = settings.find((one) => one.package === name && one.agent === agent)
    const named = [setting?.judges, setting?.answers?.judges].flatMap((judges) => judges ?? [])
    const ofArea = new Map(named.map((judge) => [keyOfJudge(judge), judge]))
    const offered = judgesFor(pkg, agent, workflows)
    const others = [...new Map([...named, ...wanted].map((judge) => [keyOfJudge(judge), judge])).values()].filter((judge) => !offered.some((one) => keyOfJudge(one.judge) === keyOfJudge(judge)))
    for (const { judge, kinds, fits, ...choice } of [...offered, ...others.flatMap((judge) => inVersion(offered, judge))]) {
      const count = its.filter(({ kind }) => kinds.includes(kind)).length
      if (count === 0) continue
      const inSetting = ofArea.get(keyOfJudge(judge))
      const own: JudgeOfRound = { ...inRound({ package: name }, judge), ...(judge.judge !== undefined && { release: digest }) }
      const key = keyInRound(own)
      const before = found.get(key)
      const looksAt = [...(before?.looksAt ?? []), { package: name, agent, kinds, works: count }]
      const [severity, values] = [before?.judge.severity ?? inSetting?.severity, before?.judge.values ?? inSetting?.values]
      found.set(key, {
        ...(before ?? choice), key, isOfArea: inSetting !== undefined || (before?.isOfArea ?? false), looksAt, fits: before && before.fits?.state !== 'offered' ? before.fits : fits,
        judge: { ...own, ...(severity && { severity }), ...(values && { values }) },
      })
    }
  }
  return [...found.values()].toSorted((a, b) => Number(b.isOfArea) - Number(a.isOfArea))
}

/**
 * The package with the file of a judge out of the release that the round names, in the place of its own, and with the program of that judge: the release of an older run has none, or another one
 * under the same name. Null: that release cannot be read, or has no such judge.
 */
export async function withJudgeOf(pkg: AgentPackage, judge: JudgeOfRound, load: (digest: string) => Promise<AgentPackage | null>): Promise<AgentPackage | null> {
  if (judge.judge === undefined) return pkg
  const from = judge.release === undefined ? pkg : await load(judge.release)
  const file: PackageJudge | null = from && fileOfJudge(from, judge)
  if (!from || !file) return null
  const { language, script } = file.code ?? {}
  const program = language && script !== undefined ? from[language][script] : undefined
  return { ...pkg, judges: { ...pkg.judges, [file.id]: file }, ...(language && program !== undefined && { [language]: { ...pkg[language], [script!]: program } }) }
}

/** How long a model that judges takes for one answer, when nobody has measured it yet. */
const GUESSED_MS = 4_000
/** The same for a program: its box begins and ends with it. */
const GUESSED_PROGRAM_MS = 500
/** Fewer of the last times say nothing about the next ones. */
const ENOUGH_TIMES = 5

export interface CostsToExpect {
  known: readonly KnownCost[]
  pricesOf: JudgingPrices
  modelOf(role: string): string | null
  load(digest: string): Promise<AgentPackage | null>
  /** A few of the chosen pieces, as a judge would see them. */
  samples: ReadonlyArray<{ work: WorkInRun; pkg: AgentPackage; /** Null: the agent wrote nothing there, so no judge is asked. */ seen: WorkOfAgent | null }>
}

/** What this judge costs for all of the work at which it looks, one after the other. `usd` null: nobody can say it, for want of a price or because no piece of the work could be read now. */
export async function expectedOf(one: JudgeOfWork, { known, pricesOf, modelOf, load, samples }: CostsToExpect, signal: AbortSignal): Promise<{ usd: number | null; hasPrice: boolean; ms: number; works: number }> {
  const works = one.looksAt.reduce((sum, { works: count }) => sum + count, 0)
  /** What is known of it at one agent, with the model that it has now. */
  const lastOf = (at: JudgeOfWork['looksAt'][number], asks: string | null): KnownCost | undefined => known.find((row) => row.package === at.package && row.agent === at.agent && row.judge === one.key && row.model === asks)
  if (one.role === null) {
    // a check needs no time that anybody notices, a program needs a box each time
    const usual = one.program === null ? 0 : GUESSED_PROGRAM_MS
    return { usd: 0, hasPrice: true, ms: one.looksAt.reduce((sum, at) => sum + at.works * (lastOf(at, null)?.eachMs ?? usual), 0), works }
  }
  const { role } = one
  const model = modelOf(role)
  const price = model === null ? null : await pricesOf(role)
  if (price === null) return { usd: null, hasPrice: false, ms: works * GUESSED_MS, works }
  const { prices, thinks } = price
  /** One question of this judge about one piece, as it would go to the model. */
  const ask = async ({ work, pkg, seen }: CostsToExpect['samples'][number]): Promise<number | null> => {
    if (!seen) return 0
    const own = await withJudgeOf(pkg, one.judge, load)
    if (!own) return null
    const { models, usd } = countingModels((length) => Number(costOf(prices, usageOf(length, thinks))))
    const { runId, caseId, agent, workflow, kind } = work
    // nothing leaves here, so nothing has to be looked at before it does
    const content = { check: async ({ value }: { value: unknown }) => ({ verdict: 'pass', value }), reveal: async ({ value }: { value: unknown }) => ({ value }) } as never
    const isThere = await judgeWork(own, one.judge, seen, { areaId: '', caseId, runId, agent, workflow, kind, models, modelOf, content, judgeByProgram: () => Promise.reject(new Error('No program is asked for its cost.')) }, signal).then(({ problem }) => problem !== 'does_not_fit' && problem !== 'nothing_there', () => false)
    return isThere ? usd() : 0
  }
  const average = (numbers: readonly number[]): number | null => (numbers.length === 0 ? null : numbers.reduce((sum, number) => sum + number, 0) / numbers.length)
  const asked = await Promise.all(samples.filter(({ work }) => one.looksAt.some((at) => at.package === work.package && at.agent === work.agent && at.kinds.includes(work.kind))).map(async (sample) => ({ of: sample.work, usd: await ask(sample) })))
  const each = one.looksAt.map((at) => {
    const last = lastOf(at, model)
    const counted = average(asked.filter(({ of }) => of.package === at.package && of.agent === at.agent).flatMap(({ usd }) => (usd === null ? [] : [usd])))
    return { works: at.works, usd: last && last.times >= ENOUGH_TIMES ? last.eachUsd : counted, ms: last?.eachMs ?? null }
  })
  // of an agent of which no run was looked at, what the others say
  const [usual, usualMs] = [average(each.flatMap(({ usd }) => (usd === null ? [] : [usd]))), average(each.flatMap(({ ms }) => (ms === null ? [] : [ms]))) ?? GUESSED_MS]
  if (usual === null) return { usd: null, hasPrice: true, ms: works * usualMs, works }
  return { usd: each.reduce((sum, { works: count, usd }) => sum + count * (usd ?? usual), 0), hasPrice: true, ms: each.reduce((sum, { works: count, ms }) => sum + count * (ms ?? usualMs), 0), works }
}

const usageOf = (characters: number, thinks: boolean): ModelUsage => ({ input: Math.ceil(characters / CHARACTERS_OF_TOKEN), output: thinks ? TOKENS_SAID.afterThinking : TOKENS_SAID.atOnce, cacheRead: 0, cacheWrite: 0, estimated: true })
/** Counts what would go to a model, and answers nothing. */
function countingModels(costs: (characters: number) => number): { models: Pick<ModelClient, 'call'>; usd(): number } {
  let usd = 0
  return {
    usd: () => usd,
    models: {
      call: async ({ instructions, messages }) => {
        usd += costs(instructions.length + messages.reduce((sum, message) => sum + ('text' in message ? message.text.length : 0), 0))
        return { kind: 'failed', code: 'counted', message: 'Nobody was asked.', costUsd: '0' } as never
      },
    },
  }
}
