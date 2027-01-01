/**
 * What somebody brought from one branch into another, in the database (BLD-9; migration 0745_studio_promotions.sql says what each column is
 * for). The rules are in service.ts. Every function runs in the caller's organisation transaction.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { OrgTx } from '@nexgile/db'
import type { StudioPromotion, StudioPromotionProblem, StudioPromotionState, StudioPromotionWay } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'
import type { ApprovedWords } from './along.ts'
import type { Edge } from './history.ts'
import type { SeenDecision } from './trees.ts'

/** One step between two branches, and whether a person decided something in it. */
export interface KnownEdge extends Edge {
  /** Null: a branch was made. */
  id: string | null
  /** Who decided about a place that both had changed. Null: somebody nobody knows any more. */
  deciders: Array<string | null>
  at: Date
}

export interface BranchPlace {
  id: string
  version: number
  isMain: boolean
  isDeleted: boolean
}

/** All branches of a project that are not gone for good, also deleted ones. */
export function allBranches(tx: OrgTx, mainId: string): Promise<BranchPlace[]> {
  return tx.named('studio.promotions.branches')<BranchPlace>`
    select id, version, branch_of is null as "isMain", deleted_at is not null as "isDeleted" from studio_projects where org_id = ${tx.orgId} and (id = ${mainId} or branch_of = ${mainId}) order by id`
}

/** Every step between the branches of a project, in the order in which they happened. A branch whose first one is gone knows at least what the main one had then. */
export function readEdges(tx: OrgTx, mainId: string): Promise<KnownEdge[]> {
  return tx.named('studio.promotions.edges')<KnownEdge>`
    select id, "from", s, "to", t, undone, made, to_jsonb(deciders) as deciders, at from (
      select null::uuid as id, coalesce(b.made_from, p.branch_of) as "from", case when b.made_from is null then b.main_version else b.made_from_version end as s, p.id as "to", 1 as t, null::int as undone, true as made, '{}'::uuid[] as deciders, b.made_at as at
      from studio_projects p join studio_branches b on b.org_id = p.org_id and b.project_id = p.id where p.org_id = ${tx.orgId} and p.branch_of = ${mainId}
      union all
      select id, source_id, source_version, target_id, target_version, undone_version, false, deciders, ended_at from studio_promotions where org_id = ${tx.orgId} and project_id = ${mainId} and state = 'done') e
    where s >= 1 order by at, t, id`
}

/** A branch that Studio made for a pull request, with the commit that it put there last. `number` is null while nobody knows whether the host has a request for it. */
export interface RequestBranch {
  number: number | null
  url: string | null
  branch: string
  commit: string | null
}

/** The pull request of one that goes this way. */
export interface PromotionRequest extends Omit<RequestBranch, 'branch'> {
  branch: string | null
  /** The version of the target on which the branch stands, and its commit. */
  base: { version: number; commit: string } | null
  /** Studio has something newer for it. */
  isBehind: boolean
  /** The newest commit of its branch, as the host said last. */
  headSha: string | null
  /** Somebody merged it, and the target has not taken it in yet. */
  isMerged: boolean
  problem: { code: StudioPromotionProblem; since: string; said: string | null; files: Array<{ path: string; line: number }>; retryAt: string | null } | null
  /** Earlier ones, which are closed at the host. */
  older: RequestBranch[]
}
export const NO_REQUEST: PromotionRequest = { number: null, url: null, branch: null, commit: null, base: null, isBehind: false, headSha: null, isMerged: false, problem: null, older: [] }
/** Somebody else pushed to its branch after Studio did. */
export const isChangedThere = ({ number, commit, headSha }: PromotionRequest): boolean => number !== null && headSha !== null && headSha !== commit

/** What is left of a pull request that nobody wants any more: it is closed at the host. */
export const leftOf = ({ number, url, branch, commit, older }: PromotionRequest): RequestBranch[] => (branch === null ? older : [...older, { number, url, branch, commit }])

/** One thing that somebody brings, or brought. */
export interface PromotionRow {
  id: string
  projectId: string
  sourceId: string
  sourceName: string
  sourceVersion: number
  sourceThere: boolean
  targetId: string
  targetName: string
  targetBefore: number | null
  targetVersion: number | null
  targetThere: boolean
  way: StudioPromotionWay
  state: StudioPromotionState
  message: string
  decisions: SeenDecision[]
  deciders: Array<string | null>
  changedCount: number | null
  /** The entries of the map that were approved in the target before, of those that it changed. */
  approvedBefore: ApprovedWords[]
  request: PromotionRequest | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  endedBy: string | null
  endedByName: string | null
  endedAt: Date | null
  undoneVersion: number | null
  undoneBy: string | null
  undoneByName: string | null
  undoneAt: Date | null
  answers: Array<{ userId: string; name: string | null; said: 'yes' | 'no'; note: string; at: string }>
}

