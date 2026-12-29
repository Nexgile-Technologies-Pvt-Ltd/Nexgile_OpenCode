/** Where a database for tests can be asked (DAT-4): the connected Runtimes whose settings take it, and why the others have none. */
import { writingModels } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RUNTIME_LIMITS, STUDIO_TABLES_LIMITS as L, type StudioDatabase, type StudioTablesPlaces } from '@nexgile/platform-client'
import { LINK_OF } from '../runtimes/orders.ts'

type Env = { now(): number }

export async function databasesOf({ now }: Env, tx: OrgTx): Promise<StudioDatabase[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  const rows = await tx.named('studio.tables.places')<StudioDatabase>`
    select r.id as "runtimeId", r.name as runtime, a.value->>'id' as area, d.value as connection, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere",
      case when jsonb_typeof(a.value->'models') = 'array' then a.value->'models' else '[]'::jsonb end as models
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(a.value->'databases') = 'array' then a.value->'databases' else '[]'::jsonb end) d
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.link >= ${LINK_OF.tables} and r.said->'takes' ? 'tables' and (a.value->>'isTest')::boolean
    order by lower(r.name), r.id, area, connection limit ${L.places}`
  return rows.map((row) => ({ ...row, models: writingModels(row.models) }))
}

export async function othersOf(tx: OrgTx, databases: readonly StudioDatabase[]): Promise<StudioTablesPlaces['others']> {
  const with_ = new Set(databases.map(({ runtimeId }) => runtimeId))
  const rows = await tx.named('studio.tables.others')<{ runtimeId: string; runtime: string; isOld: boolean; takes: boolean }>`
    select r.id as "runtimeId", r.name as runtime, coalesce(r.link, 0) < ${LINK_OF.tables} as "isOld", coalesce(r.said->'takes' ? 'tables', false) as takes
    from studio_runtimes r where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null order by lower(r.name), r.id limit ${L.places}`
  return rows.filter(({ runtimeId }) => !with_.has(runtimeId)).map(({ runtimeId, runtime, isOld, takes }) => ({ runtimeId, runtime, why: isOld ? 'too_old' : takes ? 'no_database' : 'not_taken' }))
}
