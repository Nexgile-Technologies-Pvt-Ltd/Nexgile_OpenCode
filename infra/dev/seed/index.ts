/**
 * Seeds of the local cloud stack (OPS-01 step 8). `bun run cloud:dev` runs every seed that has not
 * run on this data folder yet (marker infra/.data/seeded.json, name and version per seed), in
 * dependency order: the seeds with `phase: 'backing'` before the host services start (data a
 * service needs at startup, such as PLT-17's buckets), the others after the host services are
 * healthy. `cloud:reset` deletes the marker with the data, so the seeds run again.
 *
 * Add a seed: write `infra/dev/seed/<name>.ts` exporting a `DevSeed`, add it to `SEEDS` below,
 * and give it one of the reserved names when it is one of them (docs/cloud/local-stack.md,
 * "Seeds"). Bump `version` to run a changed seed again on existing data. `ready` returns
 * `{ skip }` while the code the seed needs does not exist yet (for example no `organizations`
 * table before PLT-04), so the seed runs on the first start after that code lands.
 */
import { backupBucket } from './backup-bucket.ts'
import { githubFixtures } from './github-fixtures.ts'
import { githubInstallation } from './github-installation.ts'
import { isolationFixtures } from './isolation-fixtures.ts'
import { objectStorageBuckets } from './object-storage-buckets.ts'
import { orgsAndMembers } from './orgs-and-members.ts'
import { releaseSite } from './release-site.ts'
import { runnerFakeLlm } from './runner-fake-llm.ts'
import { specProject } from './spec-project.ts'
import { specWorkItems } from './spec-work-items.ts'
import type { DevSeed } from './types.ts'

export type { DevSeed, SeedContext, SeedPhase } from './types.ts'

/**
 * Every seed. The runner orders them by `dependsOn`, and keeps this order among equals: `spec-project` comes after
 * `github-installation` so it can connect the seeded repository.
 */
export const SEEDS: DevSeed[] = [githubFixtures, runnerFakeLlm, objectStorageBuckets, releaseSite, backupBucket, orgsAndMembers, githubInstallation, specProject, specWorkItems, isolationFixtures]

/**
 * Seed names later issues use, so everyone seeds the same data (docs/cloud/local-stack.md):
 * orgs-and-members (PLT-04), github-installation (PLT-05), workspace (PLT-07), spec-project
 * (SPC-01), spec-work-items (SPC-10), isolation-fixtures (OPS-12).
 */
export const RESERVED_SEED_NAMES = ['orgs-and-members', 'github-installation', 'workspace', 'spec-project', 'spec-work-items', 'isolation-fixtures'] as const
