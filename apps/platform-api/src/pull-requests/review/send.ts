/**
 * Sends a review that a person wrote here to its Git host (PRQ-5, docs/cloud/review-pull-requests.md): in a job, so that the page does not wait and a program that
 * stops takes nothing with it.
 *
 * What goes is written down before it goes, and is no longer here once it stands there. When no answer came, the next try looks first what stands at the host, so
 * nothing is written twice and nothing is lost. Whoever decides, decides about the commit that they read: with a newer one it stops. Comments follow their lines.
 * Rights, the account and the organisation's rules are looked at in the moment of sending, not only when the button was pressed.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import type { PullRequestSending, PullRequestSendProblem } from '@nexgile/platform-client'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { escapeMarkdown } from '../../specs/github/comment.ts'
import { mayRead } from '../access.ts'
import type { PullRequestsEnv } from '../env.ts'
import { ChangedLines, markedAgain } from '../lines.ts'
import { isOneOf, type HostAccount } from '../people.ts'
import { problemOf, type PullRequestReader } from '../read.ts'
import { noteChanged, repositoryById, type RepositoryRow } from '../store.ts'
import { HeadMoved, HostAway, HostRefused, PartRefused, type CommentToSend, type Spot } from '../talk/host.ts'
import { safeWords, type AtHost } from '../talk/index.ts'
import type { Conversations, Talk } from './conversations.ts'
import type { PeopleReviewsEnv } from './env.ts'
import { asPersonAt, meAt, NoAccount } from './me.ts'
import * as store from './store.ts'

export const SEND_JOB = 'pull_requests.send_review'

const SECOND = 1_000
/** One request to a host takes less, and each of them holds it anew. */
const HELD_MS = 3 * 60 * SECOND
const TRIES = 3
const PAUSES_MS = [10 * SECOND, 40 * SECOND] as const
const FORGOTTEN_MS = 90 * SECOND
/** The clocks of a host and ours are not the same. */
const CLOCKS_MS = 120 * SECOND
/** So often a push may overtake the comments of one try. */
const OVERTAKEN = 3

export interface Sender {
  env: PeopleReviewsEnv
  reader: PullRequestReader
  talk: Conversations
}

export const orderSending = (env: Pick<PullRequestsEnv, 'queue' | 'now'>, tx: OrgTx, id: string, at: Date): Promise<string> => {
  const isSoon = at.getTime() <= env.now()
  return env.queue.enqueue({ kind: SEND_JOB, orgId: tx.orgId, payload: { reviewId: id }, dedupeKey: `${SEND_JOB}:${id}:${Math.floor(at.getTime() / SECOND)}`, maxAttempts: 3, ...(isSoon ? { isSoon } : { runAt: at }) }, tx)
}

/** It waits, and nobody works on it: the program that had it is gone, or its job never came. */
export const isForgotten = (row: store.ReviewRow, now: number): boolean =>
  (row.state === 'sending' && row.heldUntil!.getTime() < now) || (row.state === 'waiting' && row.askedAt!.getTime() < now - FORGOTTEN_MS - PAUSES_MS[1])

export const sendingView = (row: store.ReviewRow | null): PullRequestSending | null =>
  row === null || row.askedAt === null
    ? null
    : {
        state: row.state === 'waiting' || row.state === 'sending' ? 'sending' : row.state === 'stopped' ? 'stopped' : 'sent', decision: row.decision!, asMe: row.asPerson!,
        problem: row.problem, part: row.part, words: row.words, total: row.total, there: row.there, at: (row.doneAt ?? row.askedAt).toISOString(),
      }

/** It ends here: with a reason that the page says, or for its next try. */
class Ends extends Error {
  override readonly name = 'SendingEnds'
  constructor(readonly problem: PullRequestSendProblem, readonly more: Partial<Pick<store.Stopped, 'part' | 'words' | 'draftId'>> & { isPassing?: boolean } = {}) {
    super(`The review was not sent: ${problem}`)
  }
}

