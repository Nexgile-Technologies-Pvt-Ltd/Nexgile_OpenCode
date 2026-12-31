/** Where a package works now, and what a program needs to call it there (TLK-3, docs/agents/ready-code.md). It is what the connected Runtimes have said of themselves; Studio asks none. */
import type { StudioLinkPrograms } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PIPELINE_LIMITS as L, STUDIO_RUNTIME_LIMITS, type StudioPlaceForPrograms } from '@nexgile/platform-client'
import { openProject } from '../projects/service.ts'
import type { ReleaseEnv } from '../releases/env.ts'

interface Row extends Pick<StudioPlaceForPrograms, 'isThere' | 'area' | 'isTest' | 'package' | 'version' | 'address'> {
  id: string
  name: string
  projectId: string
  projectVersion: number
  programs: StudioLinkPrograms | null
}

export async function usedIn({ now }: Pick<ReleaseEnv, 'now'>, tx: OrgTx, projectId: string): Promise<StudioPlaceForPrograms[]> {
  await openProject(tx, projectId)
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  const rows = await tx.named('studio.pipeline.used_in')<Row>`
    select r.id, r.name, coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere", r.console_address as address, a.value->>'id' as area, (a.value->>'isTest')::boolean as "isTest",
      x.value->>'package' as package, x.value->>'version' as version, s.project_id as "projectId", s.project_version as "projectVersion", n.programs
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a cross join lateral jsonb_array_elements(a.value->'active') x
    cross join lateral (
      select l.project_id, l.project_version from studio_releases l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id and p.deleted_at is null
      where l.org_id = r.org_id and l.digest = x.value->>'digest' and l.state in ('published', 'replaced', 'taken_back')
        and coalesce(p.branch_of, p.id) = (select coalesce(o.branch_of, o.id) from studio_projects o where o.org_id = l.org_id and o.id = ${projectId})
      order by l.published_at desc, l.id desc limit 1
    ) s
    left join studio_runtime_areas n on n.org_id = r.org_id and n.runtime_id = r.id and n.area = a.value->>'id'
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null
    order by "isTest", lower(r.name), r.id, area limit ${L.places}`
  return rows.map(({ id, name, projectId, projectVersion, programs, ...place }) => ({
    runtime: { id, name }, ...place, files: { projectId, version: projectVersion },
    programs: programs && { has: programs.has, open: programs.open.filter((one) => one.package === place.package).map(({ kind, name, address }) => ({ kind, name, address })) },
  }))
}
