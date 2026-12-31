/** What a judge of a package asks and how it counts, wherever its words stand: in the file, or in the program for a ready one. */
import { agentsAtWork, helpersOf } from '../one-agent/at-work.ts'
import { canJudge } from '../places/index.ts'
import { type Agent, type AgentPackage, goodFromOf, type JudgeCheck, type JudgeCode, type JudgeExample, type JudgeScale, type JudgeSees, type JudgeSeverity, type Judged, type PackageJudge, type PackageTest, rangeOfScale, type ScriptLimits, testedBy, USUAL_SCRIPT_LIMITS } from '../schema/index.ts'
import { isReadyCheck, type JudgeNeeds, readyJudge } from './ready.ts'
import { type JudgeNames, seesWork } from './seen.ts'
import { hasFor } from './fits.ts'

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
  empty: 'worst' | 'best' | 'ask'
  role: string
  /** How many are asked. With two, a third one follows when they differ. */
  judges: 1 | 2
  mayBeWriter: boolean
  /** The sentences are held against the sources one by one, and the result is counted (SAF-5). */
  bySentences?: true
  /** It says which call, message or sentence decides its result. */
  names?: readonly JudgeNames[]
  /** Its reason says only the kind and the place of what it found. */
  keepsValues?: true
  /** What is judged is all that the program says and does in the conversation, and not its last answer. */
  wholeTalk?: true
  /** Only when the conversation is over. */
  atEnd?: true
  needs?: JudgeNeeds
  /** As its file says. Left out: nobody says how bad a result is. */
  severity?: JudgeSeverity
}
export interface ProgramJudge {
  kind: 'program'
  id: string
  title: string
  version: number | null
  check: JudgeCheck
  needs?: JudgeNeeds
  severity?: JudgeSeverity
}
/** A program of the package (EVA-5): it sees what a model would see, counts on a scale of its own, and asks no model. */
export interface CodeJudge {
  kind: 'code'
  id: string
  title: string
  version: number | null
  language: JudgeCode['language']
  /** Its file in `scripts/`. */
  script: string
  values: NonNullable<JudgeCode['values']>
  limits: Required<ScriptLimits>
  scale: JudgeScale
  goodFrom: number
  sees: readonly JudgeSees[]
  needs?: JudgeNeeds
  severity?: JudgeSeverity
}
export type AnyJudge = ModelJudge | ProgramJudge | CodeJudge

/** Null: the program does not know this version of a ready judge. A newer program does. */
export function judgeOf(judge: PackageJudge): AnyJudge | null {
  const { id, title, version = null } = judge
  const bad = judge.severity && { severity: judge.severity }
  if (judge.check) return { kind: 'program', id, title, version, check: judge.check, ...bad }
  if (judge.code) {
    const { language, script, values = {}, limits } = judge.code
    const scale = judge.scale ?? 'yes_no'
    return { kind: 'code', id, title, version, language, script, values, limits: { ...USUAL_SCRIPT_LIMITS, ...limits }, scale, goodFrom: goodFromOf(scale, judge.good_from), sees: judge.sees ?? ['input'], ...bad }
  }
  const own = { kind: 'model' as const, id, title, version, role: judge.model ?? JUDGE_ROLE, judges: (judge.judges ?? 1) as 1 | 2, mayBeWriter: judge.own_model === 'allowed', ...bad }
  if (judge.ready === undefined) {
    const scale = judge.scale!
    const names = judge.sees && namesOf(judge.sees)
    return { ...own, question: judge.question!, scale, goodFrom: goodFromOf(scale, judge.good_from), sees: judge.sees ?? ['input'], examples: judge.examples ?? [], needsKnown: false, empty: judge.sees && seesWork(judge.sees) ? 'ask' : 'worst', ...(names && names.length > 0 && { names }) }
  }
  const ready = readyJudge(judge.ready, version ?? 1)
  if (!ready) return null
  if (isReadyCheck(ready)) return { kind: 'program', id, title, version, check: ready.check, ...(ready.needs && { needs: ready.needs }), ...bad }
  const { most } = rangeOfScale(ready.scale)
  return { ...own, question: ready.question, scale: ready.scale, goodFrom: Math.min(judge.good_from ?? ready.goodFrom, most), sees: ready.sees, examples: ready.examples, needsKnown: ready.needsKnown === true, empty: ready.empty, ...(ready.bySentences && { bySentences: true as const }), ...(ready.names && { names: ready.names }), ...(ready.keepsValues && { keepsValues: true as const }), ...(ready.group === 'talks' && { wholeTalk: true as const }), ...(ready.atEnd && { atEnd: true as const }), ...(ready.needs && { needs: ready.needs }) }
}

/** A judge of a package that reads the calls or the conversation can say which one it means. */
const namesOf = (sees: readonly JudgeSees[]): JudgeNames[] => [...(sees.includes('calls') || sees.includes('searches') ? ['call' as const] : []), ...(sees.includes('talk') ? ['message' as const] : [])]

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

/** The agents that work in this test, with the helpers of a single one. */
function agentsOf(test: PackageTest, pkg: AgentPackage): Agent[] {
  const { kind, id } = testedBy(test)
  if (kind !== 'agent') return agentsAtWork(pkg, id).map((one) => pkg.agents[one]!)
  const agent = Object.hasOwn(pkg.agents, id) ? pkg.agents[id]! : null
  return agent ? [agent, ...helpersOf(pkg, agent)] : []
}

/** What the judge looks at and the agents of this test do not have: tools, a search, a conversation, a way to a person. Null: they have it. */
export function missingFor(judge: PackageJudge, test: PackageTest, pkg: AgentPackage): JudgeNeeds | null {
  const needs = judgeOf(judge)?.needs
  return needs === undefined || hasFor(needs, agentsOf(test, pkg), pkg) ? null : needs
}

/** Whether the agents of this test have what the judge looks at, also the tools that a program looks for. Nobody can use what they do not have. */
function hasTools(judge: PackageJudge, test: PackageTest, pkg: AgentPackage): boolean {
  if (missingFor(judge, test, pkg) !== null) return false
  const { check } = judge
  const wanted = check?.kind === 'tool' ? [check.tool] : check?.kind === 'order' ? check.tools : []
  if (wanted.length === 0) return true
  const has = new Set(agentsOf(test, pkg).flatMap(({ tools, team }) => [...tools, ...(team?.tools ?? [])]).map((tool) => tool.replace(/^[a-z]+:/, '')))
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
  const ready = readyJudge(judge.ready, judge.version ?? 1)
  return ready !== null && !isReadyCheck(ready) && ready.needsKnown === true
}
