/**
 * What a judge of real work looks at in a test of the same case. In real work it looked at what one agent wrote. A test runs the whole workflow, and
 * the end of that can hold less of it, or something else. So the test says at which step the judge looks, and whoever reads it sees that too.
 */
import { canJudge, checkPlace, judgedPlace } from '@nexgile/agent-spec/places'
import { answerFieldOf, judgeNeedsKnown, judgeOf, needsAnswer } from '@nexgile/agent-spec/judges'
import { writeReference } from '@nexgile/agent-spec/expr'
import { type AgentPackage, agentOfStep, type Judged, type PackageJudge, type PackageTest, walkSteps } from '@nexgile/agent-spec/schema'
import { withoutAttempt } from './evidence.ts'

/** A run in which an agent was judged, with its steps in their order. */
export interface JudgedWork {
  /** The package with which it ran: another version can have other steps. */
  ran: AgentPackage
  workflow: string
  steps: ReadonlyArray<{ key: string; step: string }>
  agent: string
}

const testOf = (what: Pick<PackageTest, 'agent' | 'workflow'>): PackageTest => ({ id: 'case', title: 'Case', input: {}, expect: {}, ...what }) as PackageTest

/** It looks at the calls of the agents, and at no answer. */
export function looksAtCalls(file: PackageJudge): boolean {
  const how = judgeOf(file)
  return how?.kind === 'program' && !needsAnswer(how.check)
}

/** `pkg`: the package of the test. Null: no test can say it, as of one letter of a list, or of a step that this version has no more. */
export function judgedInTest(pkg: AgentPackage, file: PackageJudge, { ran, workflow, steps, agent }: JudgedWork): Judged | null {
  // what it looks at is a field of what the whole workflow gives, and no agent writes it
  if (looksAtCalls(file) || !canJudge(file.of, testOf({ agent }), ran)) return { judge: file.id }
  const agents = new Map<string, { kind: string; agent: string | null }>()
  if (Object.hasOwn(ran.workflows, workflow)) walkSteps(ran.workflows[workflow]!, (step) => void agents.set(step.id, { kind: step.kind, agent: agentOfStep(step) }))
  // it can have worked several times: the last one stands for them, as in real work
  const last = steps.findLast(({ step }) => agents.get(step)?.agent === agent)
  if (!last || withoutAttempt(last.key) !== last.step) return null
  const field = answerFieldOf(agents.get(last.step)!.kind)
  const answer = (path: readonly string[]): string => writeReference({ root: 'steps', step: last.step, path: [...(field === null ? [] : [field]), ...path] })
  const of = file.of === undefined ? answer([]) : withAnswerOf(file.of, testOf({ agent }), ran, answer)
  return canJudge(of, testOf({ workflow }), pkg) ? { judge: file.id, of } : null
}

/** Which judge of the package has judged the work of which agent. */
export interface JudgedAgent {
  judge: string
  agent: string
}

/**
 * Where the judges of every test look in a test of this run. They judge the end of a workflow, which can hold less than its agents wrote, such as the number
 * and the total of a bill without its lines. Then a judge that finds nothing there finds every such test wrong. So one that has judged the work of an agent
 * looks at the same in the test. Of all others, and of a workflow without an output of its own, nothing has to be said.
 */
export function placesOfJudges(pkg: AgentPackage, { ran, workflow, steps }: Omit<JudgedWork, 'agent'>, judged: readonly JudgedAgent[]): Judged[] {
  if (!Object.hasOwn(pkg.workflows, workflow) || pkg.workflows[workflow]!.output === undefined) return []
  const places = judged.flatMap(({ judge, agent }) => {
    const file = Object.hasOwn(pkg.judges, judge) ? pkg.judges[judge]! : null
    if (file?.for !== 'every_test' || judgeNeedsKnown(file)) return []
    const at = judgedInTest(pkg, file, { ran, workflow, steps, agent })
    return at?.of === undefined ? [] : [at]
  })
  return [...new Map(places.map((at) => [JSON.stringify([at.judge, at.of]), at])).values()].sort((a, b) => (`${a.judge} ${a.of}` < `${b.judge} ${b.of}` ? -1 : 1))
}

/** The same words, with the step in the place of the output. */
function withAnswerOf(of: string, test: PackageTest, pkg: AgentPackage, answer: (path: readonly string[]) => string): string {
  const { references } = checkPlace(judgedPlace(of, test, pkg)!)
  return references.toSorted((a, b) => b.from - a.from).reduce((text, { reference, from, to }) => (reference.root === 'output' ? `${text.slice(0, from)}${answer(reference.path)}${text.slice(to)}` : text), of)
}
