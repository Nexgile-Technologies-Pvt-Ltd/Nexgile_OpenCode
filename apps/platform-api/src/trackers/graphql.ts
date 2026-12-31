/**
 * GitHub Issues, GitLab Issues and Linear are asked through GraphQL: one request gives a page of issues with everything about each.
 * They answer 200 when something went wrong and say it in `errors`, so each answer is looked at here. Linear does so with a 400 or a 403, too.
 *
 * - **A server of the customer's own is often older** and does not know each field yet. It refuses the whole question then
 *   (`undefinedField` and the like), and the caller asks a smaller one (`UnknownThere`).
 * - **A question can be too much for one answer**: GitHub counts the parts that it asks for, GitLab and Linear its complexity. That is
 *   the same problem as an answer that is too long: a smaller page may fit (`TOO_LARGE`, read.ts).
 *
 * The words of an error are the tracker's own and can hold names: none of them is thrown or logged. Who writes in Linear shows `said`
 * to the person whose change was refused.
 */
import type { SafeResponse } from '../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../knowledge/connections/kinds.ts'
import { TOO_LARGE, type ConnectionSession } from '../knowledge/connections/session.ts'
import { TrackerError } from './errors.ts'
import { isObject, listOf, type Json } from './jira/fields.ts'

const TIMEOUT_MS = 60_000
const MAX_BYTES = 32 * 1024 * 1024

/** The server does not know a part of the question: it is older than the question. */
export class UnknownThere extends Error {}

const NOT_KNOWN = new Set(['undefinedField', 'undefinedType', 'undefinedArgument', 'argumentNotAccepted', 'undefinedDirective', 'fragmentOnNonCompositeType', 'missingRequiredInputObjectAttribute', 'argumentLiteralsIncompatible'])
/** Linear's words for a question that does not fit its schema: a mistake of ours. */
const NOT_ASKED_WELL = new Set(['GRAPHQL_VALIDATION_FAILED', 'GRAPHQL_PARSE_FAILED', 'BAD_USER_INPUT', 'BAD_REQUEST'])
const STOPPED = /resource limits/i
const TOO_MUCH = /complexity|query too complex|node limit|too (?:large|complex)|timeout|timed out/i

export interface GraphqlError {
  /** GitHub's own word, such as `NOT_FOUND` or `FORBIDDEN`. */
  type: string | null
  /** Where in the answer it is missing. */
  path: ReadonlyArray<string | number>
  message: string
  /** Linear's own word, such as `FORBIDDEN`, and what it says to a person. */
  code: string | null
  said: string | null
}

export interface GraphqlAnswer {
  data: Json
  /** What is missing of it, and why. */
  errors: GraphqlError[]
}

/** The path of the interface below the address of the connection. */
const PATHS = { github_issues: '/graphql', gitlab_issues: '/api/graphql', linear: '/graphql' } as const

const errorOf = (e: Json): GraphqlError & { saml: boolean } => ({
  type: typeof e.type === 'string' ? e.type : null,
  path: Array.isArray(e.path) ? e.path.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number') : [],
  message: typeof e.message === 'string' ? e.message.slice(0, 2_000) : '',
  code: isObject(e.extensions) && typeof e.extensions.code === 'string' ? e.extensions.code : null,
  said: isObject(e.extensions) && typeof e.extensions.userPresentableMessage === 'string' ? e.extensions.userPresentableMessage.slice(0, 2_000) : null,
  saml: isObject(e.extensions) && e.extensions.saml_failure === true,
})

export async function askGraphql(session: ConnectionSession, query: string, variables: Json): Promise<GraphqlAnswer> {
  const path = PATHS[session.kind as keyof typeof PATHS]
  const res = await session.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }), timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES })
  const answer = objectOf(res)
  const linear = session.kind === 'linear'
  const isRefusal = linear && (res.status === 400 || res.status === 403) && listOf(answer?.errors).length > 0
  if (res.status === 403 && !isRefusal) throw new ConnectionProblem('places_closed', 'The account may not read this there.')
  if (res.status === 404) throw new ConnectionProblem('address_unknown', 'There is nothing at this address that answers our questions.')
  if ((res.status !== 200 && !isRefusal) || !answer) throw new TrackerError('not_understood')
  const errors = listOf(answer.errors).map(errorOf)
  if (errors.some((e) => e.type === 'RATE_LIMITED' || e.code === 'RATELIMITED')) throw new BusyProblem('too_many_requests', 'The tracker asks us to wait.', res.headers.get('retry-after')?.slice(0, 40) ?? secondsLeft(res))
  if (errors.some((e) => e.code !== null && NOT_KNOWN.has(e.code))) throw new UnknownThere()
  if (errors.some((e) => e.saml)) throw new ConnectionProblem('policy_blocked', 'The organisation asks for its single sign-on.')
  // GitHub stops in the middle of an answer that takes too long, and gives what it has
  if (errors.some((e) => STOPPED.test(e.message) || (!isObject(answer.data) && TOO_MUCH.test(e.message)))) throw new ConnectionProblem('unreachable', 'The question was too much for one answer.', TOO_LARGE)
  if (isObject(answer.data)) return { data: answer.data, errors }
  if (linear && errors.length > 0 && !errors.some((e) => e.code !== null && NOT_ASKED_WELL.has(e.code))) {
    if (errors.some((e) => e.code === 'INTERNAL_SERVER_ERROR')) throw new ConnectionProblem('unreachable', 'The tracker could not answer.')
    return { data: {}, errors }
  }
  throw new TrackerError('not_understood')
}

export function objectOf(res: SafeResponse): Json | null {
  try {
    const value = res.json()
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** GitHub says when the hour is over, as a moment. */
function secondsLeft(res: SafeResponse): string | null {
  const until = Number(res.headers.get('x-ratelimit-reset') ?? Number.NaN)
  const now = Date.parse(res.headers.get('date') ?? '') / 1000
  return Number.isFinite(until) && Number.isFinite(now) ? String(Math.max(1, Math.ceil(until - now))) : null
}

/** Asks `questions[from]`, and the next smaller one each time the server does not know a part of it. */
export function fallingBack(questions: readonly string[]): (session: ConnectionSession, variables: Json) => Promise<GraphqlAnswer> {
  let from = 0
  return async (session, variables) => {
    for (;;) {
      try {
        return await askGraphql(session, questions[from]!, variables)
      } catch (err) {
        if (!(err instanceof UnknownThere)) throw err
        if (from === questions.length - 1) throw new TrackerError('not_understood')
        from++
      }
    }
  }
}
