/**
 * The routes of what a person says about a pull request (schemas: `@nexgile/platform-client` schemas/pull-request-review.ts; docs/cloud/review-pull-requests.md). They
 * share the switch and the 404 of the routes that read. What somebody writes here is theirs alone, until it stands at the Git host.
 *
 * With an account of their own at the host they decide and merge there, and nobody else ever does it for them: without one, our bot writes their comments, with
 * their name in the first line.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import { PULL_REQUEST_REVIEW_LIMITS as L, type PullRequestDraft, type PullRequestRepair, type ROUTES } from '@nexgile/platform-client'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { repositoryFor } from '../access.ts'
import { questionHandlers } from '../ask/handlers.ts'
import { ChangedLines, linesAt, markedAgain, markOf, type MarkedLines } from '../lines.ts'
import { ownAccounts } from '../people.ts'
import { checkOf, conversationOf, draftAbout, repairsView, type RepairWhat } from '../repair/about.ts'
import { startRepair } from '../repair/start.ts'
import { headMoved, notThere, PullRequestReader, type Shown } from '../read.ts'
import { noteChanged, type RepositoryRow } from '../store.ts'
import { HeadMoved, HostAway, HostRefused } from '../talk/host.ts'
import { Conversations, findingsAmong, talkView, type Around } from './conversations.ts'
import { peopleReviewsEnv, type PeopleReviewsEnv } from './env.ts'
import { asPersonAt, meAt, NoAccount, type Me } from './me.ts'
import { isForgotten, orderSending, sendingView } from './send.ts'
import * as store from './store.ts'

type Routes = typeof ROUTES
type ReviewRouteId = Extract<keyof Routes, `pullRequestReview.${string}`>
type One = { orgId: string; repositoryId: string; number: number }

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Somebody who types saves every few seconds. */
const SAVES: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** Each writes at the Git host, or starts an agent. */
const SENDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** The whole answer of the host about a merge. */
const MERGE_MS = 50_000

const no = (reason: string, sentence: string, more: object = {}): ApiError => new ApiError('conflict', sentence, { details: { reason, ...more } })
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const changedElsewhere = (): ApiError => no('changed', 'This was changed somewhere else in the meantime.')
const beingSent = (): ApiError => no('being_sent', 'The review is on its way to the Git host.')

const isOnItsWay = (row: store.ReviewRow): boolean => row.state === 'waiting' || row.state === 'sending'

