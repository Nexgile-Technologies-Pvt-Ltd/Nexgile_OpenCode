/**
 * CMP-3 (#2435): `company_sources.due`, once a minute: the databases of Cowork that were connected before the map was there, or while it was off, come into the list of
 * sources. With `cloud.company_map` off for an organisation nothing is written for it.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { ITSELF, takeInCowork } from './changes.ts'
import type { SourcesEnv } from './env.ts'
import { organisationsWithNewDatabases } from './store.ts'

export const SOURCES_DUE_JOB = 'company_sources.due'
const EVERY_SECONDS = 60

export async function takeInWhatIsNew(env: SourcesEnv, signal?: AbortSignal): Promise<number> {
  const orgs = (await env.db.system('company_sources.due', (tx) => organisationsWithNewDatabases(tx), { name: 'company_sources.due' })).filter(env.isOn)
  let made = 0
  for (const orgId of orgs) {
    if (signal?.aborted) break
    made += (await env.db.withOrg(orgId, (tx) => takeInCowork(env, tx, ITSELF), { name: 'company_sources.take_in_new' })).length
  }
  return made
}

export function registerCompanySourceJobs(registry: JobRegistry, envOf: () => SourcesEnv): void {
  if (registry.has(SOURCES_DUE_JOB)) return
  registry.register(SOURCES_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const made = await takeInWhatIsNew(envOf(), ctx.signal)
      if (made > 0) ctx.log.info('Databases of Cowork came into the list of sources', { event: SOURCES_DUE_JOB, made })
    },
  })
}
