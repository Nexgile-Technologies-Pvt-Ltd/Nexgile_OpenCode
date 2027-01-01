/**
 * DPH-5: the pages of a check as its agents read and write them (`DepthPorts`).
 *
 * - **A card of the chat** is the agent's own text until a person takes it over: criteria are written into it, and a wrong one is written anew. The
 *   answer's row is held while its card changes, as **Create** holds it, so that a person takes over either the text before or the one after. Beside a
 *   criterion of a feature it also says that the agent concluded it: one that follows from the page, and one that goes further than its source.
 * - **A document** is people's: a new criterion is a suggestion of its own, and nothing else is touched. It reads as it would with the agent's
 *   waiting suggestions accepted, the check's own among them.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatProposal } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { casedRequirementsOf, hasCases } from '@nexgile/spec-model/cased-requirements'
import { furtherCriteria, withCriteria } from '@nexgile/spec-model/depth-edit'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { followsFromPage } from '@nexgile/spec-model/rule-certainty'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import { sourcesOfPieces } from '../agent-chat/page-pieces.ts'
import { firstDocumentKind, type DocumentProposal, type ProposalSource } from '../agent-chat/proposals.ts'
import { notifyAnswer, readMessage, type AgentChatMessageRow } from '../agent-chat/store.ts'
import { flagsOfProposal, heldPlaces } from '../flags/stored.ts'
import type { readLiveDocument } from '../collab/service.ts'
import { checkSourceTarget, conclusionSource, SourceRefused, textWithAccepted, type CheckedSource as PlacedSource } from '../requirement-sources.ts'
import { blocksWriter, createWrittenSuggestion, offerWriter, type SuggestionActor, type SuggestionWriter, type SuggestionsEnv } from '../suggestions.ts'
import { lookKey, type Concluded, type NewCriterion, type PageNow, type RequirementEdit } from './check-course.ts'
import { criterionIn, isSame, requirementIn } from './check-lines.ts'
import type { CheckedPage, DepthCheckRow } from './check-store.ts'

export interface PagesEnv {
  db: Db
  suggestions: SuggestionsEnv
  readLive: typeof readLiveDocument
  /** Whether the words of a source are kept beside what rests on them. */
  keepsSources: (who: { orgId: string; userId: string }) => boolean
  /** Whether it is kept beside a rule that an agent concluded it. */
  keepsConclusions: (who: { orgId: string; userId: string }) => boolean
}

type Card = DocumentProposal & Extract<AgentChatProposal, { kind: 'document' }>

/** The kind of the document that a card becomes; null for one whose text has no requirements that go through the cases. */
export function kindOfCard(p: Pick<DocumentProposal, 'documentType' | 'specType' | 'flow'>): SpecDocumentKind | null {
  if (p.documentType === 'note') return null
  const kind = p.documentType === 'spec' ? firstDocumentKind(p) : (p.documentType as SpecDocumentKind)
  return hasCases(kind) ? kind : null
}

const isCard = (p: AgentChatProposal, id: string): p is Card => p.kind === 'document' && p.id === id

/** Only the rules of a feature document are read or concluded. */
const hasConclusions = (env: PagesEnv, w: { orgId: string; userId: string | null }, kind: string): boolean => kind === 'feature' && w.userId !== null && env.keepsConclusions({ orgId: w.orgId, userId: w.userId })

/** The words that each criterion of a card names, by its anchor. Not of one that the agent says it concluded, or that names lines of code: those are not shown whole. */
function namedOn(card: Card): Map<string, string[]> {
  const held = heldPlaces(card.flags)
  const out = new Map<string, string[]>()
  for (const [anchor, some] of Map.groupBy(card.sources ?? [], (s) => s.anchor)) {
    if (held.has(anchor) || some.some((s) => 'concluded' in s || 'code' in s)) continue
    const words = some.flatMap((s) => ('quote' in s ? [s.quote] : 'written' in s ? [s.written.quote] : []))
    if (words.length > 0) out.set(anchor, words)
  }
  return out
}

