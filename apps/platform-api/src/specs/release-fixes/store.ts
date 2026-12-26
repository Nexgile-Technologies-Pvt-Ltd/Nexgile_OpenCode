/**
 * RPO-14: the rows of fixes on release branches (`release_fixes`) and of the branches that are looked at
 * (`release_branches`), migration 0297. Paths, branch names and reasons are the organisation's data: never logged, audited
 * or put into a metric. Of the code only hashes of lines are kept (`change.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { RELEASE_FIX_LIMITS, type ReleaseFixAnswer, type ReleaseFixOutcome } from '@nexgile/platform-client'
import type { Place } from './change.ts'

/** A place with what was answered for it. */
export interface AnsweredPlace extends Place {
  answer: ReleaseFixAnswer
  /** The path the default branch has the file at, when that is another one. */
  at?: string
}

export interface StoredFix {
  id: string
  projectId: string
  /** The project's connection (`spec_project_repositories.id`). */
  repositoryId: string
  branch: string
  alsoOn: string[]
  commit: string
  changeKey: string
  places: AnsweredPlace[]
  answer: 'missing' | 'unclear'
  /** The commit of the default branch that the answer is for. */
  mainCommit: string
  foundAt: Date
  toldAt: Date | null
  itemId: string | null
  outcome: ReleaseFixOutcome | null
  onMainCommit: string | null
  closedAt: Date | null
  closedBy: string | null
  closeReason: string | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`f.id, f.project_id as "projectId", f.repository_id as "repositoryId", f.branch, f.also_on as "alsoOn", f.commit_sha as commit,
  f.change_key as "changeKey", f.places, f.answer, f.main_commit as "mainCommit", f.found_at as "foundAt", f.told_at as "toldAt", f.work_item_id as "itemId", f.outcome,
  f.on_main_commit as "onMainCommit", f.closed_at as "closedAt", f.closed_by as "closedBy", f.close_reason as "closeReason"`

const textArray = (tx: OrgTx, list: readonly string[]) => tx.fragment`(select coalesce(array_agg(f.v order by f.n), '{}') from jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb) with ordinality f(v, n))`

// ── the branches ────────────────────────────────────────────────────────────

export interface LookedBranch {
  repositoryId: string
  branch: string
  /** The commit of the last look; null when none worked yet. */
  head: string | null
  goneAt: Date | null
}

export async function lookedBranch(tx: OrgTx, repositoryId: string, branch: string): Promise<LookedBranch | null> {
  const rows = await tx.named('specs.release_fixes.branch')<LookedBranch>`
    select repository_id as "repositoryId", branch, head_commit as head, gone_at as "goneAt" from release_branches
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and branch = ${branch}`
  return rows[0] ?? null
}

export async function branchesOfProject(tx: OrgTx, projectId: string): Promise<LookedBranch[]> {
  return tx.named('specs.release_fixes.branches')<LookedBranch>`
    select repository_id as "repositoryId", branch, head_commit as head, gone_at as "goneAt" from release_branches
    where org_id = ${tx.orgId} and project_id = ${projectId} order by branch, repository_id`
}

export interface BranchAt {
  projectId: string
  repositoryId: string
  branch: string
}

/** The row of a branch, made when it is not there, and locked: two looks at a branch write one after the other. */
export async function lockBranch(tx: OrgTx, at: BranchAt, now: Date): Promise<LookedBranch> {
  await tx.named('specs.release_fixes.add_branch')`
    insert into release_branches (org_id, project_id, repository_id, branch, seen_at) values (${tx.orgId}, ${at.projectId}, ${at.repositoryId}, ${at.branch}, ${now})
    on conflict (org_id, repository_id, branch) do nothing`
  const rows = await tx.named('specs.release_fixes.lock_branch')<LookedBranch>`
    select repository_id as "repositoryId", branch, head_commit as head, gone_at as "goneAt" from release_branches
    where org_id = ${tx.orgId} and repository_id = ${at.repositoryId} and branch = ${at.branch} for update`
  return rows[0]!
}

export async function setBranchHead(tx: OrgTx, at: BranchAt, head: string, now: Date): Promise<void> {
  await tx.named('specs.release_fixes.set_head')`
    update release_branches set head_commit = ${head}, seen_at = ${now}, gone_at = null where org_id = ${tx.orgId} and repository_id = ${at.repositoryId} and branch = ${at.branch}`
}

/** The branch was deleted. Pushed again it starts anew: its next look begins where that push says the branch was. */
export async function setBranchGone(tx: OrgTx, at: BranchAt, now: Date): Promise<void> {
  await tx.named('specs.release_fixes.branch_gone')`
    insert into release_branches (org_id, project_id, repository_id, branch, seen_at, gone_at) values (${tx.orgId}, ${at.projectId}, ${at.repositoryId}, ${at.branch}, ${now}, ${now})
    on conflict (org_id, repository_id, branch) do update set head_commit = null, gone_at = coalesce(release_branches.gone_at, excluded.gone_at)`
}

// ── the fixes ───────────────────────────────────────────────────────────────

/** The project's fixes, the open ones (missing first, the oldest first) and the last closed ones. */
export async function fixesOfProject(tx: OrgTx, projectId: string): Promise<{ open: StoredFix[]; closed: StoredFix[] }> {
  const open = await tx.named('specs.release_fixes.open')<StoredFix>`
    select ${COLUMNS(tx)} from release_fixes f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.closed_at is null
    order by f.answer = 'unclear', f.found_at, f.id limit ${RELEASE_FIX_LIMITS.open}`
  const closed = await tx.named('specs.release_fixes.closed')<StoredFix>`
    select ${COLUMNS(tx)} from release_fixes f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.closed_at is not null
    order by f.closed_at desc, f.id desc limit ${RELEASE_FIX_LIMITS.closed}`
  return { open: [...open], closed: [...closed] }
}

/** One fix of a project, locked; null when it is not there. */
export async function lockFix(tx: OrgTx, projectId: string, id: string): Promise<StoredFix | null> {
  const rows = await tx.named('specs.release_fixes.lock')<StoredFix>`
    select ${COLUMNS(tx)} from release_fixes f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${id} for update`
  return rows[0] ?? null
}

/** The open fixes of a connection. */
export async function openFixes(tx: OrgTx, repositoryId: string): Promise<StoredFix[]> {
  return tx.named('specs.release_fixes.of_repository')<StoredFix>`
    select ${COLUMNS(tx)} from release_fixes f where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.closed_at is null order by f.found_at, f.id`
}

export async function fixOfChange(tx: OrgTx, repositoryId: string, changeKey: string): Promise<StoredFix | null> {
  const rows = await tx.named('specs.release_fixes.of_change')<StoredFix>`
    select ${COLUMNS(tx)} from release_fixes f where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.change_key = ${changeKey} for update`
  return rows[0] ?? null
}

export async function openFixCount(tx: OrgTx, projectId: string): Promise<number> {
  const rows = await tx.named('specs.release_fixes.count')<{ n: number }>`
    select count(*)::int as n from release_fixes where org_id = ${tx.orgId} and project_id = ${projectId} and closed_at is null`
  return rows[0]!.n
}

export type NewFix = Pick<StoredFix, 'projectId' | 'repositoryId' | 'branch' | 'commit' | 'changeKey' | 'places' | 'answer' | 'mainCommit' | 'foundAt'>

/** Returns the fix's id. */
export async function addFix(tx: OrgTx, f: NewFix): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.release_fixes.add')`
    insert into release_fixes (id, org_id, project_id, repository_id, branch, commit_sha, change_key, places, answer, main_commit, found_at)
    values (${id}, ${tx.orgId}, ${f.projectId}, ${f.repositoryId}, ${f.branch}, ${f.commit}, ${f.changeKey}, ${JSON.stringify(f.places)}::text::jsonb, ${f.answer}, ${f.mainCommit}, ${f.foundAt})`
  return id
}

/** The same change on a release branch again after it was closed: it counts as found now. */
export async function findAgain(tx: OrgTx, id: string, f: NewFix): Promise<void> {
  await tx.named('specs.release_fixes.find_again')`
    update release_fixes set branch = ${f.branch}, also_on = '{}', commit_sha = ${f.commit}, places = ${JSON.stringify(f.places)}::text::jsonb, answer = ${f.answer}, main_commit = ${f.mainCommit},
      found_at = ${f.foundAt}, told_at = null, outcome = null, on_main_commit = null, closed_at = null, closed_by = null, close_reason = null
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function setBranches(tx: OrgTx, id: string, branch: string, alsoOn: readonly string[]): Promise<void> {
  await tx.named('specs.release_fixes.set_branches')`
    update release_fixes set branch = ${branch}, also_on = ${textArray(tx, alsoOn.slice(0, RELEASE_FIX_LIMITS.alsoOn))} where org_id = ${tx.orgId} and id = ${id}`
}

/** What a later commit of the default branch says about an open fix. */
export async function setAnswer(tx: OrgTx, id: string, places: readonly AnsweredPlace[], answer: 'missing' | 'unclear', mainCommit: string): Promise<void> {
  await tx.named('specs.release_fixes.set_answer')`
    update release_fixes set places = ${JSON.stringify(places)}::text::jsonb, answer = ${answer}, main_commit = ${mainCommit}
    where org_id = ${tx.orgId} and id = ${id} and closed_at is null`
}

/** The answers of these fixes hold for a later commit too, which changed none of their files. */
export async function stillSo(tx: OrgTx, ids: readonly string[], mainCommit: string): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.release_fixes.still_so')`
    update release_fixes set main_commit = ${mainCommit}
    where org_id = ${tx.orgId} and closed_at is null and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
}

