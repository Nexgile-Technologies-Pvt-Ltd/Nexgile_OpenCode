/**
 * What the Runtime asks a package again, although somebody checked and signed it: whether it runs here. The machine of the builder may have
 * had an older check, or none.
 */
import { type FileProblem, type OpenPackage, placeIn } from '@nexgile/agent-spec/files'
import { checkExpressions } from '@nexgile/agent-spec/places'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { agentProblem } from '../agent-step/index.ts'
import { CannotRun, checkedWorkflow } from '../interpreter/index.ts'

/** At most so many are named: whoever repairs a package has the check of the command line, which names all. */
export const MOST_PROBLEMS = 50

export function problemsOf({ model, files }: OpenPackage<AgentPackage>): FileProblem[] {
  const problems: FileProblem[] = checkExpressions(model)
    .filter(({ severity }) => severity === 'error')
    .map(({ file, path, message }) => ({ file, path, code: 'wrong_value', message, ...placeIn(files, { file, path, code: 'wrong_value' }) }))
  if (problems.length > 0) return problems.slice(0, MOST_PROBLEMS)
  // The same words as a run would fail with
  const said = (work: () => string | null): string | null => {
    try {
      return work()
    } catch (error) {
      if (error instanceof CannotRun) return error.message
      throw error
    }
  }
  for (const id of Object.keys(model.agents)) {
    const message = said(() => agentProblem(model, id))
    if (message) problems.push({ file: `agents/${id}.yaml`, path: [], code: 'wrong_value', message })
  }
  for (const id of Object.keys(model.workflows)) {
    const message = said(() => (checkedWorkflow(model, id), null))
    if (message) problems.push({ file: `workflows/${id}.yaml`, path: [], code: 'wrong_value', message })
  }
  return problems.slice(0, MOST_PROBLEMS)
}

/** The names in `connections.yaml`: each has to be set up in an area before the release is active there. */
export const connectionsOf = (pkg: AgentPackage): string[] => Object.keys(pkg.connections?.connections ?? {}).sort()

/** The models that the agents ask for, by their role, and those that only stand in for one. */
export function modelsOf(pkg: AgentPackage): { needed: string[]; reserves: string[] } {
  const needed = new Set(Object.values(pkg.agents).map(({ model }) => model))
  const reserves = [...needed].flatMap((role) => pkg.models?.models[role]?.reserve ?? []).filter((role) => !needed.has(role))
  return { needed: [...needed].sort(), reserves: [...new Set(reserves)].sort() }
}
