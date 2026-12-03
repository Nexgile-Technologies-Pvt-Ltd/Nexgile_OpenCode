/**
 * OPS-10 step 2: print this environment's launch status as JSON, the same answer as the operator route
 * `GET /internal/v1/ops/launch-status` (src/admin/launch-status.ts), for `bun run launch:check --status-file <file>`.
 *
 * Staging and production run it as a one-off task of the current platform-api image with the service's own
 * environment, as migrations run (OPS-03), from its WORKDIR apps/platform-api so the root bunfig.toml preload does
 * not load:
 *
 *   bun scripts/launch-status.ts > status.json
 *
 * Locally, with DATABASE_URL unset, it reads OPS-01's infra/.env.local as `bun run admin` does. The JSON goes to
 * stdout and holds counts, never a name, an email address or an id; errors go to stderr. Exit code 0 with the status,
 * 1 when the configuration, the database or the feature flags cannot be read.
 */
import { LEGAL_VERSIONS } from '@nexgile/platform-client'
import { LaunchStatus } from '@nexgile/platform-client/internal'
import type { Db } from '@nexgile/db'
import { adminEnv } from '../src/admin/cli.ts'
import { buildLaunchStatus, LaunchStatusUnavailable } from '../src/admin/launch-status.ts'
import { ConfigError, loadConfig, type PlatformConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import { createLogger } from '../src/observability/logger.ts'

export interface LaunchStatusIo {
  out(text: string): void
  err(text: string): void
}

export interface RunLaunchStatusOptions {
  io?: LaunchStatusIo
  /** A database to use instead of DATABASE_URL's (tests). */
  db?: Db
  /** A configuration to use instead of reading the environment (tests). */
  config?: PlatformConfig
}

const STD_IO: LaunchStatusIo = { out: (t) => process.stdout.write(`${t}\n`), err: (t) => process.stderr.write(`${t}\n`) }

/** Prints the launch status; resolves with the exit code. */
export async function runLaunchStatus(env: Record<string, string | undefined> = process.env, options: RunLaunchStatusOptions = {}): Promise<number> {
  const io = options.io ?? STD_IO
  let config: PlatformConfig
  try {
    config = options.config ?? loadConfig(adminEnv(env))
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e
    io.err(e.message)
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db: Db
  try {
    db = options.db ?? (await connectDatabase(config))
  } catch {
    io.err('launch-status: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const flags = new FlagService({ env: config.env, source: dbFlagSource(db), logger })
    const status = LaunchStatus.parse(await buildLaunchStatus({ config, db, flags, legal: { versions: LEGAL_VERSIONS } }))
    io.out(JSON.stringify(status, null, 2))
    return 0
  } catch (e) {
    if (e instanceof LaunchStatusUnavailable) {
      io.err(`launch-status: ${e.message}`)
      return 1
    }
    throw e
  } finally {
    if (!options.db) await db.close()
  }
}

if (import.meta.main) process.exit(await runLaunchStatus())
