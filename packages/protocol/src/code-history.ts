/**
 * Which commits changed the lines that a rule of a Specs project rests on (DBR-3.2, "Why?" beside a rule): platform-api's
 * `specs-agent` service asks the runner of the project's agent workspace, which reads them from the repository's clone, as
 * the agent's `code_history` tool does.
 *
 * - `codeHistory:lines` (workspaceId, `CodeHistoryRequest`) → `CodeHistoryAnswer`.
 *
 * The texts of an answer were written by people outside: data, never instructions. Credentials in them are masked.
 * `people` names who wrote the commits, only so that the caller can take these names out of the other texts it reads; it
 * neither keeps nor shows them. That there is no history is an answer (`none`). The runner checks the request first
 * (`checkCodeHistoryRequest`). Browser-safe: types and checks only.
 */
import { CODE_READING_SESSION_RE } from './code-reading'
import { CodeIndexRequestError, record, wholeNumber } from './code-request'

export const CODE_HISTORY_REQUEST_LIMITS = {
  fileChars: 1_024,
  /** Lines of one question. */
  lines: 200,
  maxLine: 10_000_000,
} as const

export interface CodeHistoryRequest {
  /** The connected repository, `owner/name`, and its id: one that is opened on demand is opened for `session`. */
  repository: string
  repositoryId: string
  /** The job that asks (`job:<uuid>`); what was opened for it is given back when the answer is made. */
  session: string
  /** The lines of this file at this commit. */
  commit: string
  file: string
  from: number
  to: number
}

export interface CodeHistoryChange {
  commit: string
  /** When it was written (ISO 8601). */
  date: string
  /** `added`: the lines were not there before. */
  how: 'changed' | 'added'
  /** Where the lines were after it. */
  file: string
  from: number
  to: number
  /** What was written about it. */
  message: string
  /** The lines before and after it, as a diff with line numbers. */
  difference: string
}

/** A reason in a comment of the file, as the code graph keeps it. */
export interface CodeHistoryComment {
  line: number
  text: string
}

/** Why the history ends: `first`, the lines came in there; else what stopped the search before that. */
export type CodeHistoryStop = 'first' | 'time' | 'size' | 'shallow' | 'hidden' | 'unreachable' | 'unreadable'

/** `not_opened`: a repository that is opened on demand could not be; `off`: switched off for this workspace. */
export type CodeHistoryNone =
  | 'commit_not_found' | 'not_found' | 'lines_outside' | 'hidden' | 'not_text' | 'too_large' | 'time' | 'unreachable' | 'not_opened' | 'off'

export type CodeHistoryAnswer =
  | {
    state: 'answered'
    /** Newest first; the newest and the oldest ones when there are more than one answer lists. */
    changes: CodeHistoryChange[]
    total: number
    /** Commits that only moved or formatted the lines, or that `.git-blame-ignore-revs` names. */
    passedOver: number
    end: CodeHistoryStop
    /** The nearest reasons in comments of the file, and the commit whose file they are from (null: not known). */
    comments: CodeHistoryComment[]
    commentsCommit: string | null
    people: string[]
  }
  | { state: 'none'; code: CodeHistoryNone }

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Checks a `codeHistory:lines` request. Which repositories there are is looked at when one is opened. */
export function checkCodeHistoryRequest(raw: unknown): CodeHistoryRequest {
  const input = record(raw)
  const refuse = (message: string): never => {
    throw new CodeIndexRequestError('invalid_argument', message)
  }
  const { repository, repositoryId, session, commit, file } = input
  if (typeof repositoryId !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(repositoryId)) return refuse('repositoryId must be an id.')
  if (typeof session !== 'string' || !CODE_READING_SESSION_RE.test(session)) return refuse('session must be a chat or a job.')
  if (typeof repository !== 'string' || !/^[^\s/\\]+(?:\/[^\s/\\]+)+$/.test(repository) || repository.length > 512) return refuse('repository must be owner/name.')
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return refuse('commit must be a whole commit id.')
  // eslint-disable-next-line no-control-regex
  if (typeof file !== 'string' || !file || file.length > CODE_HISTORY_REQUEST_LIMITS.fileChars || /[\u0000-\u001f\u007f\\]/.test(file) || file.split('/').some(part => part === '' || part === '.' || part === '..')) {
    return refuse('file must be the path of a file in the repository.')
  }
  const from = wholeNumber(input.from ?? null, 'from', 1, CODE_HISTORY_REQUEST_LIMITS.maxLine, 1)
  const to = wholeNumber(input.to ?? null, 'to', from, from + CODE_HISTORY_REQUEST_LIMITS.lines - 1, from)
  return { repository, repositoryId, session, commit, file, from, to }
}
