/** What stands about a pull request at its Git host, as the page shows it (PRQ-5): read with the connection of the organisation, and kept for some seconds. */
import { PULL_REQUEST_REVIEW_LIMITS as L, type PullRequestConversation, type PullRequestMergeWay, type PullRequestRepair } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { COVER_MARK, findingIn, SUMMARY_MARK } from '../../review/host.ts'
import { productOf, wordsOfHost } from '../../review/hosts/words.ts'
import { isOneOf, type HostAccount } from '../people.ts'
import type { PullRequestReader } from '../read.ts'
import { kept, type RepositoryRow } from '../store.ts'
import { HostAway, HostRefused, type HostComment, type HostConversation } from '../talk/host.ts'
import type { PeopleReviewsEnv } from './env.ts'

/** Pages that are open ask again and again: together they ask the host once in so long. */
const KEPT_MS = 10_000
/** The clocks of two machines agree this well. */
const CLOCKS_MS = 2_000
/** How a repository lets people merge changes hardly ever. */
const WAYS_KEPT_MS = 5 * 60_000
const KEPT_MOST = 500

export interface Talk {
  conversations: HostConversation[]
  isMore: boolean
  at: number
}

const notNow = (): ApiError => new ApiError('unavailable', 'The Git host does not show what was said about this pull request now. Try again in a moment.', { details: { reason: 'host_unavailable', retryAfterSeconds: 30 } })

export class Conversations {
  private readonly kept = new Map<string, Talk>()
  private readonly ways = new Map<string, { at: number; ways: PullRequestMergeWay[] }>()
  constructor(private readonly env: Pick<PeopleReviewsEnv, 'hosts' | 'now' | 'log'>, private readonly reader: Pick<PullRequestReader, 'other'>) {}

  /** `since`: something was written there then, perhaps by another copy of the service, and what was read before that is not enough. */
  async read(orgId: string, repository: RepositoryRow, of: { number: number; head: string; url: string }, since: Date | null = null): Promise<Talk> {
    const key = `${orgId}:${repository.id}:${of.number}:${of.head}`
    const before = this.kept.get(key)
    const enough = Math.max(this.env.now() - KEPT_MS, since ? since.getTime() + CLOCKS_MS : 0)
    if (before && before.at > enough) return before
    return this.asked(orgId, repository, async () => {
      const at = this.env.now()
      const found = await this.reader.other(orgId, repository, `${of.number}:${of.head}:talk:${since?.getTime() ?? 0}`, () => this.env.hosts.talk(orgId, repository).conversations(of.number, of.head, of.url))
      const talk = { ...found, at }
      this.kept.delete(key)
      this.kept.set(key, talk)
      for (const [k, t] of this.kept) if (this.kept.size > KEPT_MOST || t.at <= at - KEPT_MS) this.kept.delete(k)
      return talk
    })
  }

  /** None: the host does not say. */
  async waysOf(orgId: string, repository: RepositoryRow, number: number): Promise<PullRequestMergeWay[]> {
    const key = `${orgId}:${repository.id}:${number}`
    const now = this.env.now()
    const before = this.ways.get(key)
    if (before && before.at > now - WAYS_KEPT_MS) return before.ways
    try {
      const ways = await this.reader.other(orgId, repository, `${number}:ways`, () => this.env.hosts.talk(orgId, repository).ways(number))
      for (const [k, w] of this.ways) if (this.ways.size >= KEPT_MOST || w.at <= now - WAYS_KEPT_MS) this.ways.delete(k)
      this.ways.set(key, { at: now, ways })
      return ways
    } catch (err) {
      this.env.log.info('A Git host does not say how a repository is merged', { event: 'pull_requests.no_ways', org_id: orgId, repository_id: repository.id, error: err instanceof Error ? err.name : 'unknown' })
      return before?.ways ?? []
    }
  }

  private async asked<T>(orgId: string, repository: RepositoryRow, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (err) {
      if (!(err instanceof HostAway) && !(err instanceof HostRefused)) throw err
      this.env.log.warn('A Git host does not show the conversations of a pull request', { event: 'pull_requests.no_talk', org_id: orgId, repository_id: repository.id, provider: repository.provider, error: err.name })
      throw notNow()
    }
  }
}

/** Which of these are findings of the automatic review for this pull request: everybody could write their mark into a comment. */
export async function findingsAmong(tx: OrgTx, repositoryId: string, number: number, talk: Pick<Talk, 'conversations'>): Promise<ReadonlySet<string>> {
  const ids = [...new Set(talk.conversations.flatMap((c) => findingIn(c.comments[0]?.body) ?? []))]
  if (ids.length === 0) return new Set()
  const rows = await tx.named('pull_requests.findings')<{ id: string }>`
    select id from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${number} and id::text = any(${`{${ids.map((id) => `"${id.replace(/[^\w-]/g, '')}"`).join(',')}}`}::text[])`
  return new Set(rows.map((r) => r.id))
}

/** What the hosts do not show; in the middle of a line it is somebody's own text. */
const HIDDEN = /^[^\S\n]*<!--[\s\S]*?-->|^\[\/\/\]: # \([^\n]*\)$/gm
const time = (at: string | null): string | null => (at !== null && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null)

export interface Around {
  accounts: readonly HostAccount[]
  findings: ReadonlySet<string>
  /** By the key of a conversation. */
  repairs: ReadonlyMap<string, PullRequestRepair>
}

/** As the page shows them. A finding of the automatic review stands on the page by itself: here are only the answers to it. */
export function talkView(repository: RepositoryRow, talk: Talk, around: Around): PullRequestConversation[] {
  const words = wordsOfHost(productOf(repository))
  // what the page shows by itself: the summary of the automatic review, and the note that goes with its comments
  const [summary, cover] = [words.hidden(SUMMARY_MARK), words.hidden(COVER_MARK)]
  const isOurs = (first: HostComment): boolean => first.body.startsWith(summary) || (first.isProgram && first.body.startsWith(cover))
  return talk.conversations.slice(0, L.conversations).flatMap((c): PullRequestConversation[] => {
    const first = c.comments[0]!
    const finding = findingIn(first.body)
    const isAboutFinding = finding !== null && around.findings.has(finding)
    if (c.comments.length === 1 && (isAboutFinding || (c.path === null && isOurs(first)))) return []
    return [{
      key: c.key !== null && c.key.length <= 200 ? c.key : null, path: c.path === null ? null : kept(c.path, 4_096) || null,
      place: c.spot && c.spot.path.length <= 4_096 ? { path: c.spot.path, side: c.spot.side, from: c.spot.from, to: c.spot.to } : null,
      isOutdated: c.isOutdated, isSolved: c.isSolved, isAboutFinding, repair: (c.key !== null && around.repairs.get(c.key)) || null,
      // the first one, and the newest of the others
      comments: (c.comments.length > L.comments ? [first, ...c.comments.slice(1 - L.comments)] : c.comments).map((m) => {
        const text = m.body.replace(HIDDEN, '').trim()
        const body = kept(text, L.commentChars)
        return {
          id: kept(m.id, 200), author: { name: m.author && kept(m.author.name, 320), isMe: isOneOf(around.accounts, repository, m.author), isProgram: m.isProgram },
          body, isCut: body.length < text.length, at: time(m.at), url: m.url !== null && m.url.length <= 4_096 && /^https?:\/\//.test(m.url) ? m.url : null, verdict: m.verdict,
        }
      }),
    }]
  })
}
