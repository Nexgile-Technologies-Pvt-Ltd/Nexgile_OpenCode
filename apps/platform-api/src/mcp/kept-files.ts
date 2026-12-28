/**
 * Knowledge files that a label keeps from the model a tool answers (SRC-15). The policy `kept_from_model` hides them from every
 * query of the call, so a tool that is asked for one by its id finds nothing: here that becomes a sentence that says why, without
 * the file's name, for a person who could open the file themselves. For anybody else it stays `not_found`.
 *
 * On an answer of Ask the agent, and on an agent job, is noted which files gave words and which were kept from it
 * (knowledge/labels/kept.ts).
 *
 * KNW-3: an answer that gives words of a page in the caller's private area says so, for the agent to say it too (`saidPrivate`).
 */
import { mayOnKnowledgeFile } from '../knowledge/authz.ts'
import { keptAmong, keptNotes, keptSentence, noteFiles } from '../knowledge/labels/kept.ts'
import { privateAmong } from '../specs/private-areas/store.ts'
import { McpToolFailure, toolErrorOf } from './errors.ts'
import { noteProgramReads } from './restricted.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { inOrg, organisationsOf } from './tools/lookup.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The answer or the job that calls, in the organisation of the files; null for a program that is neither. */
function readerOf(ctx: McpToolContext, orgId: string) {
  const at = ctx.agentTurn ?? ctx.agentJob
  if (!at || at.orgId !== orgId) return null
  return 'messageId' in at ? { messageId: at.messageId } : { jobId: at.jobId }
}

/** Notes the files whose words a tool gave. Another organisation's files than the answer's own are not kept with it. */
export async function noteGiven(deps: McpToolDeps, ctx: McpToolContext, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0 || ctx.testTurn || ctx.programTurn || ctx.studioTurn) return
  const orgId = (ctx.agentTurn ?? ctx.agentJob)?.orgId
  if (!orgId) {
    // TRC-9: a connected program: what it writes later may rest on them
    const orgIds = ctx.scope.orgId ? [ctx.scope.orgId] : (await organisationsOf(deps, ctx)).map((org) => org.id)
    for (const id of orgIds) await noteProgramReads(deps, ctx, id, fileIds)
    return
  }
  const reader = readerOf(ctx, orgId)
  if (!reader) return
  await deps.app.db.withOrg(orgId, (tx) => noteFiles(tx, reader, { given: fileIds }), { userId: ctx.principal.userId, name: 'mcp.files_given' })
}

/** Notes the files that a search did not give because of their labels. */
export async function noteKept(deps: McpToolDeps, ctx: McpToolContext, orgId: string, fileIds: readonly string[]): Promise<void> {
  const reader = readerOf(ctx, orgId)
  if (!reader || fileIds.length === 0) return
  await deps.app.db.withOrg(orgId, (tx) => noteFiles(tx, reader, { kept: fileIds }), { userId: ctx.principal.userId, name: 'mcp.files_kept' })
}

/** KNW-3: before the words of a page that only the caller sees. */
export const PRIVATE_SAID = 'This page is private: only the person who asks sees it ("Only you"). Say so in your answer when you use it, and do not write what it says where others read it unless they ask for that.'

/**
 * `answer`, which gives words of these files (a note may be named by its document), and says of a private one that it is: before its
 * text, and in the result as `private` (a search has it at each hit).
 */
export async function saidPrivate<A extends { result: object; text: string }>(deps: McpToolDeps, ctx: McpToolContext, ids: readonly string[], answer: A): Promise<A> {
  if (ids.length === 0) return answer
  const orgIds = ctx.scope.orgId ? [ctx.scope.orgId] : (await organisationsOf(deps, ctx)).map((org) => org.id)
  for (const orgId of orgIds) {
    const [own] = await deps.app.db.withOrg(orgId, (tx) => privateAmong(tx, ids), { userId: ctx.principal.userId, name: 'mcp.private_files' })
    if (!own) continue
    // the call acted in the project that the person knows, not in the area behind it
    if (ctx.scope.projectId === own.areaId) ctx.scope.projectId = own.projectId
    if ('hits' in answer.result) return { ...answer, text: `${answer.text}\n\nThose marked "only the person who asks sees it" are private pages. Say so in your answer when you use one, and do not write what it says where others read it unless they ask for that.` }
    return { ...answer, result: { ...answer.result, private: true }, text: `_${PRIVATE_SAID}_\n\n${answer.text}` }
  }
  return answer
}

/** `err`, or in its place `kept_by_label` where the file (or the note, by its document) that a call names is there and a label keeps it. */
export async function keptByLabel(deps: McpToolDeps, ctx: McpToolContext, input: unknown, err: unknown): Promise<unknown> {
  if ((toolErrorOf(err)?.structuredContent as { code?: unknown } | undefined)?.code !== 'not_found') return err
  const { fileId, file, document, organisation, of } = input as Record<string, unknown>
  const named = typeof of === 'string' && of.startsWith('knowledge:') ? of.slice('knowledge:'.length) : undefined
  const id = [fileId, file, document, named].find((v): v is string => typeof v === 'string' && UUID.test(v))
  if (id === undefined) return err
  for (const org of await organisationsOf(deps, ctx, typeof organisation === 'string' ? organisation : undefined)) {
    const kept = await inOrg(deps, ctx, org, 'kept_by_label', async (tx) => {
      const [found] = id === document ? (await keptNotes(tx, [id])).values() : await keptAmong(tx, [id])
      return found !== undefined && (await tx.readForModel(null, () => mayOnKnowledgeFile(tx, ctx.principal.userId, found, 'knowledge.read'))) ? found : null
    }).catch((refused: unknown) => {
      if (refused instanceof McpToolFailure) return null
      throw refused
    })
    if (kept === null) continue
    await noteKept(deps, ctx, org.id, [kept])
    return new McpToolFailure('kept_by_label', `${keptSentence(1)} Say so in your answer, and do not guess what it says.`)
  }
  return err
}
