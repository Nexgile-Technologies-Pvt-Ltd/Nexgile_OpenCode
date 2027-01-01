/** One judge looks at the work of an agent: a run, an answer, a whole conversation or one call of a tool (QUA-2, EVA-3). It is asked as in a test of the package, with nothing that is known to be right. */
import { ableKinds, type AnyJudge, judgeOf, kindsOf, readyJudge, severityOf, valuesWith, worstOf } from '@nexgile/agent-spec/judges'
import { type AgentPackage, modelLabelsOf, type PackageJudge, type PackageTest } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { ContentChecks, Decimal, Json, JsonObject, ModelClient } from '../contracts/index.ts'
import type { JudgedByProgram, ProgramToJudge } from '../code/index.ts'
import { type Judge, judgeRun, modelJudge } from '../evals/index.ts'
import type { NewScore } from '../store/index.ts'
import type { JudgeOfSetting } from './setting.ts'
import type { Sides, WorkOfAgent } from './work-of-run.ts'

/** `none`: this judge has no result for this run, and asking again changes nothing. */
export type SaidOfWork = Omit<NewScore, 'judge' | 'model' | 'reason' | 'costUsd'> & { reason: string | null; costUsd: Decimal }

/** Why there is no result, when that can pass: nobody writes a score down for it, and the run is judged later. An area that has no box is another thing: a judge that is a program says so once, and the others go on. */
export const PASSES = new Set(['judge_away', 'no_judge', 'box_away'])

/** The file of a judge, wherever it stands, with the values that the setting has for it. Null: this release has no such judge. */
export function fileOfJudge(pkg: Pick<AgentPackage, 'judges'>, { judge, ready, version, values }: JudgeOfSetting): PackageJudge | null {
  if (judge !== undefined) {
    const file = Object.hasOwn(pkg.judges, judge) ? pkg.judges[judge]! : null
    return file?.code?.values && values ? { ...file, code: { ...file.code, values: valuesWith(file.code.values, values) } } : file
  }
  const found = readyJudge(ready!, version!)
  return found && { id: found.id, title: found.title, ready: found.id, version: found.version }
}
export function howOfJudge(pkg: Pick<AgentPackage, 'judges'>, setting: JudgeOfSetting): AnyJudge | null {
  const file = fileOfJudge(pkg, setting)
  return file && judgeOf(file)
}

export interface JudgeWorkOptions {
  areaId: string
  caseId: string
  runId: string
  agent: string
  workflow: string
  kind: WorkKind
  /** With the money for it. */
  models: Pick<ModelClient, 'call'>
  modelOf(role: string): string | null
  content: Pick<ContentChecks, 'check' | 'reveal'>
  /** Runs a judge that is a program in its box, for this run. */
  judgeByProgram(asked: ProgramToJudge, signal: AbortSignal): Promise<JudgedByProgram>
}

const NONE = { least: 0, most: 1, goodFrom: 1 }
const none = (title: string, problem: string): SaidOfWork => ({ title, result: null, ...NONE, severity: null, problem, reason: null, costUsd: '0' })

export async function judgeWork(pkg: AgentPackage, setting: JudgeOfSetting, work: WorkOfAgent, options: JudgeWorkOptions, signal: AbortSignal): Promise<SaidOfWork> {
  const { agent, workflow, runId, areaId, kind } = options
  const file = fileOfJudge(pkg, setting)
  const how = file && judgeOf(file)
  if (!file || !how) return none(file?.title ?? setting.judge ?? setting.ready!, 'no_such_judge')
  // one answer of a conversation is not its end
  if (kind === 'answer' && how.kind === 'model' && how.atEnd) return none(how.title, 'not_at_end')
  if (!(file.real_work ? kindsOf(file) : ableKinds(file)).includes(kind)) return none(how.title, 'does_not_fit')
  // in a conversation there is one answer, and it is a text. A call has no fields of an answer either
  const { of: _, ...whole } = file
  const alone: AgentPackage = { ...pkg, judges: { [file.id]: { ...(kind === 'run' ? file : whole), for: 'every_test' } } }
  const judge = checked(modelJudge(options.models, () => areaId, options.modelOf), options)
  // a judge can look at a field of what the agent writes, or at what the whole workflow gives. Whichever has it
  for (const [test, sides] of [[{ agent }, work.agent], [{ workflow }, work.workflow]] as Array<[Pick<PackageTest, 'agent' | 'workflow'>, Sides | null]>) {
    if (!sides) continue
    const judged = await judgeRun(alone, { id: 'real-work', title: 'Real work', input: {}, expect: {}, ...test }, work.files, { evidence: async () => work.evidence, judgeByProgram: (_run, asked, stop) => options.judgeByProgram(asked, stop), reveal: async (_run, value) => (await options.content.reveal({ areaId, caseId: options.caseId, value })).value }, runId, sides, judge, signal)
    if (!judged) continue
    const [result] = judged.results
    if (!result) return none(how.title, 'nothing_there')
    const { title, least, most, goodFrom, reason, costUsd, at } = result
    // the settings of an area can call a finding worse than the package does, and never less bad
    const severity = worstOf([how.severity, setting.severity].map((one) => severityOf(one, result.result, goodFrom)))
    // the names of the fields are words that a program of the package wrote. They stand before the reason, which is kept encrypted, and not once more beside the numbers
    const { fields: _fields, ...place } = at ?? {}
    // that there is no box says everything, and a page says it in its language
    const said = judged.problem?.code === 'no_box' ? null : reason
    return { ...(Object.keys(place).length > 0 && { pointsAt: place }), title, result: result.result, least, most, goodFrom, severity, problem: result.result === null ? judged.problem!.code : null, reason: said, costUsd }
  }
  return none(how.title, 'does_not_fit')
}

export const labelsOfJudge = (pkg: AgentPackage): string[] => modelLabelsOf(Object.values(pkg.agents))

/** What goes to a model that judges keeps to the rules of the area, as what goes to every other model. */
function checked(judge: Judge, { areaId, caseId, runId, content }: JudgeWorkOptions): Pick<Judge, 'rate'> {
  return {
    async rate(input, signal) {
      const { answer, told, read, input: given, seen } = input
      const value = { answer, input: given, told, read: (read ?? []) as unknown as Json, ...(seen && { seen: seen as unknown as Json }) }
      const found = await content.check<JsonObject>({ areaId, caseId, about: { run: runId }, place: 'to_model', value, notForHarm: ['/told'], ...(input.labels?.length && { modelLabels: input.labels }) }, signal)
      if (found.verdict !== 'pass') return { kind: 'none', code: 'refused_by_rules', message: 'The rules of this area do not let it go to a model.', asked: 0, costUsd: '0' }
      const clean = found.value as unknown as typeof value
      return judge.rate({ ...input, answer: clean.answer, input: clean.input, told: clean.told, read: read && (clean.read as unknown as typeof read), ...(seen && { seen: clean.seen as unknown as typeof seen }) }, signal)
    },
  }
}
