/**
 * The four kinds of real work on the page Quality (EVA-3): a run, one answer, a whole conversation, one call of a tool. What is chosen of each, and the calls of each tool side by side.
 * docs/agents/quality.md is the page.
 */
import { howOfJudge, type JudgeOfSetting, type LotOfSetting, lotsOf, type Quality, round1 } from '@nexgile/agent-runtime/quality'
import { type KindDayRow, type listJudgesOfTools, type QualityJudgeDays, type ReasonGroup, timeOfPart } from '@nexgile/agent-runtime/store'
import type { AnyJudge } from '@nexgile/agent-spec/judges'
import { type AgentPackage, SEVERITIES } from '@nexgile/agent-spec/schema'
import { WORK_KINDS, type WorkKind } from '@nexgile/agent-spec/work-kinds'
import { z } from 'zod'

export const Kind = z.enum(WORK_KINDS)
export const isPiece = (kind: WorkKind | undefined): kind is 'talk' | 'call' => kind === 'talk' || kind === 'call'

/** `read:get-invoice`, `action:book-refund`. */
export const ToolOfCall = z.string().regex(/^(read|action):[^\s~]{1,200}$/, 'is a tool as "read:get-invoice" or "action:book-refund"')
export const titleOfTool = (pkg: Pick<AgentPackage, 'reads' | 'actions'> | undefined, tool: string): string => {
  const [kind = '', id = ''] = [tool.slice(0, tool.indexOf(':')), tool.slice(tool.indexOf(':') + 1)]
  const found = kind === 'action' ? pkg?.actions : pkg?.reads
  return found && Object.hasOwn(found, id) ? found[id]!.title : id
}
/** A read leaves everything as it was. */
export const changesSomething = (tool: string): boolean => tool.startsWith('action:')

/** What is chosen of one kind of work. */
export const Sample = z.object({
  kind: Kind,
  /** Runs and answers can be chosen together: then both stand here. */
  covers: z.array(Kind),
  percent: z.number(), atLeast: z.int(), atMost: z.int(),
  /** What this kind may cost at most on a day, out of the money for all of them. Null: there is no such limit. */
  money: z.string().nullable(),
  /** What its judges have cost today. */
  spentToday: z.string(),
  /** After so many minutes in which nobody wrote, a conversation is over. Null: it is no conversation. */
  quietMinutes: z.int().nullable(),
  /** Which calls are looked at. Null: it is no call. */
  only: z.enum(['all', 'changes', 'failed']).nullable(),
})
/** `run`, `answer`, `talk`, `call`, as the tabs of the page stand. */
export const samplesOf = (setting: Quality, spentOf: (kinds: readonly WorkKind[]) => string): Array<z.input<typeof Sample> & { lot: LotOfSetting }> =>
  lotsOf(setting)
    .toSorted((a, b) => WORK_KINDS.indexOf(a.kind) - WORK_KINDS.indexOf(b.kind))
    .map(({ kind, covers, percent, atLeast, atMost, money, quietMinutes, only }, index, lots) => ({
      lot: lots[index]!, kind, covers: [...covers], percent, atLeast, atMost, money, spentToday: spentOf(covers), quietMinutes: kind === 'talk' ? quietMinutes : null, only: kind === 'call' ? only : null,
    }))

/** Why what was judged is not good, the most first. */
export const Reason = z.object({
  /** The judge, and what it is called. */
  id: z.string(), title: z.string(),
  /** Null: the judge counts in percent, and these are all of its results that are not good. */
  result: z.number().nullable(), least: z.number(), most: z.number(), goodFrom: z.number(),
  /** What this result means, as the judge has it. Null: it has no words for it. */
  means: z.string().nullable(),
  severity: z.enum(SEVERITIES).nullable(),
  times: z.int(),
})
/** `judge:<file>` of the package, or `ready:<name>@<version>`, as a setting has it. */
export function judgeOfKey(key: string): JudgeOfSetting {
  const name = key.slice(key.indexOf(':') + 1)
  if (!key.startsWith('ready:')) return { judge: name } as JudgeOfSetting
  return { ready: name.slice(0, name.lastIndexOf('@')), version: Number(name.slice(name.lastIndexOf('@') + 1)) } as JudgeOfSetting
}
const meansOf = (how: AnyJudge | null, result: number | null): string | null =>
  result !== null && (how?.kind === 'model' || how?.kind === 'code') && typeof how.scale === 'object' && 'levels' in how.scale ? how.scale.levels[result - 1] ?? null : null
/** What this result of a judge means, as its scale has it. Null: it has no words for it. */
export const meaningOf = (pkg: Pick<AgentPackage, 'judges'>, judge: JudgeOfSetting, result: number | null): string | null => meansOf(howOfJudge(pkg, judge), result)
export const reasonsIn = (groups: readonly ReasonGroup[], pkg: Pick<AgentPackage, 'judges'>): Array<z.input<typeof Reason>> =>
  groups.map(({ judge, title, ...group }) => ({ id: judge, title, ...group, means: meaningOf(pkg, judgeOfKey(judge), group.result) }))

