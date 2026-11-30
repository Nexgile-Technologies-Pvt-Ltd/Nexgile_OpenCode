/**
 * A personal API token for development (PLT-14 step 14; SPC-04 and the manual checks rely on it). Run it from
 * apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/api-token.ts create --org <slug> --user <email> --scopes org:read,audit:read [--days 7]
 *
 * Prints the token (and nothing else) on stdout, so `TOKEN=$(bun scripts/api-token.ts create …)` works. It refuses to
 * run unless NEXGILE_ENV is `development`, and exits 1 when the person is not a member of the organisation. The token
 * is audited `api_token.created` with `source: 'dev_script'`. Exit code 0 when done, 1 when refused, 2 for usage.
 */
import { API_TOKEN_EXPIRY_DAYS } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { isScope } from '../src/authz/scopes.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { createDevToken } from '../src/modules/api-tokens/dev-token.ts'
import { createLogger } from '../src/observability/logger.ts'

export const API_TOKEN_USAGE = `Usage (from apps/platform-api):
  bun scripts/api-token.ts create --org <slug> --user <email> --scopes org:read,audit:read [--days 7]`

export interface ApiTokenArgs {
  org: string
  email: string
  scopes: string[]
  days: number
}

export class ApiTokenUsageError extends Error {
  override readonly name = 'ApiTokenUsageError'
}

export function parseApiTokenArgs(argv: readonly string[]): ApiTokenArgs {
  const [command, ...rest] = argv
  if (command !== 'create') throw new ApiTokenUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
  const opts = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i] as string
    const value = rest[i + 1]
    if (!['--org', '--user', '--scopes', '--days'].includes(flag)) throw new ApiTokenUsageError(`unknown option "${flag.slice(0, 40)}"`)
    if (value === undefined || value.startsWith('--')) throw new ApiTokenUsageError(`${flag} needs a value`)
    opts.set(flag, value)
  }
  const org = opts.get('--org')
  const email = opts.get('--user')
  const scopes = (opts.get('--scopes') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const days = Number(opts.get('--days') ?? API_TOKEN_EXPIRY_DAYS.default)
  if (!org || !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(org)) throw new ApiTokenUsageError('create needs --org <organisation slug>')
  if (!email || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) throw new ApiTokenUsageError('create needs --user <email address>')
  if (scopes.length === 0) throw new ApiTokenUsageError('create needs --scopes <scope,scope>')
  const unknown = scopes.find((s) => !isScope(s))
  if (unknown) throw new ApiTokenUsageError(`unknown scope "${unknown.slice(0, 40)}"`)
  if (new Set(scopes).size !== scopes.length) throw new ApiTokenUsageError('a scope is named twice')
  if (!Number.isInteger(days) || days < API_TOKEN_EXPIRY_DAYS.min || days > API_TOKEN_EXPIRY_DAYS.max) throw new ApiTokenUsageError(`--days must be from ${API_TOKEN_EXPIRY_DAYS.min} to ${API_TOKEN_EXPIRY_DAYS.max}`)
  return { org, email: email.toLowerCase(), scopes, days }
}

export async function runApiTokenScript(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  let args: ApiTokenArgs
  try {
    args = parseApiTokenArgs(argv)
  } catch (e) {
    if (e instanceof ApiTokenUsageError) {
      io.err(`api-token.ts: ${e.message}\n${API_TOKEN_USAGE}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`api-token.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  if (config.env !== 'development') {
    io.err(`api-token.ts: refused: NEXGILE_ENV is ${config.env}; this command makes tokens in development only (elsewhere use the token routes, docs/cloud/api-tokens.md)`)
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('api-token.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const made = await createDevToken({ db, auditSink: createAuditSink({ db, env: config.env, logger }) }, { ...args, now: new Date() })
    if ('problem' in made) {
      io.err(`api-token.ts: ${made.problem}; nothing was created`)
      return 1
    }
    io.out(made.token)
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runApiTokenScript(process.argv.slice(2)))
