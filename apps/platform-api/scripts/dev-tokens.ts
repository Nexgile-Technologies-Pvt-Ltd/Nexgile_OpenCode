/**
 * The fixed development tokens (`bun run local:dev`, docs/cloud/local-stack.md "Without Docker"): one personal API
 * token per seeded person, the same on every developer's machine, so a script or an agent can call the local API
 * without signing in. Run it from apps/platform-api with the stack's environment:
 *
 *   bun --env-file=../../infra/.env.local scripts/dev-tokens.ts ensure --org acme-dev [--users ../../infra/dev/seed/users.json]
 *   bun scripts/dev-tokens.ts list [--users ../../infra/dev/seed/users.json]
 *
 * `ensure` writes each member's token into the database (or extends it) and prints `<address> <token>` lines; people
 * of the file who are not members of the organisation are skipped. `list` prints the same lines for every person of
 * the file without a database. `ensure` refuses to run unless NEXGILE_ENV is `development`. Exit code 0 when done,
 * 1 when refused, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import { API_TOKEN_EXPIRY_DAYS, EVERYDAY_TOKEN_SCOPES } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { ensureFixedDevToken, fixedDevToken } from '../src/modules/api-tokens/dev-token.ts'
import { createLogger } from '../src/observability/logger.ts'

export const DEV_TOKENS_USAGE = `Usage (from apps/platform-api):
  bun scripts/dev-tokens.ts ensure --org <slug> [--users <users.json>]
  bun scripts/dev-tokens.ts list [--users <users.json>]`

const DEFAULT_USERS = new URL('../../../infra/dev/seed/users.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

export interface DevTokensArgs {
  command: 'ensure' | 'list'
  org: string | null
  users: string
}

export class DevTokensUsageError extends Error {
  override readonly name = 'DevTokensUsageError'
}

export function parseDevTokensArgs(argv: readonly string[]): DevTokensArgs {
  const [command, ...rest] = argv
  if (command !== 'ensure' && command !== 'list') throw new DevTokensUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
  const opts = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i] as string
    const value = rest[i + 1]
    if (!['--org', '--users'].includes(flag)) throw new DevTokensUsageError(`unknown option "${flag.slice(0, 40)}"`)
    if (value === undefined || value === '') throw new DevTokensUsageError(`${flag} needs a value`)
    opts.set(flag, value)
  }
  const org = opts.get('--org') ?? null
  if (command === 'ensure' && !org) throw new DevTokensUsageError('ensure needs --org')
  if (command === 'list' && org) throw new DevTokensUsageError('list takes no --org')
  return { command, org, users: opts.get('--users') ?? DEFAULT_USERS }
}

/** The addresses of a users.json (the development people, `infra/dev/seed/users.json`). */
export function readPeople(file: string): string[] {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(parsed)) throw new Error(`${file}: expected a list of people`)
  return parsed.map((p) => {
    const email = (p as { email?: unknown }).email
    if (typeof email !== 'string' || !email.includes('@')) throw new Error(`${file}: a person has no email`)
    return email.toLowerCase()
  })
}

export interface DevTokensIo {
  out(line: string): void
  err(line: string): void
}

export async function runDevTokensScript(argv: readonly string[], io: DevTokensIo = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  let args: DevTokensArgs
  let people: string[]
  try {
    args = parseDevTokensArgs(argv)
    people = readPeople(args.users)
  } catch (e) {
    if (e instanceof DevTokensUsageError) {
      io.err(`dev-tokens.ts: ${e.message}\n${DEV_TOKENS_USAGE}`)
      return 2
    }
    io.err(`dev-tokens.ts: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
  if (args.command === 'list') {
    for (const email of people) io.out(`${email} ${fixedDevToken(email).token}`)
    return 0
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`dev-tokens.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  if (config.env !== 'development') {
    io.err(`dev-tokens.ts: refused: NEXGILE_ENV is ${config.env}; fixed tokens exist in development only (elsewhere use the token routes, docs/cloud/api-tokens.md)`)
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('dev-tokens.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const deps = { db, auditSink: createAuditSink({ db, env: config.env, logger }) }
    // what a token has for a day at most is not for one that never changes
    const scopes = [...EVERYDAY_TOKEN_SCOPES]
    const now = new Date()
    let written = 0
    for (const email of people) {
      const made = await ensureFixedDevToken(deps, { org: args.org as string, email, scopes, days: API_TOKEN_EXPIRY_DAYS.max, now })
      if ('problem' in made) {
        io.err(`dev-tokens.ts: skipped ${email}: ${made.problem}`)
        continue
      }
      written++
      io.out(`${email} ${made.token}`)
    }
    if (written === 0) {
      io.err(`dev-tokens.ts: nobody of ${args.users} is a member of ${args.org}; nothing was written`)
      return 1
    }
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runDevTokensScript(process.argv.slice(2)))
