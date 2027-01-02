/** The words of what somebody writes about a pull request (PRQ-5), and why something of it was refused. */
import type { TFunction } from 'i18next'
import type { PullRequestAccount, PullRequestExplanationProblem, PullRequestMergeWay, PullRequestSending } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import { agentsProblem } from '../../agents/agents-errors'
import { pullRequestRefusal, type PullRequestRefusal } from '../problems'
import type { Lines } from './marking'
import { NotStored, TooLong } from './own-review'

const many = ({ side, from, to }: Lines, [one, some, oldOne, oldSome]: readonly [string, string, string, string]): string => (side === 'old' ? (to > from ? oldSome : oldOne) : to > from ? some : one)
/** `Lines 87 to 90` */
export const linesWord = (t: TFunction, lines: Lines): string =>
  t(many(lines, ['web.pullRequests.mark.one', 'web.pullRequests.mark.some', 'web.pullRequests.mark.oldOne', 'web.pullRequests.mark.oldSome']), { from: lines.from, to: lines.to })
/** `Your comment beside line 87` */
export const besideWord = (t: TFunction, lines: Lines): string =>
  t(many(lines, ['web.pullRequests.write.besideOne', 'web.pullRequests.write.besideSome', 'web.pullRequests.write.besideOldOne', 'web.pullRequests.write.besideOldSome']), { from: lines.from, to: lines.to })

export const WAY_KEYS: Readonly<Record<PullRequestMergeWay, string>> = {
  merge: 'web.pullRequests.merge.way.merge', squash: 'web.pullRequests.merge.way.squash', rebase: 'web.pullRequests.merge.way.rebase', rebase_merge: 'web.pullRequests.merge.way.rebaseMerge', fast_forward: 'web.pullRequests.merge.way.fastForward',
  queue: 'web.pullRequests.merge.way.queue',
}
/** Why nobody decides from here in this person's name. */
export const ACCOUNT_KEYS: Readonly<Record<Exclude<PullRequestAccount, 'linked'>, string>> = {
  not_linked: 'web.pullRequests.decide.account.notLinked', ended: 'web.pullRequests.decide.account.ended', sso: 'web.pullRequests.decide.account.sso', no_sign_in: 'web.pullRequests.decide.account.noSignIn', turned_off: 'web.pullRequests.decide.account.turnedOff',
}
/** What a person can repair on the page of their own accounts. */
export const canLink = (account: PullRequestAccount): boolean => account === 'not_linked' || account === 'ended' || account === 'sso'

export const ANSWER_PROBLEM_KEYS: Readonly<Record<PullRequestExplanationProblem, string>> = {
  no_model: 'web.pullRequests.ask.problem.noModel', budget: 'web.pullRequests.ask.problem.budget', credentials: 'web.pullRequests.ask.problem.credentials', balance: 'web.pullRequests.ask.problem.balance',
  model: 'web.pullRequests.ask.problem.model', busy: 'web.pullRequests.ask.problem.busy', answer: 'web.pullRequests.ask.problem.answer', host: 'web.pullRequests.ask.problem.host', nothing: 'web.pullRequests.ask.problem.answer',
}

const STOPPED_KEYS = {
  away: 'web.pullRequests.decide.stopped.away', account: 'web.pullRequests.decide.stopped.account', no_access: 'web.pullRequests.decide.stopped.noAccess', head_moved: 'web.pullRequests.decide.stopped.moved',
  lines_gone: 'web.pullRequests.decide.stopped.linesGone', own: 'web.pullRequests.refused.own', no_right: 'web.pullRequests.refused.notAllowed', internal: 'web.pullRequests.decide.stopped.internal',
} as const
const PART_KEYS = { comment: 'web.pullRequests.decide.stopped.comment', body: 'web.pullRequests.decide.stopped.body', decision: 'web.pullRequests.decide.stopped.decision' } as const
/** Why a review is not at the Git host as a whole, with what the host said. */
export function stoppedWord(t: TFunction, { problem, part, words }: PullRequestSending, host: string): string {
  const values = { host, words: written(words ?? '') }
  if (problem === 'refused') return t(PART_KEYS[part ?? 'decision'], values)
  return t(STOPPED_KEYS[problem ?? 'internal'], values)
}

/** What the platform says no to, by its reason. */
const REASON_KEYS: Readonly<Record<string, string>> = {
  changed: 'web.pullRequests.refused.changed', being_sent: 'web.pullRequests.refused.beingSent', too_many: 'web.pullRequests.refused.tooMany', nothing_to_send: 'web.pullRequests.refused.nothing', lines_gone: 'web.pullRequests.refused.linesGone',
  account: 'web.pullRequests.refused.account', own: 'web.pullRequests.refused.own', closed: 'web.pullRequests.refused.closed', host: 'web.pullRequests.refused.words', gone: 'web.pullRequests.refused.partGone', fork: 'web.pullRequests.refused.fork',
}
export interface Refusal extends PullRequestRefusal {
  reason: string | null
}
export function writingRefusal(error: unknown, host: string): Refusal {
  if (error instanceof NotStored) return { key: 'web.pullRequests.refused.notStored', reason: 'not_stored' }
  if (error instanceof TooLong) return { key: 'web.pullRequests.refused.tooLong', reason: 'too_long' }
  const reason = codeOf(error) === 'conflict' ? reasonOf(error) ?? null : null
  if (reason !== null && Object.hasOwn(REASON_KEYS, reason)) return { key: REASON_KEYS[reason]!, values: { host, words: written(detailString(error, 'words') ?? '') }, reason }
  return { ...pullRequestRefusal(error), reason }
}
/** Starting an agent is refused for the reasons of every thread too: a budget, a limit, no model. */
export function repairRefusal(error: unknown, host: string): Refusal {
  const refusal = writingRefusal(error, host)
  if (refusal.reason !== null || refusal.silent || refusal.isGone || refusal.newHead !== undefined) return refusal
  const { key, values, silent } = agentsProblem(error)
  return { key, ...(values && { values }), ...(silent && { silent }), reason: null }
}
