/**
 * TIM-1: a new page that an agent hands in piece by piece (`goesOn` of `propose_document`): the page on the card so far, and what it holds with the
 * next piece. The card keeps its id, so the person sees one page grow. All of it in the transaction that keeps the piece, with the answer's row locked:
 * two pieces at the same moment both arrive.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatProposal } from '@nexgile/platform-client'
import { joinPieces, sameTitle, writtenTitles } from '@nexgile/spec-model/written-pieces'
import type { DocumentProposal, ProposalSource } from './proposals.ts'
import { fitText } from '../fit-text.ts'
import { codeIdentity } from '../rule-evidence/rows.ts'
import { notifyAnswer, readMessage, type AgentChatMessageRow } from './store.ts'
import type { StoredPage } from './written-pages.ts'

/** The page that a piece names: as the agent proposes it. */
export interface NamedPage {
  type: DocumentProposal['documentType']
  title: string
  name?: string | null | undefined
}

export interface PageSoFar {
  /** The answer that has it: this one, or an earlier one of the chat. */
  messageId: string
  proposal: DocumentProposal
  /** What was planned and written of it. */
  page: StoredPage | null
}

/** Answers of a chat that are looked through for a page that was not finished. */
const EARLIER_ANSWERS = 10

const isPage = (p: AgentChatProposal): p is DocumentProposal => p.kind === 'document' && p.change === undefined && p.onePage === undefined
const isOpenPage = (p: AgentChatProposal): p is DocumentProposal => isPage(p) && p.applied === null
/** A document of the starter set keeps its own kind, whichever of the two the agent takes it for. */
const kindNamed = (type: DocumentProposal['documentType']) => (type === 'steering' ? 'product' : type)
const isNamed = (p: DocumentProposal, named: NamedPage) => kindNamed(p.documentType) === kindNamed(named.type) && (sameTitle(p.title, named.title) || (Boolean(named.name) && p.name === named.name))

const inAnswer = (message: Pick<AgentChatMessageRow, 'id' | 'proposals' | 'pages'>, named: NamedPage): PageSoFar | null => {
  const proposal = message.proposals.filter(isOpenPage).find((p) => isNamed(p, named))
  return proposal ? { messageId: message.id, proposal, page: message.pages.find((p) => p.proposalId === proposal.id) ?? null } : null
}

/** The document that the person made of the card meanwhile. */
const createdOf = (message: Pick<AgentChatMessageRow, 'proposals'>, named: NamedPage): string | null =>
  message.proposals.filter(isPage).find((p) => p.applied?.created && isNamed(p, named))?.applied?.created?.id ?? null

/**
 * The page `named` that the streaming answer has on a card, or that an earlier answer of the chat has on one that nobody created yet (locked).
 * `created`: the document that it is by now; `titles`: the pages that are there instead, for the agent.
 */
export async function pageSoFar(
  tx: OrgTx,
  turn: { chatId: string; messageId: string },
  named: NamedPage,
  { earlier = true }: { earlier?: boolean } = {},
): Promise<{ found: PageSoFar | null; created: string | null; titles: string[] }> {
  const now = await readMessage(tx, turn.messageId, { lock: true })
  if (!now) return { found: null, created: null, titles: [] }
  const here = inAnswer(now, named)
  const titles = now.proposals.filter(isOpenPage).map((p) => p.title)
  const created = here ? null : createdOf(now, named)
  if (here || created || !earlier) return { found: here, created, titles }
  const before = await tx.named('specs.agent_chat.answers_with_pages')<{ id: string }>`
    select id from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent' and status <> 'streaming' and (created_at, id) < (${now.createdAt}, ${now.id}::uuid)
      and jsonb_array_length(proposals) > 0 order by created_at desc, id desc limit ${EARLIER_ANSWERS}`
  for (const { id } of before) {
    const answer = await readMessage(tx, id, { lock: true })
    const found = answer && inAnswer(answer, named)
    const made = found || !answer ? null : createdOf(answer, named)
    if (found || made) return { found, created: made, titles }
    titles.push(...(answer?.proposals.filter(isOpenPage).map((p) => p.title) ?? []))
  }
  return { found: null, created: null, titles: [...new Set(titles)] }
}

/**
 * Whether a text that the agent hands in for a page again, without saying that it goes on, is the next piece all the same: it has titles, and fewer
 * than half of those that are there. To take it for the whole page would throw away what was written.
 */
export function isNextPiece(so: Pick<DocumentProposal, 'markdown'>, piece: string, kind: string): boolean {
  const there = writtenTitles(so.markdown, kind).titles
  const more = writtenTitles(piece, kind).titles
  const again = there.filter((t) => more.some((other) => sameTitle(t, other))).length
  return there.length > 0 && more.length > 0 && again * 2 < there.length
}

