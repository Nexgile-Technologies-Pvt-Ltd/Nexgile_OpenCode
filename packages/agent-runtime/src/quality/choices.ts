/** Which judges can look at the real work of an agent, and what one of its runs is going to cost (QUA-2). Whoever turns it on chooses among them. */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { type AnyJudge, judgementsOf, judgeNeedsKnown, judgeOf, type JudgeProposal, kindsOf, proposeJudges, READY, READY_SEVERITIES, severityScale, type SeverityScale } from '@nexgile/agent-spec/judges'
import { type AgentPackage, type JudgeSeverity, type JudgeValues, type PackageJudge, type PackageTest, rangeOfScale, type ReadyJudgeId, type ScriptLanguage } from '@nexgile/agent-spec/schema'
import { WORK_KINDS, type WorkKind } from '@nexgile/agent-spec/work-kinds'
import { judgingCost, type JudgingPrices } from '../evals/index.ts'
import { fileOfJudge } from './judge-work.ts'
import type { JudgeOfSetting } from './setting.ts'

/** What a result can be, and from which one on it is good. */
export interface ScaleOfJudge extends SeverityScale {
  most: number
}
export const scaleOfJudge = (how: AnyJudge): ScaleOfJudge => ({ ...severityScale(how), most: how.kind === 'program' ? 1 : rangeOfScale(how.scale).most })

/** Whether it fits this agent, and why (EVA-2). */
export type Fits = Pick<JudgeProposal, 'state' | 'why' | 'what' | 'count'>
const fitsOf = ({ state, why, what, count }: JudgeProposal): Fits => ({ state, why, what, count })

export interface JudgeChoice {
  judge: JudgeOfSetting
  /** Which work of this agent it can look at (EVA-3). */
  kinds: WorkKind[]
  title: string
  about: string | null
  /** The role of the model that is asked. Null: a program looks at it, and it costs nothing. */
  role: string | null
  /** A program of the package (EVA-5): it needs a sealed box, and these are its own values as its file has them. Null: another kind of judge. */
  program: { language: ScriptLanguage; values: JudgeValues } | null
  scale: ScaleOfJudge
  /** What the file of the package says about how bad a result is. Null: nothing, or it is a ready one. */
  severity: JudgeSeverity | null
  /** What a ready one begins with. */
  proposed: JudgeSeverity | null
  /** Null: a judge that the package has made itself. Whoever wrote it knows what it is for. */
  fits: Fits | null
}
/** A ready judge that has nothing to look at here. */
export interface NotForAgent extends Pick<Fits, 'what' | 'count'> {
  ready: ReadyJudgeId
  title: string
  /** The sentence of the proposal, or why it does not look at real work: `needs_known` or `at_end`. */
  why: Fits['why'] | 'needs_known' | 'at_end'
}

/** Real work as a test that expects nothing: of the agent, and of each workflow in which it works. */
const asTests = (agent: string, workflows: readonly string[]): PackageTest[] => [{ agent }, ...workflows.map((workflow) => ({ workflow }))].map((one, index) => ({ id: `real-work-${index}`, title: 'Real work', input: {}, expect: {}, ...one }))
const alone = (pkg: AgentPackage, agent: string, file: PackageJudge): AgentPackage => {
  const { of: _, ...whole } = file
  // in a conversation there is one answer, and it is a text
  return { ...pkg, judges: { [file.id]: { ...(pkg.agents[agent]?.chat ? whole : file), for: 'every_test' } } }
}
/** The tools of its own that it can call, each once. */
export const toolsOfAgent = (file: AgentPackage['agents'][string] | undefined): string[] => [...new Set([...(file?.tools ?? []), ...(file?.team?.tools ?? [])])].filter((tool) => tool.startsWith('read:') || tool.startsWith('action:'))
/** What kinds of work this agent does: it answers people, works in a workflow, and calls tools. */
export function kindsOfAgent(pkg: AgentPackage, agent: string, workflows: readonly string[]): WorkKind[] {
  const file = pkg.agents[agent]
  const talks = file?.chat !== undefined
  const does: Record<WorkKind, boolean> = {
    // one that nobody can write to works for somebody, also when no workflow of its own package names it
    run: !talks || workflows.some((id) => chatAgentOf(id) === null), answer: talks, talk: talks,
    call: toolsOfAgent(file).length > 0,
  }
  return WORK_KINDS.filter((kind) => does[kind])
}
/** Of these, what this judge has something to look at. */
function kindsFor(pkg: AgentPackage, agent: string, workflows: readonly string[], file: PackageJudge): WorkKind[] {
  const how = judgeOf(file)
  if (!how || judgeNeedsKnown(file)) return []
  const [own, able] = [kindsOfAgent(pkg, agent, workflows), kindsOf(file)]
  const [alike, ...inWorkflows] = asTests(agent, workflows.filter((id) => chatAgentOf(id) === null))
  const sees = (tests: readonly PackageTest[]): boolean => tests.some((test) => judgementsOf(test, alone(pkg, agent, file)).length > 0)
  const has: Record<WorkKind, () => boolean> = {
    // of an answer, a field of what a workflow gives says nothing
    run: () => sees(own.includes('answer') ? inWorkflows : [alike!, ...inWorkflows]), answer: () => sees([alike!]), talk: () => sees([alike!]), call: () => sees([alike!, ...inWorkflows]),
  }
  return own.filter((kind) => able.includes(kind) && has[kind]())
}