const there = (tx: OrgTx, id: 'source_id' | 'target_id') =>
  id === 'source_id'
    ? tx.fragment`exists (select 1 from studio_projects s where s.org_id = r.org_id and s.id = r.source_id and s.deleted_at is null)`
    : tx.fragment`exists (select 1 from studio_projects s where s.org_id = r.org_id and s.id = r.target_id and s.deleted_at is null)`

const promotionsWith = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.source_id as "sourceId", r.source_name as "sourceName", r.source_version as "sourceVersion", ${there(tx, 'source_id')} as "sourceThere",
  r.target_id as "targetId", r.target_name as "targetName", r.target_before as "targetBefore", r.target_version as "targetVersion", ${there(tx, 'target_id')} as "targetThere",
  r.way, r.state, r.message, r.decisions, to_jsonb(r.deciders) as deciders, r.changed_count as "changedCount", r.approved_before as "approvedBefore", r.request,
  r.asked_by as "askedBy", a.display_name as "askedByName", r.asked_at as "askedAt", r.ended_by as "endedBy", e.display_name as "endedByName", r.ended_at as "endedAt",
  r.undone_version as "undoneVersion", r.undone_by as "undoneBy", n.display_name as "undoneByName", r.undone_at as "undoneAt",
  coalesce((select jsonb_agg(jsonb_build_object('userId', w.user_id, 'name', u.display_name, 'said', w.said, 'note', w.note, 'at', w.at) order by w.at, w.user_id)
    from studio_promotion_answers w left join users u on u.id = w.user_id where w.org_id = r.org_id and w.promotion_id = r.id), '[]'::jsonb) as answers
  from studio_promotions r left join users a on a.id = r.asked_by left join users e on e.id = r.ended_by left join users n on n.id = r.undone_by`

export const promotionJson = (r: PromotionRow): StudioPromotion => ({
  id: r.id,
  source: { id: r.sourceThere ? r.sourceId : null, name: r.sourceName, version: r.sourceVersion },
  target: { id: r.targetThere ? r.targetId : null, name: r.targetName, before: r.targetBefore, version: r.targetVersion },
  way: r.way,
  state: r.state,
  message: r.message,
  asked: { by: person(r.askedBy, r.askedByName), at: r.askedAt.toISOString() },
  ended: r.endedAt && { by: person(r.endedBy, r.endedByName), at: r.endedAt.toISOString() },
  changedFiles: r.changedCount,
  decided: r.decisions.length,
  undone: r.undoneAt && r.undoneVersion !== null ? { version: r.undoneVersion, by: person(r.undoneBy, r.undoneByName), at: r.undoneAt.toISOString() } : null,
  request: r.request && {
    number: r.request.number, url: r.request.url, at: r.request.isMerged ? 'merged' : r.request.number === null || r.request.isBehind ? 'making' : 'open', changedThere: isChangedThere(r.request),
    problem: r.request.problem && (({ code, since, said, files }) => ({ code, since, said, files }))(r.request.problem),
  },
  answers: r.answers.map(({ userId, name, said, note, at }) => ({ by: person(userId, name)!, said, note, at: new Date(at).toISOString() })),
})

export async function findPromotion(tx: OrgTx, mainId: string, id: string): Promise<PromotionRow | null> {
  const [row] = await tx.named('studio.promotions.get')<PromotionRow>`select ${promotionsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${mainId} and r.id = ${id}`
  return row ?? null
}

/** The same, and nobody else changes it until the end of the transaction. Whoever holds the branches holds them before. */
export async function holdPromotion(tx: OrgTx, mainId: string, id: string): Promise<PromotionRow | null> {
  await tx.named('studio.promotions.hold')`select 1 from studio_promotions where org_id = ${tx.orgId} and project_id = ${mainId} and id = ${id} for update`
  return findPromotion(tx, mainId, id)
}

/** What waits between these two branches: at most one. */
export async function waitingBetween(tx: OrgTx, sourceId: string, targetId: string): Promise<string | null> {
  const [row] = await tx.named('studio.promotions.waiting')<{ id: string }>`
    select id from studio_promotions where org_id = ${tx.orgId} and source_id = ${sourceId} and target_id = ${targetId} and state in ('asked', 'open')`
  return row?.id ?? null
}

export interface PromotionFilter {
  search: string | null
  state: 'waits' | 'done' | 'undone' | null
}
const fits = (tx: OrgTx, mainId: string, { search, state }: PromotionFilter) => {
  // what a person types is no pattern
  const words = search && lookedForIn(search)
  return tx.fragment`r.org_id = ${tx.orgId} and r.project_id = ${mainId} and (${words}::text is null or r.source_name ~ ${words} or r.target_name ~ ${words} or r.message ~ ${words})
    and (${state}::text is null or case ${state}::text when 'waits' then r.state in ('asked', 'open') when 'done' then r.state = 'done' and r.undone_at is null else r.undone_at is not null end)`
}

/** The newest first, those before `before` only. */
export function listPromotions(tx: OrgTx, mainId: string, filter: PromotionFilter, before: { at: string; id: string } | null, limit: number): Promise<PromotionRow[]> {
  return tx.named('studio.promotions.list')<PromotionRow>`
    select ${promotionsWith(tx)} where ${fits(tx, mainId, filter)} and (${before === null} or (r.asked_at, r.id) < (${before?.at ?? null}::timestamptz, ${before?.id ?? null}::uuid))
    order by r.asked_at desc, r.id desc limit ${limit}`
}
export async function countPromotions(tx: OrgTx, mainId: string, filter: PromotionFilter): Promise<number> {
  const [row] = await tx.named('studio.promotions.count')<{ n: number }>`select count(*)::int as n from studio_promotions r where ${fits(tx, mainId, filter)}`
  return row!.n
}

export type NewPromotion = Pick<PromotionRow, 'id' | 'projectId' | 'sourceId' | 'sourceName' | 'sourceVersion' | 'targetId' | 'targetName' | 'way' | 'message' | 'decisions' | 'deciders' | 'askedBy' | 'askedAt' | 'request'> & { state: 'asked' | 'open' }

export async function insertPromotion(tx: OrgTx, r: NewPromotion): Promise<void> {
  await tx.named('studio.promotions.insert')`
    insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, way, state, message, decisions, deciders, asked_by, asked_at, request)
    values (${tx.orgId}, ${r.id}, ${r.projectId}, ${r.sourceId}, ${r.sourceName}, ${r.sourceVersion}, ${r.targetId}, ${r.targetName}, ${r.way}, ${r.state}, ${r.message}, (${{ all: r.decisions }}::jsonb)->'all', ${uuidList(tx, r.deciders)}, ${r.askedBy}, ${r.askedAt}, ${r.request}::jsonb)`
}

/** It is about other versions or decisions now, so nobody has said yes to it yet. */
export async function renewPromotion(tx: OrgTx, id: string, to: Pick<PromotionRow, 'sourceVersion' | 'decisions' | 'deciders'>): Promise<void> {
  await tx.named('studio.promotions.renew')`
    update studio_promotions set source_version = ${to.sourceVersion}, decisions = (${{ all: to.decisions }}::jsonb)->'all', deciders = ${uuidList(tx, to.deciders)} where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('studio.promotions.forget_answers')`delete from studio_promotion_answers where org_id = ${tx.orgId} and promotion_id = ${id}`
}

