/**
 * SOU-1: the answers of a long recovery run read what people wrote (docs/specs/recovery-runs.md#what-a-run-reads). What the tools hand to
 * them is noted for the run (specs/recovery/source-store.ts), and is as much as an answer may be given: whoever reads everything pays for
 * everything, and finds less in it.
 */
import type { OrgTx } from '@nexgile/db'
import { fileOutline } from '../knowledge/outline/outline.ts'
import { READ_CHARS_PER_ANSWER, WHOLE_FILE_CHARS } from '../specs/recovery/source-lines.ts'
import type { CheckedSource } from '../specs/requirement-sources.ts'
import { charsReadBy, noteRunRead, promisesWithCode, type PromisePlace, type ReadOf, type RunReader } from '../specs/recovery/source-store.ts'
import { toldOfTicket } from '../specs/recovery/sources.ts'
import { McpToolFailure } from './errors.ts'
import type { McpOrganisation } from './store.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { inOrg } from './tools/lookup.ts'

/** The answer of a run that reads what people wrote; null: the call comes from any other. */
export function runReaderOf(ctx: Pick<McpToolContext, 'agentTurn'>, orgId: string): RunReader | null {
  const turn = ctx.agentTurn
  if (!turn?.recovery?.withSources || turn.orgId !== orgId) return null
  return { runId: turn.recovery.runId, areaId: turn.recovery.area?.id ?? null, messageId: turn.messageId }
}

/** Refuses the call when the answer was given as much as it may be. */
export async function refusePastRunReads(tx: OrgTx, ctx: Pick<McpToolContext, 'agentTurn'>): Promise<void> {
  const by = runReaderOf(ctx, tx.orgId)
  if (!by || (await charsReadBy(tx, by)) < READ_CHARS_PER_ANSWER) return
  throw new McpToolFailure('limit_reached', `This answer was given ${READ_CHARS_PER_ANSWER / 1000} thousand characters of files and tickets, and no more is read. Go on with what you have, and name at the end of your answer what you did not read. search_knowledge still answers.`, { limit: 'run_reads', max: READ_CHARS_PER_ANSWER })
}

/** Refuses to read a long file from its beginning to its end, where it has chapters to choose from. */
export async function refuseWholeFile(tx: OrgTx, ctx: Pick<McpToolContext, 'agentTurn'>, file: { fileId: string; name: string; chars: number }): Promise<void> {
  if (!runReaderOf(ctx, tx.orgId) || file.chars <= WHOLE_FILE_CHARS) return
  const outline = await fileOutline(tx, file.fileId)
  if (!outline || outline.chapters.length < 2) return
  throw new McpToolFailure('too_large', `${file.name.slice(0, 200)} has ${Math.round(file.chars / 1000)} thousand characters in ${outline.chapters.length} chapters, and a long file is not read whole here. read_knowledge_outline lists its sections: read those that matter, each by its id as section.`, { chars: file.chars, chapters: outline.chapters.length })
}

/** Notes what was handed out. An answer that belongs to no run notes nothing. */
export async function noteForRun(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, what: ReadOf, chars: number): Promise<void> {
  const by = runReaderOf(ctx, org.id)
  if (by) await inOrg(deps, ctx, org, 'run_reads.note', (tx) => noteRunRead(tx, by, what, chars))
}

/** The same for a picture that was looked at: with all that stands in its text. */
export async function notePictureForRun(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, fileId: string): Promise<void> {
  const by = runReaderOf(ctx, org.id)
  if (!by) return
  await inOrg(deps, ctx, org, 'run_reads.note', async (tx) => {
    const outline = await fileOutline(tx, fileId)
    if (outline) await noteRunRead(tx, by, { fileId, reading: outline.reading, parts: outline.parts.map((_, i) => i) }, 0)
  })
}

/**
 * The files and tickets whose words a proposed document rests on: they were seen, also where only the search showed them. A promise that
 * another area found in no code of its own, and that is here the source of a rule with lines of code (`withCode`), is not only on paper.
 */
export async function sourcesNamedInRun(tx: OrgTx, ctx: Pick<McpToolContext, 'agentTurn'>, projectId: string, named: ReadonlyArray<{ checked: CheckedSource; comment: number | null; withCode: boolean }>, at: Date): Promise<void> {
  const by = runReaderOf(ctx, tx.orgId)
  if (!by) return
  const seen = new Set<string>()
  const withCode: Array<{ place: PromisePlace; quote: string }> = []
  for (const { checked, ...n } of named) {
    const id = checked.fileId ?? checked.refId
    if (!id || (checked.kind !== 'knowledge' && checked.kind !== 'ticket')) continue
    const ticket = checked.kind === 'ticket' ? await toldOfTicket(tx, projectId, id) : null
    const place: PromisePlace | null = ticket ? { trackerId: ticket.trackerId, ticketKey: ticket.key, comment: n.comment } : checked.fileId ? { fileId: checked.fileId, fileVersion: checked.fileVersion } : null
    if (!place) continue
    if (n.withCode && checked.quote) withCode.push({ place, quote: checked.quote })
    if (seen.has(id)) continue
    seen.add(id)
    if (ticket) await noteRunRead(tx, by, { trackerId: ticket.trackerId, ticketKey: ticket.key }, 0)
    else {
      const outline = await fileOutline(tx, id)
      if (outline) await noteRunRead(tx, by, { fileId: id, reading: outline.reading, parts: [] }, 0)
    }
  }
  await promisesWithCode(tx, by.runId, withCode, at)
}
