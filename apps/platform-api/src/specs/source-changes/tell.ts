/**
 * TRC-2: who is told that a knowledge file (or, DSI-5, frames of a file in Figma, or, DBR-2, a configuration table, or,
 * IMP-8, what was measured, or, SGN-6, a requirement of another project) changed under requirements, in the transaction that stored what became of them:
 *
 * - `specs.source.changed`, one entry of the project's activity for each document, so that open pages read it again;
 * - the notification of that name to who looks after each spec and the people who may approve the document, one for a file
 *   and day, with a count. Never the passage or the file's name: an email has no rights check.
 *
 * Each change is told once (`told_at` of `requirement_source_files`, `requirement_source_frames`,
 * `requirement_source_config_rows` and `requirement_source_measurements`; `told_of` of `requirement_source_shared`). A text that was only read better is told to nobody. What withdrawn.ts tells of (TRC-3) and ending.ts (TRC-4) goes the same way.
 */
import type { OrgTx } from '@nexgile/db'
import { SPEC_PHASES, type SourceValidityStep } from '@nexgile/platform-client'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { policyOf } from '../approval-policy.ts'
import { phaseApprovers, projectPeople } from '../approvals.ts'
import { readOnlyRow } from '../authz.ts'
import { asksOfShared } from '../shared-requirements/open.ts'
import { ownerOf } from './rows.ts'

export interface TellEnv {
  events?: SpecsEventContext
  notifier?: SpecsNotifier
  now?: () => number
}

/** What is told of one document. */
export interface Told {
  documentId: string
  projectId: string
  projectKey: string
  specId: string | null
  kind: string
  /** Who looks after it (`ownerOf`). */
  author: string | null
  policy: unknown
  steps: unknown
  sourceId: string
  count: number
  /** Those that are more than a better reading. */
  news: number
}

/** What changed: a knowledge file, a file in Figma, by its row here, a configuration table, what was measured in a project, or a shared requirement. */
export type ChangedFile = { fileId: string } | { figmaFileId: string } | { configTableId: string } | { measuredIn: string } | { sharedId: string }

/** Its id, for one notification a day. */
const idOf = (of: ChangedFile) => ('fileId' in of ? of.fileId : 'figmaFileId' in of ? of.figmaFileId : 'configTableId' in of ? of.configTableId : 'sharedId' in of ? of.sharedId : `measured:${of.measuredIn}`)
/** The system part that the activity names for it (`recordTold`; undefined: the check of knowledge files). */
const partOf = (of: ChangedFile) => ('fileId' in of ? undefined : 'figmaFileId' in of ? 'specs.figma.read' : 'configTableId' in of ? 'specs.config_tables' : 'sharedId' in of ? 'specs.shared_requirements' : 'specs.measurements')

const toldOf = (tx: OrgTx, of: ChangedFile) =>
  'fileId' in of
    ? tx.fragment`
      update requirement_source_files s set told_at = now() from requirement_sources r
      where s.org_id = ${tx.orgId} and s.file_id = ${of.fileId} and s.state <> 'same' and s.told_at is null
        and r.id = s.source_id and r.org_id = s.org_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      returning r.id, r.document_id, s.read_better`
    : 'configTableId' in of
      ? tx.fragment`
      update requirement_source_config_rows s set told_at = now() from requirement_sources r
      where s.org_id = ${tx.orgId} and s.table_id = ${of.configTableId} and s.state <> 'same' and s.told_at is null
        and r.id = s.source_id and r.org_id = s.org_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      returning r.id, r.document_id, false as read_better`
      : 'measuredIn' in of
        ? tx.fragment`
      update requirement_source_measurements s set told_at = now() from requirement_sources r
      where s.org_id = ${tx.orgId} and s.project_id = ${of.measuredIn} and s.state <> 'same' and s.told_at is null
        and r.id = s.source_id and r.org_id = s.org_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      returning r.id, r.document_id, false as read_better`
        : 'sharedId' in of
          ? tx.fragment`
      update requirement_source_shared w set told_of = q.changed_at from requirement_sources r, shared_requirements q
      where w.org_id = ${tx.orgId} and w.shared_id = ${of.sharedId} and q.id = w.shared_id and q.org_id = w.org_id and ${asksOfShared(tx)} and w.told_of is distinct from q.changed_at
        and r.id = w.source_id and r.org_id = w.org_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      returning r.id, r.document_id, false as read_better`
          : tx.fragment`
      update requirement_source_frames s set told_at = now() from requirement_sources r, figma_frames f
      where s.org_id = ${tx.orgId} and f.id = s.frame_id and f.org_id = s.org_id and f.file_id = ${of.figmaFileId} and s.state <> 'same' and s.told_at is null
        and r.id = s.source_id and r.org_id = s.org_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      returning r.id, r.document_id, false as read_better`

