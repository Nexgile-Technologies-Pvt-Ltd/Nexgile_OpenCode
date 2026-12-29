/** What a build server waits for (OPN-1): the tests of a version with their report, and the way of a release to the Runtimes. */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PIPELINE_LIMITS as L, STUDIO_RUNTIME_LIMITS, type StudioRelease, type StudioReleasePlace, type StudioReleaseProgress, type StudioReleaseStep, type StudioTestRun } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { openProject } from '../projects/service.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { releaseOf } from '../releases/service.ts'
import { runOf } from '../releases/test-runs-view.ts'

export async function testRunOf(env: ReleaseEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioTestRun> {
  await openProject(tx, projectId)
  const run = await runOf(env, tx, projectId, id)
  if (!run) throw new ApiError('not_found', 'This project has no such run of its tests.')
  return run
}

export const isRunOver = ({ state }: StudioTestRun): boolean => state === 'done' || state === 'failed' || state === 'stopped'

/** The areas of connected Runtimes that take releases, those that work with this one first, and which version of the package works in each. */
async function placesFor({ now }: Pick<ReleaseEnv, 'now'>, tx: OrgTx, { package: name, digest }: StudioRelease): Promise<StudioReleasePlace[]> {
  const since = new Date(now() - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)
  const rows = await tx.named('studio.pipeline.places')<{ id: string; name: string; area: string; isTest: boolean; isThere: boolean; version: string | null; isThis: boolean }>`
    select r.id, r.name, a.value->>'id' as area, (a.value->>'isTest')::boolean as "isTest", coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere",
      p.version, coalesce(p.digest = ${digest}, false) as "isThis"
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    left join lateral (
      select x->>'version' as version, x->>'digest' as digest from jsonb_array_elements(a.value->'active') x where x->>'package' = ${name}
      order by (x->>'digest' = ${digest}) desc limit 1
    ) p on true
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null and r.said->'takes' ? 'releases'
    order by coalesce(p.digest = ${digest}, false) desc, lower(r.name), r.id, area limit ${L.places}`
  return rows.map(({ id, name: runtime, ...place }) => ({ runtime: { id, name: runtime }, ...place }))
}

const NORMAL: readonly StudioReleaseStep[] = ['asked', 'approved', 'published', 'working']

function stepOf(release: StudioRelease, places: readonly StudioReleasePlace[]): StudioReleaseStep {
  if (release.isOutdated) return 'outdated'
  // one that is only for tests works in an area for tests, and a real one works where the real work is
  // the files of one that was signed again are the same, so whoever follows it hears where they work
  if (release.state === 'published' || release.state === 'replaced') return places.some(({ isThis, isTest }) => isThis && isTest === release.forTests) ? 'working' : 'published'
  return release.state
}

export async function progressOf(env: ReleaseEnv, tx: OrgTx, projectId: string, id: string, until: 'approved' | 'published' | 'working'): Promise<StudioReleaseProgress> {
  const release = await releaseOf(tx, projectId, id)
  const places = await placesFor(env, tx, release)
  const step = stepOf(release, places)
  const isReached = NORMAL.indexOf(step) >= NORMAL.indexOf(until)
  return { release, step, isReached, isOver: isReached || !NORMAL.includes(step), places }
}
