/**
 * The automatic review on GitLab, Azure DevOps and Bitbucket (PRQ-3), with the credential of the organisation's connection. A `TalkHost` says how
 * one of them reads and writes (gitlab.ts, azure-devops.ts, bitbucket-cloud.ts, bitbucket-server.ts); what a review makes of it is the same for all
 * of them and stands here once: which conversation is ours, what is written once, and what is no longer there.
 *
 * - None of them takes many comments in one call that can be looked at afterwards, so each finding goes alone: at its line; at its file, when the host
 *   does not take the line; else only the summary has it.
 * - A comment is ours when the host says that we wrote it. Where it does not say who we are (a token of Bitbucket Cloud), the oldest one with the
 *   mark counts: nobody knows the number of a finding before our comment stands there.
 */
import type { PullRequestData } from '../../drift/pull-request-job.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError } from '../../specs/repo-sync/host-error-types.ts'
import type { FileToRead, OpenRequest } from '../../specs/repo-sync/request-to-read.ts'
import { parsePatch, type ChangedFile, type DiffLine, type Place } from '../diff.ts'
import { APPROVAL_MARK, findingIn, HostTrouble, SUMMARY_MARK, type CheckState, type FindingToWrite, type HostCheckout, type HostWriter, type OpenPullRequest, type OwnAccount, type OwnComment, type ReviewApprovals, type ReviewHost, type StandingApproval, type WrittenHow } from '../host.ts'
import type { GitRelayProblem } from '../../relay/git-errors.ts'
import type { RightNotes } from '../missing-right.ts'
import { wordsOfHost, type ReviewProduct } from './words.ts'

export interface TalkComment {
  id: number
  body: string
  /** Null: the host does not say who. */
  writer: (HostWriter & { isProgram: boolean }) | null
}

/** A conversation of a pull request. */
export interface Talk {
  /** As the host names it, for closing it and answering in it. */
  key: string
  closed: OwnComment['resolved']
  isHalfOpen?: true
  /** The oldest first; the first one began it. */
  comments: TalkComment[]
}

/** One comment to write beside the code. `place` null: at the file. */
export interface ToWrite {
  path: string
  place: Place | null
  body: string
  isTask: boolean
}

export interface Beside {
  /** Writes one comment and returns its number; null: the host does not take it there. */
  write(what: ToWrite): Promise<number | null>
  /** Where the host takes no commit with a comment: looks whether the branch moved meanwhile, and then takes back what was written. */
  end?(): Promise<void>
}

/** What one host answers and takes. The numbers of comments are its own, or made of its own. */
export interface TalkHost {
  product: Exclude<ReviewProduct, 'github'>
  /** Where a connection can go through a relay: why its last call did not come through. */
  relayProblem?(): GitRelayProblem | null
  open(max: number): Promise<{ items: OpenPullRequest[]; more: boolean }>
  readPullRequest(number: number): Promise<PullRequestData | null>
  checkoutOf(pr: PullRequestData): HostCheckout | null
  changedFiles(number: number): Promise<{ files: ChangedFile[]; more: boolean }>
  /** Whether an account is the one that writes here for us; null: the host does not say. */
  me(): Promise<((writer: HostWriter) => boolean) | null>
  /** All conversations, the oldest first. */
  talks(number: number): Promise<Talk[]>
  /** Makes ready to write at this commit, in these files. */
  beside(number: number, headSha: string, paths: ReadonlySet<string>): Promise<Beside>
  /** Changes the text of a comment; false: it is gone, or not ours. */
  change(number: number, commentId: number, body: string): Promise<boolean>
  /** Closes a conversation with all that belongs to it, because it is solved or because a person said that it is no problem, or opens it again. */
  setClosed(number: number, key: string, how: 'solved' | 'closed' | 'open'): Promise<void>
  /** Answers in a conversation; null: it is gone. */
  reply(number: number, key: string, body: string): Promise<number | null>
  /** Writes below the pull request, beside no code. */
  say(number: number, body: string): Promise<number>
  /** Null: the host does not tell this credential. */
  mayWrite(writer: HostWriter): Promise<boolean | null>
  /** Left out where the host has no sign for it. */
  markSeen?(number: number, commentId: number): Promise<void>
  showCheck(at: { number: number; headSha: string }, state: CheckState, url: string): Promise<void>
  /** PRQ-9. None of them has a text for an approval, or asks for one. */
  approvals: Pick<ReviewApprovals, 'us' | 'standing' | 'checks' | 'pushes'> & {
    give(...at: [number: number, headSha: string, us: OwnAccount]): ReturnType<ReviewApprovals['give']>
    take(...at: [number: number, approval: StandingApproval, us: OwnAccount]): Promise<void>
  }
}

