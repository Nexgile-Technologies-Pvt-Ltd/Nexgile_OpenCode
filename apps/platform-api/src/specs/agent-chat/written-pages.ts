/**
 * TIM-1: the pages that an answer writes, as `spec_agent_chat_messages.written_pages` holds them: for each the titles that the agent planned
 * (`outline` of `propose_document` and `suggest_spec_change`) and those it handed in. Titles only: the text is where it was put, on the card of a
 * new page or as suggestions in a page that exists.
 *
 * What is left tells the next part of the answer where to go on (work.ts), the person how far it is, and, when it stops, what is missing.
 */
import type { OrgTx } from '@nexgile/db'
import { ANSWER_WORK_LIMITS, type AgentWrittenPage } from '@nexgile/platform-client'
import { titleKeyOf, writtenTitles } from '@nexgile/spec-model/written-pieces'
import { fitText } from '../fit-text.ts'
import { notifyAnswer } from './store.ts'

export interface StoredPage {
  /** `doc:<id>` of a page that exists, `card:<title>` of one on a card. */
  key: string
  title: string
  documentId: string | null
  proposalId: string | null
  unit: AgentWrittenPage['unit']
  planned: string[]
  written: string[]
}

const cut = (titles: readonly string[]) => [...new Map(titles.map((t) => [titleKeyOf(t), fitText(t.replace(/\s+/g, ' ').trim(), ANSWER_WORK_LIMITS.titleChars)])).values()].filter(Boolean).slice(0, ANSWER_WORK_LIMITS.titles)

export function pagesOf(raw: unknown): StoredPage[] {
  return Array.isArray(raw) ? raw.filter((p): p is StoredPage => p !== null && typeof p === 'object' && typeof p.key === 'string' && Array.isArray(p.planned) && Array.isArray(p.written)) : []
}

export const titlesWritten = (page: Pick<StoredPage, 'written'>): number => page.written.length

/** What was planned and is not there. A title that the agent wrote in other words is not missing when there are as many as it planned. */
export function titlesLeft(page: Pick<StoredPage, 'planned' | 'written'>): string[] {
  const written = new Set(page.written.map(titleKeyOf))
  return page.planned.filter((t) => !written.has(titleKeyOf(t))).slice(0, Math.max(0, page.planned.length - page.written.length))
}

/** The pages as their person sees them. */
export function pagesJson(pages: readonly StoredPage[], proposals: ReadonlyArray<{ id: string; kind: string }>): AgentWrittenPage[] {
  return pages.slice(0, ANSWER_WORK_LIMITS.pages).map((p) => ({
    title: fitText(p.title, 300),
    documentId: p.documentId,
    proposalId: p.proposalId !== null && proposals.some((q) => q.id === p.proposalId) ? p.proposalId : null,
    unit: p.unit,
    written: titlesWritten(p),
    planned: Math.max(p.planned.length, p.written.length),
    left: titlesLeft(p),
  }))
}

export interface WrittenPiece {
  /** The page it is for: one that exists, or the card of a new one. */
  page: { documentId: string } | { proposalId: string; before?: string | undefined }
  title: string
  /** `spec`, `feature`, `system_design`, …: how its titles are read. */
  kind: string
  /** The whole text of a card, or only the words that were suggested. */
  text: string
  whole: boolean
  /** The titles that the agent plans, when it says them (again). */
  outline?: readonly string[] | undefined
}

/** The pages after `piece`. */
export function withPiece(pages: readonly StoredPage[], piece: WrittenPiece): StoredPage[] {
  const documentId = 'documentId' in piece.page ? piece.page.documentId : null
  const proposalId = 'proposalId' in piece.page ? piece.page.proposalId : null
  const replaced = 'proposalId' in piece.page ? piece.page.before : undefined
  const key = documentId ? `doc:${documentId}` : `card:${titleKeyOf(piece.title) || proposalId}`
  const at = pages.findIndex((p) => p.key === key || (proposalId !== null && (p.proposalId === proposalId || (replaced !== undefined && p.proposalId === replaced))))
  const known = at < 0 ? null : pages[at]!
  const planned = cut(piece.outline ?? known?.planned ?? [])
  const { unit, titles } = writtenTitles(piece.text, piece.kind, planned)
  // of a page that exists only what this answer suggested is seen: titles of the outline, or its requirements
  const plannedKeys = new Set(planned.map(titleKeyOf))
  const seen = piece.whole ? titles : [...(known?.written ?? []), ...titles.filter((t) => unit === 'requirements' || plannedKeys.has(titleKeyOf(t)))]
  // a small change to a page is no page that it writes
  if (!known && !piece.whole && planned.length === 0 && seen.length === 0) return [...pages]
  const page: StoredPage = { key, title: fitText(piece.title, 300), documentId, proposalId, unit: unit === 'requirements' || (known?.unit === 'requirements' && !piece.whole) ? 'requirements' : 'parts', planned, written: cut(seen) }
  return withinRoom(at < 0 ? [...pages, page].slice(-ANSWER_WORK_LIMITS.pages) : pages.map((p, i) => (i === at ? page : p)), page)
}

/** What the column holds at most, in characters of JSON (migration 0588 allows some more). */
const PAGES_CHARS = 400_000

/** The pages without the oldest ones, but for `now`, when all of their titles together are too long to keep: they are done long since. */
function withinRoom(pages: StoredPage[], now: StoredPage): StoredPage[] {
  let kept = pages
  while (kept.length > 1 && JSON.stringify(kept).length > PAGES_CHARS) kept = kept.filter((p, i) => p === now || i !== kept.findIndex((q) => q !== now))
  return kept
}

const pageOfPiece = (pages: readonly StoredPage[], { page }: Pick<WrittenPiece, 'page'>): StoredPage | null =>
  pages.find((p) => ('documentId' in page ? p.documentId === page.documentId : p.proposalId === page.proposalId)) ?? null

/** Notes a piece on the streaming answer (its row is locked), and tells the streams. Answers the page after it; null once the answer ended. */
export async function notePiece(tx: OrgTx, turn: { chatId: string; messageId: string }, piece: WrittenPiece): Promise<StoredPage | null> {
  const [row] = await tx.named('specs.agent_chat.pages_read')<{ pages: unknown }>`
    select written_pages as pages from spec_agent_chat_messages where id = ${turn.messageId} and org_id = ${tx.orgId} and status = 'streaming' for no key update`
  if (!row) return null
  const before = pagesOf(row.pages)
  const pages = withPiece(before, piece)
  if (pages.length === 0 || JSON.stringify(pages) === JSON.stringify(before)) return pageOfPiece(pages, piece)
  const [written] = await tx.named('specs.agent_chat.pages_write')<{ seq: number }>`
    update spec_agent_chat_messages set written_pages = ${JSON.stringify(pages)}::text::jsonb, seq = seq + 1 where id = ${turn.messageId} and org_id = ${tx.orgId} returning seq`
  if (written) await notifyAnswer(tx, turn.chatId, turn.messageId, written.seq)
  return pageOfPiece(pages, piece)
}
