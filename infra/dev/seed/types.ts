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

/** `backing`: before the host services start; `services`: after they are healthy. */
export type SeedPhase = 'backing' | 'services'

export interface DevSeed {
  /** Stable, e.g. 'orgs-and-members'. */
  name: string
  /** Bump to run again on existing data. */
  version: number
  dependsOn?: string[]
  /** Host services the seed talks to: it waits for their health check, and is skipped when one is not running. */
  services?: DevServiceId[]
  /**
   * When it runs. `'services'` (default): after the host services are healthy. `'backing'`: right after the
   * containers and the migrations, before any host service starts, for data a host service needs at
   * startup (platform-api stops without PLT-17's buckets). A backing seed may use only the containers:
   * it declares no `services` and depends on no seed that runs after the host services.
   */
  phase?: SeedPhase
  /** Skip (with a reason) while the code it needs does not exist yet, e.g. no `organizations` table. */
  ready(ctx: SeedContext): Promise<true | { skip: string }>
  /**
   * Optional, for a seed that is safe to run again: whether the data it made on an earlier start is still there.
   * Asked only when the marker says the seed ran at this version; `false` (or a throw) runs it again. The marker
   * outlives data removed outside `cloud:reset`, for example `docker volume rm nexgile-dev_s3data` or
   * `docker volume prune`, and without this check the seed would stay skipped.
   */
  present?(ctx: SeedContext): Promise<boolean>
  run(ctx: SeedContext): Promise<void>
}
