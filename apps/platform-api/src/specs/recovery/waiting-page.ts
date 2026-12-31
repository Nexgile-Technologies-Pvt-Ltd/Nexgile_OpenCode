/**
 * WHL-4: the text of a page of a long run that nobody took over yet. It is the agent's draft in the answer that wrote it, so what somebody decided
 * goes into the draft itself, not beside it as a suggestion, and whoever takes the page over reads it there.
 *
 * - Everything is written with the answer's row held, whether that answer still goes on or not: whoever takes the page over, checks its rules or
 *   hands in the next one waits.
 * - What stands at a line moves with it: its sources and its flags.
 * - Each change is kept with the words of before (`Wrote`), so that it can be taken back as long as nobody changed the words since.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatProposal } from '@nexgile/platform-client'
import { followRememberedAnchors, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import type { DocumentProposal, ProposalSource } from '../agent-chat/proposals.ts'
import { sourcesOfPieces } from '../agent-chat/page-pieces.ts'
import { notifyAnswer, readMessage } from '../agent-chat/store.ts'
import type { AgentChatMessageRow } from '../agent-chat/store.ts'
import type { ProposalFlag } from '../flags/stored.ts'
import { withLine } from '../rule-verdicts/place.ts'
import type { RecoveryDocumentKind } from './work-store.ts'

/** What an agent wrote in place of what. */
export interface Wrote {
  before: string
  after: string
}

export interface WaitingPage {
  id: string
  kind: RecoveryDocumentKind
  title: string
  markdown: string
  /** The document that a person made of it meanwhile. */
  documentId: string | null
  message: AgentChatMessageRow
  card: DocumentProposal
}

/** The page as it waits; null once it is not in the run any more. `lock`: it stays as it is until this is done. */
export async function waitingPage(tx: OrgTx, projectId: string, pageId: string, opts: { lock?: boolean } = {}): Promise<WaitingPage | null> {
  const read = async () =>
    (await tx.named('specs.recovery.waiting_page')<Pick<WaitingPage, 'id' | 'kind' | 'title' | 'documentId'> & { messageId: string; proposalId: string }>`
      select d.id, d.kind, d.title, d.document_id as "documentId", d.message_id as "messageId", d.proposal_id as "proposalId"
      from recovery_documents d join recovery_runs r on r.org_id = d.org_id and r.id = d.run_id where d.org_id = ${tx.orgId} and d.id = ${pageId} and r.project_id = ${projectId}`)[0]
  const before = await read()
  const message = before && (await readMessage(tx, before.messageId, { lock: opts.lock ?? false }))
  // the area proposed it again, or somebody took it over, while this waited for the row
  const row = opts.lock ? message && (await read()) : before
  if (!row || !message || row.messageId !== message.id) return null
  const card = message.proposals.find((p): p is DocumentProposal & AgentChatProposal => p.id === row.proposalId && p.kind === 'document')
  return card ? { id: row.id, kind: row.kind, title: row.title, markdown: card.markdown, documentId: row.documentId, message, card } : null
}

const lines = (text: string) => text.replace(/\r\n?/g, '\n')

/** The text with these changes where their words stand exactly once, and the ones that found their place. */
export function withChanges(markdown: string, changes: readonly Wrote[]): { markdown: string; made: Wrote[] } {
  let text = lines(markdown)
  const made: Wrote[] = []
  for (const change of changes) {
    const before = lines(change.before)
    const at = before === '' ? -1 : text.indexOf(before)
    if (at < 0 || text.indexOf(before, at + 1) >= 0) continue
    text = `${text.slice(0, at)}${change.after}${text.slice(at + before.length)}`
    made.push(change)
  }
  return { markdown: text, made }
}

/** Each flag at its line as it is now; one whose line is gone stands at the page's first heading, for nobody decided it. */
function movedFlags(flags: readonly ProposalFlag[], then: readonly SourceAnchor[], now: readonly SourceAnchor[]): ProposalFlag[] {
  const moved = followRememberedAnchors(flags.map((f) => ({ anchor: f.anchor, text: f.anchorText, gone: false })), then, now)
  const top = now.find((a) => a.kind === 'heading') ?? now[0]
  return flags.map((f, i) => {
    const at = moved[i]!.gone ? (top ? { anchor: top.id, text: top.text } : null) : moved[i]!
    return at ? { ...withLine(f, at.text), anchor: at.anchor } : f
  })
}

export interface Rests {
  /** What a new or changed line rests on. */
  add?: (anchor: { id: string; text: string }) => ProposalSource | null
  /** Which sources go. */
  drop?: (source: ProposalSource) => boolean
}

/** Writes the page (read with `lock`). False when a card does not hold that much. */
export async function writeWaiting(tx: OrgTx, page: WaitingPage, markdown: string, { add, drop }: Rests): Promise<boolean> {
  const { message, card, kind } = page
  if (markdown.length > AGENT_CHAT_LIMITS.pageMarkdownChars) return false
  const [then, now] = [sourceAnchorsOf(card.markdown, kind), sourceAnchorsOf(markdown, kind)]
  const before = (card.sources ?? []).filter((s) => !drop?.(s))
  const moved = followRememberedAnchors(before.map((s) => ({ anchor: s.anchor, text: s.anchorText, gone: false })), then, now)
  const kept = before.flatMap((s, i): ProposalSource[] => (moved[i]!.gone ? [] : [{ ...s, anchor: moved[i]!.anchor, anchorText: moved[i]!.text }]))
  const there = new Set(then.map((a) => a.text))
  const more = now.flatMap((a) => (a.kind === 'heading' || there.has(a.text) ? [] : (add?.(a) ?? [])))
  const { sources: _sources, sourceCount: _count, evidenceCount: _evidence, concludedCount: _concluded, flags, ...rest } = card
  const next: DocumentProposal = { ...rest, markdown, ...sourcesOfPieces(kept, more), ...(flags ? { flags: movedFlags(flags, then, now) } : {}) }
  const [row] = await tx.named('specs.recovery.waiting_page_write')<{ seq: number }>`
    update spec_agent_chat_messages set proposals = ${JSON.stringify(message.proposals.map((p) => (p.id === card.id ? next : p)))}::text::jsonb, seq = seq + 1 where org_id = ${tx.orgId} and id = ${message.id} returning seq`
  if (row) await notifyAnswer(tx, message.chatId, message.id, row.seq)
  return true
}
