/**
 * The incidents in exports (AUT-6). `tables/incident*.jsonl` of an organisation hold them for the repositories that whoever asked may open, and the agents without the address of
 * their webhook, which is a secret; `incidents.json` of a person holds what they did with incidents.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonAccessDeps } from '../modules/repository-rights/person-access.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { type OpenRepositories, openOf } from '../security/findings/access.ts'
import { INCIDENT_ORG_COLUMNS } from './export-columns.ts'
import { uuidArray } from './store.ts'
import { repositoriesOfIncidents } from './view.ts'

export const INCIDENT_EXPORT_PART = 'incidents'
const MINE_FILE = 'incidents.json'
const PAGE = 1_000

type Row = Record<string, unknown>
const after = (row: Row | null | undefined, column = 'id'): string | null => (row?.[column] as string | undefined) ?? null

function files(open: OpenRepositories): Record<keyof typeof INCIDENT_ORG_COLUMNS, TableFile> {
  const isOpen = (tx: OrgTx) => (open.ids === null ? tx.fragment`true` : tx.fragment`i.repository_ids <@ ${uuidArray(open.ids)}::uuid[]`)
  return {
    incident_agents: {
      columns: INCIDENT_ORG_COLUMNS.incident_agents,
      page: (tx, last, limit) => tx.named('privacy.export_t_incident_agents')<Row>`
        select i.org_id, i.id, i.name, i.is_on, i.on_since, i.project_ids, i.tools, i.severities, i.services, i.environments, i.workspace_id, i.repository_ids, i.sources, i.read_commands, i.note, i.tell, i.tell_host, i.room_id,
          i.may_repair, i.budget_usd::float8 as budget_usd, i.per_day, i.time_zone, i.acts_for, i.problem, i.problem_at, i.version, i.created_by, i.created_at, i.changed_at
        from incident_agents i where i.org_id = ${tx.orgId} and ${isOpen(tx)} and (${after(last)}::uuid is null or i.id > ${after(last)}::uuid) order by i.id limit ${limit}`,
    },
    incidents: {
      columns: INCIDENT_ORG_COLUMNS.incidents,
      pageRows: 100,
      page: (tx, last, limit) => tx.named('privacy.export_t_incidents')<Row>`
        select i.org_id, i.id, i.number, i.agent_id, i.project_id, i.title, i.service, i.environment, i.severity, i.tool, i.is_storm, i.repository_ids, i.state, i.why, i.began_at, i.first_alarm_at, i.last_alarm_at, i.over_at, i.round, i.begun_at,
          i.thread_id, i.report, i.report_at, i.reports, i.says, i.said_at, i.repair_state, i.repair_why, i.repair_round, i.repair_thread_id, i.repair_by, i.repair_number, i.repair_url, i.draft, i.draft_version, i.draft_at, i.draft_by,
          i.version, i.created_at, i.changed_at
        from incidents i where i.org_id = ${tx.orgId} and ${isOpen(tx)} and (${after(last)}::uuid is null or i.id > ${after(last)}::uuid) order by i.id limit ${limit}`,
    },
    incident_alarms: {
      columns: INCIDENT_ORG_COLUMNS.incident_alarms,
      page: (tx, last, limit) => tx.named('privacy.export_t_incident_alarms')<Row>`
        select k.org_id, k.incident_id, k.item_id, k.added_at, k.seen_times, k.seen_state, k.seen_began_at, k.is_current from incident_alarms k join incidents i on i.org_id = k.org_id and i.id = k.incident_id
        where k.org_id = ${tx.orgId} and ${isOpen(tx)} and (${after(last, 'item_id')}::uuid is null or (k.incident_id, k.item_id) > (${after(last, 'incident_id')}::uuid, ${after(last, 'item_id')}::uuid)) order by k.incident_id, k.item_id limit ${limit}`,
    },
    incident_events: {
      columns: INCIDENT_ORG_COLUMNS.incident_events,
      page: (tx, last, limit) => tx.named('privacy.export_t_incident_events')<Row>`
        select e.org_id, e.id, e.incident_id, e.at, e.kind, e.data, e.by_user from incident_events e join incidents i on i.org_id = e.org_id and i.id = e.incident_id
        where e.org_id = ${tx.orgId} and ${isOpen(tx)} and (${after(last)}::uuid is null or e.id > ${after(last)}::uuid) order by e.id limit ${limit}`,
    },
    incident_messages: {
      columns: INCIDENT_ORG_COLUMNS.incident_messages,
      page: (tx, last, limit) => tx.named('privacy.export_t_incident_messages')<Row>`
        select m.org_id, m.id, m.incident_id, m.kind, m.n, m.place, m.content, m.state, m.problem, m.tries, m.wanted_at, m.sent_at from incident_messages m join incidents i on i.org_id = m.org_id and i.id = m.incident_id
        where m.org_id = ${tx.orgId} and ${isOpen(tx)} and (${after(last)}::uuid is null or m.id > ${after(last)}::uuid) order by m.id limit ${limit}`,
    },
  }
}

async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const ids = await ctx.db.withOrg(ctx.orgId!, repositoriesOfIncidents, { name: 'incidents.export_repositories' })
  const open = await openOf({ db: ctx.db, git, now: () => ctx.now.getTime() }, { orgId: ctx.orgId!, userId: ctx.userId }, ids)
  for (const [table, file] of Object.entries(files(open))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open.ids !== null) ctx.note(INCIDENT_EXPORT_PART, 'only the incidents of repositories that the person who asked may open on the Git host, as the organisation says')
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('incidents.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'incidents.export_orgs' },
  )
  const mine: Row[] = []
  for (const { id: orgId } of orgs) {
    for (let last: string | null = null; ; ) {
      const page: Row[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('incidents.export_mine')<Row>`
          select org_id, id, incident_id, at, kind from incident_events where org_id = ${tx.orgId} and by_user = ${ctx.userId} and (${last}::uuid is null or id > ${last}::uuid) order by id limit ${PAGE}`,
        { name: 'incidents.export_mine' },
      )
      mine.push(...page)
      if (page.length < PAGE) break
      last = page.at(-1)!.id as string
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('incidents', mine.length)
}

let isRegistered = false
/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerIncidentExportParts(git: PersonAccessDeps['git']): void {
  if (isRegistered) return
  registerExportPart('org', INCIDENT_EXPORT_PART, (ctx) => orgPart(ctx, git))
  registerExportPart('personal', INCIDENT_EXPORT_PART, minePart)
  isRegistered = true
}
