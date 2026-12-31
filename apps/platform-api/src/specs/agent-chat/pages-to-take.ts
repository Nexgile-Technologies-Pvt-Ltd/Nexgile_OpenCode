/**
 * BIG-2: the pages that an agent wrote and that wait for a person, as **Take over** lists and shows them
 * (packages/platform-client/src/schemas/specs-pages-to-take.ts). Read only: taking one over is `applyProposal`.
 *
 * - Of an answer, of a chat (`pagesOfChat`) or of a long run (`pagesOfRun`). A note, a one-page summary and the card of a new change are none:
 *   the first two have their text at once, the third is written later.
 * - `flagsOf` is the one place that says why a page has a flag. A page without one is what BIG-3 takes over in one press, so whatever is to
 *   stop somebody belongs in there.
 * - `pageToRead` is the page as `applyProposal` would make it at this moment (`pageOfProposal`).
 * - WHL-3: the pages of a run that made a tree are read by everybody who may read the run, not only by the person it works for
 *   (`openAnswers`). They are taken over by that person, as before.
 */
import type { OrgTx } from '@nexgile/db'
import {
  FINDING_KINDS,
  TAKE_OVER_LIMITS as L,
  type AgentChatDocumentType,
  type AgentChatProposal,
  type FindingKind,
  type PageFlag,
  type PageToTake,
  type PagesToTake,
  type PageToTakeState,
  type PageToTakeText,
  type PageToTakeSource,
} from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { unwrittenSections } from '@nexgile/spec-model/feature-template'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { allowedSpecsActions, findLiveProject, projectPeople } from '../authz.ts'
import { leftByChecks, leftKey, type LeftOfPage } from '../depth/check-left.ts'
import { fitText } from '../fit-text.ts'
import { flagsOfProposal } from '../flags/stored.ts'
import { parentsFirst } from '../recovery/service.ts'
import type { RunRow } from '../recovery/store.ts'
import { readMerges } from '../recovery/work-store.ts'
import type { SourceOfText } from '../requirement-sources.ts'
import { restrictedAmong } from '../restricted/files.ts'
import type { SpecsContext } from '../store.ts'
import { firstDocumentKind, pageOfProposal, sourcesOfProposals, type DocumentProposal, type ProposalSource } from './proposals.ts'
import { sourceInUse, type AgentChatEnv } from './service.ts'
import { ownChat } from './store.ts'
import { isWrittenPage } from './with-text.ts'

export interface PagesEnv {
  flagEnabled: AgentChatEnv['flagEnabled']
  specs: SpecsContext
}

/** A page where it was proposed. */
interface Proposed {
  chatId: string | null
  messageId: string
  isWriting: boolean
  /** The chat's person. */
  userId: string | null
  proposal: DocumentProposal
}

interface AnswerRow {
  messageId: string
  chatId: string
  userId: string
  isDeleted: boolean
  status: string
  proposals: AgentChatProposal[]
}

const ANSWERS = (tx: OrgTx) => tx.fragment`
  m.id as "messageId", m.chat_id as "chatId", c.user_id as "userId", c.deleted_at is not null as "isDeleted", m.status, m.proposals
  from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id`

/** The kind of the document that a page becomes. */
const kindOf = (p: Pick<DocumentProposal, 'documentType' | 'specType' | 'flow'>): SpecDocumentKind => (p.documentType === 'spec' ? firstDocumentKind(p) : (p.documentType as Exclude<AgentChatDocumentType, 'spec' | 'note'>))

/** What Create makes a page of, whether it was made already or not. */
function pagesIn(env: PagesEnv, tx: OrgTx, userId: string, row: AnswerRow): Proposed[] {
  const pages = (row.proposals ?? []).filter((p): p is DocumentProposal & AgentChatProposal => isWrittenPage(env, { orgId: tx.orgId, userId }, p))
  return pages.map((proposal) => ({ chatId: row.isDeleted ? null : row.chatId, messageId: row.messageId, isWriting: row.status === 'streaming', userId: row.userId, proposal }))
}

// ── the flags ───────────────────────────────────────────────────────────────

const cut = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return Array.from(one).length <= L.flagChars ? one : `${fitText(one, L.flagChars - 1)}…`
}

