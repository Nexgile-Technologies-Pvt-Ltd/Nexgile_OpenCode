/** `installation.look` (daily, CTL-10): asks the update service which versions there are, while its switch is on (SYSTEM_DB_USES.md). Nothing of this installation goes there. */
import type { JobRegistry } from '../../jobs/registry.ts'
import { isClosed } from './gate.ts'
import type { Installation } from './installation.ts'

export const INSTALLATION_LOOK_JOB = 'installation.look'

export function registerInstallationJobs(registry: JobRegistry, installation: Installation, hasAddress: boolean): void {
  if (registry.has(INSTALLATION_LOOK_JOB)) return
  registry.register(INSTALLATION_LOOK_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      if (!installation.isOwn || !hasAddress || isClosed('updates')) return
      const orgs = await ctx.db.system('installation.look', (tx) => tx.named('installation.look_orgs')<{ id: string }>`select id from organizations where deleted_at is null and not personal order by created_at limit 1`, { name: 'installation.look_orgs' })
      for (const { id } of orgs) await installation.look(id)
    },
  })
}
