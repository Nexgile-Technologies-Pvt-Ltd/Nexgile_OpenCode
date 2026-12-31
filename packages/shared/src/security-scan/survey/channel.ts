/**
 * `security:surveyRepository` (SCN-2): platform-api asks the runner of a search's workspace what a repository holds, before an agent reads any of it.
 *
 * - (workspaceId, `SurveyRequest`) → `SurveyAnswer`.
 *
 * A large repository takes minutes, so the runner answers `working` after a while, and the caller asks again with the same `jobId`. What was found is kept for a
 * few minutes: a connection that broke costs nothing, and another copy of the service that asks gets the same.
 */
import type { SpecAgentCheckoutError } from '@nexgile/spec-model/agent-jobs'
import { SURVEY_SEARCHES, type SurveySearch } from './marks.ts'
import type { RepositorySurvey } from './survey.ts'

export interface SurveyRequest {
  jobId: string
  /** The repository's `mountPath` in the workspace. */
  repositoryPath: string
  /** `refs/heads/<branch>` */
  ref: string
  /** This commit of it; absent: its newest one. */
  commit?: string
  /** Say what is another file than at this commit, and which files use that. */
  since?: string
  /** What is looked for; left out: weaknesses. A runner of before SCN-5 refuses the field, and platform-api says that it is too old. */
  search?: SurveySearch
}

/** `too_many`: more files than are listed. `failed`: the reason stands in the runner's log. */
export type SurveyError = SpecAgentCheckoutError | 'too_many' | 'failed'
export type SurveyAnswer = { state: 'working' } | { state: 'done'; survey: RepositorySurvey } | { state: 'failed'; error: SurveyError }

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The request after checking each field; throws a `TypeError` that names the first bad one. Whether the ref and the repository can be used is said by the answer. */
export function checkSurveyRequest(raw: unknown): SurveyRequest {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('a survey request must be an object')
  const { jobId, repositoryPath, ref, commit, since, search, ...more } = raw as Record<string, unknown>
  const [extra] = Object.keys(more)
  if (extra !== undefined) throw new TypeError(`a survey request has an unknown field: ${extra.slice(0, 40)}`)
  if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) throw new TypeError('jobId must be an id')
  if (typeof repositoryPath !== 'string' || repositoryPath === '' || repositoryPath.length > 1_000 || repositoryPath.includes('\0')) throw new TypeError('repositoryPath must be a path')
  if (typeof ref !== 'string' || ref === '' || ref.length > 300) throw new TypeError('ref must be 1 to 300 characters')
  for (const [name, value] of [['commit', commit], ['since', since]] as const) if (value !== undefined && (typeof value !== 'string' || !COMMIT.test(value))) throw new TypeError(`${name} must be a commit`)
  if (search !== undefined && !SURVEY_SEARCHES.includes(search as SurveySearch)) throw new TypeError(`search must be one of ${SURVEY_SEARCHES.join(', ')}`)
  return { jobId, repositoryPath, ref, ...(commit === undefined ? {} : { commit: commit as string }), ...(since === undefined ? {} : { since: since as string }), ...(search === undefined ? {} : { search: search as SurveySearch }) }
}

/**
 * `security:readCode` (SCN-2): files of the commit that is searched, as they are there: platform-api holds against them what an agent says of a line.
 *
 * - (workspaceId, `ReadCodeRequest`) → `ReadCodeAnswer`.
 */
export interface ReadCodeRequest {
  repositoryPath: string
  ref: string
  commit: string
  paths: string[]
}

/** `absent`: no file of this commit. `no_text`: too large, or no text. `no_room`: the answer is full; it is given when it is asked for alone. */
export type ReadCodeFile = { path: string; text: string } | { path: string; why: 'absent' | 'no_text' | 'no_room' }
export type ReadCodeAnswer = { state: 'done'; files: ReadCodeFile[] } | { state: 'failed'; error: SpecAgentCheckoutError | 'failed' }

export const READ_CODE_LIMITS = { paths: 60, fileBytes: 1_000_000, answerBytes: 4_000_000 } as const

export function checkReadCodeRequest(raw: unknown): ReadCodeRequest {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('the request must be an object')
  const { paths, ...rest } = raw as Record<string, unknown>
  const { repositoryPath, ref, commit } = checkSurveyRequest({ ...rest, jobId: 'read' })
  if (commit === undefined || 'since' in rest || 'search' in rest) throw new TypeError('the request names one commit')
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > READ_CODE_LIMITS.paths) throw new TypeError(`paths must be 1 to ${READ_CODE_LIMITS.paths} paths`)
  for (const path of paths) if (typeof path !== 'string' || path === '' || path.length > 4_096 || path.includes('\0')) throw new TypeError('a path must be 1 to 4096 characters')
  return { repositoryPath, ref, commit, paths: [...new Set(paths as string[])] }
}
