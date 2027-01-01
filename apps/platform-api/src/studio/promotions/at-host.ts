/**
 * The pull request of a promotion as its host has it now, and merging it from Studio (BLD-9, docs/agents/bring-into.md#as-a-pull-request).
 *
 * - The organisation's connection reads it. What the checks and the reviewers say is the host's word: Studio repeats it, and decides nothing by it.
 * - Whoever merges it does so with their own account at the host, so the host asks its own rules of them. Without an account there is no merge from here, and nobody
 *   else ever does it for them.
 * - Studio's own rules come first: a protected branch wants the yes of somebody who may release the project, for exactly the commit that they saw.
 * - What was merged is no version yet: the round of the target takes it in (git/round.ts), as it does when somebody merges it on the page of the host.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import { STUDIO_PROMOTION_LIMITS as L, type StudioPromotionAtHost, type StudioPromotionMerge } from '@nexgile/platform-client'
import type { ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { mayRead } from '../../pull-requests/access.ts'
import type { PeopleReviewsEnv } from '../../pull-requests/review/env.ts'
import { asPersonAt, meAt, NoAccount } from '../../pull-requests/review/me.ts'
import { kept, repositoryById, type RepositoryRow } from '../../pull-requests/store.ts'
import { HeadMoved, HostAway, HostRefused, type HostConversation, type MergeWay } from '../../pull-requests/talk/host.ts'
import { hostFailureOf } from '../../specs/repo-sync/host-errors.ts'
import { hostUnavailable } from '../../specs/repo-sync/host-refusals.ts'
import type { RequestToRead } from '../../specs/repo-sync/request-to-read.ts'
import { findLink } from '../git/links.ts'
import { openProject } from '../projects/service.ts'
import type { PackagePlaces } from '../reading/places.ts'
import { record } from './arrive.ts'
import { askRequest } from './request.ts'
import { mayMerge, noPromotion, refuse, type PromotionActor, type PromotionEnv } from './service.ts'
import { findPromotion, type PromotionRequest, type PromotionRow } from './store.ts'

export type AtHostEnv = PromotionEnv & Pick<PeopleReviewsEnv, 'db' | 'git' | 'people' | 'hosts' | 'requests' | 'gitHubUrl' | 'botLogin'> & { places: PackagePlaces }

/** So long an answer of the host is the newest one: whoever waits for the checks has the page open. */
const GOOD_MS = 10_000
const KEPT = 500
/** The whole answer of the host about a merge. */
const MERGE_MS = 50_000

interface Seen {
  request: RequestToRead
  conversations: { conversations: HostConversation[]; isMore: boolean } | null
  ways: MergeWay[]
  at: number
}
interface Asked {
  row: PromotionRow & { request: PromotionRequest & { number: number } }
  repository: RepositoryRow
}

const cut = (words: string, max: number): string => kept(words, max)

function conversationsJson({ conversations, isMore }: NonNullable<Seen['conversations']>): Pick<StudioPromotionAtHost, 'conversations' | 'more'> {
  // what is still open is what somebody looks for
  const sorted = [...conversations.filter(({ isSolved }) => !isSolved), ...conversations.filter(({ isSolved }) => isSolved)]
  return {
    conversations: sorted.slice(0, L.conversations).map(({ path, isSolved, comments }) => {
      const shown = comments.length <= L.comments ? comments : [comments[0]!, ...comments.slice(1 - L.comments)]
      return {
        path, isSolved, left: comments.length - shown.length,
        comments: shown.map(({ author, isProgram, body, at, url }) => ({ by: author && cut(author.name, 320), isProgram, text: cut(body, L.commentChars), isCut: body.length > L.commentChars, at, url })),
      }
    }),
    more: isMore || sorted.length > L.conversations,
  }
}

export class PromotionsAtHost {
  private readonly seen = new Map<string, Promise<Seen>>()

  constructor(private readonly env: AtHostEnv) {}

  private inOrg<T>(orgId: string, userId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.env.db.withOrg(orgId, run, { name: `studio.promotions.${name}`, userId })
  }

  /** The one that waits, for somebody who sees the project. */
  private async find(tx: OrgTx, projectId: string, id: string): Promise<Asked> {
    const project = await openProject(tx, projectId)
    const row = await findPromotion(tx, project.branchOf ?? project.id, id)
    if (!row) throw noPromotion()
    if (!row.request || row.request.number === null) throw refuse('not_open', 'There is no pull request at the host yet.', { promotion: id })
    const link = await findLink(tx, row.targetId)
    const repository = link && (await repositoryById(tx, link.repositoryId, this.env.gitHubUrl))
    if (!repository) throw refuse('no_repository', 'The repository of this branch is not connected any more.')
    return { row: row as Asked['row'], repository }
  }

  /** What the host has now, or had a moment ago. `isFresh`: nothing from before counts. */
  private look(orgId: string, { row, repository }: Asked, isFresh = false): Promise<Seen> {
    const key = `${orgId}:${repository.id}:${row.request.number}`
    const before = this.seen.get(key)
    if (before && !isFresh) return before
    const asked = this.ask(orgId, repository, row.request.number)
    this.seen.delete(key)
    this.seen.set(key, asked)
    for (const old of this.seen.keys()) if (this.seen.size > KEPT) this.seen.delete(old)
    const forget = () => void (this.seen.get(key) === asked && this.seen.delete(key))
    void asked.then(() => setTimeout(forget, GOOD_MS).unref(), forget)
    return asked
  }

