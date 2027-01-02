/**
 * The words for a failed call of Studio (STU-1): by the code and the status, never the English `message` (PLT-01), with the
 * request's id for what nobody expected.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { ANSWERED_ON_THE_WAY, type StudioLocked } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { isLoadFailure } from '@nexgile/ui/lazy-part'
import { codeOf, detailNumber, detailsOf, detailString, isHandledBySession, lastWords, reasonOf, retryAfterOf, serviceWords, statusOf, wasDoneUnread } from '../shell/errors'
import { writtenMeanwhile } from './opened'

export interface StudioProblem {
  key: string
  values?: Record<string, string | number>
  /** A 401 or a suspension: the session shows what happens next, so the page shows nothing. */
  silent?: boolean
  /** Studio was turned off while the page was open. */
  switchedOff?: boolean
}

/** What `limit` names, as the service writes it. */
const LIMITS: Readonly<Record<string, string>> = {
  studio_rule_papers: 'studio.contentRules.papers.limit.files',
  studio_rule_paper_bytes: 'studio.contentRules.papers.limit.bytes',
  studio_projects_per_org: 'studio.errors.projectLimit',
  studio_runtimes_per_org: 'studio.errors.runtimeLimit',
  studio_trials_per_org: 'studio.errors.trialLimit',
  studio_trials: 'studio.errors.trialPlaces',
  studio_hosted: 'studio.errors.hostedPlaces',
  studio_hosted_keys: 'studio.errors.hostedKeys',
  studio_hosted_addresses: 'studio.errors.hostedAddresses',
  studio_hosted_secrets: 'studio.errors.hostedSecrets',
  studio_versions_per_project: 'studio.errors.versionLimit',
  studio_stored_bytes: 'studio.errors.storageLimit',
  studio_files_per_package: 'studio.errors.fileLimit',
  studio_package_bytes: 'studio.errors.packageSize',
  comparison: 'studio.changes.note.tooLarge',
  studio_locks: 'studio.locks.refused.limit',
  studio_branches: 'studio.branches.errors.limit',
  studio_ways: 'studio.ways.refused.limit',
  studio_step_values: 'studio.ways.refused.valueLimit',
  studio_tool_texts_calls: 'studio.map.texts.refused.limit',
}

/** What a unit of the organisation keeps from happening (ORG-3), by the reason. */
const OF_UNIT: Readonly<Record<string, string>> = {
  unit_right: 'studio.unit.refused.right', which_unit: 'studio.unit.refused.which', other_unit: 'studio.unit.refused.otherUnit',
}

/** The same as a problem, for words that would otherwise go by the code alone. */
export const unitProblem = (error: unknown): StudioProblem | null => {
  const key = OF_UNIT[reasonOf(error) ?? '']
  return key === undefined ? null : { key }
}

/** Nobody answered, or nobody can read the answer. What was asked for may have been done: only what is there now says whether. */
export const isUnanswered = (error: unknown): boolean => ['network', 'timeout'].includes(codeOf(error) ?? '') || wasDoneUnread(error)

/** The service was not there or had too much to do. The same can work a moment later. */
export const isPassing = (error: unknown): boolean => {
  const [code, status] = [codeOf(error), statusOf(error)]
  return code === 'network' || code === 'timeout' || status === 429 || (status !== undefined && status !== null && status >= 500)
}

/** The lock that keeps a project, or a file of it, as it is (ORG-4). Null: something else was refused. */
export const lockedOf = (error: unknown): StudioLocked | null => (reasonOf(error) === 'locked' ? (detailsOf(error) as unknown as StudioLocked) : null)

/**
 * For what deletes: when it is not there any more, because the answer to an earlier press got lost or somebody else was faster, it is done. `read`: for a
 * dialog about the thing itself, which would say that somebody else deleted it. When nobody answers, it looks at once whether the thing is still there.
 */
export const untilGone = (deleting: Promise<unknown>, read?: () => Promise<unknown>): Promise<void> =>
  deleting.catch(async (error: unknown) => {
    if (read && isUnanswered(error)) await read()
    throw error
  }).then(() => {}, (error: unknown) => {
    if (codeOf(error) !== 'not_found') throw error
  })

/** For what deletes in one of several ways: what somebody else has deleted meanwhile may have gone another way, so only an answer that got lost is looked after. */
export const untilGoneIfLost = <T>(deleting: Promise<T>, read: () => Promise<unknown>): Promise<T | undefined> =>
  deleting.catch(async (error: unknown) => {
    const isGone = isUnanswered(error) && (await read().then(() => false, (one: unknown) => codeOf(one) === 'not_found'))
    if (!isGone) throw error
    return undefined
  })

/**
 * For a step with which somebody gives up the right that it needs. Pressed again after an answer that got lost, it is refused, because the first press
 * was done. `isSo` looks whether it is.
 */
export const unlessSo = <T>(sent: Promise<T>, isSo: () => Promise<boolean>): Promise<T | undefined> =>
  sent.catch(async (error: unknown) => {
    if (statusOf(error) !== 403 || !(await isSo().catch(() => false))) throw error
    return undefined
  })

/** So much of what somebody else has written stands in the sentence about it. */
const WORDS_SHOWN = 200

export function studioProblem(error: unknown): StudioProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  // the code of a part of the page did not come: a file of it is read there, or made
  if (isLoadFailure(error)) return { key: 'crash.partNotLoaded' }
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', switchedOff: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (reasonOf(error) === 'project_right') return { key: 'studio.errors.projectRight' }
  const ofUnit = unitProblem(error)
  if (ofUnit) return ofUnit
  if (code === 'forbidden' || status === 403) return { key: 'studio.errors.notAllowed' }
  if (reasonOf(error) === 'put_together') return { key: 'studio.errors.putTogether', values: { version: detailNumber(error, 'into') ?? '' } }
  const locked = lockedOf(error)?.lock
  if (locked) return { key: locked.path === '' ? 'studio.locks.refused.project' : 'studio.locks.refused.part', values: { part: locked.path, reason: written(locked.reason) } }
  if (reasonOf(error) === 'locked_already') return { key: 'studio.locks.refused.already' }
  if (reasonOf(error) === 'protected' && detailString(error, 'branch')) return { key: 'studio.branches.errors.protected', values: { name: detailString(error, 'branch')! } }
  const theirs = writtenMeanwhile(error)
  if (theirs) {
    const words = Object.values(theirs).find((one) => typeof one === 'string' && one !== '') as string | undefined
    return words === undefined ? { key: 'studio.errors.changedMeanwhile' } : { key: 'studio.errors.changedMeanwhileTo', values: { words: written(words.length > WORDS_SHOWN ? `${startOf(words, WORDS_SHOWN)}…` : words) } }
  }
  if (reasonOf(error) === 'no_font') return { key: 'studio.errors.noFont' }
  if (reasonOf(error) === 'has_releases') return { key: 'studio.errors.hasReleases' }
  if (code === 'not_found' || status === 404) return { key: 'studio.errors.gone' }
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  const max = detailNumber(error, 'max')
  if (limit) return { key: limit, values: { max: max ?? '' } }
  if (code === 'limit_reached' && max !== undefined) return { key: 'studio.errors.full', values: { max } }
  if (reasonOf(error) === ANSWERED_ON_THE_WAY) return { key: 'studio.errors.onTheWay' }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  // the service said so itself, or what stands before it while it starts again
  const ofService = serviceWords(error)
  if (ofService) return ofService
  if (code === 'unavailable' || status === 502 || status === 503 || status === 504) return { key: 'cloud.errors.unavailable' }
  return lastWords(error)
}
