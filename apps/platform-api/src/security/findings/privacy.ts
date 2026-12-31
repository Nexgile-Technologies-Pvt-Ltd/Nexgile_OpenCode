/**
 * The findings in exports (SCN-1). `tables/security_*.jsonl` of an organisation holds the whole list with its places, its history, each
 * take-in and what an agent repairs, for the repositories that whoever asked may open (access.ts); `security-findings.json` of a person holds what they said about
 * findings. A finding holds no secret: clean.ts cut each one down before it was kept.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonAccessDeps } from '../../modules/git/person-access.ts'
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

const files = (open: OpenRepositories): Record<string, TableFile> => ({
  security_findings: {
    columns: SECURITY_ORG_COLUMNS.security_findings,
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_findings')<Row>`
      select t.org_id, t.id, t.repository_id, t.area, t.kind, to_jsonb(t.cwe) as cwe, t.severity, t.is_severity_set, t.confidence, t.title, t.description, t.steps, t.proposal, t.told_by, t.path, t.start_line,
        t.end_line, t.code, t.dependency, to_jsonb(t.advisories) as advisories, t.state, t.open_state, t.state_reason, t.state_by, t.state_at, t.accepted_until::text as accepted_until, t.accepted_ends_at,
        t.assignee_id, t.first_seen_at, t.last_seen_at, t.opened_at, t.closed_at, t.version, t.changed_at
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
      select t.org_id, t.id, t.repository_id, t.source_kind, t.source_name, t.branch, t.commit_sha, t.is_whole, t.found, t.added, t.back, t.gone, t.seen_at, t.taken_at, t.taken_by
      from security_takes t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_repairs: {
    columns: SECURITY_ORG_COLUMNS.security_repairs,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_repairs')<Row>`
      select t.org_id, t.id, t.repository_id, t.thread_id, t.branch, t.asked_by, t.asked_at, t.pr_number, t.pr_url, t.ended_at, t.ended_why
      from security_repairs t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  security_repair_findings: {
    columns: SECURITY_ORG_COLUMNS.security_repair_findings,
    page: (tx, after, limit) => tx.named('privacy.export_t_security_repair_findings')<Row>`
      select t.org_id, t.repair_id, t.finding_id from security_repair_findings t where t.org_id = ${tx.orgId} and ${ofOpenFinding(tx, open)}
        and (${at(after, 'repair_id')}::uuid is null or (t.repair_id, t.finding_id) > (${at(after, 'repair_id')}::uuid, ${at(after, 'finding_id')}::uuid)) order by t.repair_id, t.finding_id limit ${limit}`,
  },
  security_settings: {
    columns: SECURITY_ORG_COLUMNS.security_settings,
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_security_settings')<Row>`select org_id, accept_needs_admin, tell_from, version, changed_by, changed_at from security_settings where org_id = ${tx.orgId}`,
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