/** What only whoever looks after the relay can change: a repository that its file does not list, or lists for reading alone, and a relay from before the review. */
const RELAY_REFUSES: ReadonlySet<GitRelayProblem> = new Set(['repository_not_listed', 'push_not_allowed', 'request_not_allowed'])

/** What a failure of the host means for a review. `relay`: why the relay of the connection did not pass the call on. */
export function troubleOf(op: string, err: unknown, relay: GitRelayProblem | null = null): unknown {
  // the file of the relay, or its age, says no; no right of a credential would help
  if (relay !== null && RELAY_REFUSES.has(relay)) return new HostTrouble('lost', op, null, relay, `relay:${relay}`)
  if (err instanceof HostRateLimitError) return new HostTrouble('wait', op, err.resetAt, String(err.status))
  if (err instanceof HostAccessError) return new HostTrouble('lost', op, null, err.reason)
  if (err instanceof HostScopeError) return new HostTrouble('lost', op, null, '403', err.scope)
  if (err instanceof HostRequestError) {
    const status = err.status === null ? (relay ?? 'error') : String(err.status)
    if (err.retryAt !== null) return new HostTrouble('wait', op, err.retryAt, status)
    // refused, or the repository is not there any more
    return new HostTrouble(!err.retryable && (err.status === 401 || err.status === 403 || err.status === 404) ? 'lost' : 'away', op, null, status)
  }
  return err
}

/** A line, a file or a text that the host does not take, and the call was right in all else. */
export const isRefused = (err: unknown): boolean => err instanceof HostRequestError && !err.retryable && (err.status === 400 || err.status === 409 || err.status === 422)

/** The open pull requests as every host's client lists them. */
const openOf = ({ number, headSha, state, openedAt, changedAt }: OpenRequest): OpenPullRequest => ({ number, head: headSha, isDraft: state === 'draft', openedAt, changedAt })
export const openPullRequests = async (listed: Promise<{ items: OpenRequest[]; isMore: boolean }>): Promise<{ items: OpenPullRequest[]; more: boolean }> => {
  const { items, isMore } = await listed
  return { items: items.map(openOf), more: isMore }
}

/** A changed file as every host's client reads it, for the review. */
export const changedFileOf = (f: FileToRead): ChangedFile => ({ path: f.path, previousPath: f.previousPath, status: f.status, additions: f.additions ?? 0, deletions: f.deletions ?? 0, patch: f.patch })

/** The first and the last line of a place in the difference of its file; null: they are not in it, or not next to each other. */
export function spanOf(patch: string | null, place: Place): { start: DiffLine; end: DiffLine } | null {
  const at = (l: DiffLine) => (place.side === 'new' ? l.newLine : l.oldLine)
  for (const { lines } of patch === null ? [] : parsePatch(patch)) {
    const end = lines.find((l) => at(l) === place.line)
    const start = lines.find((l) => at(l) === (place.startLine ?? place.line))
    if (end) return start ? { start, end } : null
  }
  return null
}

