/** The models that a step asks by itself, and not through one of its agents (FLW-6). */
import { judgeOf } from '../judges/resolve.ts'
import { holdsAnswer } from '../schema/answer-sources.ts'
import type { PackageJudge } from '../schema/judges.ts'
import type { AgentPackage } from '../schema/package.ts'
import { type Step, walkSteps } from '../schema/workflows.ts'

/** Roles of `models.yaml`: of a step that decides or ranks, of the judges that score the answers of an agent in real work, and of the one that holds an answer against its sources. */
export function rolesOfStep(step: Step, judges: Readonly<Record<string, PackageJudge>>): string[] {
  if (step.kind === 'classify' || step.kind === 'rank') return [step.model]
  if (step.kind === 'agent') return step.sources?.model !== undefined && holdsAnswer(step.sources) ? [step.sources.model] : []
  // the workers of a plan can have another model than their agent
  if (step.kind === 'plan') return step.worker?.model === undefined ? [] : [step.worker.model]
  if (step.kind !== 'improve' || !('judges' in step.score)) return []
  return [...new Set(step.score.judges.flatMap((id) => {
    const judge = Object.hasOwn(judges, id) ? judgeOf(judges[id]!) : null
    return judge?.kind === 'model' ? [judge.role] : []
  }))]
}

/** The same for all workflows of a package. */
export function rolesOfSteps({ workflows, judges }: Pick<AgentPackage, 'workflows' | 'judges'>): string[] {
  const found = new Set<string>()
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => rolesOfStep(step, judges).forEach((role) => found.add(role)))
  return [...found].sort()
}
