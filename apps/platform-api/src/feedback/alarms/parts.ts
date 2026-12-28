/**
 * Which parts of the system's design an alarm is about (BTN-4): the ones with its service's name. Monitoring writes `payment-svc`
 * where the design says "Payment service", so names are compared by their letters and digits, without the word for "service"
 * at the end.
 */
import type { OrgTx } from '@nexgile/db'
import { buildMap, nameKey } from '../../specs/design-map/build.ts'
import { readMap } from '../../specs/design-map/read.ts'

/** Parts an alarm names at most. */
export const PARTS = 5
/** A name of one or two letters stands in too many others. */
const KEY_CHARS = 3

export function serviceKey(name: string): string {
  const key = nameKey(name)
  const short = key.replace(/(?:micro)?(?:service|svc)$/, '')
  return short.length >= KEY_CHARS ? short : key
}

/** Where the code of one part lies: a folder or a file of a repository (`owner/name`; null: any of the project's). */
export interface Place {
  repository: string | null
  path: string
}

/** The names of the parts with each service's name, by the service's key; the documents about a part first. */
export async function partNames(tx: OrgTx, projectId: string, services: ReadonlyArray<string | null>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const s of services) if (s) out.set(serviceKey(s), [])
  if (out.size === 0) return out
  const rows = await tx.named('feedback.alarm_parts')<{ name: string }>`
    select n.name from (
      select left(d.title, 200) as name, 0 as rank, d.created_at as at from spec_documents d
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.design_scope in ('service', 'module')
        and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
      union all
      select left(coalesce(c.details ->> 'title', c.name), 200), 1, d.created_at from spec_design_components c
        join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null and d.retired_at is null and d.code_release_id is null
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.kind = 'component'
    ) n order by n.rank, n.at, n.name limit 5000`
  for (const { name } of rows) {
    const found = out.get(serviceKey(name))
    if (found && found.length < PARTS && !found.some((f) => nameKey(f) === nameKey(name))) found.push(name)
  }
  return out
}

/** Where the code of each service lies, by the service's key, as the map of the system says it. */
export async function codeOfServices(tx: OrgTx, projectId: string, keys: ReadonlySet<string>): Promise<Map<string, Place[]>> {
  const out = new Map<string, Place[]>()
  for (const box of buildMap(await readMap(tx, projectId, { integrations: false, oddities: false })).boxes) {
    for (const key of new Set([box.name, box.component, box.own?.name].flatMap((n) => (n ? [serviceKey(n)] : [])))) {
      if (keys.has(key)) out.set(key, [...(out.get(key) ?? []), ...box.code])
    }
  }
  return out
}