interface Known {
  /** The open points that the pages rest on, by id. */
  points: ReadonlyMap<string, { title: string; kind: 'contradiction' | 'assumption' }>
  /** The names of files, as far as they are still there. */
  files: ReadonlyMap<string, string>
  /** What a run found out about the rules of a page, and the page it would keep in place of it; by {@link keyOf}. */
  runs: ReadonlyMap<string, { checking: number; rules: Array<{ anchor: string | null; text: string; isWrong: boolean }>; sameAs: string | null }>
  /** DPH-5: what the second agent left open; by {@link leftKey}. */
  checks: ReadonlyMap<string, LeftOfPage>
}

const keyOf = (messageId: string, proposalId: string) => `${messageId}:${proposalId}`

/** What a source that is not there any more was called, as far as somebody may still know it. */
const lostName = (s: ProposalSource, files: Known['files']): string =>
  'fileId' in s ? (files.get(s.fileId) ?? s.section ?? '') : 'ticket' in s ? s.ticket : 'point' in s ? s.point : 'code' in s ? s.code.path : 'cell' in s ? s.cell.table : ''

/** Why somebody should look at a page before it is taken over, the most important first. */
function flagsOf(page: Proposed, rests: { sources: readonly SourceOfText[]; lost: readonly ProposalSource[] }, known: Known): PageFlag[] {
  const of = known.runs.get(keyOf(page.messageId, page.proposal.id))
  const flags: PageFlag[] = [
    // SOU-2: its question alone, for the words of the other place are not everybody's to read
    ...flagsOfProposal(page.proposal as AgentChatProposal).map((f): PageFlag => ({ kind: f.kind, reason: 'said', anchor: f.anchor, text: cut(f.question) })),
    ...rests.sources.flatMap(({ anchor, checked }): PageFlag[] => {
      const point = checked.kind === 'open_point' && checked.refId ? known.points.get(checked.refId) : undefined
      return point ? [{ kind: point.kind === 'contradiction' ? 'contradicts' : 'unclear', reason: 'point', anchor: anchor.id, text: cut(point.title) }] : []
    }),
    ...(of?.rules ?? []).map((r): PageFlag => ({ kind: r.isWrong ? 'differs' : 'unclear', reason: 'rule', anchor: r.anchor, text: cut(r.text) })),
    ...(known.checks.get(leftKey(page.messageId, page.proposal.id))?.flags ?? []).map((f): PageFlag => ({ ...f, text: cut(f.text) })),
    ...unwrittenSections(page.proposal.markdown).map((heading): PageFlag => ({ kind: 'missing', reason: 'sections', anchor: null, text: cut(heading) })),
    ...rests.lost.map((s): PageFlag => ({ kind: 'missing', reason: 'sources', anchor: s.anchor, text: cut(lostName(s, known.files)) })),
    ...(of?.sameAs ? [{ kind: 'twice', reason: 'twice', anchor: null, text: cut(of.sameAs) } satisfies PageFlag] : []),
  ]
  const rank = (kind: FindingKind) => FINDING_KINDS.indexOf(kind)
  return flags.map((flag, i) => ({ flag, i })).sort((a, b) => rank(a.flag.kind) - rank(b.flag.kind) || a.i - b.i).map(({ flag }) => flag)
}

async function pointsOf(tx: OrgTx, ids: readonly string[]): Promise<Known['points']> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.pages_to_take.points')<{ id: string; title: string; kind: 'contradiction' | 'assumption' }>`
    select id, title, kind from open_points where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Names of files that the reader may open (the policies of the transaction decide). */