  private async ask(orgId: string, repository: RepositoryRow, number: number): Promise<Seen> {
    const { env } = this
    try {
      const request = await env.requests(orgId, repository).requestToRead(number)
      if (!request) throw refuse('not_open', 'The host has no such pull request any more.')
      const talk = env.hosts.talk(orgId, repository)
      const isOpen = request.state === 'open' || request.state === 'draft'
      const [conversations, ways] = await Promise.all([
        request.headSha === null ? null : orNull(talk.conversations(number, request.headSha, request.url)),
        isOpen ? orNull(talk.ways(number)) : null,
      ])
      return { request, conversations, ways: ways ?? [], at: env.now() }
    } catch (err) {
      hostUnavailable(err, env.now())
    }
  }

  async read(orgId: string, userId: string, projectId: string, id: string): Promise<StudioPromotionAtHost> {
    const { env } = this
    const { asked, me } = await this.inOrg(orgId, userId, 'at_host', async (tx) => {
      const found = await this.find(tx, projectId, id)
      const { account, login } = await meAt(env, tx, userId, found.repository, { pullRequestId: id, author: null })
      return { asked: found, me: { account, login } }
    })
    const [{ request, conversations, ways, at }, mayOpen] = await Promise.all([this.look(orgId, asked), mayRead(env, { orgId, userId }, asked.repository.id)])
    return {
      number: request.number, url: request.url, state: request.state, head: request.headSha,
      checks: request.checks.slice(0, L.checks).map(({ name, state, url }) => ({ name, state, url })),
      reviewers: request.reviewers.slice(0, L.checks).map(({ name, state, isTeam }) => ({ name, state, isTeam })),
      approvalsMissing: request.approvalsMissing,
      ...(conversations && mayOpen ? conversationsJson(conversations) : { conversations: null, more: false }),
      ways, me, at: new Date(at).toISOString(),
    }
  }

  async merge(orgId: string, actor: PromotionActor & ProjectStanding, projectId: string, id: string, { head, way }: StudioPromotionMerge): Promise<{ state: 'merged' | 'asked' }> {
    const { env } = this
    const { userId } = actor
    // what the step of the target asks for can need a look at the whole package
    const { asked, account } = await env.places.hold({ orgId, userId }, () => this.inOrg(orgId, userId, 'may_merge', async (tx) => {
      const found = await this.find(tx, projectId, id)
      const { state, request } = found.row
      // pressed twice, or merged there meanwhile
      if (state === 'done' || (state === 'open' && request.isMerged)) return { asked: null, account: null }
      if (state !== 'open') throw refuse('ended', 'This does not wait any more.', { promotion: id })
      await mayMerge(env, tx, found.row)
      return { asked: found, account: (await meAt(env, tx, userId, found.repository, { pullRequestId: id, author: null })).account }
    }))
    if (!asked) return { state: 'merged' }
    const { row, repository } = asked
    if (account !== 'linked') throw refuse('account', 'Your own account at the Git host is not linked.', { needs: account })
    const now = (await this.look(orgId, asked, true)).request
    const { number } = row.request
    if (now.state === 'closed') throw refuse('not_open', 'The pull request is closed at the host.')
    let state: 'merged' | 'asked' = 'merged'
    if (now.state !== 'merged') {
      // what was seen here, what people said yes to and what the host has are one commit
      if (now.headSha !== head || head !== row.request.commit) throw refuse('head_moved', 'The pull request has a newer commit. Look at it again.', { head: now.headSha })
      state = await this.mergeAs(orgId, userId, asked, head, way)
    }
    await throughOutage(() => this.inOrg(orgId, userId, 'merged', async (tx) => {
      if (now.state !== 'merged') await record(env, tx, actor, 'studio.promotion.merged', row.projectId, { promotionId: id, into: row.targetId, number, way, state })
      await askRequest(env.queue, tx, id)
    }))
    // the page asks again at once
    void this.look(orgId, asked, true).catch(() => {})
    return { state }
  }

  private async mergeAs(orgId: string, userId: string, asked: Asked, head: string, way: MergeWay): Promise<'merged' | 'asked'> {
    const { env } = this
    const { number } = asked.row.request
    const signal = AbortSignal.timeout(MERGE_MS)
    try {
      return await asPersonAt(env, { orgId, userId }, asked.repository, signal, (as) => env.hosts.voice(orgId, asked.repository, as, signal).merge(number, head, way))
    } catch (err) {
      if (err instanceof NoAccount) throw refuse('account', 'Your own account at the Git host gives no access any more.', { needs: err.needs })
      if (err instanceof HostRefused) throw refuse('host', 'The Git host did not merge it.', { words: err.message.slice(0, 1_000) })
      if (!(err instanceof HeadMoved) && !(err instanceof HostAway)) throw err
      // no answer says nothing: the host is asked how it is
      const now = await this.look(orgId, asked, true).catch(() => null)
      if (now?.request.state === 'merged') return 'merged'
      if (err instanceof HostAway || !now) throw new ApiError('unavailable', 'The Git host did not say whether it merged the pull request. Look again in a moment.', { details: { reason: 'host_unavailable', retryAfterSeconds: 10 } })
      if (now.request.headSha === head) throw refuse('host', 'The Git host did not merge it.', { words: err.message.slice(0, 1_000) })
      throw refuse('head_moved', 'The pull request has a newer commit. Look at it again.', { head: now.request.headSha })
    }
  }
}

/** A part that the host does not show now leaves the rest of the page as it is. */
async function orNull<T>(asked: Promise<T>): Promise<T | null> {
  try {
    return await asked
  } catch (err) {
    if (hostFailureOf(err) || err instanceof HostAway || err instanceof HostRefused || err instanceof ApiError) return null
    throw err
  }
}