export async function endPromotion(
  tx: OrgTx, id: string, to: { state: 'closed' | 'withdrawn' } | { state: 'done'; before: number; version: number; changedCount: number; approvedBefore: readonly ApprovedWords[] }, by: { userId: string | null; at: Date },
): Promise<void> {
  const done = to.state === 'done' ? to : null
  await tx.named('studio.promotions.end')`
    update studio_promotions set state = ${to.state}, target_before = ${done?.before ?? null}, target_version = ${done?.version ?? null}, changed_count = ${done?.changedCount ?? null}, approved_before = (${{ all: done?.approvedBefore ?? [] }}::jsonb)->'all', ended_by = ${by.userId}, ended_at = ${by.at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function markUndone(tx: OrgTx, id: string, by: { version: number; userId: string | null; at: Date }): Promise<void> {
  await tx.named('studio.promotions.undone')`update studio_promotions set undone_version = ${by.version}, undone_by = ${by.userId}, undone_at = ${by.at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function putAnswer(tx: OrgTx, row: Pick<PromotionRow, 'id' | 'projectId'>, answer: { userId: string; said: 'yes' | 'no'; note: string; at: Date }): Promise<void> {
  await tx.named('studio.promotions.answer')`
    insert into studio_promotion_answers (org_id, promotion_id, project_id, user_id, said, note, at) values (${tx.orgId}, ${row.id}, ${row.projectId}, ${answer.userId}, ${answer.said}, ${answer.note}, ${answer.at})
    on conflict (org_id, promotion_id, user_id) do update set said = excluded.said, note = excluded.note, at = excluded.at`
}

// ── pull requests ────────────────────────────────────────────────────────────

/** A person changed what the pull request is about, or takes it back. A job that works on it right now stops at its next step. */
export async function putRequest(tx: OrgTx, id: string, request: PromotionRequest): Promise<void> {
  await tx.named('studio.promotions.put_request')`
    update studio_promotions set request = ${request}::jsonb, lease_id = null, lease_until = null, looked_at = null where org_id = ${tx.orgId} and id = ${id}`
}

/** The open ones into this branch that the host has, the oldest first. */
export async function requestsInto(tx: OrgTx, targetId: string): Promise<Array<PromotionRow & { request: PromotionRequest & { number: number } }>> {
  return tx.named('studio.promotions.requests_into')<PromotionRow & { request: PromotionRequest & { number: number } }>`
    select ${promotionsWith(tx)} where r.org_id = ${tx.orgId} and r.target_id = ${targetId} and r.state = 'open' and r.request->>'number' is not null order by r.asked_at, r.id`
}

/** Those that wait and begin or end at this branch. */
export async function waitingAt(tx: OrgTx, branchId: string): Promise<PromotionRow[]> {
  return tx.named('studio.promotions.waiting_at')<PromotionRow>`
    select ${promotionsWith(tx)} where r.org_id = ${tx.orgId} and (r.source_id = ${branchId} or r.target_id = ${branchId}) and r.state in ('asked', 'open') order by r.id`
}

const LEASE_SECONDS = 180
/** Takes one for a job; null when there is nothing to do at the host, or when another job has it. */
export async function takePromotion(tx: OrgTx, id: string, leaseId: string, now: Date): Promise<PromotionRow | null> {
  const [held] = await tx.named('studio.promotions.lease')<{ projectId: string }>`
    update studio_promotions set lease_id = ${leaseId}, lease_until = ${new Date(now.getTime() + LEASE_SECONDS * 1000)}
    where org_id = ${tx.orgId} and id = ${id} and request is not null and (state = 'open' or jsonb_array_length(request->'older') > 0) and (lease_until is null or lease_until < ${now}) returning project_id as "projectId"`
  return held ? findPromotion(tx, held.projectId, id) : null
}

/** A job works on it now. */
export async function isTaken(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('studio.promotions.is_taken')`select 1 from studio_promotions where org_id = ${tx.orgId} and id = ${id} and lease_id is not null`
  return rows.length > 0
}

/** What a step of the job reached. False when it does not have it any more. */
export async function keepRequest(tx: OrgTx, id: string, leaseId: string, now: Date, request: PromotionRequest): Promise<boolean> {
  const rows = await tx.named('studio.promotions.keep_request')`
    update studio_promotions set request = ${request}::jsonb, lease_until = ${new Date(now.getTime() + LEASE_SECONDS * 1000)} where org_id = ${tx.orgId} and id = ${id} and lease_id = ${leaseId} returning 1`
  return rows.length > 0
}

/** The job made this at the host, and a person took it back meanwhile: it is closed like the earlier ones. */
export async function leaveOver(tx: OrgTx, id: string, left: RequestBranch): Promise<void> {
  await tx.named('studio.promotions.leave_over')`
    update studio_promotions set request = jsonb_set(request, '{older}', (select coalesce(jsonb_agg(o), '[]') from jsonb_array_elements(request->'older') o where o->>'branch' <> ${left.branch}) || ${left}::jsonb)
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function letGo(tx: OrgTx, id: string, leaseId: string, now: Date): Promise<void> {
  await tx.named('studio.promotions.let_go')`update studio_promotions set lease_id = null, lease_until = null, looked_at = ${now} where org_id = ${tx.orgId} and id = ${id} and lease_id = ${leaseId}`
}

// ── how far one is from the other ────────────────────────────────────────────

/** Versions of branches, from after one up to another. `for`: what the caller counts them for. */
export interface Range {
  for: string
  branch: string
  after: number
  upTo: number
}
/** How many versions there are in these, without those that only brought others together. */
export async function countVersionsIn(tx: OrgTx, ranges: readonly Range[], joint: ReadonlyArray<{ branch: string; version: number }>): Promise<Map<string, number>> {
  if (ranges.length === 0) return new Map()
  const rows = await tx.named('studio.promotions.count_versions')<{ for: string; n: number }>`
    select r.for, count(*)::int as n from jsonb_to_recordset((${{ ranges }}::jsonb)->'ranges') as r("for" text, branch uuid, "after" int, "upTo" int)
      join studio_versions v on v.org_id = ${tx.orgId} and v.project_id = r.branch and v.version > r."after" and v.version <= r."upTo"
    where not exists (select 1 from jsonb_to_recordset((${{ joint }}::jsonb)->'joint') as j(branch uuid, version int) where j.branch = v.project_id and j.version = v.version)
    group by r.for`
  return new Map(rows.map((row) => [row.for, row.n]))
}

export async function setCounts(tx: OrgTx, rows: ReadonlyArray<{ id: string; own: number; main: number; ahead: number; behind: number }>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('studio.promotions.set_counts')`
    update studio_branches b set counted_own = r.own, counted_main = r.main, ahead_then = r.ahead, behind_then = r.behind
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(id uuid, own int, main int, ahead int, behind int) where b.org_id = ${tx.orgId} and b.project_id = r.id`
}
