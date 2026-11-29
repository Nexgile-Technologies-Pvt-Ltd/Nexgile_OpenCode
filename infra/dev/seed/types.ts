/**
 * The seed interface of the local cloud stack (OPS-01 step 8), in a file of its own so a seed can be imported
 * (by its integration test, for example) without loading every other seed. `index.ts` re-exports both types.
 */
import type { DevServiceId } from '../../../scripts/cloud-dev/services.ts'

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
