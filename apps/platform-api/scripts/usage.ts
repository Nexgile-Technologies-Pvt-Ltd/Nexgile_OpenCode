/**
 * Usage from the command line (PLT-11). Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/usage.ts runner-seconds --hour <ISO hour, e.g. 2026-11-30T10:00:00Z>
 *       Counts that closed UTC hour of every runner instance now (what the hourly job does; repeating it adds nothing).
 *
 *   bun scripts/usage.ts reconcile --days <1 to 400>
 *       Recomputes the rollups of the last <days> days from the usage events and corrects differences.
 *
 * Exit code 0 when done, 1 when something refused it, 2 for usage.
 */
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { reconcileRollups } from '../src/modules/usage/reconcile.ts'
import { createUsageRecorder } from '../src/modules/usage/record.ts'
import { HOUR_MS, recordRunnerSeconds } from '../src/modules/usage/runner-seconds.ts'
import { createLogger } from '../src/observability/logger.ts'

export const USAGE_SCRIPT_USAGE = `Usage (from apps/platform-api):
  bun scripts/usage.ts runner-seconds --hour <ISO hour, e.g. 2026-11-30T10:00:00Z>
  bun scripts/usage.ts reconcile --days <1 to 400>`

export class UsageScriptError extends Error {
  override readonly name = 'UsageScriptError'
}

export type UsageArgs = { command: 'runner-seconds'; hour: Date } | { command: 'reconcile'; days: number }

/** Parses the arguments at `now`: the hour must be a whole, closed UTC hour; days 1 to 400. */
export function parseUsageArgs(argv: readonly string[], now: Date): UsageArgs {
  const [command, flag, value, ...rest] = argv
  if (rest.length > 0) throw new UsageScriptError('too many arguments')
  if (command === 'runner-seconds') {
    if (flag !== '--hour' || !value) throw new UsageScriptError('runner-seconds needs --hour <ISO hour>')
    const hour = new Date(value)
    if (Number.isNaN(hour.getTime()) || !/^\d{4}-\d{2}-\d{2}T\d{2}:00(:00(\.000)?)?(Z|[+-]00:00)$/.test(value)) throw new UsageScriptError('--hour must be a whole UTC hour such as 2026-11-30T10:00:00Z')
    if (hour.getTime() % HOUR_MS !== 0) throw new UsageScriptError('--hour must start on the hour')
    if (hour.getTime() + HOUR_MS > now.getTime()) throw new UsageScriptError('--hour must be a closed hour (it has ended)')
    return { command, hour }
  }
  if (command === 'reconcile') {
    if (flag !== '--days' || !value || !/^\d{1,3}$/.test(value)) throw new UsageScriptError('reconcile needs --days <1 to 400>')
    const days = Number(value)
    if (days < 1 || days > 400) throw new UsageScriptError('--days must be from 1 to 400')
    return { command, days }
  }
  throw new UsageScriptError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
}

export async function runUsageScript(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: (l) => console.log(l), err: (l) => console.error(l) }, now = new Date()): Promise<number> {
  let args: UsageArgs
  try {
    args = parseUsageArgs(argv, now)
  } catch (e) {
    if (e instanceof UsageScriptError) {
      io.err(`usage.ts: ${e.message}\n${USAGE_SCRIPT_USAGE}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`usage.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  const log = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('usage.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    if (args.command === 'runner-seconds') {
      const r = await recordRunnerSeconds({ db, recorder: createUsageRecorder({ log }), log }, now, [args.hour])
      io.out(`hour ${args.hour.toISOString()}: ${r.instances} runner instances, ${r.recorded} new usage events`)
      return 0
    }
    const drift = await reconcileRollups({ db, log }, now, args.days)
    io.out(`reconciled the last ${args.days} days: ${drift.length} rollups corrected`)
    for (const d of drift.slice(0, 20)) io.out(`  ${d.day} ${d.meter} ${d.dimensionKey || '(total)'}: ${d.stored} -> ${d.computed}`)
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runUsageScript(process.argv.slice(2)))
