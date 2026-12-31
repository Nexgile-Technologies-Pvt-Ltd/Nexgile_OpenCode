/**
 * WHL-6: what is there already for a run over the whole product, for the page that starts it (docs/specs/recovery-runs.md, "The start"), and WHL-7:
 * where its newest run stands, for Get started.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_TREE_LIMITS, type FlagKey, type RecoveryRunState, type RecoveryStart, type RecoveryTreeRead } from '@nexgile/platform-client'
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
import { knowledgeRead, knowledgeRows, knowledgeToRead, type KnowledgeToRead } from './reading-documents.ts'
import { ticketsRead } from './source-view.ts'
import { readRuns } from './store.ts'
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
  const last = (await readRuns(tx, who.projectId, 20)).find((r) => r.kind === 'write' && r.endedAt !== null && r.startedAt !== null)
  return {
    // what is made from another one is described by the documents of that one (RPO-15)
    repositories: repositories.filter((r) => !r.forkOf).map((r) => ({ id: r.id, fullName: r.fullName, oldSystem: systems.get(r.id) ?? null })),
    read: [...writtenRead(written).map((r) => ({ ...r, leave: null })), ...knowledgeRows(knowledge, read, NAMED_AT_START)].slice(0, RECOVERY_TREE_LIMITS.read),
    tickets: on('specs.agent_tracker_items', { orgId: tx.orgId, userId: who.userId }) && on('specs.tracker_comments', { orgId: tx.orgId, userId: who.userId })
      ? (await ticketsRead(tx, await trackersOf(tx, who.projectId), [])).filter((t) => t.tickets > 0).map((t) => ({ id: t.id, kind: t.kind, key: t.key, count: t.tickets }))
      : [],
    hasSource: repositories.length > 0 || parts.length > 0,
    language: (await projectWritingStandard(tx, who.projectId)).language,
    agent: agent.reason,
    hasMachines: installed.hasMachines,
    last: last ? { runId: last.id, state: last.state, endedAt: last.endedAt!.toISOString() } : null,
  }
}

/** For Get started: where the newest run that makes one tree of the product stands; `state` null: there was none. Null: the person may start none. */
export async function wholeProductOf(on: On, tx: OrgTx, who: { userId: string; projectId: string }): Promise<{ state: RecoveryRunState | null; runId: string | null } | null> {
  if (!on('specs.recovery_runs', { orgId: tx.orgId, userId: who.userId }) || !fullDepthOn({ isEnabled: on }, tx.orgId, who.userId)) return null
  const project = await findLiveProject(tx, who.projectId)
  if (!project || !(await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.edit')) return null
  const run = (await readRuns(tx, who.projectId, 20)).find((r) => r.way === 'tree')
  return { state: run?.state ?? null, runId: run?.id ?? null }
}

/** For the home: the project has code, nothing says what it does, and no run writes it or wrote it to its end. Whether the person may start one is asked before. */
export async function lacksWholeProduct(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.recovery.lacks_whole_product')<{ lacks: boolean }>`
    select exists (select 1 from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and not ${databaseCopySql(tx)})
      and not exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.deleted_at is null)
      and not exists (select 1 from recovery_runs x where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.kind = 'write' and (x.ended_at is null or x.state = 'done')) as lacks`
  return row?.lacks ?? false
}