export type Closing = { outcome: 'on_main'; commit: string } | { outcome: 'taken_back' } | { outcome: 'not_needed'; userId: string; reason: string }

/** Closes an open fix; false when it was closed meanwhile. */
export async function closeFix(tx: OrgTx, id: string, why: Closing, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.release_fixes.close')`
    update release_fixes set outcome = ${why.outcome}, closed_at = ${at}, on_main_commit = ${why.outcome === 'on_main' ? why.commit : null},
      closed_by = ${why.outcome === 'not_needed' ? why.userId : null}, close_reason = ${why.outcome === 'not_needed' ? why.reason : null}
    where org_id = ${tx.orgId} and id = ${id} and closed_at is null returning id`
  return rows.length > 0
}

/** Opens a fix that a person closed. */
export async function openFix(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.release_fixes.open_again')`
    update release_fixes set outcome = null, closed_at = null, on_main_commit = null, closed_by = null, close_reason = null where org_id = ${tx.orgId} and id = ${id}`
}

export async function setItem(tx: OrgTx, id: string, itemId: string): Promise<void> {
  await tx.named('specs.release_fixes.set_item')`update release_fixes set work_item_id = ${itemId} where org_id = ${tx.orgId} and id = ${id}`
}

/** Days that closed fixes, and branches that are gone, are kept. */
export const KEPT_DAYS = 180

/** Takes away what is kept no longer. A fix a person closed as not needed stays: without it the change would be found again. */
export async function forgetOld(tx: OrgTx, projectId: string, now: Date): Promise<void> {
  const before = new Date(now.getTime() - KEPT_DAYS * 86_400_000)
  await tx.named('specs.release_fixes.forget')`
    delete from release_fixes where org_id = ${tx.orgId} and project_id = ${projectId} and closed_at < ${before} and outcome <> 'not_needed'`
  await tx.named('specs.release_fixes.forget_branches')`
    delete from release_branches b where b.org_id = ${tx.orgId} and b.project_id = ${projectId} and b.gone_at < ${before}
      and not exists (select 1 from release_fixes f where f.org_id = b.org_id and f.repository_id = b.repository_id and f.closed_at is null and (f.branch = b.branch or b.branch = any (f.also_on)))`
}
