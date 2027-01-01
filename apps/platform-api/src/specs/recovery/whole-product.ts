/**
 * WHL-6: what is there already for a run over the whole product, for the page that starts it (docs/specs/recovery-runs.md, "The start"), and WHL-7:
 * where its newest run stands, for Get started.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_TREE_LIMITS, trackerName, type FlagKey, type RecoveryRunState, type RecoverySourceTickets, type RecoveryStart, type RecoveryTreeRead } from '@nexgile/platform-client'
import type { HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { trackersOf } from '../../trackers/store.ts'
import { agentReadiness } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { databaseCopySql } from '../code-imports/kinds.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { fullDepthOn } from '../full-depth.ts'
import { systemsByRepository } from '../old-system/store.ts'
import { documentsOf, writtenForProduct, writtenRead, type Written } from './new-product.ts'
import { documentParts, type DocumentPiece, type DocumentToRead } from './read-parts.ts'
import { hasOwnDocuments, knowledgeRead, knowledgeRows, knowledgeToRead, type KnowledgeToRead } from './reading-documents.ts'
import { ticketsRead } from './source-view.ts'
import { readRuns } from './store.ts'
import { otherLanguage } from '../sources-language.ts'
import { projectWritingStandard } from '../templates.ts'

type On = (key: FlagKey, who: { orgId: string; userId: string }) => boolean

/** The parts to read of everything, and what the tree says of what people wrote and of Knowledge. What they wrote for the product comes first: a run reads only so many characters. */
export function documentsToRead(written: readonly Written[], knowledge: KnowledgeToRead, guides: readonly DocumentToRead[] = []): { parts: DocumentPiece[][]; read: RecoveryTreeRead[]; isRead: (d: DocumentToRead) => boolean } {
  const { parts } = documentParts([...documentsOf(written), ...knowledge.documents, ...guides])
  const keyOf = (d: Pick<DocumentToRead, 'kind' | 'id' | 'title'>): string => `${d.kind}:${d.id}:${d.title}`
  const pieces = new Set(parts.flat().map(keyOf))
  return {
    parts,
    read: [...writtenRead(written), ...knowledgeRead(knowledge, new Set(parts.flat().flatMap((p) => (p.kind === 'knowledge' ? [p.id] : []))))],
    isRead: (d) => pieces.has(keyOf(d)),
  }
}

/** The tickets that are copied beside the project. Nobody reads them for the tree: they are looked up for each page, and the rest of them at the end. */
export const copiedTickets = async (tx: OrgTx, projectId: string): Promise<RecoverySourceTickets[]> => (await ticketsRead(tx, await trackersOf(tx, projectId), [])).filter((t) => t.tickets > 0)

/** What the tree says of them. Two projects of the same tracker are told apart by their keys. */
export const ticketRows = (copied: readonly RecoverySourceTickets[]): RecoveryTreeRead[] => copied.map((t) => ({
  kind: 'tickets',
  id: null,
  name: (copied.filter((x) => x.kind === t.kind).length > 1 ? `${trackerName(t.kind)} ${t.key}` : trackerName(t.kind)).slice(0, 300),
  files: t.tickets,
  read: 0,
  why: 'later',
}))

/** Whether an agent may look up the copied tickets: a run says of them only then. */
export const ticketsOn = (on: On, who: { orgId: string; userId: string }): boolean => on('specs.agent_tracker_items', who) && on('specs.tracker_comments', who)

/** Files that the page of the start names one by one. */
const NAMED_AT_START = 400

/** WHL-6: what is there for a run that the person starts, so that its page asks only what nobody knows; null: the switch is off for them. Whether they may start one is asked before. */
export async function startOf(on: On, tx: OrgTx, who: { userId: string; projectId: string }, installed: { hosted: HostedModelGate | null; hasMachines: boolean }): Promise<RecoveryStart | null> {
  if (!fullDepthOn({ isEnabled: on }, tx.orgId, who.userId)) return null
  const repositories = await projectRepositories(tx, who.projectId)
  // of a product that has code its own pages are what a run writes, and no source of it
  const written = repositories.length > 0 ? [] : await writtenForProduct(tx, who)
  const knowledge = on('specs.knowledge', { orgId: tx.orgId, userId: who.userId }) ? await knowledgeToRead(tx, who.userId, who.projectId) : { documents: [], files: [], closed: 0 }
  const { parts } = documentParts([...documentsOf(written), ...knowledge.documents])
  const read = new Set(parts.flat().flatMap((p) => (p.kind === 'knowledge' ? [p.id] : [])))
  const systems = repositories.length > 0 ? await systemsByRepository(tx, who.projectId) : new Map<string, { id: string; name: string }>()
  const agent = await agentReadiness(tx, who.projectId, { flagOn: true, canFix: false, hosted: installed.hosted })
  const other = await otherLanguage(tx, who.projectId, written.map((w) => w.text))
  const last = (await readRuns(tx, who.projectId, 20)).find((r) => r.kind === 'write' && r.endedAt !== null && r.startedAt !== null)
  return {
    // what is made from another one is described by the documents of that one (RPO-15)
    repositories: repositories.filter((r) => !r.forkOf).map((r) => ({ id: r.id, fullName: r.fullName, oldSystem: systems.get(r.id) ?? null, ...(r.removed ? { isGone: true as const } : {}) })),
    read: [...writtenRead(written).map((r) => ({ ...r, leave: null })), ...knowledgeRows(knowledge, read, NAMED_AT_START)].slice(0, RECOVERY_TREE_LIMITS.read),
    tickets: ticketsOn(on, { orgId: tx.orgId, userId: who.userId }) ? (await copiedTickets(tx, who.projectId)).map((t) => ({ id: t.id, kind: t.kind, key: t.key, count: t.tickets })) : [],
    hasSource: repositories.length > 0 || parts.length > 0,
    hasPages: await hasFeaturePages(tx, who.projectId),
    language: other?.documents ?? (await projectWritingStandard(tx, who.projectId)).language,
    ...(other ? { sourcesLanguage: other.sources } : {}),
    agent: agent.reason,
    hasMachines: installed.hasMachines,
    last: last ? { runId: last.id, state: last.state, endedAt: last.endedAt!.toISOString() } : null,
    waiting: await pagesThatWait(tx, who.projectId),
  }
}

