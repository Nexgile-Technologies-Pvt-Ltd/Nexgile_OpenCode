/**
 * The functions that see all areas. They are the only ones without an area, and `src/store/__tests__/areas.integration.ts` lists
 * each of them: a new one is added there by hand, with its reason.
 */
import { toArea, type AreaRow } from './areas.ts'
import { sqlOf, type AdminTx } from './internal.ts'
import type { Json } from './values.ts'

/** Makes an area, or changes its name, zone and settings: they come from the settings of the installation at each start. */
export async function putArea(tx: AdminTx, area: { id: string; name: string; timeZone: string; settings?: Json; at: Date }): Promise<void> {
  const settings = JSON.stringify(area.settings ?? {})
  await sqlOf(tx)`
    insert into areas (id, name, time_zone, settings, created_at) values (${area.id}, ${area.name}, ${area.timeZone}, ${settings}::text::jsonb, ${area.at})
    on conflict (id) do update set name = excluded.name, time_zone = excluded.time_zone, settings = excluded.settings, closed_at = null
      where (areas.name, areas.time_zone, areas.settings) is distinct from (excluded.name, excluded.time_zone, excluded.settings) or areas.closed_at is not null`
}

/** Nothing new starts in a closed area. Its record stays. */
export async function closeArea(tx: AdminTx, areaId: string, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update areas set closed_at = ${at} where id = ${areaId} and closed_at is null returning id`).length > 0
}

export async function listAreas(tx: AdminTx): Promise<AreaRow[]> {
  return (await sqlOf(tx)<Parameters<typeof toArea>[0]>`
    select id, name, time_zone as "timeZone", settings::text as settings, created_at as "createdAt", closed_at as "closedAt" from areas order by id`).map(toArea)
}