async function fileNames(tx: OrgTx, userId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.readFilesAs({ userId }, () => tx.named('specs.pages_to_take.files')<{ id: string; name: string }>`
    select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status <> 'deleted'`)
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** What long runs know about these pages: a rule that is still compared with its code, one that no agent could agree with, and a second page of one thing. */
async function runsOf(tx: OrgTx, messageIds: readonly string[]): Promise<Known['runs']> {
  const out = new Map<string, { checking: number; rules: Array<{ anchor: string | null; text: string; isWrong: boolean }>; sameAs: string | null }>()
  if (messageIds.length === 0) return out
  const documents = await tx.named('specs.pages_to_take.run_documents')<{ id: string; runId: string; kind: string; name: string; messageId: string; proposalId: string; isOver: boolean }>`
    select d.id, d.run_id as "runId", d.kind, d.name, d.message_id as "messageId", d.proposal_id as "proposalId", r.ended_at is not null as "isOver"
    from recovery_documents d join recovery_runs r on r.org_id = d.org_id and r.id = d.run_id
    where d.org_id = ${tx.orgId} and d.message_id = any(${uuidArray(messageIds)}::uuid[]) and d.document_id is null`
  if (documents.length === 0) return out
  const rules = Map.groupBy(
    await tx.named('specs.pages_to_take.run_rules')<{ documentId: string; anchor: string | null; text: string; isOpen: boolean; isWrong: boolean }>`
      select v.recovery_document_id as "documentId", v.anchor, v.rule_text as text, v.state <> 'person' as "isOpen", coalesce(v.verdict = 'wrong', false) as "isWrong"
      from rule_verdicts v
      where v.org_id = ${tx.orgId} and v.recovery_document_id = any(${uuidArray(documents.map((d) => d.id))}::uuid[]) and (v.state in ('check', 'rewrite', 'person') or v.to_place = 'suggestion')
      order by v.position, v.id`,
    (r) => r.documentId,
  )
  const keeps = new Map<string, Map<string, string>>()
  for (const runId of new Set(documents.map((d) => d.runId))) keeps.set(runId, new Map((await readMerges(tx, runId)).map((m) => [m.drop.name, m.keep.title])))
  for (const d of documents) {
    const own = rules.get(d.id) ?? []
    out.set(keyOf(d.messageId, d.proposalId), {
      // of a run that is over nobody waits
      checking: d.isOver ? 0 : own.filter((r) => r.isOpen).length,
      rules: own.filter((r) => !r.isOpen).map(({ anchor, text, isWrong }) => ({ anchor, text, isWrong })),
      sameAs: d.kind === 'feature' ? (keeps.get(d.runId)?.get(d.name) ?? null) : null,
    })
  }
  return out
}

// ── how a page stands ───────────────────────────────────────────────────────

interface Made {
  /** The document's title now; absent: it was deleted. */
  titles: ReadonlyMap<string, string>
  /** Suggestions that nobody decided yet. */
  waiting: ReadonlySet<string>
}

async function madeOf(tx: OrgTx, pages: readonly Proposed[]): Promise<Made> {
  const documents = pages.flatMap((p) => p.proposal.applied?.created?.id ?? [])
  const suggestions = pages.flatMap((p) => p.proposal.applied?.suggestionIds ?? [])
  const there = documents.length === 0 ? [] : await tx.named('specs.pages_to_take.documents')<{ id: string; title: string }>`
    select d.id, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documents)}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  const waiting = suggestions.length === 0 ? [] : await tx.named('specs.pages_to_take.suggestions')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(suggestions)}::uuid[]) and status = 'pending'`
  return { titles: new Map(there.map((d) => [d.id, d.title])), waiting: new Set(waiting.map((s) => s.id)) }
}

function stateOf(page: Proposed, reader: string, made: Made): PageToTakeState {
  const { applied } = page.proposal
  if (applied?.created) {
    if (!made.titles.has(applied.created.id)) return 'gone'
    // the suggestions on it are the project's: whoever may decide them takes them over
    return applied.suggestionIds?.some((id) => made.waiting.has(id)) ? 'text_waits' : 'taken'
  }
  if (page.userId !== reader || page.chatId === null) return 'not_yours'
  return page.isWriting ? 'writing' : 'waits'
}

/** The order of the list: what a person has to look at, what waits, what they can do nothing about, what is there. */
const PLACE: Readonly<Record<PageToTakeState, number>> = { waits: 1, text_waits: 1, writing: 2, not_yours: 3, taken: 4, gone: 5 }
const placeOf = (p: PageToTake): number => (p.flag && PLACE[p.state] === 1 ? 0 : PLACE[p.state])

async function peopleNamed(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.pages_to_take.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name ?? '']))
}

const underOf = (p: DocumentProposal, titles: ReadonlyMap<string, string>): string | null => {
  if (p.documentType === 'feature') return p.parent ? (titles.get(p.parent) ?? p.parent) : null
  return p.folder && p.folder.length > 0 ? p.folder.join(' / ') : null
}

