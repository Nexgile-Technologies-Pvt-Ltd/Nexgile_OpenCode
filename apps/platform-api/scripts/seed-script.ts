/**
 * What the scripts that fill a development database have in common (`seed-work-items.ts`, `seed-large-product.ts`): they run
 * only where NEXGILE_ENV is `development` or `test`, which is checked before the database is opened, with small pools, and
 * print one JSON line. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import type { Db } from '@nexgile/db'
import { createAuditSink, type AuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig, type PlatformConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { ApiError } from '../src/http/errors.ts'
import { createLogger } from '../src/observability/logger.ts'
import { findSeedOrg } from '../src/specs/work-items/seed-large.ts'

export class SeedUsageError extends Error {
  override readonly name: string = 'SeedUsageError'
}

/** `--flag value` or `--flag=value`, each at most once. */
export function flagsOf(argv: readonly string[], known: readonly string[], fail: (message: string) => Error = (message) => new SeedUsageError(message)): Map<string, string> {
  const opts = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    const eq = arg.indexOf('=')
    const flag = eq > 0 ? arg.slice(0, eq) : arg
    if (!known.includes(flag)) throw fail(`unknown option "${flag.slice(0, 40)}"`)
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i]
    if (value === undefined || (eq < 0 && value.startsWith('--'))) throw fail(`${flag} needs a value`)
    if (opts.has(flag)) throw fail(`${flag} is given twice`)
    opts.set(flag, value)
  }
  return opts
}

/**
 * The script's pools: it writes a few statements at a time, so a few connections each are plenty. With the API's 20 per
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

export interface SeedRunOptions {
  env?: Record<string, string | undefined>
  io?: { out(line: string): void; err(line: string): void }
}

export interface SeedScript<A extends { org: string }> {
  /** The file, before each message. */
  name: string
  usage: string
  parse(argv: readonly string[]): A
  /** What stays when it stopped in the middle. */
  stays: string
  run(db: Db, tools: { audit: AuditSink; config: PlatformConfig }, orgId: string, args: A): Promise<object>
}

export async function runSeedScript<A extends { org: string }>(script: SeedScript<A>, argv: readonly string[], options: SeedRunOptions = {}): Promise<number> {
  const env = options.env ?? process.env
  const io = options.io ?? { out: (l) => console.log(l), err: (l) => console.error(l) }
  const say = (message: string) => io.err(`${script.name}: ${message}`)
  const nexgileEnv = env.NEXGILE_ENV ?? 'development'
  if (!ALLOWED_ENVS.includes(nexgileEnv)) {
    say(`refused: NEXGILE_ENV is ${nexgileEnv.slice(0, 40)}; this script makes test data in development and test only`)
    return 1
  }
  let args: A
  try {
    args = script.parse(argv)
  } catch (e) {
    if (e instanceof SeedUsageError) {
      say(`${e.message}\n${script.usage}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      say(e.message)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(seedDatabaseConfig(config))
  } catch {
    say('cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const orgId = await findSeedOrg(db, args.org)
    if (!orgId) {
      say(`no organisation ${args.org}; nothing was made`)
      return 1
    }
    io.out(JSON.stringify({ orgId, ...(await script.run(db, { audit: createAuditSink({ db, env: config.env, logger }), config }, orgId, args)) }))
    return 0
  } catch (e) {
    if (e instanceof ApiError) {
      say(`${e.message} (${e.code}); ${script.stays}`)
      return 1
    }
    throw e
  } finally {
    await db.close()
  }
}
