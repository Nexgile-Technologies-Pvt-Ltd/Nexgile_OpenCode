/**
 * One request that goes through a relay and its answer, as the rest of platform-api gives and gets it (git.ts).
 *
 * In a file of its own, because the relay's own type check reads what its imports name (`apps/relay/test/bundle.test.ts`): tracker.ts
 * needs these words and must not bring all of platform-api with them.
 */
import type { GitRequestMethod } from './git-requests.ts'

export interface GitAsk {
  method: GitRequestMethod
  /** Below the server's address, with the query. */
  path: string
  /** Whether it changes something there (`readGitRequest`). */
  writes: boolean
  headers: Readonly<Record<string, string>>
  body: Uint8Array | ReadableStream<Uint8Array> | null
}

export interface GitAnswer {
  status: number
  headers: Record<string, string>
  /** A long one as it comes; it ends with a `GitRelayError` when the rest does not come. */
  body: Uint8Array | ReadableStream<Uint8Array>
}

/** What the connection to a Jira needs of the relays. */
export interface TrackerRelayPort {
  tracker(orgId: string, connectionId: string | null, source: string, ask: GitAsk, opts: { signal: AbortSignal }): Promise<GitAnswer>
}