/** The features that pages go under, by name: those of the list, and those that the project has. */
async function featureTitles(tx: OrgTx, projectId: string, pages: readonly Proposed[]): Promise<Map<string, string>> {
  const titles = new Map(pages.flatMap((p) => (p.proposal.documentType === 'feature' && p.proposal.name ? [[p.proposal.name, p.proposal.title] as const] : [])))
  const wanted = [...new Set(pages.flatMap((p) => p.proposal.parent ?? []))]
  if (wanted.length === 0) return titles
  const rows = await tx.named('specs.pages_to_take.parents')<{ name: string; title: string }>`
    select name, title from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null and name in (select jsonb_array_elements_text((${{ v: wanted }}::jsonb) -> 'v'))`
  for (const r of rows) titles.set(r.name, r.title)
  return titles
}

interface Looked {
  page: PageToTake
  flags: PageFlag[]
  sources: readonly SourceOfText[]
  known: Known
}

/** How each of these pages stands, what is in it, and why it has a flag. */
async function look(env: PagesEnv, tx: OrgTx, userId: string, projectId: string, pages: readonly Proposed[], open: ReadonlySet<string> = NOBODY_ELSES): Promise<Looked[]> {
  const made = await madeOf(tx, pages)
  const states = pages.map((p) => stateOf(p, userId, made))
  const mayRead = (i: number) => states[i] === 'not_yours' && open.has(pages[i]!.messageId)
  /** What it says is for the person of the chat, until it is a page of the project; that of a run with a tree is for everybody who reads the run. */
  const isShown = (i: number) => states[i] === 'waits' || states[i] === 'writing' || states[i] === 'text_waits' || states[i] === 'taken' || mayRead(i)
  const waits = (i: number) => states[i] === 'waits' || states[i] === 'writing' || mayRead(i)
  const looked = pages.filter((_, i) => waits(i))
  const rests = await sourcesOfProposals(tx, userId, projectId, looked.map((p) => p.proposal), sourceInUse(env, { orgId: tx.orgId, userId }))
  const restsOf = new Map(looked.map((p, i) => [p, rests[i]!]))
  const found = rests.flatMap((r) => r.sources.map((s) => s.checked))
  const known: Known = {
    points: await pointsOf(tx, found.flatMap((s) => (s.kind === 'open_point' && s.refId ? [s.refId] : []))),
    files: await fileNames(tx, userId, [...found.flatMap((s) => s.fileId ?? []), ...rests.flatMap((r) => r.lost.flatMap((s) => ('fileId' in s ? [s.fileId] : [])))]),
    runs: await runsOf(tx, [...new Set(looked.map((p) => p.messageId))]),
    checks: await leftByChecks(tx, projectId, [...new Set(looked.map((p) => p.messageId))]),
  }
  const people = await peopleNamed(tx, pages.flatMap((p) => (p.userId === userId ? [] : [p.userId])))
  const titles = await featureTitles(tx, projectId, pages)
  return pages.map((p, i) => {
    const { proposal } = p
    const { sources, lost } = restsOf.get(p) ?? { sources: [], lost: [] }
    const flags = waits(i) ? flagsOf(p, { sources, lost }, known) : []
    const requirements = isShown(i) ? casedRequirementsOf(proposal.markdown, kindOf(proposal)) : []
    const created = proposal.applied?.created ?? null
    return {
      flags,
      sources,
      known,
      page: {
        chatId: p.chatId,
        messageId: p.messageId,
        proposalId: proposal.id,
        documentType: proposal.documentType,
        title: (created && made.titles.get(created.id)) ?? proposal.title,
        summary: isShown(i) ? proposal.summary : '',
        under: underOf(proposal, titles),
        state: states[i]!,
        ...(mayRead(i) ? { mayRead: true } : {}),
        of: p.userId !== null && p.userId !== userId ? { id: p.userId, name: people.get(p.userId) ?? '' } : null,
        created: states[i] === 'gone' ? null : created,
        suggestionIds: states[i] === 'text_waits' ? (proposal.applied?.suggestionIds ?? []).filter((id) => made.waiting.has(id)) : [],
        requirements: requirements.length,
        criteria: requirements.reduce((n, r) => n + r.criteria.length, 0),
        sources: isShown(i) ? (proposal.sourceCount ?? 0) : 0,
        code: isShown(i) ? (proposal.evidenceCount ?? 0) : 0,
        checking: known.runs.get(keyOf(p.messageId, proposal.id))?.checking ?? 0,
        isLookedAt: known.checks.get(leftKey(p.messageId, proposal.id))?.isLookedAt ?? false,
        flag: flags[0] ?? null,
        flags: flags.length,
      },
    }
  })
}

