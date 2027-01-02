/** Why something about the tests was refused, in words (EVL-4). */
import type { TFunction } from 'i18next'
import { codeOf, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { writtenMeanwhile } from '../opened'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'

const LIMITS: Readonly<Record<string, string>> = {
  studio_test_sets_per_project: 'studio.tests.refused.sets', studio_test_cases_per_project: 'studio.tests.refused.cases', studio_test_cases_bytes: 'studio.tests.refused.bytes',
}
const REASONS: Readonly<Record<string, string>> = { other_cases: 'studio.tests.refused.otherCases', changed: 'studio.tests.refused.changed', rule_changed: 'studio.tests.refused.ruleChanged', too_long: 'studio.tests.refused.tooLong', unreadable: 'studio.tests.refused.unreadable', taken: 'studio.proposed.refused.taken',
  asked: 'studio.tests.runs.refused.asked', nothing_decided: 'studio.tests.runs.refused.nothingDecided', not_asked: 'studio.tests.runs.refused.notAsked', own_change: 'studio.tests.runs.into.whyNot.own_change', is_a_file: 'studio.tests.runs.refused.isAFile',
  not_of_runs: 'studio.tests.runs.refused.notOfRuns', of_runs: 'studio.tests.runs.refused.ofRuns', too_large_for_a_table: 'studio.tests.saved.tooLargeForTable' }
/** By the field that did not fit. */
const FIELDS: Readonly<Record<string, string>> = { ownerId: 'studio.tests.refused.owner', tests: 'studio.tests.refused.tests', who: 'studio.tests.refused.who', right: 'studio.tests.refused.right', said: 'studio.tests.refused.said' }

export function testsProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  // what is wrong with the file, as the package that reads it says it
  const problem = detailString(error, 'problem')
  if (problem) return { text: problem }
  const { limit, max, field } = detailsOf(error)
  const key = LIMITS[String(limit)] ?? REASONS[reasonOf(error) ?? ''] ?? FIELDS[String(field)]
  if (key) return { text: t(key, { max: String(max) }) }
  if (codeOf(error) === 'payload_too_large' || statusOf(error) === 413) return { text: t('studio.tests.refused.fileSize') }
  if (codeOf(error) === 'conflict' && !lockedOf(error) && !writtenMeanwhile(error)) return { text: t('studio.tests.refused.newer') }
  return studioProblem(error)
}