/** The page with the piece; `tooLong` when a page on a card cannot hold that much. */
export function withNextPiece(so: Pick<DocumentProposal, 'markdown'>, piece: string, kind: string): { markdown: string } | { tooLong: number } {
  const markdown = joinPieces(so.markdown, piece, kind)
  return markdown.length > AGENT_CHAT_LIMITS.pageMarkdownChars ? { tooLong: markdown.length } : { markdown }
}

const kindOf = (s: ProposalSource): 'evidence' | 'concluded' | 'source' => ('code' in s ? 'evidence' : 'concluded' in s ? 'concluded' : 'source')

/** Lines of code that a later piece names again for the same words are the same source, read at another moment. */
const sameSource = (s: ProposalSource) => JSON.stringify('code' in s ? [s.anchor, s.anchorText, codeIdentity(s.code)] : s)

/** What the earlier pieces rest on, and then what the new one does; each once, as it was read last. */
export function sourcesOfPieces(before: readonly ProposalSource[], more: readonly ProposalSource[]): { sources?: ProposalSource[]; sourceCount?: number; evidenceCount?: number; concludedCount?: number } {
  const all = [...new Map([...before, ...more].map((s) => [sameSource(s), s])).values()]
  const most = { source: AGENT_CHAT_LIMITS.sourcesPerDocument, evidence: AGENT_CHAT_LIMITS.evidencePerDocument, concluded: AGENT_CHAT_LIMITS.ruleStatesPerDocument }
  const count = { source: 0, evidence: 0, concluded: 0 }
  const sources = all.filter((s) => ++count[kindOf(s)] <= most[kindOf(s)] * AGENT_CHAT_LIMITS.piecesPerPage)
  const n = (kind: keyof typeof count) => sources.filter((s) => kindOf(s) === kind).length
  if (sources.length === 0) return {}
  return { sources, ...(n('source') > 0 ? { sourceCount: n('source') } : {}), ...(n('evidence') > 0 ? { evidenceCount: n('evidence') } : {}), ...(n('concluded') > 0 ? { concludedCount: n('concluded') } : {}) }
}

/** The page goes on in a later answer: its card leaves the earlier one, so that the person has one of it. */
export async function takeFromEarlier(tx: OrgTx, chatId: string, page: PageSoFar): Promise<void> {
  const { id } = page.proposal
  const [left] = await tx.named('specs.agent_chat.page_goes_on')<{ seq: number }>`
    update spec_agent_chat_messages set seq = seq + 1,
      proposals = coalesce((select jsonb_agg(p order by n) from jsonb_array_elements(proposals) with ordinality as e(p, n) where p ->> 'id' <> ${id}), '[]'::jsonb),
      written_pages = coalesce((select jsonb_agg(p order by n) from jsonb_array_elements(written_pages) with ordinality as e(p, n) where p ->> 'proposalId' is distinct from ${id}), '[]'::jsonb)
    where id = ${page.messageId} and org_id = ${tx.orgId} returning seq`
  if (left) await notifyAnswer(tx, chatId, page.messageId, left.seq)
}

/** Titles as the agent reads them: the first ones, each cut. */
function listed(titles: readonly string[]): string {
  const shown = titles.slice(0, 40).map((t) => `"${t.length > 90 ? `${fitText(t, 89)}…` : t}"`)
  return shown.join(', ') + (titles.length > shown.length ? ` and ${titles.length - shown.length} more` : '')
}

/** What the call answers of a page that is written in pieces. */
export function pieceNote(page: { title: string; markdown: string; kind: string }, joined: 'asked' | 'taken' | null, left: readonly string[]): string {
  const { unit, titles } = writtenTitles(page.markdown, page.kind)
  const has = `"${page.title}" now has ${titles.length} ${unit === 'requirements' ? 'requirement' : 'part'}${titles.length === 1 ? '' : 's'}`
  return [
    joined === 'asked' ? ` It joined the page: ${has}: ${listed(titles)}.` : '',
    joined === 'taken' ? ` The page was not replaced: it had other parts, which stay, so this joined it. ${has}: ${listed(titles)}. To replace the whole page instead, call again with goesOn: false and all of its text.` : '',
    left.length > 0 ? `${leftNote(left)} Go on with goesOn: true and the same type and title.` : '',
  ].join('')
}

export const leftNote = (left: readonly string[]): string => (left.length > 0 ? ` Still to write of your outline: ${listed(left)}.` : '')
