/**
 * #2305: the comments of a session's own pull requests at GitLab, Azure DevOps and Bitbucket, where an agent has no command line for them:
 * `review_comments` lists the open ones, `answer_review` writes an answer where each of them stands. With only the watcher's message an
 * agent knew what a reviewer wrote, and the reviewer never heard of what it did.
 *
 * - The request must be one that the session works on (`ownRequestOf`), and the comment one that stands on it: an agent answers nowhere else.
 * - What goes out is signed by the app and holds no secret; a host's own orders (`/merge` at GitLab) are made harmless where it is asked.
 * - Each answer is written once: one that stands there already, after a call that broke off, is not written again.
 */
import { reviewCommentsText, saidComments, signedAnswer } from '@nexgile/shared/threads/pr-reviews'
import { HOST_WORDS, requestHostOf } from '@nexgile/shared/threads/pull-requests'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ownRequestOf, type OwnRequest } from './failed-checks'
import type { ThreadGitHost } from './git-host'

const NO_REQUEST = 'This session has no pull request yet, so there are no comments on it.'

function atOtherHost(own: readonly OwnRequest[], number: number | null | undefined): OwnRequest {
  const mine = ownRequestOf(own, number, NO_REQUEST)
  if (!requestHostOf(mine.pr.url)) throw new Error(`Pull request #${mine.pr.number} is on GitHub: read its comments with gh pr view ${mine.pr.number} --comments and gh api repos/{owner}/{repo}/pulls/${mine.pr.number}/comments, and answer with gh.`)
  return mine
}

export async function reviewCommentsAnswer(host: Pick<ThreadGitHost, 'prView' | 'prInlineComments' | 'viewerLogin'>, own: readonly OwnRequest[], input: { pr?: number | null }): Promise<string> {
  const { cwd, pr } = atOtherHost(own, input.pr)
  const view = await host.prView(cwd, pr)
  const inline = await host.prInlineComments(cwd, pr)
  // an account that does not say who it is: what it wrote counts as a program's then
  const login = await host.viewerLogin(cwd, pr).catch(() => '')
  return reviewCommentsText(pr, saidComments(view, inline, login))
}

/** An answer as the host gets it. */
export interface RequestAnswer {
  /** The comment that it answers (`PrComment.ref`); without one it stands below the request. */
  to?: string
  body: string
}

/** What became of an answer: `was_there` when the same words stood there already; `why`: in the host's words. */
export type AnswerWritten = { state: 'written' | 'was_there'; url?: string } | { state: 'no_such_comment' } | { state: 'refused' | 'not_tried'; why: string }

/**
 * Writes the answers one after the other for a host's `prAnswer`. Nothing is asked again after a refusal: what stops one answer (a right, a limit,
 * a server that is away) stops the next one too, and the agent reads which ones are left.
 */
export async function writeAnswers<C>(answers: readonly RequestAnswer[], o: {
  comment(to: string): C | undefined
  /** The words as they go to the host. */
  words?(body: string): string
  /** Whether these words of ours stand in the conversation of the comment, or below the request, already. */
  isThere(body: string, at: C | undefined): boolean
  /** The address of the new comment, when the host says it. */
  write(body: string, at: C | undefined): Promise<string | undefined>
  why(error: unknown): string
}): Promise<AnswerWritten[]> {
  const written: AnswerWritten[] = []
  const now = new Set<string>()
  let stopped: string | undefined
  for (const { to, body: given } of answers) {
    const body = o.words?.(given) ?? given
    const at = to === undefined ? undefined : o.comment(to)
    const key = JSON.stringify([to ?? null, body])
    if (to !== undefined && at === undefined) written.push({ state: 'no_such_comment' })
    else if (now.has(key) || o.isThere(body, at)) written.push({ state: 'was_there' })
    else if (stopped !== undefined) written.push({ state: 'not_tried', why: stopped })
    else {
      try {
        const url = await o.write(body, at)
        now.add(key)
        written.push({ state: 'written', ...(url ? { url } : {}) })
      } catch (error) {
        stopped = o.why(error)
        written.push({ state: 'refused', why: stopped })
      }
    }
  }
  return written
}

const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`

export async function answerReviews(host: Pick<ThreadGitHost, 'prAnswer'>, own: readonly OwnRequest[], input: { pr?: number | null; answers: ReadonlyArray<{ comment?: string | null; text: string }> }): Promise<{ message: string; isError?: boolean }> {
  const { cwd, pr } = atOtherHost(own, input.pr)
  if (!host.prAnswer) throw new Error('This Git host cannot be answered from here.')
  const { name, request, sign } = HOST_WORDS[requestHostOf(pr.url)!]
  const asked = input.answers.map(({ comment, text }) => {
    const clean = redactSecretsInText(text)
    return { answer: { ...(comment ? { to: comment } : {}), body: signedAnswer(clean) }, isCleaned: clean !== text }
  })
  const results = await host.prAnswer(cwd, pr, asked.map(({ answer }) => answer))
  const nameOf = (i: number): string => (asked[i]!.answer.to ? `comment ${asked[i]!.answer.to}` : `the ${request} itself`)
  const isDone = (r: AnswerWritten | undefined) => r?.state === 'written' || r?.state === 'was_there'
  const done = results.filter(isDone).length
  const lines = results.flatMap((r, i): string[] => {
    if (r.state === 'was_there') return [`- ${nameOf(i)}: this answer stands there already, so it was not written again.`]
    if (r.state === 'no_such_comment') return [`- ${nameOf(i)}: there is no such open comment on ${sign}${pr.number}. review_comments lists them with their ids.`]
    if (r.state === 'refused') return [`- ${nameOf(i)}: ${r.why}`]
    return r.state === 'not_tried' ? [`- ${nameOf(i)}: not tried after that.`] : []
  })
  const cleaned = asked.flatMap(({ isCleaned }, i) => (isCleaned && isDone(results[i]) ? [nameOf(i)] : []))
  return {
    message: [
      `${done === results.length ? count(done, 'answer') : `${done} of ${count(results.length, 'answer')}`} on ${request} ${sign}${pr.number} on ${name}.`,
      ...lines,
      ...(cleaned.length > 0 ? [`What looked like a secret was taken out of the answer to ${cleaned.join(', ')}.`] : []),
      ...(done < results.length ? ['Tell in this chat what could not be answered there.'] : []),
    ].join('\n'),
    ...(done === 0 ? { isError: true } : {}),
  }
}
