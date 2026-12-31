/**
 * SOU-2: "the text stays as it is" as the answer to a flag. It is a decision about the document, so it needs the right to decide about its
 * suggestions, and its reason stays with the comment: the words of the answer, and those of the person. Somebody who may only comment or
 * suggest proposes it: the flag stays open, with their words under it.
 */
import type { TakenOffer } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import { checkBody, checkCommentRate, insertReply, setThreadStatus, type CommentActor, type CommentsEnv } from '../comments.ts'
import { documentActions } from '../authz.ts'

/** What became of it: `kept`, or `proposed` by somebody who may not decide. */
export type Kept = { state: 'kept' } | { state: 'refused'; reason: Extract<TakenOffer['reason'], string> }

export async function keepText(env: { db: Pick<Db, 'withOrg'>; comments: CommentsEnv }, actor: CommentActor, orgId: string, of: { documentId: string; threadId: string }, said: { answer: string; reason?: string | undefined }): Promise<Kept> {
  const actions = await env.db.withOrg(orgId, (tx) => documentActions(tx, actor, of.documentId), { userId: actor.userId, name: 'specs.flags.may_keep' })
  const body = said.reason ? `${said.answer}\n\n${said.reason}` : said.answer
  if (actions.includes('suggestion.decide')) {
    await setThreadStatus(env.comments, actor, orgId, of.threadId, 'resolved', { notAProblem: body, kept: true })
    // pressed twice, or by two people: the first one's words stay. Settled in another way at this moment: that is what counts
    const [now] = await env.db.withOrg(orgId, (tx) => tx.named('specs.flags.kept')<{ kept: boolean }>`select kept from spec_comment_threads where org_id = ${tx.orgId} and id = ${of.threadId}`, { userId: actor.userId, name: 'specs.flags.kept' })
    return now?.kept ? { state: 'kept' } : { state: 'refused', reason: 'settled' }
  }
  await say(env, actor, orgId, of.threadId, body)
  return { state: 'refused', reason: 'may_not_accept' }
}

/** A person's words under the flag, as any reply. */
export async function say(env: { db: Pick<Db, 'withOrg'>; comments: CommentsEnv }, actor: CommentActor, orgId: string, threadId: string, body: string): Promise<void> {
  const mentions = checkBody(env.comments, body, { thread_id: threadId })
  await checkCommentRate(env.comments, actor)
  await env.db.withOrg(orgId, (tx) => insertReply(env.comments, tx, actor, threadId, { body, mentions }), { userId: actor.userId, name: 'specs.flags.say' })
  env.comments.metrics.created.inc({ source: actor.source })
}
