/** Why something on the page Quality was refused, and what to do (PRV-2). */
import { dataProblem, type DataProblem } from '../../cloud/data/words'
import { codeOf, detailsOf, invalidPaths } from '../../shell/errors'

const CONFLICTS: Readonly<Record<string, DataProblem>> = {
  changed: { key: 'companyMap.quality.refused.changed', isOld: true }, question: { key: 'companyMap.quality.refused.question', isOld: true }, model: { key: 'companyMap.quality.refused.model', isOld: true },
  off: { key: 'companyMap.quality.refused.off', isOld: true },
}
/** Of a yes to what waits (WhatWaits.tsx): meanwhile it is something else. */
export const gateProblem = (error: unknown): DataProblem => (detailsOf(error).reason === 'changed' ? { key: 'companyMap.quality.refused.waitsOther', isOld: true } : qualityProblem(error))
export function qualityProblem(error: unknown): DataProblem {
  const problem = dataProblem(error)
  const { reason } = detailsOf(error)
  if (typeof reason === 'string' && Object.hasOwn(CONFLICTS, reason)) return CONFLICTS[reason]!
  if (problem.gone) return { ...problem, key: 'companyMap.quality.refused.gone' }
  if (problem.notAllowed) return { ...problem, key: 'companyMap.quality.refused.notAllowed' }
  if (codeOf(error) === 'limit_reached') return { ...problem, key: 'companyMap.quality.refused.tooMany' }
  if (codeOf(error) === 'validation_failed') {
    const paths = invalidPaths(error)
    if (paths.some((path) => path.includes('sources'))) return { key: 'companyMap.quality.refused.sources' }
    if (paths.some((path) => path.includes('known.page'))) return { key: 'companyMap.quality.refused.page' }
    return { key: 'companyMap.quality.refused.fields' }
  }
  return problem
}
