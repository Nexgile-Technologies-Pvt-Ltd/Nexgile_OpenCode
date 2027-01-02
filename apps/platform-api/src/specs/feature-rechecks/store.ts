/**
 * RUL-7: the rows of `feature_rechecks` and `feature_recheck_items`. Whoever changes a look or one of its features holds
 * the look's row.
 */
import type { OrgTx } from '@nexgile/db'
import type { FeatureRecheckItem, RecheckFinding, RecheckReason, RecheckState, RecheckVerdict, RuleCheckState, SuggestionStatus } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'

export interface RecheckRow {
  id: string
  projectId: string
  state: RecheckState
  error: string | null
  /** The code files of all features, and the features that have any: what reading everything again would take. */
  files: number
  fullFeatures: number
  createdBy: string | null
  startedBy: string | null
  createdAt: Date
  lookedAt: Date | null
  startedAt: Date | null
  endedAt: Date | null
}

/** A repository's two commits, as they were compared. `from` null: nothing to compare with. */
export interface ComparedCommits {
  repositoryId: string
  repository: string
  from: string | null
  to: string
  /** The files were too many: nothing is known of what changed between the two. */
  skipped?: true
}

/** A file to read at both commits. `other`: not the feature's, only looked at for lines that went there. */
export interface StoredPair {
  repositoryId: string
  path: string | null
  previousPath: string | null
  other?: true
}

/** What the agent said of a rule, as it is kept: `asked` are the people who had confirmed it. */
export interface StoredFinding {
  verdict: 'changed' | 'gone' | 'new'
  ref: string | null
  before: string | null
  after: string | null
  why: string
  suggestionId: string | null
  /** Nothing was suggested: a person decided in this difference that the rule is right and the code is not. */
  decided?: number
  asked: string[]
  /** Evidence of a changed rule whose lines are others now: they are its evidence once the new words are the rule's. */
  sources: RightSource[]
}

/** Evidence of a rule that the agent found right: its source, and the change that was looked at. */
export interface RightSource {
  sourceId: string
  changedAt: string
}

export interface RecheckItemRow {
  id: string
  recheckId: string
  documentId: string
  position: number
  verdict: RecheckVerdict
  reason: RecheckReason | null
  commits: ComparedCommits[]
  filesMoved: number
  filesChanged: number
  filesGone: number
  evidenceFound: number
  evidenceLost: number
  pairs: StoredPair[]
  state: FeatureRecheckItem['state']
  agentJobId: string | null
  error: string | null
  findings: StoredFinding[]
  /** Rules the agent found right, and their evidence whose lines are others now. */
  rights: { rules: number; sources: RightSource[] }
  /** Rules it could not judge: how many, and the first of them. */
  unsaid: { rules: number; named: Array<{ ref: string | null; text: string }> }
  /** The next look compares from `commits`. */
  settled: boolean
  costUsd: number
}

const RECHECK = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", state, error, files, full_features as "fullFeatures", created_by as "createdBy", started_by as "startedBy", created_at as "createdAt",
  looked_at as "lookedAt", started_at as "startedAt", ended_at as "endedAt"`

export async function insertRecheck(tx: OrgTx, r: { id: string; projectId: string; createdBy: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('specs.feature_rechecks.insert')<{ id: string }>`
    insert into feature_rechecks (id, org_id, project_id, state, created_by, created_at, updated_at) values (${r.id}, ${tx.orgId}, ${r.projectId}, 'looking', ${r.createdBy}, ${r.at}, ${r.at})
    on conflict (org_id, project_id) where state in ('looking', 'reading') do nothing returning id`
  return rows.length > 0
}

export async function latestRecheck(tx: OrgTx, projectId: string): Promise<RecheckRow | null> {
  const [row] = await tx.named('specs.feature_rechecks.latest')<RecheckRow>`
    select ${RECHECK(tx)} from feature_rechecks where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc limit 1`
  return row ?? null
}

/** A look by its id; `projectId` absent: of any project (a job). */
export async function readRecheck(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<RecheckRow | null> {
  const [row] = await tx.named('specs.feature_rechecks.read')<RecheckRow>`
    select ${RECHECK(tx)} from feature_rechecks where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** Writes what of a look changes while it goes on. */