/** The calls of one tool in these days. The shares go from 0 to 1. */
export const ToolRow = z.object({
  tool: z.string(),
  title: z.string(),
  changes: z.boolean(),
  /** It is called so rarely that on a usual day each of its calls is judged. */
  isRare: z.boolean(),
  /** So many calls there were, and so many were judged. */
  calls: z.int(), judged: z.int(),
  average: z.number().nullable(),
  /** Of the judged ones, so many that every judge found good. Null: none was judged. */
  right: z.number().nullable(),
  /** Of those that a judge has looked at for this, so many that got wrong values. Null: no judge looks for it. */
  wrongValues: z.number().nullable(),
  /** Of all calls, so many that failed. What a rule or a person did not let go is none of them. */
  failed: z.number(),
  refused: z.int(),
  /** So long took half of them at most, and 95 of 100, in milliseconds. The time in which a person was waited for does not count. Null: nobody knows. */
  middleMs: z.int().nullable(), slowMs: z.int().nullable(),
})
type SaidOfTool = Awaited<ReturnType<typeof listJudgesOfTools>>[number]
const sumOf = <T>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((sum, row) => sum + of(row), 0)

/** This judge says whether a call got the right values. */
const looksAtValues = (pkg: Pick<AgentPackage, 'judges'>, key: string): boolean => {
  const { ready, judge } = judgeOfKey(key)
  return (ready ?? (judge !== undefined && Object.hasOwn(pkg.judges, judge) ? pkg.judges[judge]!.ready : undefined)) === 'gave-the-right-values'
}
/** The most called one first. `lot`: what is chosen of the calls now. */
export function toolsOf(rows: readonly KindDayRow[], said: readonly SaidOfTool[], pkg: Pick<AgentPackage, 'judges' | 'reads' | 'actions'>, lot: Pick<LotOfSetting, 'atLeast'> | null): Array<z.input<typeof ToolRow>> {
  return [...Map.groupBy(rows, ({ tool }) => tool)].map(([tool, its]) => {
    const [calls, judged, days] = [sumOf(its, ({ runs }) => runs), sumOf(its, (row) => row.judged), new Set(its.filter(({ runs }) => runs > 0).map(({ day }) => day)).size]
    const values = said.filter((one) => one.tool === tool && looksAtValues(pkg, one.judge))
    const times = new Map<number, number>()
    for (const [ms, count] of its.flatMap((row) => row.times)) times.set(ms, (times.get(ms) ?? 0) + count)
    const [sorted, timed] = [[...times].toSorted(([a], [b]) => a - b), sumOf([...times.values()], (count) => count)]
    return {
      tool, title: titleOfTool(pkg, tool), changes: changesSomething(tool), isRare: lot !== null && days > 0 && calls / days <= Math.max(1, lot.atLeast), calls, judged,
      average: judged === 0 ? null : round1(sumOf(its, ({ sum }) => sum) / judged),
      right: judged === 0 ? null : 1 - sumOf(its, ({ low }) => low) / judged,
      wrongValues: sumOf(values, (one) => one.judged) === 0 ? null : sumOf(values, ({ low }) => low) / sumOf(values, (one) => one.judged),
      failed: calls === 0 ? 0 : sumOf(its, ({ failed }) => failed) / calls, refused: sumOf(its, ({ refused }) => refused),
      middleMs: timeOfPart(sorted, timed, 0.5), slowMs: timeOfPart(sorted, timed, 0.95),
    }
  }).filter(({ calls, judged }) => calls + judged > 0).toSorted((a, b) => b.calls - a.calls || a.title.localeCompare(b.title, 'en') || a.tool.localeCompare(b.tool, 'en'))
}

/**
 * What each judge says of an average call. Of a rare tool nearly each call is judged and of a frequent one a few in a hundred, so what a judge says of a tool counts by how often this tool was
 * called, as in the numbers of the days.
 */
export function judgesAcross(judges: readonly QualityJudgeDays[], said: readonly SaidOfTool[], rows: readonly KindDayRow[]): QualityJudgeDays[] {
  const callsOf = (tool: string) => sumOf(rows.filter((row) => row.tool === tool), ({ runs }) => runs)
  return judges.map((judge) => {
    const its = said.filter((one) => one.judge === judge.judge && one.judged > 0).map((one) => ({ ...one, calls: callsOf(one.tool) }))
    const calls = sumOf(its, (one) => one.calls)
    return calls === 0 ? judge : { ...judge, sum: (judge.judged * sumOf(its, ({ sum, judged, calls: many }) => (sum / judged) * many)) / calls }
  })
}