/** Whether somebody may take a page of the project over, and, when not, who may. */
async function takers(tx: OrgTx, userId: string, projectId: string): Promise<Pick<PagesToTake, 'mayTake' | 'whoMay'>> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
  if (allowed.includes('spec.create')) return { mayTake: true, whoMay: [] }
  // who has a part of the project, or is a guest, is not told who else works on it
  if (areas || guest) return { mayTake: false, whoMay: [] }
  const people = [...(await projectPeople(tx, project)).values()].filter((p) => p.name && p.actions.has('spec.create'))
  const rank = { editor: 0, admin: 1, owner: 2, commenter: 3, viewer: 4 } as const
  return { mayTake: false, whoMay: people.sort((a, b) => rank[a.role] - rank[b.role] || a.name!.localeCompare(b.name!)).slice(0, L.names).map((p) => p.name!) }
}

async function listed(env: PagesEnv, tx: OrgTx, userId: string, projectId: string, title: string | null, all: readonly Proposed[], open?: ReadonlySet<string>): Promise<PagesToTake> {
  const inOrder = parentsFirst(all.map((page) => ({ page, kind: page.proposal.documentType === 'feature' ? ('feature' as const) : ('system_design' as const), name: page.proposal.name ?? '', parent: page.proposal.parent ?? null }))).map((p) => p.page)
  const shown = inOrder.slice(0, L.pages)
  const items = (await look(env, tx, userId, projectId, shown, open)).map((l) => l.page)
  const kind = (p: PageToTake) => (p.flag ? FINDING_KINDS.indexOf(p.flag.kind) : FINDING_KINDS.length)
  const sorted = items.map((page, i) => ({ page, i })).sort((a, b) => placeOf(a.page) - placeOf(b.page) || (placeOf(a.page) === 0 ? kind(a.page) - kind(b.page) || b.page.flags - a.page.flags : 0) || a.i - b.i)
  return { projectId, title, items: sorted.map((s) => s.page), more: inOrder.length - shown.length, ...(await takers(tx, userId, projectId)) }
}

/** The pages that the agent wrote in a chat, or in one answer of it. */
export async function pagesOfChat(env: PagesEnv, tx: OrgTx, userId: string, chatId: string, messageId?: string): Promise<PagesToTake> {
  const chat = await ownChat(tx, chatId, userId)
  const rows = await tx.named('specs.pages_to_take.of_chat')<AnswerRow>`
    select ${ANSWERS(tx)}
    where m.org_id = ${tx.orgId} and m.chat_id = ${chat.id} and m.role = 'agent' and jsonb_array_length(m.proposals) > 0 and (${messageId ?? null}::uuid is null or m.id = ${messageId ?? null}::uuid)
    order by m.created_at, m.id`
  return listed(env, tx, userId, chat.projectId, chat.title, rows.flatMap((row) => pagesIn(env, tx, userId, row)))
}

/** Of every answer that is somebody else's nothing is read. */
const NOBODY_ELSES: ReadonlySet<string> = new Set()

type RunRef = Pick<RunRow, 'id' | 'projectId' | 'treeVersion'>

/**
 * WHL-3: the answers of a run whose pages this person reads although the run works for somebody else. Its pages belong to the run once it
 * made a tree. But an agent reads what the person it works for may read: a branch that got words of a file which the reader may not open
 * keeps its pages for that person, all of them, for what it read is in its conversation from then on (TRC-9).
 */
export async function openAnswers(tx: OrgTx, userId: string, run: RunRef, rows: ReadonlyArray<{ messageId: string; chatId: string; userId: string | null }>): Promise<ReadonlySet<string>> {
  if (run.treeVersion === 0) return NOBODY_ELSES
  const others = rows.filter((r) => r.userId !== userId)
  const given = await tx.named('specs.pages_to_take.given')<{ chatId: string; fileId: string }>`
    select distinct m.chat_id as "chatId", g.id as "fileId" from spec_agent_chat_messages m cross join lateral unnest(m.given_files) g(id)
    where m.org_id = ${tx.orgId} and m.chat_id = any(${uuidArray([...new Set(others.map((r) => r.chatId))])}::uuid[])`
  const closed = new Set((await restrictedAmong(tx, run.projectId, [userId], given.map((g) => g.fileId))).filter((f) => f.readers !== null && !f.readers.includes(userId)).map((f) => f.id))
  const kept = new Set(given.filter((g) => closed.has(g.fileId)).map((g) => g.chatId))
  return new Set(rows.filter((r) => r.userId === userId || !kept.has(r.chatId)).map((r) => r.messageId))
}