function endOf(err: unknown): Ends | null {
  if (err instanceof Ends) return err
  if (err instanceof PartRefused) return new Ends('refused', { part: err.part, words: err.message, draftId: err.comment })
  if (err instanceof HeadMoved) return new Ends('head_moved')
  if (err instanceof NoAccount) return new Ends('account')
  if (err instanceof HostRefused) return new Ends(err.refusal === 'words' ? 'refused' : 'no_access', { words: err.message })
  if (err instanceof HostAway) return new Ends('away', { isPassing: true })
  const host = problemOf(err)?.problem
  if (host) return host === 'away' || host === 'limited' ? new Ends('away', { isPassing: true }) : new Ends('no_access')
  if (err instanceof ApiError) return err.code === 'unavailable' ? new Ends('away', { isPassing: true }) : err.code === 'not_found' ? new Ends('no_access') : null
  return null
}

export async function sendReview(sender: Sender, orgId: string, id: string, signal: AbortSignal): Promise<void> {
  const { env, talk } = sender
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `pull_requests.${name}` })
  const begun = env.now()
  const held = await inOrg('review_hold', (tx) => store.holdReview(tx, id, new Date(begun), new Date(begun + HELD_MS)))
  if (!held) return
  const over = async (tx: OrgTx, there: number, problem: PullRequestSendProblem | null) => {
    await noteChanged(tx, held.pullRequestId)
    await env.audit.record({
      action: 'review.sent', orgId, actor: { type: 'user', id: held.userId }, target: { type: 'repository', id: held.repositoryId }, outcome: problem === null ? 'success' : 'failure',
      details: { pr_number: held.number, decision: held.decision, as_person: held.asPerson, comments: there, ...(problem === null ? {} : { problem }) }, ip: null, userAgent: null, requestId: null,
    }, tx)
  }
  const forget = () => talk.forget(orgId, held.repositoryId, held.number)
  try {
    await deliver(sender, orgId, held, signal)
    await throughOutage(() => inOrg('review_end', async (tx) => {
      const there = await store.endReview(tx, held, new Date(env.now()))
      if (there !== null) await over(tx, there, null)
    }))
    forget()
  } catch (err) {
    forget()
    if (err instanceof store.NotHeld) return
    const ends = endOf(err)
    const problem = ends?.problem ?? 'internal'
    const isLast = held.tries >= TRIES || !(ends?.more.isPassing ?? true)
    env.log.warn('A review was not sent', { event: 'pull_requests.review_not_sent', org_id: orgId, repository_id: held.repositoryId, problem, is_last: isLast, tries: held.tries, error: err instanceof Error ? err.name : 'unknown' })
    await throughOutage(() => inOrg('review_stop', async (tx) => {
      if (isLast) {
        const there = await store.stopReview(tx, held, { problem, part: ends?.more.part ?? null, words: ends?.more.words ?? null, draftId: ends?.more.draftId ?? null }, new Date(env.now()))
        if (there !== null) await over(tx, there, problem)
        return
      }
      await store.letReviewGo(tx, held)
      await orderSending(env, tx, held.id, new Date(env.now() + (PAUSES_MS[held.tries - 1] ?? PAUSES_MS[1])))
    }))
    // something of ours went wrong: the job says so, and what is above has settled the row
    if (!ends && isLast) throw err
  }
}

interface About {
  repository: RepositoryRow
  name: string
  account: HostAccount | null
}