/** What counts as the document's text beside what stands there: everything that an agent suggested and nobody decided yet. */
export async function waitingOf(tx: OrgTx, documentId: string): Promise<string[]> {
  const rows = await tx.named('specs.depth_check.waiting')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and source in ('agent', 'automation') order by created_at, id`
  return rows.map((r) => r.id)
}

const ASKED_MAX = 60
const ASKED_CHARS = 600
const DECIDED_MAX = 40

/** What the writer of a card asked with it: its open flags, which become comments once the card is taken over. */
const askedWith = (card: Card): string[] => flagsOfProposal(card).flatMap((f) => (f.question ? [f.question.slice(0, ASKED_CHARS)] : [])).slice(0, ASKED_MAX)

/** What people ask about a page: the first words of its open comments. */
export async function askedOn(tx: OrgTx, documentId: string): Promise<Array<{ threadId: string; body: string; isOurs: boolean }>> {
  return tx.named('specs.depth_check.comments')<{ threadId: string; body: string; isOurs: boolean }>`
    select t.id as "threadId", left(c.body, ${ASKED_CHARS}::int) as body, coalesce(t.raised_from like 'depth:%', false) as "isOurs" from spec_comment_threads t
      join lateral (select body from spec_comments where org_id = t.org_id and thread_id = t.id and deleted_at is null order by created_at, id limit 1) c on true
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.status = 'open' and not t.members_only order by t.created_at, t.id limit ${ASKED_MAX}`
}

/**
 * What people decided at the comments of these pages, the newest first: the question, and what the person said last or which change they accepted.
 * The page itself says neither where they kept its text, so the next look would ask it again in other words. One that was only closed decides nothing.
 */
export async function decidedOn(tx: OrgTx, documentIds: readonly string[]): Promise<string | null> {
  if (documentIds.length === 0) return null
  const rows = await tx.named('specs.depth_check.decided_on')<{ title: string; question: string; answer: string }>`
    select coalesce(s.title, d.title) as title, left(q.body, ${ASKED_CHARS}::int) as question, left(a.body, ${ASKED_CHARS}::int) as answer from spec_comment_threads t
      join spec_documents d on d.org_id = t.org_id and d.id = t.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      join lateral (select id, body from spec_comments where org_id = t.org_id and thread_id = t.id and deleted_at is null order by created_at, id limit 1) q on true
      join lateral (select body from spec_comments where org_id = t.org_id and thread_id = t.id and deleted_at is null and id <> q.id order by (id = t.not_a_problem) desc nulls last, created_at desc, id desc limit 1) a on true
    where t.org_id = ${tx.orgId} and t.document_id = any(${`{${documentIds.join(',')}}`}::uuid[]) and t.status = 'resolved' and t.resolved_by is not null and not t.members_only
      and (t.kept or t.settled_by is not null or t.not_a_problem is not null or jsonb_exists(t.flag, 'decided')) order by t.resolved_at desc, t.id limit ${DECIDED_MAX}`
  const line = (text: string) => redactSecretsInText(text).replace(/\s+/g, ' ').trim()
  return rows.length === 0 ? null : rows.map((r) => `${line(r.title)}: ${line(r.question)}\nDecided: ${line(r.answer)}`).join('\n\n')
}

/** The cases that people said are not needed, by their requirement. */
async function settledIn(tx: OrgTx, documentId: string): Promise<Map<string, Set<string>>> {
  const rows = await tx.named('specs.depth_check.settled')<{ anchor: string; title: string; caseId: string }>`
    select anchor, anchor_text as title, case_id as "caseId" from requirement_case_states
    where org_id = ${tx.orgId} and document_id = ${documentId} and source = 'person' and state = 'not_needed' and anchor_gone_at is null`
  const out = new Map<string, Set<string>>()
  for (const { caseId, ...requirement } of rows) out.set(lookKey(requirement), (out.get(lookKey(requirement)) ?? new Set()).add(caseId))
  return out
}

interface DocumentRow {
  id: string
  projectId: string
  kind: string
  title: string
}

export const documentRow = async (tx: OrgTx, id: string): Promise<DocumentRow | null> =>
  (await tx.named('specs.depth_check.document')<DocumentRow>`
    select d.id, d.project_id as "projectId", d.kind, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${id} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`)[0] ?? null

/** The text of a document as it is written, and as it would be with what agents suggested in it. */
export async function textsOf(env: Pick<PagesEnv, 'db' | 'readLive'>, orgId: string, documentId: string): Promise<{ written: string; withWaiting: string } | null> {
  const waiting = await env.db.withOrg(orgId, (tx) => waitingOf(tx, documentId), { name: 'specs.depth_check.waiting' })
  return env.readLive(orgId, documentId, ({ doc, adapter, kind }) => ({ written: adapter.toMarkdown(doc, kind), withWaiting: textWithAccepted(doc, adapter, kind, waiting) }))
}

/** A page as it reads now; null when it is gone, or no requirement of it goes through the cases. */
export async function readPage(env: PagesEnv, orgId: string, check: DepthCheckRow, page: CheckedPage): Promise<PageNow | null> {
  const look = page.look && new Set(page.look)
  if (page.documentId === null) {
    const card = await env.db.withOrg(orgId, async (tx) => (await readMessage(tx, check.messageId!))?.proposals.find((p) => isCard(p, page.key)) as Card | undefined, { name: 'specs.depth_check.card' })
    const kind = card && kindOfCard(card)
    return kind ? { key: page.key, title: card.title, kind, markdown: card.markdown, mayChange: true, questions: askedWith(card), toLook: look, settled: new Map(), ...(hasConclusions(env, { orgId, userId: check.requestedBy }, kind) ? { rests: namedOn(card) } : {}) } : null
  }
  const documentId = page.documentId
  const read = await env.db.withOrg(orgId, async (tx) => ({ document: await documentRow(tx, documentId), waiting: await waitingOf(tx, documentId), questions: await askedOn(tx, documentId), settled: await settledIn(tx, documentId) }), { name: 'specs.depth_check.document' })
  if (!read.document || !hasCases(read.document.kind)) return null
  const markdown = await env.readLive(orgId, documentId, ({ doc, adapter, kind }) => textWithAccepted(doc, adapter, kind, read.waiting))
  return markdown === null ? null : { key: page.key, title: read.document.title, kind: read.document.kind, markdown, mayChange: false, questions: read.questions.map((q) => q.body), ours: new Set(read.questions.flatMap((q) => (q.isOurs ? [q.body] : []))), toLook: look, settled: read.settled }
}

export interface Writing {
  orgId: string
  userId: string
  check: DepthCheckRow
  page: CheckedPage
  language: SpecLanguage
  /** The files of the sources by their keys. */
  fileOf: ReadonlyMap<string, string>
}

/** Writes criteria into a page. How many got a place. */
export async function writePage(env: PagesEnv, w: Writing, edits: readonly RequirementEdit[]): Promise<number> {
  if (w.page.documentId === null) return writeCard(env, w, edits)
  let added = 0
  for (const edit of edits) added += await suggestCriteria(env, w, w.page.documentId, edit)
  return added
}

/** The new criteria as the page has them: the place of each, and what it rests on. */
function placesOf(markdown: string, kind: string, edits: readonly RequirementEdit[]): Array<{ anchor: string; anchorText: string } & Pick<NewCriterion, 'source' | 'follows'>> {
  const requirements = new Map(casedRequirementsOf(markdown, kind).map((r) => [r.anchor, r]))
  return edits.flatMap((e) =>
    e.add.flatMap(({ text, source, follows }) => {
      const at = requirements.get(e.requirement.anchor)?.criteria.findLast((c) => isSame(c.text, text))
      return at ? [{ anchor: at.anchor, anchorText: at.text, source, ...(follows ? { follows } : {}) }] : []
    }),
  )
}

async function writeCard(env: PagesEnv, w: Writing, edits: readonly RequirementEdit[]): Promise<number> {
  return env.db.withOrg(
    w.orgId,
    async (tx) => {
      const message = await readMessage(tx, w.check.messageId!, { lock: true })
      const card = message?.proposals.find((p): p is Card => isCard(p, w.page.key))
      const kind = card && kindOfCard(card)
      // taken over meanwhile: the next look reads the document
      if (!message || !card || !kind || card.applied) return 0
      const titles = new Map(casedRequirementsOf(card.markdown, kind).map((r) => [r.anchor, r.title]))
      const fits = edits.filter((e) => titles.get(e.requirement.anchor) === e.requirement.title)
      // WHL-4: what a person decided at a flag of the page is theirs
      const held = heldPlaces(card.flags)
      const change = (e: RequirementEdit) => new Map([...e.change].filter(([anchor]) => !held.has(anchor)))
      const markdown = withCriteria(card.markdown, kind, fits.map((e) => ({ requirement: e.requirement.anchor, add: e.add.map((a) => a.text), change: change(e) })), w.language)
      if (markdown === card.markdown || markdown.length > AGENT_CHAT_LIMITS.pageMarkdownChars) return 0
      const before = card.sources ?? []
      const moved = followRememberedAnchors(before.map((s) => ({ anchor: s.anchor, text: s.anchorText, gone: false })), sourceAnchorsOf(card.markdown, kind), sourceAnchorsOf(markdown, kind))
      const kept = before.flatMap((s, i): ProposalSource[] => (moved[i]!.gone ? [] : [{ ...s, anchor: moved[i]!.anchor, anchorText: moved[i]!.text }]))
      const more = placesOf(markdown, kind, fits).flatMap(({ anchor, anchorText, source, follows }): ProposalSource[] => {
        const fileId = source && w.fileOf.get(source.key)
        return source && fileId ? [{ anchor, anchorText, fileId, quote: source.words }] : follows && hasConclusions(env, w, kind) ? [{ anchor, anchorText, concluded: followsFromPage(follows, w.language) }] : []
      })
      await keepCard(tx, message, card, { markdown, sources: [kept, more] })
      return fits.reduce((n, e) => n + e.add.length, 0)
    },
    { userId: w.userId, name: 'specs.depth_check.write_card' },
  )
}

/** The card with another text, and with what it rests on: before, and now more. */
async function keepCard(tx: OrgTx, message: AgentChatMessageRow, card: Card, then: { markdown: string; sources: [ProposalSource[], ProposalSource[]] }): Promise<void> {
  const { sources: _sources, sourceCount: _count, evidenceCount: _evidence, concludedCount: _concluded, ...rest } = card
  const now = { ...rest, markdown: then.markdown, ...sourcesOfPieces(...then.sources) }
  const [row] = await tx.named('specs.depth_check.write_card')<{ seq: number }>`
    update spec_agent_chat_messages set proposals = ${JSON.stringify(message.proposals.map((p) => (p === card ? now : p)))}::text::jsonb, seq = seq + 1
    where org_id = ${tx.orgId} and id = ${message.id} returning seq`
  if (row) await notifyAnswer(tx, message.chatId, message.id, row.seq)
}

/** Marks criteria of a card as the agent's conclusion. A document is people's, and gets none: what the agent suggested there is read before it stands. */
export async function concludeOnPage(env: PagesEnv, w: Pick<Writing, 'orgId' | 'userId' | 'check' | 'page'>, criteria: readonly Concluded[]): Promise<void> {
  if (w.page.documentId !== null) return
  await env.db.withOrg(
    w.orgId,
    async (tx) => {
      const message = await readMessage(tx, w.check.messageId!, { lock: true })
      const card = message?.proposals.find((p): p is Card => isCard(p, w.page.key))
      const kind = card && kindOfCard(card)
      if (!message || !card || !kind || card.applied || !hasConclusions(env, w, kind)) return
      // the words that were looked at, and nothing that a person or the agent said of them meanwhile
      const named = namedOn(card)
      const there = new Map(sourceAnchorsOf(card.markdown, kind).map((a) => [a.id, a.text]))
      const more = criteria.flatMap(({ anchor, text, reason }): ProposalSource[] => (named.has(anchor) && there.get(anchor) === text ? [{ anchor, anchorText: text, concluded: reason }] : []))
      if (more.length > 0) await keepCard(tx, message, card, { markdown: card.markdown, sources: [card.sources ?? [], more] })
    },
    { userId: w.userId, name: 'specs.depth_check.conclude' },
  )
}

/** Whoever asked for the job, writing as the agent of the check. */
export const agentOf = (w: Pick<Writing, 'userId' | 'check'>): SuggestionActor => ({
  userId: w.userId,
  source: 'agent',
  ...(w.check.agentJobId ? { sourceRef: `agent-job:${w.check.agentJobId}`, sourceDetails: { agentRunId: w.check.agentJobId } } : {}),
})

/** Refusals that say that a document takes nothing more now: the check goes on without it. */
const TAKES_NO_MORE: ReadonlySet<string> = new Set(['limit_reached', 'personal_data_refused', 'secret_detected', 'not_found', 'forbidden', 'validation_failed'])

async function suggestCriteria(env: PagesEnv, w: Writing, documentId: string, edit: RequirementEdit): Promise<number> {
  if (edit.add.length === 0) return 0
  const now = await readPage(env, w.orgId, w.check, w.page)
  const further = now && furtherCriteria(now.markdown, now.kind, edit.requirement.anchor, edit.add.map((a) => a.text), w.language)
  if (!now || !further) return 0
  const then = withCriteria(now.markdown, now.kind, [{ requirement: edit.requirement.anchor, add: edit.add.map((a) => a.text) }], w.language)
  const places = env.keepsSources(w) ? placesOf(then, now.kind, [edit]) : []
  const items = [
    ...(await placedSources(env, w, places)),
    ...(hasConclusions(env, w, now.kind) ? places.flatMap(({ anchor, anchorText, follows }) => (follows ? [{ anchor, anchorText, checked: conclusionSource(followsFromPage(follows, w.language)) }] : [])) : []),
  ]
  try {
    const made = await createWrittenSuggestion(env.suggestions, agentOf(w), w.orgId, documentId, {
      write: () => criteriaWriter(edit.requirement, further),
      note: 'A second agent looked whether this requirement is complete.',
      ...(items.length > 0 ? { sources: { items, strict: false } } : {}),
    })
    return 'skipped' in made ? 0 : edit.add.length
  } catch (err) {
    if (err instanceof ApiError && TAKES_NO_MORE.has(err.code)) return 0
    throw err
  }
}

type Placed = { anchor: string; anchorText: string; checked: PlacedSource }

async function placedSources(env: PagesEnv, w: Writing, places: ReturnType<typeof placesOf>): Promise<Placed[]> {
  return env.db.withOrg(
    w.orgId,
    async (tx) => {
      const out: Placed[] = []
      for (const { anchor, anchorText, source } of places) {
        const fileId = source && w.fileOf.get(source.key)
        if (!source || !fileId) continue
        try {
          out.push({ anchor, anchorText, checked: await checkSourceTarget(tx, { userId: w.userId }, w.check.projectId, { kind: 'knowledge', fileId, quote: source.words }) })
        } catch (err) {
          // the words are not there any more: the criterion stands without them
          if (!(err instanceof SourceRefused)) throw err
        }
      }
      return out
    },
    { userId: w.userId, name: 'specs.depth_check.sources' },
  )
}

/** Puts the lines behind the last criterion of the requirement in the live document, what waits there as a suggestion included; false when it is not there. */
export const criteriaWriter = (requirement: { anchor: string; title: string }, further: { after: string | null; lines: string[] }): SuggestionWriter => (tr, id, kind) => {
  const at = requirementIn(tr.doc, requirement)
  if (!at) return false
  if (further.after === null) return blocksWriter(() => ({ from: at.end, to: at.end, markdown: `${further.lines.join('\n')}\n` }))(tr, id, kind)
  const last = criterionIn(at, further.after)
  return last !== null && offerWriter({ change: 'insert', text: `\n${further.lines.join('\n')}` }, last)(tr, id, kind)
}
