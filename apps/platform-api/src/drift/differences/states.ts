/**
 * DFT-1: the ways a difference gets from one state to another without a person's answer (decide.ts has those), each with its
 * entry in the project's activity and its audit row, and what brings the marks on its documents up to date (marks.ts). The
 * callers hold the row's lock.
 *
 *   open → code_wrong | text_wrong | not_a_difference | asked      a person (decide.ts)
 *   any but not_a_difference → gone                                 the sides agree (follow-code.ts, follow-text.ts, a check)
 *   gone, not_a_difference → open                                   the sides differ again
 *   any decided or gone → open                                      a person (decide.ts)
 *   code_wrong, text_wrong → open                                   its bug was closed without a fix, its suggestions were all rejected (settle.ts)
 *   gone, open → text_wrong, code_wrong                             somebody undid what they decided about its suggestions (LIV-5): the answer counts again
 */
import type { OrgTx } from '@nexgile/db'
import type { DifferenceReopener } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { recordSpecsEvent, type SpecsEvent, type SpecsEventContext } from '../../specs/activity.ts'
import { askToMark, askToWithdraw } from './queue.ts'
import type { DifferenceRow } from './store.ts'
import { assign } from './who.ts'

/** Who made a change, as the project's activity and the audit row have it. */
export type Who = Pick<SpecsEvent, 'source' | 'actorUserId' | 'sourceRef' | 'chainDepth' | 'meta'>
export const SYSTEM: Who = { source: 'system', actorUserId: null }

type Named = Pick<DifferenceRow, 'id' | 'projectId' | 'number'>

const about = (d: Named) => ({ project_id: d.projectId, difference_id: d.id, number: d.number })

/** The changes after which the documents are marked in another way (marks.ts). */
const MARKED: ReadonlySet<string> = new Set(['specs.difference.found', 'specs.difference.merged', 'specs.difference.decided', 'specs.difference.gone', 'specs.difference.reopened'])

export async function recordOf<V extends `specs.difference.${string}` & Parameters<typeof recordSpecsEvent>[2]['verb']>(tx: OrgTx, events: SpecsEventContext, who: Who, difference: Named, verb: V, data: object = {}): Promise<void> {
  await recordSpecsEvent(tx, events, {
    projectId: difference.projectId,
    verb,
    objectType: 'drift_difference',
    objectId: difference.id,
    ...who,
    data: { ...about(difference), ...data } as never,
  })
  if (MARKED.has(verb)) await askToMark(tx, difference.id, { by: who.actorUserId, isReopened: verb === 'specs.difference.reopened' })
}

/** `updated_at` as every change moves it: forward, also twice in one millisecond. */
export const changed = (tx: OrgTx, at: Date) => tx.fragment`version = version + 1, updated_at = greatest(${at}::timestamptz, updated_at)`

/** A code as `changes_problem` holds it. */
export const problemCode = (problem: string): string => problem.replace(/[^a-z_]/g, '_').slice(0, 60) || 'failed'

/** What ended a difference: a push, a change of a document, a pull request that was closed, or that it is another one. */
export type End =
  | { why: 'agree'; repositoryId: string | null; commit: string | null }
  | { why: 'agree'; documentId: string; revision: number }
  | { why: 'not_merged' }
  | { why: 'same'; as: Named }

/** The sides agree again. What a person decided stays, to be read beside it. */
export async function endDifference(tx: OrgTx, events: SpecsEventContext, who: Who, difference: DifferenceRow, end: End, at: Date): Promise<void> {
  const code = 'commit' in end ? end : null
  const text = 'documentId' in end ? end : null
  const as = end.why === 'same' ? end.as : null
  await tx.named('drift.differences.end')`
    update drift_differences set state = 'gone', ended_at = ${at}, ended_why = ${end.why}, ended_repository_id = ${code?.repositoryId ?? null}, ended_commit = ${code?.commit ?? null},
      ended_document_id = ${text?.documentId ?? null}, ended_revision = ${text?.revision ?? null}, same_as = ${as?.id ?? null}, ${changed(tx, at)}
    where org_id = ${tx.orgId} and id = ${difference.id}`
  if (difference.changesJobId) await askToWithdraw(tx, { differenceId: difference.id, jobId: difference.changesJobId })
  await recordOf(tx, events, who, difference, 'specs.difference.gone', {
    was: difference.state,
    why: end.why,
    ...(code?.repositoryId ? { repository_id: code.repositoryId } : {}),
    ...(code?.commit ? { commit: code.commit } : {}),
    ...(text ? { document_id: text.documentId, revision: text.revision } : {}),
    ...(as ? { same_as: as.number } : {}),
  })
}

