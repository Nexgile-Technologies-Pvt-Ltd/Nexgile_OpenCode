/**
 * Which acceptance criteria of a spec have an Active test case, for the checks' list of quality targets without proof
 * (SCP-5). A refusal (the Tests tab turned off, or no right to read test cases) counts as no test case at all: a named
 * measurement is then the only proof anybody can give. Null: it could not be read now, so nothing is said yet.
 */
import { readQualityNote } from '@nexgile/spec-model/quality-note'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { refusesCounts } from '../tests/useCriterionTests'

export async function testedCriteria(api: Pick<SpecsClient, 'call'>, target: { orgId: string; projectId: string; specId: string }): Promise<readonly string[] | null> {
  try {
    const answer = await api.call('specs.testCases.criteria', { params: { orgId: target.orgId, projectId: target.projectId }, query: { specId: target.specId } })
    return answer.counts.flatMap((c) => (c.active > 0 ? [c.criterionId] : [])).sort()
  } catch (error) {
    return refusesCounts(error) ? [] : null
  }
}

/** Whether a document has a quality target at all: only then are its test cases read. */
export const hasQualityTarget = (markdown: string): boolean => markdown.split('\n').some((line) => line.includes('_') && readQualityNote(line.trim()) !== undefined)
