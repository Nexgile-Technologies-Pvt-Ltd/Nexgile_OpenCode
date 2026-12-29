/**
 * What becomes one agent, for each workflow that a test starts:
 *
 * - The workflow has one agent, and this one asks helpers: the supervisor does their work itself. Everything around it stays as it is.
 * - Several agents, or an agent and steps of code: one agent does the whole case. Reads, rules and actions are its tools.
 * - One agent does everything already: there is nothing to compare.
 *
 * In a package with a team, only the workflows with a team change: the question is whether the team is worth it, and not the code of others.
 */
import { canJudge } from '../places/index.ts'
import { type AgentPackage, type PackageTest, walkSteps, type Workflow, workflowsOf } from '../schema/index.ts'
import { agentsAtWork, agentsOfSteps, teamsOf } from './at-work.ts'
import { aloneInCase } from './alone-in-case.ts'
import { Impossible, type NotPossible } from './impossible.ts'
import { withoutHelpers } from './without-helpers.ts'

export type OneAgent =
  /** `notes`: what is different from the team, beside the number of agents. `leftOut`: workflows for which it was not possible. */
  | { ok: true; package: AgentPackage; notes: string[]; leftOut: NotPossible[] }
  | { ok: false; code: 'one_agent_already' | 'not_possible'; message: string; leftOut: NotPossible[] }

/** The package with one agent in the place of several, and with those of its tests that both can run. */
export function oneAgentOf(pkg: AgentPackage): OneAgent {
  let made: AgentPackage = pkg
  const notes = new Set<string>()
  const leftOut: NotPossible[] = []
  /** The steps that an agent does now, by its workflow: a test may answer them. */
  const replaced = new Map<string, { steps: Set<string>; by: string }>()
  const changed = new Set<string>()

  const change = (workflow: Workflow): void => {
    const agents = agentsOfSteps(pkg, [workflow])
    if (agents.length === 0) return
    const [first] = agents
    try {
      const other = agentsAtWork(pkg, workflow.id).flatMap((id) => pkg.agents[id]!.team?.helpers ?? []).find((helper) => helper.package !== undefined)
      if (other) throw new Impossible('other_package', `An agent of the package "${other.package}" helps here ("${other.agent}"), and what it does stands in that package.`)
      if (agents.length === 1 && first!.team) {
        const { agent, notes: more } = withoutHelpers(pkg, first!)
        made = { ...made, agents: { ...made.agents, [agent.id]: agent } }
        more.forEach((note) => notes.add(note))
      } else if (agents.length > 1 || first!.team || hasCode(workflow)) {
        const alone = aloneInCase(pkg, workflow)
        made = alone.into(made)
        alone.notes.forEach((note) => notes.add(note))
        replaced.set(workflow.id, { steps: alone.steps, by: alone.step })
      } else return
      changed.add(workflow.id)
    } catch (error) {
      if (!(error instanceof Impossible)) throw error
      leftOut.push({ workflow: workflow.id, code: error.code, message: error.message })
    }
  }

  const teams = teamsOf(pkg)
  const isAbout = (workflow: string) => teams.length === 0 || teams.includes(workflow)
  const started = new Set(Object.values(pkg.tests).flatMap(({ workflow }) => (workflow !== undefined && isAbout(workflow) ? [workflow] : [])))
  for (const workflow of new Set([...started].flatMap((id) => [...workflowsOf(pkg.workflows, id).values()]))) change(workflow)

  const impossible = new Set(leftOut.map(({ workflow }) => workflow))
  const tests = Object.values(pkg.tests).filter(({ workflow }) => {
    if (workflow === undefined || !isAbout(workflow)) return false
    const all = [...workflowsOf(pkg.workflows, workflow).keys()]
    return all.some((id) => changed.has(id)) && !all.some((id) => impossible.has(id))
  })
  if (tests.length === 0) {
    if (leftOut.length > 0) return { ok: false, code: 'not_possible', message: leftOut.map(({ message }) => message).join(' '), leftOut }
    return { ok: false, code: 'one_agent_already', message: teams.length > 0 ? 'No test starts a workflow in which several agents work, so there is nothing to compare.' : 'One agent does all the work already.', leftOut }
  }
  const alike = tests.map((test) => judgedAlone(made, answered(pkg, test, replaced), (note) => notes.add(note)))
  return { ok: true, package: { ...made, tests: Object.fromEntries(alike.map((test) => [test.id, test])) }, notes: [...notes], leftOut }
}

/** Whether code does something in this workflow beside starting agents and choosing the way. */
function hasCode(workflow: Workflow): boolean {
  let has = false
  walkSteps(workflow, ({ kind }) => {
    if (!['agent', 'choose', 'end'].includes(kind)) has = true
  })
  return has
}

/** People answer the one agent now, where they answered a step that it does itself. */
function answered(pkg: AgentPackage, test: PackageTest, replaced: ReadonlyMap<string, { steps: Set<string>; by: string }>): PackageTest {
  if (!test.answers) return test
  const here = [...workflowsOf(pkg.workflows, test.workflow!).keys()].flatMap((id) => replaced.get(id) ?? [])
  return { ...test, answers: test.answers.map((answer) => ({ ...answer, step: here.find(({ steps }) => steps.has(answer.step))?.by ?? answer.step })) }
}

/** A judge that looks at what a step of the team wrote has nothing to look at when one agent does the case. The test goes on without it. */
function judgedAlone(made: AgentPackage, written: PackageTest, tell: (note: string) => void): PackageTest {
  const test = withoutGroups(written, tell)
  const { judges } = test.expect
  if (!judges) return test
  const left = judges.filter(({ judge, of }) => {
    const place = of ?? (judge !== undefined && Object.hasOwn(made.judges, judge) ? made.judges[judge]!.of : undefined)
    if (canJudge(place, test, made)) return true
    tell(`Nobody judges ${place} of the one agent in "${test.id}": it stands in a step of the team.`)
    return false
  })
  if (left.length === judges.length) return test
  const { judges: _, ...expect } = test.expect
  return { ...test, expect: { ...expect, ...(left.length > 0 && { judges: left }) } }
}

/** Whether groups of people are treated alike is asked of the team, which is what a release brings. */
function withoutGroups(test: PackageTest, tell: (note: string) => void): PackageTest {
  const { alike, ...expect } = test.expect
  if (!alike) return test
  tell(`"${test.id}" compares no groups of people with the one agent.`)
  return { ...test, expect }
}
