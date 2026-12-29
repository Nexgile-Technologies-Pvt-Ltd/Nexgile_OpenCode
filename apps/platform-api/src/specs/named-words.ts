/**
 * People's words that a place of a document names as where it comes from (#1955): the meeting that decided a rule, a statement, a ticket.
 * Neither code nor what an agent concluded: those say what is so, and not that somebody wants it so. Read by "Why?" (rule-why/) and by
 * the differences between code and documents, where they stand beside what the place says.
 */
import type { OrgTx } from '@nexgile/db'
import type { RequirementSourceKind, RuleWhyNamed } from '@nexgile/platform-client'
import type { z } from 'zod'
import { listSources, type SourceReader } from './requirement-sources.ts'

/** Not the code a rule was read from, what an agent concluded from it, or the reason that was kept from an answer. */
const PEOPLES: ReadonlySet<RequirementSourceKind> = new Set(['knowledge', 'statement', 'comment', 'ticket', 'work_item', 'web', 'attachment'])

/** The newest ones of a place, as far as the reader may see them. */
export async function namedWords(tx: OrgTx, reader: SourceReader, document: { id: string; projectId: string }, anchor: string, max: number): Promise<z.input<typeof RuleWhyNamed>[]> {
  const { items } = await listSources(tx, reader, document, { anchor })
  const named = items.flatMap((s) => (s.readable && s.quote && !s.anchorGone && !s.withdrawn && PEOPLES.has(s.kind) ? [{ kind: s.kind, name: s.name, quote: s.quote, at: s.createdAt, fileId: s.fileId }] : []))
  return named.toReversed().slice(0, max)
}
