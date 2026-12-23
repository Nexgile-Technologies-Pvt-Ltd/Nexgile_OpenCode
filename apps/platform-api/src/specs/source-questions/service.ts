/**
 * TRC-5: asking who keeps a file about what one source of a requirement says, and taking their answer as a source.
 *
 * - **Asking** makes a comment thread on the requirement (comments.ts), which mentions the person, so they are told as of
 *   any mention. The passage is not in the comment: whoever reads the document reads the comment, and not each of them may
 *   open the file. The thread names the source, and each reader is shown of it what they may see.
 * - **One question at a time** waits for a source (409 `conflict`, `details.reason` `question_open`, with its thread).
 * - **An answer as a source**: the words of a reply become a `statement` of the requirement, with who wrote them and when.
 *   They stay when the reply is changed or deleted later, as what the requirement rests on.
 */
import type { OrgTx } from '@nexgile/db'
import { commentMention, REQUIREMENT_SOURCE_LIMITS, SOURCE_QUESTION_LIMITS, type RequirementSource, type SourceQuestionTo } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { firstFoundForm, quoteForms } from '../../mcp/tools/quote-forms.ts'
import { anchorOf, checkBody, checkCommentRate, commentsEnv, insertThread, type CommentActor, type CommentsEnv, type ThreadView } from '../comments.ts'
import { attachSource, readerOf, readRows, requirementSourcesEnv, saidSource, sourcesFor, type RequirementSourcesEnv, type SourceRow } from '../requirement-sources.ts'
import type { SpecsChangeActor } from '../store.ts'
import { answerOf, insertQuestion, lockQuestionsOf, openQuestionOf, questionsOfThreads } from './store.ts'
import { whomToAsk, type AskedPerson } from './whom.ts'

export interface QuestionsEnv {
  comments: CommentsEnv
  sources: RequirementSourcesEnv
}

export const questionsEnv = (deps: AppDeps): QuestionsEnv => ({ comments: commentsEnv(deps), sources: requirementSourcesEnv(deps) })

/** The source, when the reader may open the file it names: the others hear nothing of who keeps it. */
async function askable(tx: OrgTx, principal: Principal, documentId: string, sourceId: string): Promise<SourceRow & { fileId: string }> {
  const [row] = await readRows(tx, [sourceId])
  if (!row || row.documentId !== documentId || row.removedAt) throw new ApiError('not_found')
  const [source] = await sourcesFor(tx, readerOf(principal), documentId, row.projectId, [row])
  if (row.kind !== 'knowledge' || !row.fileId || (source?.readable && source.fileState !== 'here')) throw new ApiError('conflict', 'Only a file that is here has somebody to ask.', { details: { reason: 'no_file' } })
  if (!source?.readable) throw new ApiError('forbidden')
  return { ...row, fileId: row.fileId }
}

/** Whom a question would go to now, and the one that waits already. */
export async function questionTo(tx: OrgTx, principal: Principal, documentId: string, sourceId: string): Promise<SourceQuestionTo> {
  const row = await askable(tx, principal, documentId, sourceId)
  const open = await openQuestionOf(tx, sourceId)
  return { ...(await whomToAsk(tx, { id: documentId, projectId: row.projectId }, row.fileId)), open: open && { ...open, askedAt: open.askedAt.toISOString() } }
}

function checkAsked(asked: AskedPerson, userId: string): void {
  if (asked.reason === 'owner' && asked.to?.userId === userId) throw new ApiError('conflict', 'You keep this file yourself.', { details: { reason: 'your_own_file' } })
}

/** The comment's anchor: the words of the requirement, or the whole document when they are not found once. */
async function anchorFor(env: CommentsEnv, orgId: string, row: SourceRow) {
  const exact = row.anchorText.trim()
  if (exact && !row.anchorGoneAt) {
    try {
      return (await firstFoundForm(quoteForms({ exact }), (form) => anchorOf(env, orgId, row.documentId, { type: 'quote', quote: form.quote }))).anchor
    } catch (err) {
      if (!(err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous'))) throw err
    }
  }
  return { type: 'document' as const }
}

export async function askAboutSource(env: QuestionsEnv, principal: Principal, actor: CommentActor, orgId: string, documentId: string, sourceId: string, question: string): Promise<ThreadView> {
  const { comments } = env
  const ids = { document_id: documentId }
  const mentions = checkBody(comments, question, ids)
  const as = { userId: actor.userId, name: 'specs.source_questions.ask' }
  const row = await comments.db.withOrg(orgId, async (tx) => {
    const found = await askable(tx, principal, documentId, sourceId)
    checkAsked(await whomToAsk(tx, { id: documentId, projectId: found.projectId }, found.fileId), actor.userId)
    return found
  }, as)
  await checkCommentRate(comments, actor)
  const anchor = await anchorFor(comments, orgId, row)
  const view = await comments.db.withOrg(orgId, async (tx) => {
    // the document's threads before the source's questions, as every new thread takes them
    const now = await askable(tx, principal, documentId, sourceId)
    await lockQuestionsOf(tx, sourceId)
    const open = await openQuestionOf(tx, sourceId)
    if (open) throw new ApiError('conflict', 'A question about this source waits for its answer already.', { details: { reason: 'question_open', threadId: open.threadId } })
    const asked = await whomToAsk(tx, { id: documentId, projectId: now.projectId }, now.fileId)
    checkAsked(asked, actor.userId)
    const text = await enforceText(tx, question, SOURCE_QUESTION_LIMITS.chars)
    const to = asked.to && asked.to.userId !== actor.userId ? asked.to : null
    const body = to && !mentions.includes(to.userId) ? `${commentMention(to.userId, to.name ?? '')} ${text}` : text
    const thread = await insertThread(comments, tx, actor, documentId, { anchor, body, mentions: checkBody(comments, body, ids) })
    await insertQuestion(tx, { projectId: now.projectId, documentId, sourceId, threadId: thread.id, askedBy: actor.userId, toUserId: asked.to?.userId ?? null, reason: asked.reason, ownerName: asked.ownerName, at: new Date(thread.createdAt) })
    const about = (await questionsOfThreads(tx, actor.userId, [thread.id])).get(thread.id)
    return about ? { ...thread, question: about } : thread
  }, as)
  comments.metrics.created.inc({ source: actor.source })
  return view
}

/** One reply becomes a source of the requirement it was asked about. */
export async function takeReply(env: QuestionsEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, commentId: string): Promise<{ projectId: string; source: RequirementSource }> {
  const read = (tx: OrgTx) => answerOf(tx, commentId)
  const found = await env.sources.db.withOrg(orgId, read, { userId: actor.userId, name: 'specs.source_questions.answer' })
  if (!found) throw new ApiError('not_found')
  return attachSource(env.sources, principal, actor, orgId, found.documentId, { anchor: found.anchor, suggestionId: null, projectRole: true }, async () => async (tx) => {
    const reply = await read(tx)
    if (!reply) throw new ApiError('not_found')
    return saidSource({ commentId, words: await enforceText(tx, reply.body, REQUIREMENT_SOURCE_LIMITS.quoteChars * 4), by: reply.saidBy, at: reply.saidAt })
  })
}
