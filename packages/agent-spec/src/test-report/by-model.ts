/**
 * What the tests of a release say about each model that worked in them (MDL-4), so that somebody can choose a model by the tests of the company.
 * Only the tests in which the model could work count: a test of a rule or of an action alone asks none. Pure, as the rest of this folder.
 */
import { agentsAtWork } from '../one-agent/at-work.ts'
import { agentsOfTeam, type AgentPackage, type PackageTest, workflowsOf } from '../schema/index.ts'
import { rolesOfSteps } from '../scores/index.ts'
import { rolesAtWork } from './digests.ts'
import { type ReportNumbers, runNumbersOf } from './numbers.ts'
import { mainPart, type ReportCase, type ReportValues, type TestReportFile } from './report.ts'

/** `role`: it did the work of the role. `reserve`: it stepped in for the one of the role. `easy`, `hard`: such requests of the role went to it, and the others to the model of the role. */
export type WorkedAs = 'role' | 'reserve' | 'easy' | 'hard'
export type NumbersOfModel = Pick<ReportNumbers, 'tests' | 'right' | 'runs' | 'costUsd' | 'ms'>

export interface ModelInTests {
  /** The exact name, and the version that the vendor named. */
  name: string
  version: string | null
  values: ReportValues | null
  role: string
  as: WorkedAs
  /** When the last of these runs ended. */
  at: string
  numbers: NumbersOfModel
  /** Each agent with this role, and the tests in which it can work. A locked test does not say whom it is about, so it counts only in the numbers of all. */
  agents: Array<{ id: string; title: string; numbers: NumbersOfModel }>
}

type Package = Pick<AgentPackage, 'agents' | 'workflows' | 'judges' | 'tests'>

const rolesOfAgent = ({ model, sources }: AgentPackage['agents'][string]): string[] => (sources?.model === undefined ? [model] : [model, sources.model])

/** Which agents can work in a test, and which roles are asked there. */
function atWorkIn(pkg: Package, { workflow, agent }: Pick<PackageTest, 'workflow' | 'agent'>): { agents: Set<string>; roles: Set<string> } {
  const agents = new Set(agent !== undefined ? agentsOfTeam(pkg.agents, agent) : workflow !== undefined && Object.hasOwn(pkg.workflows, workflow) ? agentsAtWork(pkg, workflow) : [])
  const steps = workflow !== undefined && Object.hasOwn(pkg.workflows, workflow) ? rolesOfSteps({ workflows: Object.fromEntries(workflowsOf(pkg.workflows, workflow)), judges: pkg.judges }) : []
  return { agents, roles: new Set([...[...agents].flatMap((id) => rolesOfAgent(pkg.agents[id]!)), ...steps]) }
}

/** The tests in which an agent can work, and what the results of these tests hang on beside its model (BLD-2). In the order of their names. */
export const testsOfAgent = (pkg: Package, id: string): PackageTest[] => Object.values(pkg.tests).filter((test) => atWorkIn(pkg, test).agents.has(id)).sort((a, b) => (a.id < b.id ? -1 : 1))

/** Every model of a report by what it did there. One that worked in no test is left out. */
export function modelsInTests(report: Pick<TestReportFile, 'parts' | 'levels'>, pkg: Package): ModelInTests[] {
  const known = new Map(Object.values(pkg.tests).map((test) => [test.id, atWorkIn(pkg, test)]))
  const roles = new Set(rolesAtWork(pkg))
  const found: ModelInTests[] = []
  const add = (role: string, as: WorkedAs, model: { name: string; version: string | null; values?: ReportValues | undefined } | undefined, { cases, last_run_at: at }: { cases: readonly ReportCase[]; last_run_at: string }): void => {
    // the model of a judge does the work of nobody
    if (!model || !roles.has(role)) return
    // of a locked test, and of one that this package does not have, nobody knows whom it is about: the release of the report ran it, so it counts
    const some = cases.filter(({ id }) => known.get(id)?.roles.has(role) ?? true)
    if (some.every(({ runs }) => runs.length === 0)) return
    found.push({
      name: model.name, version: model.version, values: model.values ?? null, role, as, at, numbers: short(some),
      agents: Object.values(pkg.agents).filter((agent) => rolesOfAgent(agent).includes(role)).flatMap(({ id, title }) => {
        const own = some.filter((one) => known.get(one.id)?.agents.has(id))
        return own.length === 0 ? [] : [{ id, title, numbers: short(own) }]
      }),
    })
  }
  const main = mainPart(report)
  for (const [role, model] of Object.entries(main.models)) add(role, 'role', model, main)
  for (const part of report.parts) if (part.reserve_for !== null) add(part.reserve_for, 'reserve', part.models[part.reserve_for], part)
  for (const part of report.levels ?? []) {
    if (part.requests.easy > 0) add(part.role, 'easy', part.models.easy, part)
    if (part.requests.hard > 0) add(part.role, 'hard', part.models.hard, part)
  }
  return found
}

function short(cases: readonly ReportCase[]): NumbersOfModel {
  const { tests, right, runs, costUsd, ms } = runNumbersOf(cases)
  return { tests, right, runs, costUsd, ms }
}