/**
 * It is open as on its first day: an earlier answer, whom somebody asked and what came of it are in the activity, and the rule says again who
 * is asked (who.ts). `knows`: whoever opens it needs no message when they are asked themselves. `problem`: the code of why the agent could
 * suggest nothing for it, when it was answered together with others (DFT-6).
 */
export async function openAgain(tx: OrgTx, events: SpecsEventContext, who: Who, difference: DifferenceRow, by: DifferenceReopener, at: Date, { knows = null, problem = null }: { knows?: string | null; problem?: string | null } = {}): Promise<void> {
  await tx.named('drift.differences.open_again')`
    update drift_differences set state = 'open', asked_user_id = null, asked_by = null, asked_at = null, asked_words = null, decided_by = null, decided_at = null, decide_reason = null, right_position = null,
      work_item_id = null, open_point_id = null, suggestion_ids = '{}', changes_job_id = null, changes_problem = ${problem === null ? null : problemCode(problem)}, ended_at = null, ended_why = null, ended_repository_id = null, ended_commit = null, ended_document_id = null, ended_revision = null, same_as = null,
      reopened_by = ${by}, reopened_at = ${at}, ${changed(tx, at)}
    where org_id = ${tx.orgId} and id = ${difference.id}`
  await assign(tx, difference.projectId, [difference.id], at, knows)
  if (difference.changesJobId) await askToWithdraw(tx, { differenceId: difference.id, jobId: difference.changesJobId })
  await recordOf(tx, events, who, difference, 'specs.difference.reopened', { was: difference.state, by })
}

/** The answer that a difference had, as far as the difference itself does not have it any more. */
export type Answer = Pick<DifferenceRow, 'decidedBy' | 'decidedAt' | 'decideReason' | 'rightPosition' | 'changesJobId' | 'suggestionIds'> & { answer: 'text_wrong' | 'code_wrong' }

/** Which side the last answer of a difference that ended was about: its row says only that it is gone. */
export async function lastAnswerOf(tx: OrgTx, difference: Pick<DifferenceRow, 'id' | 'projectId' | 'workItemId'>): Promise<Answer['answer']> {
  const [last] = await tx.named('drift.differences.last_side')<{ answer: string | null }>`
    select data->>'answer' as answer from spec_activity
    where org_id = ${tx.orgId} and project_id = ${difference.projectId} and object_id = ${difference.id} and verb = 'specs.difference.decided' order by id desc limit 1`
  return last?.answer === 'code_wrong' || (!last && difference.workItemId !== null) ? 'code_wrong' : 'text_wrong'
}

/** The answer counts again: somebody undid the decision about a suggestion that had ended the difference, or opened it. */
export async function answerAgain(tx: OrgTx, events: SpecsEventContext, who: Who, difference: DifferenceRow, answer: Answer, at: Date): Promise<void> {
  await tx.named('drift.differences.answer_again')`
    update drift_differences set state = ${answer.answer}, decided_by = ${answer.decidedBy}, decided_at = ${answer.decidedAt}, decide_reason = ${answer.decideReason}, right_position = ${answer.rightPosition},
      changes_job_id = ${answer.changesJobId}, changes_problem = null, suggestion_ids = ${uuidArray(answer.suggestionIds)}::uuid[],
      ended_at = null, ended_why = null, ended_repository_id = null, ended_commit = null, ended_document_id = null, ended_revision = null, same_as = null, reopened_by = null, reopened_at = null, ${changed(tx, at)}
    where org_id = ${tx.orgId} and id = ${difference.id}`
  await recordOf(tx, events, who, difference, 'specs.difference.reopened', { was: difference.state, by: 'undo' })
}