/** The pages that the areas of a long run wrote. */
export async function pagesOfRun(env: PagesEnv, tx: OrgTx, userId: string, run: RunRef): Promise<PagesToTake> {
  const rows = await tx.named('specs.pages_to_take.of_run')<AnswerRow & { proposalId: string }>`
    select d.proposal_id as "proposalId", a.* from recovery_documents d
      join lateral (select ${ANSWERS(tx)} where m.org_id = d.org_id and m.id = d.message_id) a on true
    where d.org_id = ${tx.orgId} and d.run_id = ${run.id} order by d.created_at, d.id`
  return listed(env, tx, userId, run.projectId, null, rows.flatMap(({ proposalId, ...row }) => pagesIn(env, tx, userId, row).filter((p) => p.proposal.id === proposalId)), await openAnswers(tx, userId, run, rows))
}

/** One of them as it will be when it is taken over now, with what it rests on. */
export async function pageToRead(env: PagesEnv, tx: OrgTx, userId: string, at: { chatId: string; messageId: string; proposalId: string }): Promise<PageToTakeText> {
  const chat = await ownChat(tx, at.chatId, userId)
  const [row] = await tx.named('specs.pages_to_take.answer')<AnswerRow>`select ${ANSWERS(tx)} where m.org_id = ${tx.orgId} and m.chat_id = ${chat.id} and m.id = ${at.messageId} and m.role = 'agent'`
  const proposed = row && pagesIn(env, tx, userId, row).find((p) => p.proposal.id === at.proposalId)
  if (!proposed) throw new ApiError('not_found')
  return textOf(env, tx, userId, chat.projectId, proposed)
}

/** WHL-3: the same of a page of a run, for everybody who may read the run. */
export async function pageOfRunToRead(env: PagesEnv, tx: OrgTx, userId: string, run: RunRef, at: { messageId: string; proposalId: string }): Promise<PageToTakeText> {
  const [row] = await tx.named('specs.pages_to_take.run_answer')<AnswerRow>`
    select ${ANSWERS(tx)} where m.org_id = ${tx.orgId} and m.id = ${at.messageId} and m.role = 'agent'
      and exists (select 1 from recovery_documents d where d.org_id = m.org_id and d.run_id = ${run.id} and d.message_id = m.id and d.proposal_id = ${at.proposalId})`
  const proposed = row && pagesIn(env, tx, userId, row).find((p) => p.proposal.id === at.proposalId)
  if (!proposed) throw new ApiError('not_found')
  return textOf(env, tx, userId, run.projectId, proposed, await openAnswers(tx, userId, run, [row]))
}

async function textOf(env: PagesEnv, tx: OrgTx, userId: string, projectId: string, proposed: Proposed, open?: ReadonlySet<string>): Promise<PageToTakeText> {
  const [{ page, flags, sources, known }] = (await look(env, tx, userId, projectId, [proposed], open)) as [Looked]
  const isRead = page.state === 'waits' || page.state === 'writing' || page.state === 'text_waits' || page.mayRead === true
  const text = isRead ? await pageOfProposal(tx, env.specs, projectId, proposed.proposal) : { kind: kindOf(proposed.proposal), markdown: '', leftOut: [] }
  return { page, kind: text.kind, markdown: text.markdown, leftOut: text.leftOut, flags: flags.slice(0, L.flags), sources: sources.map((s) => sourceJson(s, known)) }
}

function sourceJson({ anchor, checked: s }: SourceOfText, known: Known): PageToTakeSource {
  const point = s.kind === 'open_point' && s.refId ? known.points.get(s.refId) : undefined
  return {
    anchor: anchor.id,
    kind: s.kind,
    name: s.fileId ? (known.files.get(s.fileId) ?? null) : s.label,
    section: s.headingPath.length > 0 ? s.headingPath.join(' › ') : null,
    quote: point ? point.title : s.code ? s.code.text : s.quote,
  }
}