async function hasFeaturePages(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.recovery.has_pages')<{ one: number }>`select 1 as one from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null limit 1`
  return rows.length > 0
}

/**
 * The newest run that ended with pages that nobody took over, and how many. An agent of the next run is told of the pages of the project only, so it
 * writes these once more. A page that somebody made of the same name meanwhile is none of them; the pages of an old system are written by runs of their own.
 */
async function pagesThatWait(tx: OrgTx, projectId: string): Promise<RecoveryStart['waiting']> {
  const [row] = await tx.named('specs.recovery.pages_waiting')<{ runId: string; pages: number }>`
    select r.id as "runId", w.pages
    from recovery_runs r cross join lateral (
      select count(*)::int as pages from recovery_documents d
      where d.org_id = r.org_id and d.run_id = r.id and d.document_id is null
        and exists (select 1 from spec_agent_chat_messages m where m.org_id = d.org_id and m.id = d.message_id)
        and not exists (select 1 from spec_documents s where s.org_id = d.org_id and s.project_id = r.project_id and s.spec_id is null and s.kind = d.kind and s.name = d.name and s.deleted_at is null)) w
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.kind = 'write' and r.ended_at is not null and w.pages > 0
      and not exists (select 1 from old_system_repositories o where o.org_id = r.org_id and o.project_id = r.project_id and o.repository_id = any(r.repository_ids))
    order by r.ended_at desc, r.id desc limit 1`
  return row ?? null
}

/** For Get started: where the newest run that makes one tree of the product stands; `state` null: there was none. Null: the person may start none. */
export async function wholeProductOf(on: On, tx: OrgTx, who: { userId: string; projectId: string }): Promise<{ state: RecoveryRunState | null; runId: string | null } | null> {
  if (!on('specs.recovery_runs', { orgId: tx.orgId, userId: who.userId }) || !fullDepthOn({ isEnabled: on }, tx.orgId, who.userId)) return null
  const project = await findLiveProject(tx, who.projectId)
  if (!project || !(await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.edit')) return null
  const run = (await readRuns(tx, who.projectId, 20)).find((r) => r.way === 'tree')
  return { state: run?.state ?? null, runId: run?.id ?? null }
}

/**
 * For the home: the project has code, documents or pages about the product itself, nothing says what the product does, and no run writes it or wrote it to its end. Whether the
 * person may start one is asked before. A project with neither is asked what it is about first (Get started).
 */
export async function lacksWholeProduct(tx: OrgTx, who: { userId: string; projectId: string }, knowledgeOn: boolean): Promise<boolean> {
  const { userId, projectId } = who
  const [row] = await tx.named('specs.recovery.lacks_whole_product')<{ hasCode: boolean; lacks: boolean }>`
    select exists (select 1 from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and not ${databaseCopySql(tx)}) as "hasCode",
      not exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.deleted_at is null)
        and not exists (select 1 from recovery_runs x where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.kind = 'write' and (x.ended_at is null or x.state = 'done')) as lacks`
  if (!row?.lacks) return false
  // WLK-1: what Get started wrote of the product is a source as well
  return row.hasCode || (knowledgeOn && (await hasOwnDocuments(tx, userId, projectId))) || (await writtenForProduct(tx, who, [{ kind: 'page' }])).length > 0
}

/** Whether a run over the whole product writes its pages now, or wrote them to its end: they may all still wait for somebody to take them over. */
export async function isWholeProductWritten(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.recovery.whole_product_written')<{ one: number }>`
    select 1 as one from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'write' and tree_version > 0 and (ended_at is null or state = 'done') limit 1`
  return rows.length > 0
}
