/**
 * Large test data for the work item views (SPC-11 step 10). Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-work-items.ts --org <orgId or slug> --project <KEY> --items <n> --seed <number>
 *
 * Makes the project when the organisation has none with that key (owned by the organisation's first owner), one phase
 * per 500 items (2 to 12), then `--items` work items with statuses, priorities, types, labels, dates and dependencies,
 * the same for the same `--seed`. Everything goes through the service functions inside the organisation's `withOrg`
 * (no HTTP), so activity, history and audit rows are written as the product writes them. The views' integration test
 * calls the same `seedLargeProject` in process. It refuses to run unless NEXGILE_ENV is `development` or `test`, which
 * is checked before the database is opened. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or
 * failed, 2 for usage.
 */
import { SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig, type PlatformConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { ApiError } from '../src/http/errors.ts'
import { createLogger } from '../src/observability/logger.ts'
import { findSeedOrg, seedLargeProject } from '../src/specs/work-items/seed-large.ts'

export const SEED_WORK_ITEMS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-work-items.ts --org <orgId or slug> --project <KEY> --items <n> --seed <number>`

/** The most items one run makes: SPC-10's limit of work items in a project. */
export const SEED_MAX_ITEMS = 20_000

export interface SeedWorkItemsArgs {
  org: string
  projectKey: string
  items: number
  seed: number
}

export class SeedWorkItemsUsageError extends Error {
  override readonly name = 'SeedWorkItemsUsageError'
}

const FLAGS = ['--org', '--project', '--items', '--seed']

export function parseSeedWorkItemsArgs(argv: readonly string[]): SeedWorkItemsArgs {
  const opts = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    const eq = arg.indexOf('=')
    const flag = eq > 0 ? arg.slice(0, eq) : arg
    if (!FLAGS.includes(flag)) throw new SeedWorkItemsUsageError(`unknown option "${flag.slice(0, 40)}"`)
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i]
    if (value === undefined || (eq < 0 && value.startsWith('--'))) throw new SeedWorkItemsUsageError(`${flag} needs a value`)
    if (opts.has(flag)) throw new SeedWorkItemsUsageError(`${flag} is given twice`)
    opts.set(flag, value)
  }
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedWorkItemsUsageError('--org needs the organisation id or slug')
  const projectKey = opts.get('--project')
  if (!projectKey || !SPEC_PROJECT_KEY_PATTERN.test(projectKey)) throw new SeedWorkItemsUsageError('--project needs a key of 2 to 6 capital letters or digits, starting with a letter')
  const items = Number(opts.get('--items'))
  if (!Number.isInteger(items) || items < 1 || items > SEED_MAX_ITEMS) throw new SeedWorkItemsUsageError(`--items needs a whole number from 1 to ${SEED_MAX_ITEMS}`)
  const seedRaw = opts.get('--seed') ?? '1'
  const seed = Number(seedRaw)
  if (!/^\d{1,10}$/.test(seedRaw) || seed > 0xffffffff) throw new SeedWorkItemsUsageError('--seed needs a whole number from 0 to 4294967295')
  return { org, projectKey, items, seed }
}

/**
 * The script's pools: it writes one statement at a time, so a few connections each are plenty. With the API's 20 per
 * pool one run held 30 to 40 connections, and two runs at once (the web e2e's board and roadmap tests seed 5,000 items
 * each, on two workers) next to the running API passed PostgreSQL's 100: "sorry, too many clients already".
 */
export const SEED_POOL_MAX = 4

/** `config` with the script's smaller pools. */
export function seedDatabaseConfig(config: PlatformConfig): PlatformConfig {
  return { ...config, database: { ...config.database, poolMax: Math.min(config.database.poolMax, SEED_POOL_MAX) } }
}

/** The environments the script runs in; anything else (staging, production, a typo) is refused. */
const ALLOWED_ENVS = ['development', 'test']

export async function runSeedWorkItemsScript(argv: readonly string[], options: { env?: Record<string, string | undefined>; io?: { out(line: string): void; err(line: string): void } } = {}): Promise<number> {
  const env = options.env ?? process.env
  const io = options.io ?? { out: (l) => console.log(l), err: (l) => console.error(l) }
  const nexgileEnv = env.NEXGILE_ENV ?? 'development'
  if (!ALLOWED_ENVS.includes(nexgileEnv)) {
    io.err(`seed-work-items.ts: refused: NEXGILE_ENV is ${nexgileEnv.slice(0, 40)}; this script makes test data in development and test only`)
    return 1
  }
  let args: SeedWorkItemsArgs
  try {
    args = parseSeedWorkItemsArgs(argv)
  } catch (e) {
    if (e instanceof SeedWorkItemsUsageError) {
      io.err(`seed-work-items.ts: ${e.message}\n${SEED_WORK_ITEMS_USAGE}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`seed-work-items.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(seedDatabaseConfig(config))
  } catch {
    io.err('seed-work-items.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const orgId = await findSeedOrg(db, args.org)
    if (!orgId) {
      io.err(`seed-work-items.ts: no organisation ${args.org}; nothing was made`)
      return 1
    }
    const result = await seedLargeProject(db, { audit: createAuditSink({ db, env: config.env, logger }), now: Date.now }, { orgId, projectKey: args.projectKey, items: args.items, seed: args.seed })
    io.out(JSON.stringify({ orgId, ...result, seconds: Math.round(result.seconds * 10) / 10 }))
    return 0
  } catch (e) {
    if (e instanceof ApiError) {
      io.err(`seed-work-items.ts: ${e.message} (${e.code}); items made before this stay`)
      return 1
    }
    throw e
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runSeedWorkItemsScript(process.argv.slice(2)))