export function pullRequestReviewHandlers(
  deps: AppDeps, env: PeopleReviewsEnv = peopleReviewsEnv(deps), reader = new PullRequestReader(env), talk = new Conversations(env, reader),
): { [Id in ReviewRouteId]: HandlerDef<Routes[Id]> } {
  /** The person who asks; null: a service token. */
  const reads = (ctx: RequestContext): string | null => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal)
  }
  const person = (ctx: RequestContext): string => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
    return ctx.principal.userId
  }
  const inOrg = <T>(orgId: string, userId: string | null, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => deps.db.withOrg(orgId, run, { name: `pull_requests.${name}`, ...(userId ? { userId } : {}) })
  const may = (ctx: RequestContext, action: Parameters<typeof memberAllows>[1]): boolean => ctx.org !== undefined && memberAllows(ctx.org.standing, action)

  /** The pull request as it is known, for somebody who writes about it; 404 when they may not open the repository. */
  const opened = async (ctx: RequestContext, { orgId, repositoryId, number }: One, isFresh = false): Promise<{ userId: string; repository: RepositoryRow; shown: Shown; mine: store.Mine }> => {
    const userId = person(ctx)
    const repository = await repositoryFor(env, { orgId, userId }, repositoryId)
    const shown = await reader.request(orgId, repository, number, isFresh)
    return { userId, repository, shown, mine: { pullRequestId: shown.row.id, userId } }
  }
  const meIn = (tx: OrgTx, userId: string, repository: RepositoryRow, { row, request }: Shown): Promise<Me> => meAt(env, tx, userId, repository, { pullRequestId: row.id, author: request.author })
  const meta = (ctx: RequestContext) => ({ ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512).toWellFormed() ?? null, requestId: ctx.requestId })
  const writes = { authz: { action: 'cowork.comment', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: SAVES } as const
  const looks = { authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: READS, audit: null } as const
  const OWN_WORDS = 'what somebody writes here is seen by nobody else until they send it, and then the audit log says so'

  /** The lines that somebody marked, as the difference has them; null: it cannot be had now. */
  const linesNow = async (orgId: string, repository: RepositoryRow, number: number, head: string): Promise<ChangedLines | null> => {
    try {
      return new ChangedLines((await reader.differences(orgId, repository, number, head)).files)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unavailable') return null
      throw err
    }
  }

  return {
    'pullRequestReview.talk': {
      ...looks,
      async handle(ctx, { params: { orgId, repositoryId, number }, query: { head } }) {
        const userId = reads(ctx)
        const repository = await repositoryFor(env, { orgId, userId }, repositoryId)
        const { row, request } = await reader.at(orgId, repository, number, head)
        const [found, ways] = await Promise.all([
          talk.read(orgId, repository, { number, head, url: request.url }), request.state === 'open' && may(ctx, 'cowork.merge') ? talk.waysOf(orgId, repository, number) : [],
        ])
        const around = await inOrg(orgId, userId, 'talk', async (tx): Promise<Around> => ({
          accounts: userId ? (await ownAccounts(tx, userId, env.gitHubUrl)).accounts : [], findings: await findingsAmong(tx, repository.id, number, found),
          repairs: await repairsView(tx, row.id, 'conversation', env),
        }))
        return { head, conversations: talkView(repository, found, around), isMore: found.isMore || found.conversations.length > L.conversations, at: new Date(found.at).toISOString(), ways }
      },
    },

    'pullRequestReview.get': {
      ...looks,
      async handle(ctx, { params, query: { head } }) {
        const { orgId, number } = params
        const { userId, repository, shown, mine } = await opened(ctx, params)
        if (shown.request.headSha !== head) throw headMoved(shown.request.headSha)
        const now = new Date(env.now())
        const own = await inOrg(orgId, userId, 'review', async (tx) => {
          const row = await store.reviewOf(tx, mine)
          // the program that sent it is gone: whoever looks has another one go on
          if (row && isForgotten(row, env.now())) await orderSending(env, tx, row.id, now)
          return {
            row, drafts: await store.draftsOf(tx, mine), me: await meIn(tx, userId, repository, shown),
            repairs: { draft: await repairsView(tx, mine.pullRequestId, 'draft', env), check: await repairsView(tx, mine.pullRequestId, 'check', env) },
          }
        })
        const changed = own.drafts.some((d) => d.place && d.headSha !== head) ? await linesNow(orgId, repository, number, head) : null
        const { row } = own
        return {
          head, version: row?.version ?? 0, body: row?.body ?? '', sending: sendingView(row), me: own.me,
          drafts: own.drafts.map((d): PullRequestDraft => {
            const place = d.place === null || d.headSha === head ? d.place : changed && markedAgain({ ...d.place, print: d.print! }, changed)
            return {
              id: d.id, version: d.version, body: d.body, place, marked: d.place && { ...d.place, head: d.headSha }, isLost: d.place !== null && place === null && changed !== null, replyTo: d.replyTo, words: d.words,
              savedAt: d.updatedAt.toISOString(), repair: own.repairs.draft.get(d.id) ?? null,
            }
          }),
          may: { comment: may(ctx, 'cowork.comment'), approve: may(ctx, 'cowork.approve'), merge: may(ctx, 'cowork.merge'), repair: may(ctx, 'cowork.threads.start') && env.mayStart(orgId, userId), ask: env.isAiOn(orgId) },
          repairs: shown.request.checks.slice(0, 500).flatMap(({ name }) => {
            const repair = own.repairs.check.get(checkOf(head, name))
            return repair ? [{ check: name.slice(0, 1_000).toWellFormed(), repair }] : []
          }),
        }
      },
    },

    'pullRequestReview.save': {
      ...writes, audit: { none: OWN_WORDS },
      async handle(ctx, { params, body }) {
        const { userId, mine } = await opened(ctx, params)
        return inOrg(params.orgId, userId, 'review_save', async (tx) => {
          const before = await store.reviewOf(tx, mine, true)
          if (before && isOnItsWay(before)) throw beingSent()
          if ((before?.version ?? 0) !== body.version) throw changedElsewhere()
          const row = await store.lockReview(tx, mine, new Date(env.now()))
          return { version: await store.saveBody(tx, row.id, body.body, new Date(env.now())) }
        })
      },
    },

    'pullRequestReview.saveDraft': {
      ...writes, audit: { none: OWN_WORDS },
      async handle(ctx, { params, body }) {
        const { orgId, number, draftId } = params
        const { userId, repository, shown, mine } = await opened(ctx, params)
        const placed = body.version === 0 ? await placeOf(orgId, repository, number, shown, body.at!) : null
        return inOrg(orgId, userId, 'draft_save', async (tx) => {
          const at = new Date(env.now())
          if (isOnItsWay(await store.lockReview(tx, mine, at))) throw beingSent()
          const before = await store.draftOf(tx, mine, draftId)
          if (placed) {
            // the same request once more, whose first answer was lost
            if (before) {
              if (before.version === 1 && before.body === body.body) return { version: 1 }
              throw changedElsewhere()
            }
            if ((await store.draftsOf(tx, mine)).length >= L.drafts) throw no('too_many', `A review has ${L.drafts} comments at most. Send these first.`)
            const added = await store.addDraft(tx, mine, { id: draftId, body: body.body, ...placed }, at)
            if (!added) throw notThere()
            return { version: added.version }
          }
          if (!before) throw notThere()
          if (before.version !== body.version) throw changedElsewhere()
          return { version: await store.changeDraft(tx, mine, draftId, body.body, at) }
        })
      },
    },

    'pullRequestReview.deleteDraft': {
      ...writes, audit: { none: OWN_WORDS },
      async handle(ctx, { params }) {
        const { userId, mine } = await opened(ctx, params)
        await inOrg(params.orgId, userId, 'draft_delete', async (tx) => {
          const row = await store.reviewOf(tx, mine, true)
          if (row && isOnItsWay(row)) throw beingSent()
          if (!(await store.deleteDraft(tx, mine, params.draftId))) throw notThere()
        })
        return undefined
      },
    },

    'pullRequestReview.send': {
      ...writes, rateLimit: SENDS, audit: { none: 'the job that sends the review writes the audit row, with what stands at the Git host then' },
      async handle(ctx, { params, body }) {
        const { orgId, number } = params
        const { decision, head, asMe } = body
        const { userId, repository, shown, mine } = await opened(ctx, params)
        if (shown.request.headSha !== head) throw headMoved(shown.request.headSha)
        if (decision === 'approve' && !may(ctx, 'cowork.approve')) throw new ApiError('forbidden')
        if (decision !== 'comment' && !asMe) throw invalid('body.asMe', 'must be true to decide: our bot decides nothing')
        if (decision !== 'comment' && shown.request.state !== 'open' && shown.request.state !== 'draft') throw no('closed', 'The pull request is closed.')
        const { me, drafts } = await inOrg(orgId, userId, 'review_me', async (tx) => ({ me: await meIn(tx, userId, repository, shown), drafts: await store.draftsOf(tx, mine) }))
        if (asMe && me.account !== 'linked') throw no('account', 'Your own account at the Git host is not linked.', { needs: me.account })
        if (decision === 'approve' && me.own && !me.mayApproveOwn) throw no('own', 'Your organisation lets nobody approve a pull request of their own.', { because: me.own })
        const changed = drafts.some((d) => d.place && d.headSha !== head) ? await linesNow(orgId, repository, number, head) : null
        const lost = changed ? drafts.filter((d) => d.place && d.headSha !== head && !markedAgain({ ...d.place, print: d.print! }, changed)).map((d) => d.id) : []
        if (lost.length > 0) throw no('lines_gone', 'A newer commit took the lines of a comment away.', { drafts: lost })
        const row = await inOrg(orgId, userId, 'review_send', async (tx) => {
          const at = new Date(env.now())
          const before = await store.reviewOf(tx, mine, true)
          if (before && isOnItsWay(before)) throw beingSent()
          const saw = new Map(body.drafts.map((d) => [d.id, d.version]))
          const now = await store.draftsOf(tx, mine)
          if ((before?.version ?? 0) !== body.version || now.length !== saw.size || now.some((d) => saw.get(d.id) !== d.version)) throw changedElsewhere()
          if (decision !== 'approve' && now.length === 0 && (before?.body ?? '').trim() === '') throw no('nothing_to_send', decision === 'comment' ? 'There is nothing to send yet.' : 'Say what shall change.')
          const locked = before ?? (await store.lockReview(tx, mine, at))
          const ordered = await store.orderReview(tx, locked.id, { decision, asPerson: asMe, head, total: now.length }, at)
          await orderSending(env, tx, ordered.id, at)
          return ordered
        })
        return { sending: sendingView(row)! }
      },
    },

    'pullRequestReview.merge': {
      authz: { action: 'cowork.merge', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: SENDS,
      audit: { none: 'the handler writes the audit row once the Git host has taken it' },
      async handle(ctx, { params, body: { head, way } }) {
        const { orgId, number } = params
        const { userId, repository, shown } = await opened(ctx, params, true)
        const me = await inOrg(orgId, userId, 'merge_me', (tx) => meIn(tx, userId, repository, shown))
        if (me.account !== 'linked') throw no('account', 'Your own account at the Git host is not linked.', { needs: me.account })
        // pressed twice, or merged there meanwhile
        if (shown.request.state === 'merged') return { state: 'merged' }
        if (shown.request.state === 'closed') throw no('closed', 'The pull request is closed.')
        if (shown.request.headSha !== head) throw headMoved(shown.request.headSha)
        const signal = AbortSignal.timeout(MERGE_MS)
        const after = async (): Promise<Shown> => reader.request(orgId, repository, number, true)
        let state: 'merged' | 'asked'
        try {
          state = await asPersonAt(env, { orgId, userId }, repository, signal, (as) => env.hosts.voice(orgId, repository, as, signal).merge(number, head, way))
        } catch (err) {
          if (err instanceof NoAccount) throw no('account', 'Your own account at the Git host gives no access any more.', { needs: err.needs })
          if (err instanceof HostRefused) throw no('host', 'The Git host did not merge it.', { words: err.message })
          if (err instanceof HeadMoved) {
            const now = await after()
            throw now.request.headSha === head ? no('host', 'The Git host did not merge it.', { words: err.message }) : headMoved(now.request.headSha)
          }
          if (!(err instanceof HostAway)) throw err
          // no answer says nothing: the host is asked how it is
          const now = await after().catch(() => null)
          if (now?.request.state !== 'merged' || now.known.problem) throw new ApiError('unavailable', 'The Git host did not say whether it merged the pull request. Look again in a moment.', { details: { reason: 'host_unavailable', retryAfterSeconds: 10 } })
          state = 'merged'
        }
        await throughOutage(() => inOrg(orgId, userId, 'merged', async (tx) => {
          await noteChanged(tx, shown.row.id)
          await env.audit.record({ action: 'review.merged', orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success', details: { pr_number: number, way, state }, ...meta(ctx) }, tx)
        }))
        talk.forget(orgId, repository.id, number)
        // the lists show it at once; when the host does not answer now, the next look does
        await after().catch(() => {})
        return { state }
      },
    },

    'pullRequestReview.repair': {
      authz: { action: 'cowork.threads.start', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: SENDS,
      audit: { none: 'the handler writes the audit row in the transaction that starts the thread; whoever comes second starts nothing' },
      async handle(ctx, { params, body }) {
        const { orgId, number } = params
        const { userId, repository, shown, mine } = await opened(ctx, params, true)
        if (shown.request.headSha !== body.head) throw headMoved(shown.request.headSha)
        const { about } = body
        const what = async (): Promise<RepairWhat | null> => {
          if (about.kind === 'draft') {
            const draft = await inOrg(orgId, userId, 'draft', (tx) => store.draftOf(tx, mine, about.draftId))
            return draft && draftAbout(draft)
          }
          if (about.kind === 'check') {
            const check = shown.request.checks.find((c) => c.name === about.name && c.state === 'failed')
            return check ? { kind: 'check', key: checkOf(body.head, check.name), check: check.name, url: check.url } : null
          }
          const { conversations } = await talk.read(orgId, repository, { number, head: body.head, url: shown.request.url })
          const found = conversations.find((c) => c.key === about.key)
          return found ? conversationOf(found) : null
        }
        const found = await what()
        if (!found) throw no('gone', 'This is not there any more.')
        const changed = 'place' in found && found.place ? await linesNow(orgId, repository, number, body.head) : null
        const repair: PullRequestRepair = await startRepair(env, { orgId, repository, shown, about: found, lines: markedIn(found, changed), note: body.note ?? null }, { userId, request: meta(ctx) })
        return { repair }
      },
    },

    ...questionHandlers({ env, reader, opened, inOrg, meta, looks }),
  }

  /** Where a new comment goes, with the mark by which its lines are found again. */
  async function placeOf(orgId: string, repository: RepositoryRow, number: number, shown: Shown, at: NonNullable<Parameters<HandlerDef<Routes['pullRequestReview.saveDraft']>['handle']>[1]['body']['at']>): Promise<Pick<store.DraftRow, 'place' | 'print' | 'replyTo' | 'headSha'>> {
    const now = shown.request.headSha
    if ('replyTo' in at) {
      // while the host does not answer, it says at the end whether there is such a conversation
      const known = await talk.read(orgId, repository, { number, head: now, url: shown.request.url }).catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'unavailable') return null
        throw err
      })
      if (known && !known.conversations.some((c) => c.key === at.replyTo)) throw invalid('body.at.replyTo', 'is no conversation of this pull request')
      return { place: null, print: null, replyTo: at.replyTo, headSha: at.head }
    }
    const said: MarkedLines = { before: at.before, lines: at.lines, after: at.after }
    // a newer commit came while somebody wrote: what they saw is all there is of the older one
    const changed = at.head === now ? await linesNow(orgId, repository, number, now) : null
    const marked = changed ? linesAt(at.place, changed) : said
    if (!marked) throw invalid('body.at.place', 'is not in the difference of this commit')
    return { place: at.place, print: markOf(marked), replyTo: null, headSha: at.head }
  }
}

function markedIn(what: RepairWhat, changed: ChangedLines | null): readonly string[] | null {
  return 'place' in what && what.place && changed ? (linesAt(what.place, changed)?.lines ?? null) : null
}
