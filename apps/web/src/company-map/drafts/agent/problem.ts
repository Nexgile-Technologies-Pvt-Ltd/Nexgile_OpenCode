/** Why something with a draft of the agent was refused, and what to do (DRF-1). */
import { dataProblem, type DataProblem } from '../../../cloud/data/words'
import { invalidPaths, reasonOf } from '../../../shell/errors'

const CONFLICTS: Readonly<Record<string, DataProblem>> = {
  taken: { key: 'companyMap.agent.refused.taken', isOld: true }, not_ready: { key: 'companyMap.agent.refused.notReady', isOld: true },
  answered: { key: 'companyMap.agent.refused.answered', isOld: true }, over: { key: 'companyMap.agent.refused.over', isOld: true },
}
export function draftProblem(error: unknown): DataProblem {
  const problem = dataProblem(error)
  const reason = reasonOf(error)
  if (reason !== undefined && Object.hasOwn(CONFLICTS, reason)) return CONFLICTS[reason]!
  if (problem.gone) return { ...problem, key: 'companyMap.agent.refused.gone' }
  if (problem.notAllowed) return { ...problem, key: 'companyMap.agent.refused.notAllowed' }
  const paths = invalidPaths(error)
  if (paths.some((path) => path.includes('papers'))) return { key: 'companyMap.agent.refused.papers', isOld: true }
  if (paths.some((path) => path.includes('sources'))) return { key: 'companyMap.agent.refused.sources', isOld: true }
  if (paths.some((path) => path.includes('model'))) return { key: 'companyMap.agent.refused.model', isOld: true }
  if (paths.some((path) => path.includes('owner'))) return { key: 'companyMap.refused.no_such_owner' }
  if (paths.some((path) => path.includes('areas'))) return { key: 'companyMap.agent.refused.areas' }
  return problem
}
