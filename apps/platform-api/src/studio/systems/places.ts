/** Which systems can say what fields the company has (CNX-8): the connected Runtimes whose settings take the question, and why the others have none. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RUNTIME_LIMITS, STUDIO_SYSTEMS_LIMITS as L, type StudioSystem, type StudioSystemsPlaces } from '@nexgile/platform-client'
import { LINK_OF } from '../runtimes/orders.ts'

export async function systemsOf({ now }: { now(): number }, tx: OrgTx): Promise<StudioSystem[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  return await tx.named('studio.systems.places')<StudioSystem>`
    select r.id as "runtimeId", r.name as runtime, a.value->>'id' as area, s.value->>'connection' as connection, s.value->>'app' as app,
      case when jsonb_typeof(s.value->'choices') = 'array' then s.value->'choices' else '[]'::jsonb end as choices, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere"
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
      cross join lateral jsonb_array_elements(case when jsonb_typeof(a.value->'systems') = 'array' then a.value->'systems' else '[]'::jsonb end) s
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.link >= ${LINK_OF.fields} and r.said->'takes' ? 'fields' and (a.value->>'isTest')::boolean
    order by lower(r.name), r.id, area, connection limit ${L.places}`
}

export async function othersOf(tx: OrgTx, systems: readonly StudioSystem[]): Promise<StudioSystemsPlaces['others']> {
  const with_ = new Set(systems.map(({ runtimeId }) => runtimeId))
  const rows = await tx.named('studio.systems.others')<{ runtimeId: string; runtime: string; isOld: boolean; takes: boolean }>`
    select r.id as "runtimeId", r.name as runtime, coalesce(r.link, 0) < ${LINK_OF.fields} as "isOld", coalesce(r.said->'takes' ? 'fields', false) as takes
    from studio_runtimes r where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null order by lower(r.name), r.id limit ${L.places}`
  return rows.filter(({ runtimeId }) => !with_.has(runtimeId)).map(({ runtimeId, runtime, isOld, takes }) => ({ runtimeId, runtime, why: isOld ? 'too_old' : takes ? 'no_system' : 'not_taken' }))
}
