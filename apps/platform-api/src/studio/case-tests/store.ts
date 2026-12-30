/** Tests out of real cases in the database (QUA-3; migration 0507_studio_case_tests.sql says what a row means). Every function runs in the caller's organisation transaction. */
import type { StudioLinkCase } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_CASE_TEST_LIMITS as L, type StudioCaseTestInfo, type StudioCaseTestState } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'

export interface ProposalRow {
  id: string
  runtimeId: string | null
  runtime: string
  package: string
  version: string
  title: string
  cameAt: Date
  state: StudioCaseTestState
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  path: string | null
  projectVersion: number | null
}

export const proposalJson = (p: ProposalRow): StudioCaseTestInfo => ({
  id: p.id,
  title: p.title,
  state: p.state,
  runtime: { id: p.runtimeId, name: p.runtime },
  package: p.package,
  release: p.version,
  cameAt: p.cameAt.toISOString(),
  decided: p.decidedAt && { by: person(p.decidedBy, p.decidedByName), at: p.decidedAt.toISOString() },
  taken: p.path === null ? null : { path: p.path, version: p.projectVersion! },
})

const COLUMNS = (tx: OrgTx) => tx.fragment`
  c.id, c.runtime_id as "runtimeId", c.runtime, c.package, c.version, c.title, c.came_at as "cameAt", c.state, c.decided_by as "decidedBy", u.display_name as "decidedByName",
  c.decided_at as "decidedAt", c.path, c.project_version as "projectVersion"`

/** Those that wait, or those that somebody has decided about. The newest first. */
export const listProposals = (tx: OrgTx, projectId: string, of: 'open' | 'decided'): Promise<ProposalRow[]> =>
  tx.named('studio.case_tests.list')<ProposalRow>`
    select ${COLUMNS(tx)} from studio_case_tests c left join users u on u.id = c.decided_by
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and (c.state = 'open') = ${of === 'open'}
    order by coalesce(c.decided_at, c.came_at) desc, c.id desc limit ${of === 'open' ? L.open : L.decided}`

export async function findProposal(tx: OrgTx, projectId: string, id: string): Promise<(ProposalRow & { test: string }) | null> {
  const [row] = await tx.named('studio.case_tests.get')<ProposalRow & { test: string }>`
    select ${COLUMNS(tx)}, c.test from studio_case_tests c left join users u on u.id = c.decided_by where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${id}`
  return row ?? null
}

export interface Decision {
  state: 'taken' | 'declined'
  userId: string
  at: Date
  taken: { path: string; version: number } | null
}
export async function decideProposal(tx: OrgTx, projectId: string, id: string, { state, userId, at, taken }: Decision): Promise<void> {
  await tx.named('studio.case_tests.decide')`
    update studio_case_tests set state = ${state}, decided_by = ${userId}, decided_at = ${at}, path = ${taken?.path ?? null}, project_version = ${taken?.version ?? null}
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id}`
  await tx.named('studio.case_tests.oldest')`
    delete from studio_case_tests where org_id = ${tx.orgId} and id in (
      select id from studio_case_tests where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'open' order by decided_at desc, id desc offset ${L.decided})`
}

// ── what a Runtime sends ─────────────────────────────────────────────────────

export async function isKnown(tx: OrgTx, id: string): Promise<boolean> {
  return (await tx.named('studio.case_tests.known')`select 1 from studio_case_tests where org_id = ${tx.orgId} and id = ${id}`).length > 0
}

/**
 * The project of a package, as the Runtime means it: the one from which the release came with which the case ran, else the one from which the
 * package was released last, and without a release the one that was changed last and has the package. A Runtime of a unit proposes nothing to a
 * project whose releases it does not hear of (ORG-3).
 */
export async function projectOf(tx: OrgTx, runtimeId: string, { package: name, digest }: Pick<StudioLinkCase, 'package' | 'digest'>): Promise<string | null> {
  // the head of a package is YAML, and `name` is a word of small letters, digits and "-": no quote and no sign of a pattern is in it
  const head = `(^|\\n)name:[ \\t]*["']?${name}["']?[ \\t]*(#[^\\n]*)?(\\r?\\n|$)`
  const [found] = await tx.named('studio.case_tests.project')<{ id: string }>`
    with near as materialized (
      select p.id, p.updated_at, p.branch_of is null as "isMain" from studio_projects p join studio_runtimes t on t.org_id = p.org_id and t.id = ${runtimeId}
        left join org_units its on its.org_id = t.org_id and its.id = t.unit_id left join org_units u on u.org_id = p.org_id and u.id = p.unit_id
      where p.org_id = ${tx.orgId} and p.deleted_at is null and (its.id is null or u.id is null or u.id = any(its.path) or its.id = any(u.path))),
    released as (
      select r.project_id as id, case when r.digest = ${digest} then 0 else 1 end as rank, r.for_tests, r.published_at as at from studio_releases r join near n on n.id = r.project_id
      where r.org_id = ${tx.orgId} and r.package = ${name} and r.state in ('published', 'taken_back')),
    has as (
      select n.id, 2 as rank, false as for_tests, n.updated_at as at from near n join studio_files f on f.org_id = ${tx.orgId} and f.project_id = n.id and f.path = 'agent-package.yaml' and f.to_version is null
      where n."isMain" and not exists (select 1 from released) and f.content ~ ${head})
    select id from (select * from released union all select * from has) one order by rank, for_tests, at desc, id limit 1`
  return found?.id ?? null
}

/** Keeps it for the project, when there is room. `known`: the same one came at the same time. */
export async function keepProposal(tx: OrgTx, projectId: string, runtimeId: string, sent: StudioLinkCase, title: string, at: Date): Promise<'kept' | 'known' | 'full'> {
  await tx.named('studio.case_tests.room_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-case-tests:${projectId}`}, 0))`
  if (await isKnown(tx, sent.id)) return 'known'
  const [count] = await tx.named('studio.case_tests.count')<{ n: number }>`select count(*)::int as n from studio_case_tests where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'open'`
  if (count!.n >= L.open) return 'full'
  await tx.named('studio.case_tests.keep')`
    insert into studio_case_tests (org_id, id, project_id, runtime_id, runtime, package, version, digest, title, test, came_at)
    select org_id, ${sent.id}, ${projectId}, id, name, ${sent.package}, ${sent.version}, ${sent.digest}, ${title}, ${sent.test}, ${at} from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId}`
  return 'kept'
}