/** Tells of the changes of a file that nobody was told of yet; answers of how many. */
export async function tellOfChanges(tx: OrgTx, env: TellEnv, of: ChangedFile): Promise<number> {
  const documents = await tx.named('specs.source_changes.tell')<Told>`
    with sources as (${toldOf(tx, of)}
    )
    ${toldDocuments(tx)}`
  await recordTold(tx, env, 'specs.source.changed', documents, partOf(of))
  await notifyPeople(tx, env, documents.filter((d) => d.news > 0), { key: `source-changed:${idOf(of)}` })
  return documents.reduce((n, d) => n + d.count, 0)
}

/** The live documents of `sources (id, document_id, read_better)`, a `with` query before it: `Told`. */
export const toldDocuments = (tx: OrgTx) => tx.fragment`
  select d.id as "documentId", d.project_id as "projectId", p.key as "projectKey", d.spec_id as "specId", d.kind, ${ownerOf(tx)} as author,
    s.approval_policy as policy, s.approval_steps as steps, (array_agg(t.id order by t.id))[1] as "sourceId", count(*)::int as count, (count(*) filter (where not t.read_better))::int as news
  from sources t join spec_documents d on d.id = t.document_id and d.org_id = ${tx.orgId} join spec_projects p on p.id = d.project_id and p.org_id = d.org_id
    left join specs s on s.id = d.spec_id and s.org_id = d.org_id
  where d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null) and p.archived_at is null and not ${readOnlyRow(tx)}
  group by d.id, p.key, s.id order by d.id`

/** One entry of the activity for each document, by the system part `by`. */
export async function recordTold(tx: OrgTx, env: TellEnv, verb: 'specs.source.changed' | 'specs.source.withdrawn' | 'specs.source.returned' | 'specs.source.ending' | 'specs.source.ended', documents: readonly Told[], by = 'knowledge.source_changed'): Promise<void> {
  if (!env.events) return
  for (const d of documents) {
    await recordSpecsEvent(tx, env.events, {
      projectId: d.projectId, verb, objectType: 'requirement_source', objectId: d.sourceId, documentId: d.documentId, ...(d.specId ? { specId: d.specId } : {}),
      source: 'system', auditActor: { type: 'system', id: by }, data: { project_id: d.projectId, document_id: d.documentId, count: d.count },
    })
  }
}

/** One notification a person: `key` and the day say which one is another. */
export async function notifyPeople(tx: OrgTx, env: TellEnv, documents: readonly Told[], about: { key: string; withdrawn?: true; period?: SourceValidityStep }): Promise<void> {
  const { notifier } = env
  if (!notifier || documents.length === 0) return
  const day = new Date((env.now ?? Date.now)()).toISOString().slice(0, 10)
  const projects = new Map(documents.map((d) => [d.projectId, d.projectKey]))
  // of each person, how many in each project
  const people = new Map<string, Map<string, number>>()
  const members = new Map<string, Set<string>>()
  for (const id of projects.keys()) members.set(id, new Set((await projectPeople(tx, id)).map((p) => p.userId)))
  for (const d of documents) {
    const phase = d.kind === 'contract' ? 'design' : SPEC_PHASES.find((p) => p === d.kind)
    const approvers = d.specId && phase ? await phaseApprovers(tx, { projectId: d.projectId, approvalPolicy: policyOf(d.policy, d.steps) }, phase) : []
    for (const id of new Set([...(d.author && members.get(d.projectId)!.has(d.author) ? [d.author] : []), ...approvers])) {
      const counts = people.get(id) ?? new Map<string, number>()
      people.set(id, counts.set(d.projectId, (counts.get(d.projectId) ?? 0) + d.news))
    }
  }
  // a file of the organisation may be quoted in several projects: each person is told once, of the one with the most
  const groups = Map.groupBy(people, ([, counts]) => {
    const [projectId, count] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!
    return `${projectId} ${count}`
  })
  for (const [key, group] of groups) {
    const [projectId, count] = key.split(' ') as [string, string]
    await notifier.notify(tx, {
      type: 'specs.source.changed',
      orgId: tx.orgId,
      recipients: group.map(([id]) => id),
      payload: { projectId, projectKey: projects.get(projectId)!, count: Number(count), ...(about.withdrawn ? { withdrawn: true as const } : {}), ...(about.period ? { period: about.period } : {}) },
      dedupeKey: `${about.key}:${day}`,
    })
  }
}
