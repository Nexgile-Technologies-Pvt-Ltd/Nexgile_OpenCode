/**
 * What people say about a pull request at its Git host (PRQ-5, docs/cloud/review-pull-requests.md): the conversations that stand there, and a review that is sent
 * to it. Each host has a file beside this one. Two parts:
 *
 * - `HostTalk` reads, with the credential of the organisation's connection.
 * - `HostVoice` writes, as one person with the access that they allowed (PRQ-6), or as the connection, which is never a person: with it only comments go out, and
 *   their first line says who wrote them.
 *
 * GitHub, GitLab and Bitbucket Data Center take a review as one piece, so that everybody who follows the pull request gets one message, and nothing of it stands
 * there when one comment is refused. Azure DevOps and Bitbucket Cloud have no such thing: there the comments go one by one, the text after them and the decision
 * last, and a refusal ends it where it is.
 */
import type { HostPerson } from '../../specs/repo-sync/request-to-read.ts'
import { HostAway, HostRefused } from '../../modules/git/person/hosts.ts'
import { refusalOf } from '../../modules/git/person/host-git.ts'

export { HostAway, HostRefused }

export type Side = 'old' | 'new'
/** Lines of a changed file as the difference shows them: of the file before, or of the file now. */
export interface Spot {
  path: string
  side: Side
  from: number
  to: number
}

export const DECISIONS = ['comment', 'approve', 'ask_for_changes'] as const
export type Decision = (typeof DECISIONS)[number]
export const MERGE_WAYS = ['merge', 'squash', 'rebase', 'rebase_merge', 'fast_forward', 'queue'] as const
export type MergeWay = (typeof MERGE_WAYS)[number]

export interface HostComment {
  id: string
  author: HostPerson | null
  isProgram: boolean
  body: string
  at: string | null
  url: string | null
  /** The comment is the text of a review that decided this. */
  verdict: 'approved' | 'changes_requested' | null
}

export interface HostConversation {
  /** As the host names it for an answer. Null: nobody can answer in it there. */
  key: string | null
  path: string | null
  /** Where it stands in the difference as it is now; null: at no line, or its lines are not there any more. */
  spot: Spot | null
  isOutdated: boolean
  isSolved: boolean
  /** The oldest first; there is always one. */
  comments: HostComment[]
}

/** One comment of a review: beside lines, or an answer in a conversation. */
export interface CommentToSend {
  id: string
  spot: Spot | null
  replyTo: string | null
  body: string
}

export interface ReviewToSend {
  number: number
  head: string
  decision: Decision
  /** The text of the whole review; may be empty. */
  body: string
  comments: readonly CommentToSend[]
}

/** What the platform writes down while a review is on its way, so that whoever goes on after a program that stopped knows what to look for. */
export interface Notes {
  /** Before a request that makes these visible to others. When no answer comes, nobody knows whether they are there. */
  tries(what: { comments: readonly string[]; body: boolean }): Promise<void>
  /** They are there. */
  stands(what: { comments: readonly string[]; body: boolean }): Promise<void>
  /** They are taken away again: written down before the host is asked to, so that no word of a person is lost when a program stops in between. */
  gone(comments: readonly string[]): Promise<void>
}

/** The host said no to one part of a review, in its own words. */
export class PartRefused extends Error {
  override readonly name = 'PartRefused'
  constructor(readonly part: 'comment' | 'body' | 'decision', readonly comment: string | null, words: string) {
    super(words)
  }
}
/** The pull request has another newest commit by now; nothing of what was just written is there any more. */
export class HeadMoved extends Error {
  override readonly name = 'HeadMoved'
}

export interface HostTalk {
  /** `url`: the page of the pull request, for the addresses of its comments. */
  conversations(number: number, head: string, url: string): Promise<{ conversations: HostConversation[]; isMore: boolean }>
  /** How the repository lets pull requests be merged, the usual way first. */
  ways(number: number): Promise<MergeWay[]>
}

export interface HostVoice {
  /**
   * Sends what is in `review`. Throws `PartRefused` for a part, `HostRefused` when this voice may do nothing there, `HeadMoved`, and `HostAway` when no answer says
   * what happened.
   */
  send(review: ReviewToSend, notes: Notes): Promise<void>
  /** `asked`: the host works on it. Throws `HostRefused` with its words. */
  merge(number: number, head: string, way: MergeWay): Promise<'merged' | 'asked'>
}

// ── requests ────────────────────────────────────────────────────────────────

/** An answer of a host, whatever its status under 500. */
export interface Said {
  status: number
  headers: Headers
  body: unknown
  /** What the host says about an error, in its words; empty when it says nothing. */
  words: string
}

export interface Ask {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Below the repository. */
  path: string
  json?: unknown
  /** GitHub alone: `json` is a question to its GraphQL, and `path` names nothing. */
  isGraphQl?: true
}

/** One request to a repository's part of the host's API, as somebody. Throws `HostAway` when there is no answer that says what happened. */
export type Say = (op: string, ask: Ask) => Promise<Said>

export type Obj = Record<string, unknown>
export const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
export const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
export const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
export const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null)
export const timeOf = (v: unknown): string | null => {
  const at = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

const isOk = (said: Said): boolean => said.status >= 200 && said.status < 300
/** Without what nobody reads on a page. */
export const wordsOf = (said: Pick<Said, 'status' | 'words'>, host: string): string => said.words.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 1_000) || `${host} answered ${said.status}.`

/** Throws when this voice may do nothing there at all: its access is over, or the repository is not there for it. */
export function withAccess(said: Said, host: string): Said {
  const refusal = isOk(said) ? null : refusalOf(said.status, said.headers, said.words)
  if (refusal === 'ended' || refusal === 'sso') throw new HostRefused(refusal, wordsOf(said, host))
  return said
}

/** The answer when it says yes; else `HostRefused`. */
export function taken(said: Said, host: string): Said {
  if (isOk(withAccess(said, host))) return said
  const refusal = refusalOf(said.status, said.headers, said.words)
  // whoever may read it and gets a 403 hears why from the host
  throw new HostRefused(refusal === 'missing' ? 'missing' : 'words', wordsOf(said, host))
}

/** The answer when it says yes; else that this part was refused. */
export function takenPart(said: Said, host: string, part: PartRefused['part'], comment: string | null = null): Said {
  if (isOk(withAccess(said, host))) return said
  throw new PartRefused(part, comment, wordsOf(said, host))
}

/** Lines that stayed are those of the file now, on whichever side somebody pointed at them. */
export const placeOf = (spot: Spot) => ({ side: spot.side, line: spot.to, startLine: spot.from === spot.to ? null : spot.from })
