/** What a judge of a package asks and how it counts, wherever its words stand: in the file, or in the program for a ready one. */
import { agentsAtWork, helpersOf } from '../one-agent/at-work.ts'
import { canJudge } from '../places/index.ts'
import { type AgentPackage, goodFromOf, type JudgeCheck, type JudgeExample, type JudgeScale, type JudgeSees, type Judged, type PackageJudge, type PackageTest, rangeOfScale, testedBy } from '../schema/index.ts'
import { readyJudge } from './ready.ts'

/** The role of the model that judges, when the package says no other one. */
export const JUDGE_ROLE = 'judge'

export interface ModelJudge {
  kind: 'model'
  id: string
  title: string
  version: number | null
  question: string
  scale: JudgeScale
  goodFrom: number
  sees: readonly JudgeSees[]
  examples: readonly JudgeExample[]
  needsKnown: boolean
  empty: 'worst' | 'best'
  role: string
  /** How many are asked. With two, a third one follows when they differ. */
  judges: 1 | 2
  mayBeWriter: boolean
  /** The sentences are held against the sources one by one, and the result is counted (SAF-5). */
  bySentences?: true
}
export interface ProgramJudge {
  kind: 'program'
  id: string
  title: string
  version: number | null
  check: JudgeCheck
}
export type AnyJudge = ModelJudge | ProgramJudge

/** Null: the program does not know this version of a ready judge. A newer program does. */
export function judgeOf(judge: PackageJudge): AnyJudge | null {
  const { id, title, version = null } = judge
  if (judge.check) return { kind: 'program', id, title, version, check: judge.check }
  const own = { kind: 'model' as const, id, title, version, role: judge.model ?? JUDGE_ROLE, judges: (judge.judges ?? 1) as 1 | 2, mayBeWriter: judge.own_model === 'allowed' }
  if (judge.ready === undefined) {
    const scale = judge.scale!
    return { ...own, question: judge.question!, scale, goodFrom: goodFromOf(scale, judge.good_from), sees: judge.sees ?? ['input'], examples: judge.examples ?? [], needsKnown: false, empty: 'worst' }
  }
  const ready = readyJudge(judge.ready, version ?? 1)
  if (!ready) return null
  const { most } = rangeOfScale(ready.scale)
  return { ...own, question: ready.question, scale: ready.scale, goodFrom: Math.min(judge.good_from ?? ready.goodFrom, most), sees: ready.sees, examples: ready.examples, needsKnown: ready.needsKnown === true, empty: ready.empty, ...(ready.bySentences && { bySentences: true as const }) }
}

/** What is judged in one test. */
export interface Judgement {
  /** Null for a check that stands in the test itself. */
  judge: string | null
  /** The test asks for it. Else the judge judges every test. */
  isNamed: boolean
  check: JudgeCheck | null
  of: string | null
  /** Where `of` stands: in this test, or in the file of the judge. */
  ofIsOwn: boolean
  known: string | null
  goodFrom: number | null
}

/** A rule or an action alone has no agent, so nobody wrote anything there. */
const hasAgent = (test: PackageTest): boolean => ['workflow', 'agent'].includes(testedBy(test).kind)

/** Whether the agents of this test have the tools that a program looks for. Nobody can use one that they do not have. */
function hasTools(judge: PackageJudge, test: PackageTest, pkg: AgentPackage): boolean {
  const { check } = judge
  const wanted = check?.kind === 'tool' ? [check.tool] : check?.kind === 'order' ? check.tools : []
  if (wanted.length === 0) return true
  const { kind, id } = testedBy(test)
  const agent = kind === 'agent' && Object.hasOwn(pkg.agents, id) ? pkg.agents[id]! : null
  const agents = agent ? [agent, ...helpersOf(pkg, agent)] : agentsAtWork(pkg, id).map((one) => pkg.agents[one]!)
  const has = new Set(agents.flatMap(({ tools, team }) => [...tools, ...(team?.tools ?? [])]).map((tool) => tool.replace(/^[a-z]+:/, '')))
  return wanted.every((tool) => has.has(tool))
}

/**
 * Everything that this test asks for, in its order, and then the judges of every test. One that the test names is not asked a second time,
 * and one that looks at a field or at a tool judges only the tests whose output has this field, and whose agents have this tool.
 */
export function judgementsOf(test: PackageTest, pkg: AgentPackage): Judgement[] {
  const { judges } = pkg
  const named = (test.expect.judges ?? []).map(({ judge, check, of, known, good_from: goodFrom }: Judged): Judgement => {
    const file = judge === undefined ? undefined : judges[judge]
    return { judge: judge ?? null, isNamed: true, check: check ?? null, of: of ?? file?.of ?? null, ofIsOwn: of !== undefined, known: known ?? null, goodFrom: goodFrom ?? null }
  })
  if (!hasAgent(test)) return named
  const all = Object.values(judges).filter((judge) => judge.for === 'every_test' && !named.some((one) => one.judge === judge.id) && !judgeNeedsKnown(judge) && canJudge(judge.of, test, pkg) && hasTools(judge, test, pkg))
  return [...named, ...all.map((judge): Judgement => ({ judge: judge.id, isNamed: false, check: null, of: judge.of ?? null, ofIsOwn: false, known: null, goodFrom: null }))]
}

/** It compares with a known answer, and only a test that names it can give one. */
export function judgeNeedsKnown(judge: PackageJudge): boolean {
  if (judge.ready === undefined) return false
  return readyJudge(judge.ready, judge.version ?? 1)?.needsKnown === true
}