export async function writeRecheck(tx: OrgTx, r: RecheckRow, at: Date): Promise<void> {
  await tx.named('specs.feature_rechecks.update')`
    update feature_rechecks set state = ${r.state}, error = ${r.error}, files = ${r.files}, full_features = ${r.fullFeatures}, started_by = ${r.startedBy}, looked_at = ${r.lookedAt}, started_at = ${r.startedAt},
      ended_at = ${r.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

/** The looks before a project's newest, which takes their place; one that has a feature read still is kept, and one that suggested what nobody decided yet (earlier.ts). */
export async function deleteOlder(tx: OrgTx, recheck: Pick<RecheckRow, 'id' | 'projectId'>): Promise<void> {
  await tx.named('specs.feature_rechecks.delete_older')`
    delete from feature_rechecks r where r.org_id = ${tx.orgId} and r.project_id = ${recheck.projectId} and r.id < ${recheck.id}
      and not exists (select 1 from feature_recheck_items i where i.org_id = r.org_id and i.recheck_id = r.id and i.state = 'reading')
      and not exists (select 1 from feature_recheck_items i cross join lateral jsonb_to_recordset(i.findings) as f ("suggestionId" uuid) join spec_suggestions s on s.org_id = i.org_id and s.id = f."suggestionId" and s.status = 'pending'
        where i.org_id = r.org_id and i.recheck_id = r.id)`
}

const ITEM = (tx: OrgTx, pairs: boolean) => tx.fragment`
  id, recheck_id as "recheckId", document_id as "documentId", position, verdict, reason, commits, files_moved as "filesMoved", files_changed as "filesChanged", files_gone as "filesGone",
  evidence_found as "evidenceFound", evidence_lost as "evidenceLost", ${pairs ? tx.fragment`pairs` : tx.fragment`'[]'::jsonb as pairs`}, state, agent_job_id as "agentJobId", error, findings, rights, unsaid, settled, cost_usd::float8 as "costUsd"`

/** The features of a look in the order of the Features page, without the files that are read. */
export async function readItems(tx: OrgTx, recheckId: string): Promise<RecheckItemRow[]> {
  return tx.named('specs.feature_rechecks.items')<RecheckItemRow>`
    select ${ITEM(tx, false)} from feature_recheck_items where org_id = ${tx.orgId} and recheck_id = ${recheckId} order by position, id`
}

/** The feature of a look that an agent job reads, with its files. */
export async function itemOfJob(tx: OrgTx, jobId: string): Promise<RecheckItemRow | null> {
  const [row] = await tx.named('specs.feature_rechecks.item_of_job')<RecheckItemRow>`
    select ${ITEM(tx, true)} from feature_recheck_items where org_id = ${tx.orgId} and agent_job_id = ${jobId}`
  return row ?? null
}

/** The titles of the look's other features that have code in the files that changed for this one, in their order. */
export async function titlesOfSameFiles(tx: OrgTx, item: Pick<RecheckItemRow, 'id' | 'recheckId'>): Promise<string[]> {
  const rows = await tx.named('specs.feature_rechecks.same_files')<{ title: string }>`
    with files as (
      select i.document_id, i.position, i.id = ${item.id} as own, p ->> 'repositoryId' as repository, coalesce(p ->> 'path', p ->> 'previousPath') as path
      from feature_recheck_items i cross join jsonb_array_elements(i.pairs) p
      where i.org_id = ${tx.orgId} and i.recheck_id = ${item.recheckId} and not p ? 'other')
    select d.title from files f join spec_documents d on d.org_id = ${tx.orgId} and d.id = f.document_id and d.deleted_at is null
    where not f.own and exists (select 1 from files o where o.own and o.repository = f.repository and o.path = f.path)
    group by d.id, d.title, f.position order by f.position`
  return rows.map((r) => r.title)
}

export type NewItem = Pick<RecheckItemRow, 'documentId' | 'position' | 'verdict' | 'reason' | 'commits' | 'filesMoved' | 'filesChanged' | 'filesGone' | 'evidenceFound' | 'evidenceLost' | 'pairs' | 'settled'>

/** Items in one statement: one can name some hundred files. */
const ITEMS_AT_ONCE = 50

/** The features a look looked at; one whose document was deleted meanwhile is left out. */
export async function insertItems(tx: OrgTx, recheck: Pick<RecheckRow, 'id' | 'projectId'>, items: readonly NewItem[], at: Date): Promise<void> {
  for (let i = 0; i < items.length; i += ITEMS_AT_ONCE) {
    const rows = items.slice(i, i + ITEMS_AT_ONCE).map((item) => ({ ...item, id: Bun.randomUUIDv7() }))
    await tx.named('specs.feature_rechecks.items_insert')`
      insert into feature_recheck_items (id, org_id, project_id, recheck_id, document_id, position, verdict, reason, commits, files_moved, files_changed, files_gone, evidence_found, evidence_lost, pairs, settled, state, created_at, updated_at)
      select w.id, ${tx.orgId}, ${recheck.projectId}, ${recheck.id}, d.id, w.position, w.verdict, w.reason, w.commits, w."filesMoved", w."filesChanged", w."filesGone", w."evidenceFound", w."evidenceLost", w.pairs, w.settled,
        case when w.verdict = 'changed' then 'waiting' end, ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, "documentId" uuid, position int, verdict text, reason text, commits jsonb, "filesMoved" int, "filesChanged" int, "filesGone" int, "evidenceFound" int, "evidenceLost" int, pairs jsonb, settled boolean)
        join spec_documents d on d.org_id = ${tx.orgId} and d.id = w."documentId" and d.deleted_at is null`
  }
}

/** Writes how far the reading of a feature is. */
export async function writeItem(tx: OrgTx, i: RecheckItemRow, at: Date): Promise<void> {
  await tx.named('specs.feature_rechecks.item_update')`
    update feature_recheck_items set state = ${i.state}, agent_job_id = ${i.agentJobId}, error = ${i.error}, findings = (${{ v: i.findings }}::jsonb) -> 'v', rights = ${i.rights}::jsonb, unsaid = ${i.unsaid}::jsonb, settled = ${i.settled},
      cost_usd = ${i.costUsd}, read_at = case when ${i.state === 'done'} then ${at}::timestamptz else read_at end, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${i.id}`
}

/** What became of suggestions; one that is not there any more is left out. */
export async function suggestionsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, SuggestionStatus>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.feature_rechecks.suggestions')<{ id: string; status: SuggestionStatus }>`select id, status from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.status]))
}