async function deliver(sender: Sender, orgId: string, held: store.HeldReview, signal: AbortSignal): Promise<void> {
  const { env } = sender
  const who = { orgId, userId: held.userId }
  const { repository, standing, name } = await env.db.withOrg(orgId, async (tx) => {
    const [person] = await tx.named('pull_requests.writer')<{ name: string }>`select display_name as name from users where id = ${held.userId}`
    return { repository: await repositoryById(tx, held.repositoryId, env.gitHubUrl), standing: await standingIn(tx, held.userId), name: person?.name ?? '' }
  }, { userId: held.userId, name: 'pull_requests.review_about' })
  if (!standing || !env.isOn(orgId) || !memberAllows(standing, 'cowork.comment') || (held.decision === 'approve' && !memberAllows(standing, 'cowork.approve'))) throw new Ends('no_right')
  if (!repository || !(await mayRead(env, who, held.repositoryId))) throw new Ends('no_access')
  if (!env.isHostOn(orgId, repository.provider)) throw new Ends('away')
  if (!held.asPerson) {
    // our bot never decides
    if (held.decision !== 'comment') throw new Ends('account')
    return overtaken(sender, orgId, held, { repository, name, account: null }, null, signal)
  }
  return asPersonAt(env, who, repository, signal, (as) =>
    overtaken(sender, orgId, held, { repository, name, account: { provider: repository.provider, baseUrl: repository.baseUrl, id: as.id, login: as.login } }, as, signal))
}

/** Comments that a push overtook go to their lines in the new commit. */
async function overtaken(sender: Sender, orgId: string, held: store.HeldReview, about: About, as: AtHost | null, signal: AbortSignal): Promise<void> {
  for (let n = 1; ; n += 1) {
    try {
      return await write(sender, orgId, held, about, as, signal)
    } catch (err) {
      if (!(err instanceof HeadMoved) || held.decision !== 'comment' || n === OVERTAKEN) throw err
    }
  }
}

async function write({ env, reader, talk }: Sender, orgId: string, held: store.HeldReview, about: About, as: AtHost | null, signal: AbortSignal): Promise<void> {
  const { repository, account } = about
  const { number, decision, userId } = held
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => throughOutage(() => env.db.withOrg(orgId, run, { userId, name: `pull_requests.${name}` }))
  const { request, known } = await reader.request(orgId, repository, number, true)
  if (known.problem) throw new HostAway(`The host does not show the pull request (${known.problem}).`)
  const head = request.headSha
  if (decision !== 'comment' && head !== held.headSha) throw new HeadMoved('The pull request has a newer commit.')

  const read = () => inOrg('review_parts', async (tx) => ({
    drafts: await store.draftsOf(tx, held), row: (await store.reviewOf(tx, held))!,
    me: decision === 'approve' ? await meAt(env, tx, userId, repository, { pullRequestId: held.pullRequestId, author: request.author }) : null,
  }))
  let { drafts, row } = await read().then((parts) => {
    if (parts.me?.own && !parts.me.mayApproveOwn) throw new Ends('own')
    return parts
  })

  const until = () => new Date(env.now() + HELD_MS)
  const asWritten = (body: string) => (as === null ? `**${escapeMarkdown(about.name)}** wrote in Nexgile:\n\n${body}` : body)
  const isMoved = drafts.some((d) => d.place && d.headSha !== head)
  const changed = isMoved ? new ChangedLines((await reader.differences(orgId, repository, number, head)).files) : null
  /** Where the lines of a comment stand now; null: they are gone, or it is an answer. */
  const spotOf = (d: store.DraftRow): Spot | null => (d.place === null || d.headSha === head ? d.place : markedAgain({ ...d.place, print: d.print! }, changed!))

  let isDecided = false
  if (row.bodyTriedAt || row.decisionTriedAt || drafts.some((d) => d.triedAt)) {
    const there = thereAlready(await talk.read(orgId, repository, { number, head, url: request.url }, true), {
      isMine: (author) => account === null || isOneOf([account], repository, author), textOf: (body) => safeWords(repository, asWritten(body)), drafts, spotOf, row, decision,
    })
    if (there.comments.length > 0 || there.body) await inOrg('review_stands', (tx) => store.noteStands(tx, held, there, until()))
    // the other hosts take the same decision twice as one
    isDecided = there.decision && repository.provider === 'github'
    ;({ drafts, row } = await read())
  }

  const comments = drafts.map((d): CommentToSend => {
    const spot = spotOf(d)
    if (d.place && !spot) throw new Ends('lines_gone', { part: 'comment', draftId: d.id })
    return { id: d.id, spot, replyTo: d.replyTo, body: asWritten(d.body) }
  })
  const body = row.body.trim() === '' ? '' : asWritten(row.body)
  const rest = isDecided ? 'comment' : decision
  if (rest === 'comment' && comments.length === 0 && body === '') return

  const now = () => new Date(env.now())
  if (rest !== 'comment') await inOrg('review_tries', (tx) => store.noteTries(tx, held, { comments: [], body: false, decision: true }, now(), until()))
  await env.hosts.voice(orgId, repository, as, signal).send({ number, head, decision: rest, body, comments }, {
    tries: (what) => inOrg('review_tries', (tx) => store.noteTries(tx, held, { ...what, decision: false }, now(), until())),
    stands: (what) => inOrg('review_stands', (tx) => store.noteStands(tx, held, what, until())),
    gone: (ids) => inOrg('review_gone', (tx) => store.noteGone(tx, held, drafts.filter((d) => ids.includes(d.id)), now(), until())),
  })
}

