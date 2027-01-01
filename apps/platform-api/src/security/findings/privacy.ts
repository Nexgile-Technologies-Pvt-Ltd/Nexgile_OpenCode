/**
 * The findings in exports (SCN-1). `tables/security_*.jsonl` of an organisation holds the whole list with its places, its history, each
 * take-in, what an agent repairs, the packages of the repositories (SCN-4) and, without its key, each other scanner (SCN-3), for the repositories that whoever asked may open (access.ts); `security-findings.json` of a person holds what they said about
 * findings. A finding holds no secret: clean.ts cut each one down before it was kept.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { openRepositories, type OpenRepositories } from './access.ts'
import { SECURITY_ORG_COLUMNS } from './export-columns.ts'
import { inOpenRepository } from './rows.ts'

export const SECURITY_EXPORT_PART = 'security_findings'
const MINE_FILE = 'security-findings.json'
const PAGE = 1_000

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

const ofOpenFinding = (tx: OrgTx, open: OpenRepositories) =>
  open.ids === null ? tx.fragment`true` : tx.fragment`exists (select 1 from security_findings f where f.org_id = t.org_id and f.id = t.finding_id and ${inOpenRepository(tx, tx.fragment`f.repository_id`, open)})`

/** SCN-4: a package stands in a file, the file in a place, and the place is of a repository. */
const inOpenPlace = (tx: OrgTx, open: OpenRepositories, placeId: ReturnType<OrgTx['fragment']>) =>
  open.ids === null ? tx.fragment`true` : tx.fragment`exists (select 1 from security_package_places p where p.org_id = ${tx.orgId} and p.id = ${placeId} and ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)})`

