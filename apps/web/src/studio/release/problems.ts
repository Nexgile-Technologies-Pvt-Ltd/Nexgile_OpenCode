/** Why a step of a release was refused, in words (STU-8). */
import type { TFunction } from 'i18next'
import { StudioReleaseConflict, type StudioReleaseRefusal } from '@nexgile/platform-client'
import { codeOf, detailsOf, reasonOf, statusOf } from '../../shell/errors'
import { writtenMeanwhile } from '../opened'
import { lockedOf, studioProblem, type StudioProblem } from '../studio-errors'
import { stateWords } from './words'

const STEPS: Readonly<Record<Exclude<StudioReleaseRefusal, 'not_open'>, string>> = {
  not_ready: 'studio.releases.refused.notReady', newer_version: 'studio.releases.refused.newerVersion', outdated: 'studio.releases.refused.outdated',
  already_asked: 'studio.releases.refused.alreadyAsked', report_changed: 'studio.releases.refused.reportChanged', key_changed: 'studio.releases.refused.keyChanged',
  no_key: 'studio.releases.refused.noKey', signature: 'studio.releases.refused.signature', someone_has_to_say: 'studio.releases.refused.someoneHasToSay',
  tests_running: 'studio.releases.refused.testsRunning', no_place: 'studio.releases.refused.noPlace', no_newer_tests: 'studio.releases.refused.noNewerTests',
}
/** What is wrong with a file or a text that a person gave, and with who they are. */
const REASONS: Readonly<Record<string, string>> = {
  not_a_report: 'studio.releases.refused.notAReport', another_package: 'studio.releases.refused.anotherPackage', another_test_set: 'studio.releases.refused.anotherTestSet',
  another_tool: 'studio.releases.refused.anotherTool', another_model: 'studio.releases.refused.anotherModel', result_differs: 'studio.releases.refused.resultDiffers',
  one_agent_missing: 'studio.releases.refused.oneAgentMissing',
  exception_ended: 'studio.releases.refused.hasExceptions', has_exceptions: 'studio.releases.refused.hasExceptions', from_the_future: 'studio.releases.refused.fromTheFuture',
  older_tests: 'studio.releases.refused.olderTests',
  too_large: 'studio.releases.refused.tooLarge', too_long: 'studio.releases.refused.tooLong',
  private_key: 'studio.releases.refused.privateKey', not_a_key: 'studio.releases.refused.notAKey', known_key: 'studio.releases.refused.knownKey',
  other_unit: 'studio.releases.review.not.otherUnit', edited_by_you: 'studio.releases.review.not.editedByYou', asked_by_you: 'studio.releases.review.not.askedByYou',
  needs_rules_role: 'studio.releases.review.not.needsRulesRole',
  cannot_approve: 'studio.releases.refused.cannotApprove',
}

export function releaseProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  if (codeOf(error) === 'conflict' && !lockedOf(error) && !writtenMeanwhile(error)) {
    const { data } = StudioReleaseConflict.safeParse(detailsOf(error))
    if (data?.reason === 'not_open') return { text: data.release ? t('studio.releases.refused.notOpen', { state: stateWords(t, data.release) }) : t('studio.releases.refused.changed') }
    return { text: t(data ? STEPS[data.reason] : 'studio.releases.refused.changed') }
  }
  const { field } = detailsOf(error)
  const key = REASONS[reasonOf(error) ?? '']
  if (key) return { text: t(key) }
  if (field === 'until') return { text: t('studio.releases.refused.until') }
  if (field === 'rule') return { text: t('studio.releases.refused.rule') }
  if (codeOf(error) === 'payload_too_large' || statusOf(error) === 413) return { text: t('studio.releases.refused.tooLarge') }
  return studioProblem(error)
}
