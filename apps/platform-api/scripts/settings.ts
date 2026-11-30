/**
 * Platform settings (PLT-07 step 5; src/modules/settings/settings.ts). Run it from apps/platform-api, so it reads the
 * service's settings (`.env.local`, or the environment of the deployment): `cd apps/platform-api && bun
 * scripts/settings.ts <command>`, with `--env-file=../../infra/.env.local` before the script path against the local
 * stack.
 *
 *   bun scripts/settings.ts get <key>
 *       Prints the stored value as JSON, or `null` when there is none (the default applies).
 *   bun scripts/settings.ts set <key> '<json>' [--by <name>]
 *       Checks the value with the key's schema and stores it, with a `platform.setting_changed` audit row; a value that
 *       fails names the field and writes nothing. Storing the same value again changes nothing.
 *   bun scripts/settings.ts delete <key> [--by <name>]
 *       Removes the row (the default applies again), with an audit row.
 *   bun scripts/settings.ts list
 *       The keys this platform knows, with what each holds.
 *
 * Keys: `runner_image` ({"image":"…","canaryImage":"…","canaryPercent":0-100}; images by digest in staging and
 * production). `--by` names who changed it (default `settings.ts`); OPS-03's jobs pass their job id.
 * Exit code 0 when done, 1 when the value or the database refused it, 2 for usage.
 */
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { deleteSetting, getSetting, isPlatformSettingKey, parseSettingValue, PLATFORM_SETTINGS, putSetting, SettingValueError, type PlatformSettingKey } from '../src/modules/settings/settings.ts'
import { createLogger } from '../src/observability/logger.ts'

export const SETTINGS_USAGE = `Usage (from apps/platform-api):
  bun scripts/settings.ts get <key>
  bun scripts/settings.ts set <key> '<json>' [--by <name>]
  bun scripts/settings.ts delete <key> [--by <name>]
  bun scripts/settings.ts list`

export class SettingsUsageError extends Error {
  override readonly name = 'SettingsUsageError'
}

export interface SettingsArgs {
  command: 'get' | 'set' | 'delete' | 'list'
  key?: PlatformSettingKey
  json?: string
  by: string
}

const BY = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,199}$/

export function parseSettingsArgs(argv: readonly string[]): SettingsArgs {
  const [command, ...rest] = argv
  if (command !== 'get' && command !== 'set' && command !== 'delete' && command !== 'list') {
    throw new SettingsUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
  }
  const args: SettingsArgs = { command, by: 'settings.ts' }
  const positional: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] as string
    if (a === '--by') {
      const v = rest[i + 1]
      if (!v || !BY.test(v)) throw new SettingsUsageError('--by needs a name (letters, digits, "_", ".", ":", "@" and "-", at most 200)')
      args.by = v
      i++
    } else if (a.startsWith('--')) throw new SettingsUsageError(`unknown option "${a.slice(0, 40)}"`)
    else positional.push(a)
  }
  const want = command === 'list' ? 0 : command === 'set' ? 2 : 1
  if (positional.length !== want) {
    throw new SettingsUsageError(command === 'list' ? 'list takes no arguments' : command === 'set' ? "set needs a key and a JSON value: set <key> '<json>'" : `${command} needs a key`)
  }
  if (command !== 'list') {
    const key = positional[0] as string
    if (!isPlatformSettingKey(key)) throw new SettingsUsageError(`unknown setting "${key.slice(0, 64)}" (known: ${Object.keys(PLATFORM_SETTINGS).join(', ')})`)
    args.key = key
  }
  if (command === 'set') args.json = positional[1]
  if (args.command !== 'set' && args.command !== 'delete' && argv.includes('--by')) throw new SettingsUsageError('--by is an option of set and delete')
  return args
}

/** Runs one command; resolves with the exit code. `out` gets the result, `err` problems. */
export async function runSettings(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  io: { out(line: string): void; err(line: string): void } = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) },
): Promise<number> {
  let args: SettingsArgs
  try {
    args = parseSettingsArgs(argv)
  } catch (e) {
    if (!(e instanceof SettingsUsageError)) throw e
    io.err(`settings.ts: ${e.message}`)
    io.err(SETTINGS_USAGE)
    return 2
  }
  if (args.command === 'list') {
    for (const [key, spec] of Object.entries(PLATFORM_SETTINGS)) io.out(`${key}\t${spec.description}`)
    return 0
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message)
      return 1
    }
    throw e
  }
  const key = args.key as PlatformSettingKey
  // Checked before connecting: a value that fails writes nothing and needs no database.
  let value: unknown
  if (args.command === 'set') {
    try {
      value = parseSettingValue(key, args.json as string, config.env)
    } catch (e) {
      if (!(e instanceof SettingValueError)) throw e
      io.err(`settings.ts: ${key} was not changed:`)
      for (const p of e.problems) io.err(`  ${p}`)
      return 1
    }
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('settings.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const audit = createAuditSink({ db, env: config.env, logger })
    switch (args.command) {
      case 'get': {
        const stored = await getSetting(db, key)
        io.out(JSON.stringify(stored ? stored.value : null))
        if (stored) io.err(`settings.ts: ${key} was set at ${stored.updatedAt.toISOString()} by ${stored.updatedBy}`)
        return 0
      }
      case 'set': {
        const r = await putSetting(db, key, value as never, { audit, actor: args.by })
        io.out(r.changed ? `${key} stored (changed: ${r.fields.join(', ')})` : `${key} unchanged (the same value is stored)`)
        return 0
      }
      case 'delete': {
        const removed = await deleteSetting(db, key, { audit, actor: args.by })
        io.out(removed ? `${key} removed (the default applies)` : `${key} was not set`)
        return 0
      }
    }
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runSettings(process.argv.slice(2)))