const sameText = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').trim()

/** Which parts of a review stand at the host already, after a try of which nobody knows how it ended. */
export function thereAlready(
  { conversations }: Pick<Talk, 'conversations'>,
  of: {
    isMine: (author: Talk['conversations'][number]['comments'][number]['author']) => boolean
    textOf: (body: string) => string
    drafts: readonly store.DraftRow[]
    spotOf: (draft: store.DraftRow) => Spot | null
    row: Pick<store.ReviewRow, 'body' | 'bodyTriedAt' | 'decisionTriedAt'>
    decision: store.HeldReview['decision']
  },
): { comments: string[]; body: boolean; decision: boolean } {
  const all = conversations.flatMap((talk) => talk.comments.map((comment, n) => ({ talk, comment, isAnswer: n > 0, text: sameText(comment.body) })))
  const taken = new Set<object>()
  /** Each comment of the host is one of ours at most. */
  const take = (since: Date, fits: (c: (typeof all)[number]) => boolean): boolean => {
    const found = all.find((c) => !taken.has(c) && c.comment.at !== null && Date.parse(c.comment.at) >= since.getTime() - CLOCKS_MS && of.isMine(c.comment.author) && fits(c))
    if (found) taken.add(found)
    return found !== undefined
  }
  const comments = of.drafts.filter((d) => {
    if (!d.triedAt) return false
    const text = sameText(of.textOf(d.body))
    if (d.replyTo !== null) return take(d.triedAt, (c) => c.isAnswer && c.talk.key === d.replyTo && c.text === text)
    const at = of.spotOf(d)
    // a host names a line that stayed by its number in the file now, whichever side was marked
    return take(d.triedAt, ({ talk, ...c }) => !c.isAnswer && c.text === text && talk.path === (at ?? d.place!).path && (!at || !talk.spot || talk.isOutdated || talk.spot.side !== at.side || talk.spot.to === at.to))
  }).map((d) => d.id)
  const verdict = of.decision === 'approve' ? 'approved' : of.decision === 'ask_for_changes' ? 'changes_requested' : null
  const text = sameText(of.textOf(of.row.body))
  const body = of.row.bodyTriedAt !== null && of.row.body.trim() !== '' && take(of.row.bodyTriedAt, (c) => c.talk.path === null && !c.isAnswer && c.text === text)
  const { decisionTriedAt } = of.row
  const decision = verdict !== null && decisionTriedAt !== null && all.some((c) => c.comment.verdict === verdict && c.comment.at !== null && Date.parse(c.comment.at) >= decisionTriedAt.getTime() - CLOCKS_MS && of.isMine(c.comment.author))
  return { comments, body, decision }
}

export function registerSendJob(registry: JobRegistry, senderOf: () => Sender): void {
  if (registry.has(SEND_JOB)) return
  registry.register(SEND_JOB, {
    samplePayload: { reviewId: '01a2273d-97a2-7000-9e62-918f72541c84' },
    maxAttempts: 3,
    // somebody waits for it in front of the page
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isFirst: true },
    async handler(payload, ctx) {
      if (!ctx.orgId) return
      await sendReview(senderOf(), ctx.orgId, (payload as { reviewId: string }).reviewId, ctx.signal)
    },
  })
}