const files = (open: OpenRepositories): Record<string, TableFile> => ({
  security_findings: {
    columns: SECURITY_ORG_COLUMNS.security_findings,
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_findings')<Row>`
      select t.org_id, t.id, t.repository_id, t.area, t.kind, to_jsonb(t.cwe) as cwe, t.severity, t.is_severity_set, t.confidence, t.title, t.description, t.steps, t.proposal, t.told_by, t.path, t.start_line,
        t.end_line, t.code, t.dependency, to_jsonb(t.advisories) as advisories, t.state, t.open_state, t.state_reason, t.state_by, t.state_at, t.accepted_until::text as accepted_until, t.accepted_ends_at,
        t.assignee_id, t.first_seen_at, t.last_seen_at, t.opened_at, t.closed_at, t.version, t.changed_at, t.reach, t.reach_by, t.reach_from, t.reach_at, t.amount
      from security_findings t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid)
      order by t.id limit ${limit}`,
  },
  security_finding_places: {
    columns: SECURITY_ORG_COLUMNS.security_finding_places,
    // the numbers of a scanner and of a commit are read by programs
    exact: ['source_key', 'commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_finding_places')<Row>`
      select t.org_id, t.finding_id, t.source_kind, t.source_name, t.branch, t.source_ref, t.source_key, t.source_rule, t.source_url, t.severity, t.path, t.start_line, t.end_line, t.commit_sha, t.first_seen_at,
        t.last_seen_at, t.gone_at, t.gone_why
      from security_finding_places t where t.org_id = ${tx.orgId} and ${ofOpenFinding(tx, open)} and (${at(after, 'finding_id')}::uuid is null
        or (t.finding_id, t.source_kind, t.source_name, t.branch) > (${at(after, 'finding_id')}::uuid, ${at(after, 'source_kind')}, ${at(after, 'source_name')}, ${at(after, 'branch')}))
      order by t.finding_id, t.source_kind, t.source_name, t.branch limit ${limit}`,
  },
  security_finding_events: {
    columns: SECURITY_ORG_COLUMNS.security_finding_events,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_finding_events')<Row>`
      select t.org_id, t.id, t.finding_id, t.at, t.what, t.from_state, t.to_state, t.details, t.reason, t.by_user
      from security_finding_events t where t.org_id = ${tx.orgId} and ${ofOpenFinding(tx, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_takes: {
    columns: SECURITY_ORG_COLUMNS.security_takes,
    exact: ['commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_takes')<Row>`
      select t.org_id, t.id, t.repository_id, t.source_kind, t.source_name, t.branch, t.commit_sha, t.is_whole, t.found, t.added, t.back, t.gone, t.seen_at, t.taken_at, t.taken_by, t.area
      from security_takes t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_repairs: {
    columns: SECURITY_ORG_COLUMNS.security_repairs,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_repairs')<Row>`
      select t.org_id, t.id, t.repository_id, t.thread_id, t.branch, t.asked_by, t.asked_at, t.pr_number, t.pr_url, t.ended_at, t.ended_why, t.measured
      from security_repairs t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_repair_findings: {
    columns: SECURITY_ORG_COLUMNS.security_repair_findings,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_repair_findings')<Row>`
      select t.org_id, t.repair_id, t.finding_id, t.n from security_repair_findings t where t.org_id = ${tx.orgId} and ${ofOpenFinding(tx, open)}
        and (${at(after, 'repair_id')}::uuid is null or (t.repair_id, t.finding_id) > (${at(after, 'repair_id')}::uuid, ${at(after, 'finding_id')}::uuid)) order by t.repair_id, t.finding_id limit ${limit}`,
  },
  security_settings: {
    columns: SECURITY_ORG_COLUMNS.security_settings,
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_security_settings')<Row>`select org_id, accept_needs_admin, tell_from, repairs_at_once, version, changed_by, changed_at from security_settings where org_id = ${tx.orgId}`,
  },
  // SCN-3: never the key of a scanner
  security_sources: {
    columns: SECURITY_ORG_COLUMNS.security_sources,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_sources')<Row>`
      select t.org_id, t.id, t.kind, t.name, t.address, t.account, t.settings, t.takes_new, t.writes_back, t.is_paused, t.problem, t.problem_at, t.last_read_at, t.next_read_at, t.version, t.created_by, t.created_at, t.changed_at
      from security_sources t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_source_projects: {
    columns: SECURITY_ORG_COLUMNS.security_source_projects,
    // the names that a scanner gives are read by programs
    exact: ['key'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_source_projects')<Row>`
      select t.org_id, t.id, t.source_id, t.key, t.name, t.branch, t.path, t.url, t.repository_id, t.is_chosen, t.is_on, t.is_there, t.problem, t.last_read_at, t.open
      from security_source_projects t where t.org_id = ${tx.orgId} and (t.repository_id is null or ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)}) and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid)
      order by t.id limit ${limit}`,
  },
  security_source_entries: {
    columns: SECURITY_ORG_COLUMNS.security_source_entries,
    exact: ['key', 'number'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_source_entries')<Row>`
      select t.org_id, t.project_id, t.key, t.finding_id, t.number, t.url, t.state, t.said, t.fixed_in, t.first_seen_at, t.last_seen_at, t.wants, t.wants_at, t.written_at, t.refused
      from security_source_entries t where t.org_id = ${tx.orgId} and ${ofOpenFinding(tx, open)} and (${at(after, 'project_id')}::uuid is null or (t.project_id, t.key) > (${at(after, 'project_id')}::uuid, ${at(after, 'key')}))
      order by t.project_id, t.key limit ${limit}`,
  },
  security_batches: {
    columns: SECURITY_ORG_COLUMNS.security_batches,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_batches')<Row>`
      select t.org_id, t.id, t.kind, t.group_key, t.area, t.finding_kind, t.rule, t.note, t.asked_by, t.asked_at, t.stopped_by, t.stopped_at, t.ended_at
      from security_batches t where t.org_id = ${tx.orgId} and exists (select 1 from security_batch_pieces p where p.org_id = t.org_id and p.batch_id = t.id and ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)})
        and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_batch_pieces: {
    columns: SECURITY_ORG_COLUMNS.security_batch_pieces,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_batch_pieces')<Row>`
      select t.org_id, t.batch_id, t.n, t.repository_id, t.packages, to_jsonb(t.findings) as findings, t.state, t.outcome, t.why, t.repair_id, t.changed_at
      from security_batch_pieces t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after, 'batch_id')}::uuid is null
        or (t.batch_id, t.n) > (${at(after, 'batch_id')}::uuid, ${after ? (after.n as number) : 0})) order by t.batch_id, t.n limit ${limit}`,
  },
  security_package_places: {
    columns: SECURITY_ORG_COLUMNS.security_package_places,
    exact: ['commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_package_places')<Row>`
      select t.org_id, t.id, t.repository_id, t.kind, t.ref_type, t.ref_name, t.commit_sha, t.read_at, t.first_read_at, t.problem, t.problem_at, t.is_cut, t.marked_by, t.created_at
      from security_package_places t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_package_files: {
    columns: SECURITY_ORG_COLUMNS.security_package_files,
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_package_files')<Row>`
      select t.org_id, t.id, t.place_id, t.path, t.ecosystem, t.problem, t.is_whole, t.packages, to_jsonb(t.owners) as owners, t.needs, t.read_at
      from security_package_files t where t.org_id = ${tx.orgId} and ${inOpenPlace(tx, open, tx.fragment`t.place_id`)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_packages: {
    columns: SECURITY_ORG_COLUMNS.security_packages,
    // names, versions and the numbers of commits are read by programs
    exact: ['name', 'version', 'git_commit'],
    page: (tx, after, limit) => tx.named('privacy.export_t_security_packages')<Row>`
      select t.org_id, t.file_id, t.ecosystem, t.name, t.version, t.asks, t.is_direct, t.is_dev, to_jsonb(t.through) as through, t.git_commit, t.is_git, t.since_at, t.is_since_least
      from security_packages t where t.org_id = ${tx.orgId} and ${open.ids === null ? tx.fragment`true` : tx.fragment`exists (select 1 from security_package_files f where f.org_id = t.org_id and f.id = t.file_id and ${inOpenPlace(tx, open, tx.fragment`f.place_id`)})`}
        and (${at(after, 'file_id')}::uuid is null or (t.file_id, t.name, t.version) > (${at(after, 'file_id')}::uuid, ${at(after, 'name')}, ${at(after, 'version')})) order by t.file_id, t.name, t.version limit ${limit}`,
  },
  security_package_notices: {
    columns: SECURITY_ORG_COLUMNS.security_package_notices,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_package_notices')<Row>`
      select t.org_id, t.advisory_id, t.severity, t.found_at, t.told_at from security_package_notices t where t.org_id = ${tx.orgId} and (${at(after, 'advisory_id')}::text is null or t.advisory_id > ${at(after, 'advisory_id')}) order by t.advisory_id limit ${limit}`,
  },
})

async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const open = await openRepositories({ db: ctx.db, git, now: () => ctx.now.getTime() }, { orgId: ctx.orgId!, userId: ctx.userId })
  for (const [table, file] of Object.entries(files(open))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open.ids !== null) ctx.note(SECURITY_EXPORT_PART, 'only the findings of repositories that the person who asked may open on the Git host, as the organisation says')
}

interface Said {
  id: string
  findingId: string
  at: Date
  what: string
  from: string | null
  to: string | null
  reason: string | null
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('security.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'security.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const page: Said[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('security.export_mine')<Said>`
          select id, finding_id as "findingId", at, what, from_state as "from", to_state as "to", reason from security_finding_events
          where org_id = ${tx.orgId} and by_user = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`,
        { name: 'security.export_mine' },
      )
      mine.push(...page.map(({ id: _, at: when, ...said }) => ({ orgId, ...said, at: when.toISOString() })))
      if (page.length < PAGE) break
      after = page.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('securityFindings', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerSecurityExportParts(git: PersonAccessDeps['git']): void {
  if (isRegistered) return
  registerExportPart('org', SECURITY_EXPORT_PART, (ctx) => orgPart(ctx, git))
  registerExportPart('personal', SECURITY_EXPORT_PART, minePart)
  isRegistered = true
}
