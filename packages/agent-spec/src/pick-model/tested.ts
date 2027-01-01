/**
 * What tests have said about the model of an agent (BLD-2). A try runs only the tests in which the agent works, once with each model, and its results count as long as neither the agent
 * nor one of these tests is another one. The report of a release says it too, of the model that did the work and of the one in reserve, because the same tests ran with both.
 */
import { type AgentPackage, agentsOfTeam } from '../schema/index.ts'
import { type ModelInTests, modelsInTests, type NumbersOfModel, steady, testsOfAgent, type TestReportFile } from '../test-report/index.ts'

/** Everything that the results of its tests hang on, but its model: one text for one state. Null: there is no such agent. */
export function workOf(pkg: AgentPackage, id: string): string | null {
  if (!Object.hasOwn(pkg.agents, id)) return null
  const team = agentsOfTeam(pkg.agents, id).map((one) => pkg.agents[one]!)
  const refs = [...new Set(team.flatMap(({ tools }) => tools))].sort()
  const skills = [...new Set(team.flatMap(({ skills: some, always_read: always }) => [...(some ?? []), ...(always ?? [])]))].sort()
  const toolOf = (ref: string) => {
    const at = ref.indexOf(':')
    const [kind, name] = [ref.slice(0, at), ref.slice(at + 1)]
    return (kind === 'read' ? pkg.reads : kind === 'action' ? pkg.actions : pkg.rules)[name]
  }
  const { model: _, ...mine } = pkg.agents[id]!
  return steady([mine, team.slice(1), refs.map((ref) => [ref, toolOf(ref)]), skills.map((skill) => [skill, pkg.skills[skill]]), testsOfAgent(pkg, id)])
}

export type ResultOfTry = NumbersOfModel & { model: string }

/** What the report of a try says about the model with which the agent worked. Null: it worked in none of the tests. */
export function resultOf(report: Pick<TestReportFile, 'parts' | 'levels'>, pkg: AgentPackage, id: string): ResultOfTry | null {
  const role = pkg.agents[id]?.model
  const found = modelsInTests(report, pkg).find((one) => one.as === 'role' && one.role === role)
  const mine = found?.agents.find((agent) => agent.id === id)
  return found && mine && mine.numbers.tests > 0 ? { model: found.name, ...mine.numbers } : null
}

/** Of 100 cents, one that saves fewer is no news. */
const WORTH_PERCENT = 5

export interface AsGood {
  /** The cheaper one, by its role. Null: a report does not say it. */
  role: string | null
  model: string
  now: string
  /** Of 100 cents that a run costs now. */
  savesPercent: number
  tests: number
  right: number
  rightNow: number
}
type Tried = ResultOfTry & { role: string | null }

/** Another model did at least as well in the same tests, and its runs cost less. Of several, the cheapest. */
export function asGood(now: Tried, others: readonly Tried[]): AsGood | null {
  const mine = now.costUsd
  if (mine === null || mine === 0 || now.right === 0) return null
  const [best] = others.filter((one) => one.model !== now.model && one.tests === now.tests && one.right >= now.right)
    .flatMap((one) => (one.costUsd === null ? [] : [{ one, cost: one.costUsd }])).sort((a, b) => a.cost - b.cost)
  if (!best) return null
  const savesPercent = Math.floor((1 - best.cost / mine) * 100)
  return savesPercent < WORTH_PERCENT ? null : { role: best.one.role, model: best.one.model, now: now.model, savesPercent, tests: now.tests, right: best.one.right, rightNow: now.right }
}

/** For each agent of a release: whether a model that steps in for its own did as well in the tests before it, and costs less. */
export function reservesAsGood(report: Pick<TestReportFile, 'parts' | 'levels'>, pkg: AgentPackage): Array<{ agent: string; found: AsGood }> {
  const all = modelsInTests(report, pkg)
  return Object.values(pkg.agents).flatMap(({ id, model: role }) => {
    const as = (how: ModelInTests['as']): Tried[] => all.filter((one) => one.as === how && one.role === role).flatMap(({ name, agents }) => {
      const mine = agents.find((agent) => agent.id === id)
      return mine ? [{ role: null, model: name, ...mine.numbers }] : []
    })
    const [now] = as('role')
    const found = now ? asGood(now, as('reserve')) : null
    return found ? [{ agent: id, found }] : []
  })
}