/** The judges of the package first, and then the ready ones in their newest version. One that compares with a known answer is not here: of a real case nobody has written it down. */
export function judgesFor(pkg: AgentPackage, agent: string, workflows: readonly string[]): JudgeChoice[] {
  const proposals = new Map(proposalsFor(pkg, agent).map((one) => [one.ready, one]))
  const choice = (judge: JudgeOfSetting, file: PackageJudge, how: AnyJudge, about: string | null): JudgeChoice[] => {
    const kinds = kindsFor(pkg, agent, workflows, file)
    if (kinds.length === 0) return []
    const proposal = judge.ready && proposals.get(judge.ready)
    return [{
      judge, kinds, title: how.title, about, role: how.kind === 'model' ? how.role : null, program: how.kind === 'code' ? { language: how.language, values: how.values } : null, scale: scaleOfJudge(how), severity: file.severity ?? null, proposed: judge.ready ? READY_SEVERITIES[judge.ready] : null, fits: proposal ? fitsOf(proposal) : null,
    }]
  }
  const own = Object.values(pkg.judges).flatMap((file) => {
    const how = judgeOf(file)
    return how ? choice({ judge: file.id }, file, how, file.description ?? file.question ?? null) : []
  })
  const ready = READY.flatMap(({ id, version, about }) => {
    const judge = { ready: id, version }
    const file = fileOfJudge(pkg, judge)!
    return choice(judge, file, judgeOf(file)!, about)
  })
  // the ones that fit best first, and those that see nothing last
  const place = new Map([...proposals.keys()].map((id, index) => [id, index]))
  return [...own, ...ready.toSorted((a, b) => place.get(a.judge.ready!)! - place.get(b.judge.ready!)!)]
}
const proposalsFor = (pkg: AgentPackage, agent: string): JudgeProposal[] => proposeJudges({ ...pkg, agents: pkg.agents[agent] ? { [agent]: pkg.agents[agent] } : {} })

/** The ready judges that cannot look at the real work of this agent, each with the reason: whoever misses one finds it. */
export function notFor(pkg: AgentPackage, agent: string, workflows: readonly string[]): NotForAgent[] {
  const able = new Set(judgesFor(pkg, agent, workflows).map(({ judge }) => judge.ready))
  return proposalsFor(pkg, agent).filter(({ ready }) => !able.has(ready)).map(({ ready, state, why, what, count }) => {
    const { title, version } = READY.find(({ id }) => id === ready)!
    const file = fileOfJudge(pkg, { ready, version })!
    return { ready, title, what, count, why: state === 'nothing' ? why : judgeNeedsKnown(file) ? 'needs_known' : 'at_end' }
  })
}

/** What a judge costs for one piece of work of this kind, in US dollars, worked out from the words. Null: nobody knows the price of its model. */
export async function costOfJudging(pkg: AgentPackage, agent: string, workflows: readonly string[], judge: JudgeOfSetting, pricesOf: JudgingPrices, kind: WorkKind = 'run'): Promise<number | null> {
  const file = fileOfJudge(pkg, judge)
  const own = file && alone(pkg, agent, file)
  const test = own && asTests(agent, workflows).find((one) => judgementsOf(one, own).length > 0)
  if (!test) return 0
  const [cost] = await judgingCost(own, [test], pricesOf, kind)
  return cost ? cost.each : 0
}
