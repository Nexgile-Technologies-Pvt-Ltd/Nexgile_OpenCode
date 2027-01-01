/**
 * USE-6 (#2470) in exports. An organisation gets who watches which numbers of the company map, who hears of it, what each look found, and how the goals of workstreams stand that
 * these numbers measure. A person gets in `map-watched-numbers.json` the numbers
 * that they watch with their looks, the goals that they set, and how many watches of other people name them: whose those are, and of what, is theirs.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { WATCHED_ORG_COLUMNS } from './export-columns.ts'

export const WATCHED_EXPORT_PART = 'company-map-watched-numbers'
const PAGE = 500

type Row = Record<string, unknown>
const at = (after: Row | null) => (after?.id as string | undefined) ?? null

const FILES: Record<keyof typeof WATCHED_ORG_COLUMNS, TableFile> = {
  company_map_number_watches: {
    columns: WATCHED_ORG_COLUMNS.company_map_number_watches,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_number_watches')<Row>`
      select org_id, id, person_id, number_id, days, rule, rule_limit, least_rows, twice, quiet_days, hourly, to_jsonb(week_days) as week_days, month_day, minute, time_zone, tells_me, last_value, told_at, answered_at, paused, next_at, version, created_at, updated_at, rule_at
      from company_map_number_watches where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_map_number_hears: {
    columns: WATCHED_ORG_COLUMNS.company_map_number_hears,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_number_hears')<Row>`
      select org_id, id, watch_id, user_id, room_id from company_map_number_hears where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_map_number_goals: {
    columns: WATCHED_ORG_COLUMNS.company_map_number_goals,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_number_goals')<Row>`
      select org_id, id, workspace_id, project_id, goal_id, version, workstream, slug, person_id, way, target, until::text as until, unit, is_paused, number_id, days, first_value, value, from_day::text as from_day, to_day::text as to_day, measured_at, message, created_at, updated_at
      from company_map_number_goals where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_map_number_looks: {
    columns: WATCHED_ORG_COLUMNS.company_map_number_looks,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_number_looks')<Row>`
      select org_id, id, watch_id, due_at, state, from_day::text as from_day, to_day::text as to_day, value, before, behind::float8 as behind, sources, message, tries, ended_at, created_at
      from company_map_number_looks where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [name, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${name}`, await writeTableFile(ctx, name, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('company_map.watched_export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'company_map.watched_export_orgs' },
  )
  const watched: object[] = []
  const looks: object[] = []
  const goals: object[] = []
  const toldByOthers: Array<{ org_id: string; watches: number }> = []
  const opts = { name: 'company_map.watched_export', userId: ctx.userId }
  for (const { id: orgId } of orgs) {
    watched.push(...(await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.watched_export_watches')<Row>`
      select org_id, id, person_id, number_id, days, rule, rule_limit, least_rows, twice, quiet_days, hourly, to_jsonb(week_days) as week_days, month_day, minute, time_zone, tells_me, paused, created_at, updated_at
      from company_map_number_watches where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by id`, opts)).map((row) => ({ ...row })))
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.watched_export_looks')<{ id: string }>`
        select l.org_id, l.id, l.watch_id, l.due_at, l.state, l.from_day::text as from_day, l.to_day::text as to_day, l.value, l.before, l.behind::float8 as behind, l.sources, l.message, l.ended_at
        from company_map_number_looks l join company_map_number_watches w on w.org_id = l.org_id and w.id = l.watch_id
        where l.org_id = ${tx.orgId} and w.person_id = ${ctx.userId} and (${after}::uuid is null or l.id > ${after}::uuid) order by l.id limit ${PAGE}`, opts)
      looks.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
    goals.push(...(await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.watched_export_goals')<Row>`
      select org_id, id, workspace_id, workstream, person_id, way, target, until::text as until, unit, is_paused, number_id, days, first_value, value, from_day::text as from_day, to_day::text as to_day, measured_at, message
      from company_map_number_goals where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by id`, opts)).map((row) => ({ ...row })))
    const [others] = await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.watched_export_told')<{ n: number }>`select count(*)::int as n from company_map_number_hears where org_id = ${tx.orgId} and user_id = ${ctx.userId}`, opts)
    if (others!.n > 0) toldByOthers.push({ org_id: orgId, watches: others!.n })
  }
  ctx.archive.addRedactedJson('map-watched-numbers.json', { watched, looks, goals, toldByOthers })
  ctx.count('mapWatchedNumbers', watched.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerWatchedNumberExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', WATCHED_EXPORT_PART, orgPart)
  registerExportPart('personal', WATCHED_EXPORT_PART, minePart)
  isRegistered = true
}
