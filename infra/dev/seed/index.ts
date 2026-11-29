/**
 * Seeds of the local cloud stack (OPS-01 step 8). `bun run cloud:dev` runs every seed that has not
 * run on this data folder yet (marker infra/.data/seeded.json, name and version per seed), in
 * dependency order, after the host services are healthy. `cloud:reset` deletes the marker with the
 * data, so the seeds run again.
 *
 * Add a seed: write `infra/dev/seed/<name>.ts` exporting a `DevSeed`, add it to `SEEDS` below,
 * and give it one of the reserved names when it is one of them (docs/cloud/local-stack.md,
 * "Seeds"). Bump `version` to run a changed seed again on existing data. `ready` returns
 * `{ skip }` while the code the seed needs does not exist yet (for example no `organizations`
 * table before PLT-04), so the seed runs on the first start after that code lands.
 */
import type { DevServiceId } from '../../../scripts/cloud-dev/services.ts'
import { githubFixtures } from './github-fixtures.ts'
import { objectStorageBuckets } from './object-storage-buckets.ts'
import { runnerFakeLlm } from './runner-fake-llm.ts'

export interface SeedContext {
  databaseUrl: string
  apiUrl: string
  runnerUrl: string
  runnerToken: string
  /** infra/.data */
  dataDir: string
  repoRoot: string
  /** The stack's environment (infra/.env.local, resolved). */
  env: Record<string, string>
  /** `--llm=fake` (default) or `--llm=real`. */
  llm: 'fake' | 'real'
  /** `--github=fake` (default) or `--github=app`. */
  github: 'fake' | 'app'
  log(msg: string): void
}

export interface DevSeed {
  /** Stable, e.g. 'orgs-and-members'. */
  name: string
  /** Bump to run again on existing data. */
  version: number
  dependsOn?: string[]
  /** Host services the seed talks to: it waits for their health check, and is skipped when one is not running. */
  services?: DevServiceId[]
  /** Skip (with a reason) while the code it needs does not exist yet, e.g. no `organizations` table. */
  ready(ctx: SeedContext): Promise<true | { skip: string }>
  run(ctx: SeedContext): Promise<void>
}

/** Every seed, in no particular order (the runner orders them by `dependsOn`). */
export const SEEDS: DevSeed[] = [githubFixtures, runnerFakeLlm, objectStorageBuckets]

/**
 * Seed names later issues use, so everyone seeds the same data (docs/cloud/local-stack.md):
 * orgs-and-members (PLT-04), github-installation (PLT-05), workspace (PLT-07), spec-project
 * (SPC-01), spec-work-items (SPC-10), isolation-fixtures (OPS-12).
 */
export const RESERVED_SEED_NAMES = ['orgs-and-members', 'github-installation', 'workspace', 'spec-project', 'spec-work-items', 'isolation-fixtures'] as const