/** What somebody who had confirmed a rule says since its code changed. */
export type SaidOfChange = NonNullable<RecheckFinding['asked'][number]['said']>

/** What the people a finding asked have answered; undefined while the rule waits in their queue. */
export async function saidOfChanges(tx: OrgTx, documentIds: readonly string[], people: readonly string[]): Promise<(documentId: string, finding: StoredFinding, personId: string) => SaidOfChange | undefined> {
  const rows =
    people.length === 0
      ? []
      : await tx.named('specs.feature_rechecks.said')<{ key: string; state: RuleCheckState; proposalId: string | null; suggestionId: string | null }>`
          select concat_ws(' ', c.document_id, c.expert_user_id, r.ref) as key, c.state, c.proposal_id as "proposalId", c.suggestion_id as "suggestionId"
          from rule_checks c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id and r.gone_at is null and r.ref is not null
          where c.org_id = ${tx.orgId} and c.document_id = any(${uuidArray(documentIds)}::uuid[]) and c.expert_user_id = any(${uuidArray(people)}::uuid[])`
  const checks = new Map(rows.map((r) => [r.key, r]))
  return (documentId, finding, personId) => {
    const check = checks.get(`${documentId} ${personId} ${finding.ref}`)
    if (!check || check.state === 'waiting' || check.proposalId !== null) return undefined
    if ((finding.suggestionId !== null && check.suggestionId === finding.suggestionId) || (check.state === 'rejected' && finding.after === null)) return 'new'
    if (check.state === 'confirmed') return 'old'
    return check.state === 'corrected' || check.state === 'rejected' ? 'other' : 'unknown'
  }
}

/** Those of `sources` whose lines are still the ones the agent looked at, and that nobody has decided. */
export async function waitingSources(tx: OrgTx, sources: readonly RightSource[]): Promise<Set<string>> {
  if (sources.length === 0) return new Set()
  const rows = await tx.named('specs.feature_rechecks.waiting_sources')<{ id: string; changedAt: Date }>`
    select r.id, x.changed_at as "changedAt" from requirement_sources r join requirement_source_code x on x.org_id = r.org_id and x.source_id = r.id
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(sources.map((s) => s.sourceId))}::uuid[]) and r.removed_at is null and x.state = 'changed'`
  const at = new Map(rows.map((r) => [r.id, r.changedAt.toISOString()]))
  return new Set(sources.flatMap((s) => (at.get(s.sourceId) === s.changedAt ? [s.sourceId] : [])))
}