export function connectedReviewHost(host: TalkHost, rights?: RightNotes): ReviewHost {
  const words = wordsOfHost(host.product)
  const guarded = async <T>(op: string, run: () => Promise<T>): Promise<T> => {
    let done: T
    try {
      done = await run()
    } catch (err) {
      const trouble = troubleOf(op, err, host.relayProblem?.())
      if (trouble instanceof HostTrouble) await rights?.missing(op, trouble)
      throw trouble
    }
    await rights?.works(op)
    return done
  }
  let me: ReturnType<TalkHost['me']> | null = null
  const whoWeAre = (): ReturnType<TalkHost['me']> => {
    me ??= host.me()
    me.catch(() => (me = null))
    return me
  }
  const isOurs = async (): Promise<(c: TalkComment | undefined) => boolean> => {
    const isMe = await whoWeAre()
    return (c) => c !== undefined && (isMe === null || (c.writer !== null && isMe(c.writer)))
  }

  const ownComments = async (number: number): Promise<Map<string, OwnComment>> => {
    const ours = await isOurs()
    const found = new Map<string, OwnComment>()
    for (const t of await host.talks(number)) {
      const first = t.comments[0]
      const id = ours(first) ? findingIn(first!.body) : null
      if (id && !found.has(id)) found.set(id, { commentId: first!.id, threadId: t.key, resolved: t.closed, ...(t.isHalfOpen ? { isHalfOpen: true as const } : {}) })
    }
    return found
  }

  /** The comments of ours that were read last: nothing was written since. */
  let read: { number: number; comments: Map<string, OwnComment> } | null = null

  const setConversation = async (number: number, comment: OwnComment, how: 'solved' | 'closed' | 'open'): Promise<void> => {
    if (!comment.threadId || ((comment.resolved !== 'no') === (how !== 'open') && !(how !== 'open' && comment.isHalfOpen))) return
    try {
      await host.setClosed(number, comment.threadId, how)
    } catch (err) {
      // the comment, or the summary, says it already: a connection that may not close conversations is no trouble
      if (err instanceof HostRateLimitError || (err instanceof HostRequestError && err.retryable)) throw err
    }
  }

  const writeOne = async ({ write }: Beside, f: FindingToWrite): Promise<WrittenHow> => {
    for (const how of ['line', 'file'] as const) {
      const id = await write({ path: f.path, place: how === 'line' ? f.place : null, body: how === 'line' ? f.body : f.fileBody, isTask: f.isTask })
      if (id !== null) return { how, commentId: id }
    }
    return { how: 'summary', commentId: null }
  }

  /** The one comment of ours below the pull request that begins with this mark, made or changed. */
  const writeMarked = async (number: number, mark: string, not: number | null, body: string): Promise<number> => {
    const [ours, talks] = [await isOurs(), await host.talks(number)]
    for (const { comments } of talks) {
      const first = comments[0]
      if (first && first.id !== not && ours(first) && first.body.startsWith(words.hidden(mark)) && (await host.change(number, first.id, body))) return first.id
    }
    return host.say(number, body)
  }

  return {
    words,
    approvals: {
      us: (number, summaryId) => guarded('approval_us', () => host.approvals.us(number, summaryId)),
      standing: (number, us) => guarded('approval_read', () => host.approvals.standing(number, us)),
      pushes: (pr, isEnough) => guarded('approval_pushes', () => host.approvals.pushes(pr, isEnough)),
      give: (number, headSha, us) => guarded('approval_give', () => host.approvals.give(number, headSha, us)),
      take: (number, approval, us) => guarded('approval_take', () => host.approvals.take(number, approval, us)),
      ...(host.approvals.checks ? { checks: (number: number, headSha: string) => guarded('approval_checks', () => host.approvals.checks!(number, headSha)) } : {}),
      note: (number, body) => guarded('approval_note', async () => void (await writeMarked(number, APPROVAL_MARK, null, body))),
    },
    readPullRequest: (number) => guarded('pull_request', () => host.readPullRequest(number)),
    checkoutOf: host.checkoutOf,
    changedFiles: (number) => guarded('files', () => host.changedFiles(number)),
    ownComments: (number) => guarded('threads', async () => (read = { number, comments: await ownComments(number) }).comments),

    writeFindings: (number, headSha, _said, findings) =>
      guarded('review', async () => {
        const written = new Map<string, WrittenHow>()
        const isFresh = read?.number === number
        const there = isFresh ? read!.comments : findings.some((f) => f.place) ? await ownComments(number) : new Map<string, OwnComment>()
        read = null
        let beside: Beside | null = null
        try {
          for (const f of findings) {
            const comment = there.get(f.id)
            if (comment) written.set(f.id, { how: 'line', commentId: comment.commentId })
            else if (!f.place) written.set(f.id, { how: 'summary', commentId: null })
            else written.set(f.id, await writeOne((beside ??= await host.beside(number, headSha, new Set(findings.map((x) => x.path)))), f))
          }
        } catch (err) {
          // what stands there is looked at all the same: the review may be gone when it goes on
          await (beside as Beside | null)?.end?.().catch(() => {})
          throw err
        }
        await (beside as Beside | null)?.end?.()
        return written
      }),

    markSolved: (number, comment, body) =>
      guarded('solved', async () => {
        await host.change(number, comment.commentId, body)
        await setConversation(number, comment, 'solved')
      }),
    setConversation: (number, comment, closed) => guarded(closed ? 'resolve' : 'unresolve', () => setConversation(number, comment, closed ? 'closed' : 'open')),

    readComment: (number, commentId) =>
      guarded('comment_read', async () => {
        const talk = (await host.talks(number)).find((t) => t.comments.some((c) => c.id === commentId))
        const comment = talk?.comments.find((c) => c.id === commentId)
        if (!talk || !comment) return null
        const first = talk.comments[0]!.id
        const isMe = await whoWeAre()
        return {
          body: comment.body, conversation: first === commentId ? null : first,
          writer: comment.writer && !comment.writer.isProgram ? { login: comment.writer.login, accountId: comment.writer.accountId } : null,
          // the token of Bitbucket Cloud is a program's, which writes under a name of its own
          isOurs: comment.writer === null ? null : isMe ? isMe(comment.writer) : host.product === 'bitbucket_cloud' ? comment.writer.isProgram : null,
        }
      }),
    openPullRequests: (max) => guarded('open', () => host.open(max)),
    unanswered: (number, markOf) =>
      guarded('answers', async () => {
        const ours = await isOurs()
        return (await host.talks(number)).flatMap(({ comments: [first, ...rest] }) => {
          if (!ours(first) || !findingIn(first!.body)) return []
          const isAnswered = (id: number) => rest.some((c) => ours(c) && c.body.includes(words.hidden(markOf(id))))
          return rest.filter((c) => c.writer !== null && !c.writer.isProgram && !isAnswered(c.id)).map((c) => ({ id: c.id, body: c.body }))
        })
      }),
    mayWrite: (writer) => guarded('permission', () => host.mayWrite(writer)),
    markSeen: (number, commentId) =>
      guarded('seen', async () => {
        await host.markSeen?.(number, commentId).catch((err: unknown) => {
          // it says nothing that the answer does not say
          if (err instanceof HostRateLimitError) throw err
        })
      }),

    answer: (number, conversation, answerId, mark, body) =>
      guarded('answer', async () => {
        if (answerId !== null) return (await host.change(number, answerId, body)) ? answerId : null
        const talk = (await host.talks(number)).find((t) => t.comments[0]?.id === conversation)
        if (!talk) return null
        const ours = await isOurs()
        const before = talk.comments.find((c, n) => n > 0 && ours(c) && c.body.includes(words.hidden(mark)))
        if (before && (await host.change(number, before.id, body))) return before.id
        return host.reply(number, talk.key, body)
      }),

    writeSummary: (number, commentId, body) =>
      guarded('summary', async () => {
        if (commentId !== null && (await host.change(number, commentId, body))) return commentId
        return writeMarked(number, SUMMARY_MARK, commentId, body)
      }),

    async mayWriteStill(at, state, url) {
      if (await rights?.forbidsWriting()) await guarded('check', () => host.showCheck(at, state, url))
    },
    showCheck: (at, _checkId, state, link) =>
      guarded('check', async () => {
        await host.showCheck(at, state, link.url)
        return null
      }),
  }
}
