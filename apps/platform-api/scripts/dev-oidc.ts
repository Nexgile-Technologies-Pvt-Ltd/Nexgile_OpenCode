/**
 * The development identity (PLT-03 step 12): a local OpenID Connect provider with the seeded people and no password,
 * for `bun run --cwd apps/platform-api dev`, the local stack (OPS-01's `dev-oidc` service) and the tests.
 *
 *   bun apps/platform-api/scripts/dev-oidc.ts [--port 9400] [--users infra/dev/seed/users.json] [--host 127.0.0.1] [--issuer <url>] [--programs <audience>]
 *
 * It prints the three `PLATFORM_OIDC_*` lines platform-api needs (copy them into `apps/platform-api/.env.local`).
 * The sign-in page lists the people of `--users` (a JSON array of `{ "email": string, "name": string }`; default
 * `infra/dev/seed/users.json` from the repository root, and one person `dev@acme.test` when the file does not
 * exist) as buttons, with an email field for someone new. A `loginHint` (`/api/v1/auth/sign-in?loginHint=<email>`)
 * signs that person in without the page. Every person gets the subject `dev|<email>` and a verified email.
 *
 * With `--programs <audience>` a program signs in, too: `POST /token` with `grant_type=client_credentials` as `made-up-platform`, password `dev-only`, gives a
 * token for that audience, and with `person=<email>` one in the name of that person (docs/agents/local-stack.md).
 *
 * It refuses to start when NEXGILE_ENV is `staging` or `production`, and platform-api refuses a plain-HTTP or
 * loopback issuer there, so the development identity never runs outside development and test.
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { startFakeOidcServer, type FakeOidcPerson, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'

export const DEV_OIDC_CLIENT_ID = 'nexgile-web-dev'
export const DEV_OIDC_CLIENT_SECRET = 'dev-only'
export const DEV_OIDC_DEFAULT_PORT = 9400
/** The program that can get a token with `--programs`. */
export const DEV_OIDC_PROGRAM = { id: 'made-up-platform', secret: 'dev-only' }
export const DEV_OIDC_FALLBACK_PERSON: FakeOidcPerson = { email: 'dev@acme.test', name: 'Dev User' }

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
export const DEV_OIDC_DEFAULT_USERS = resolve(REPO_ROOT, 'infra/dev/seed/users.json')

const USAGE = 'Usage: bun apps/platform-api/scripts/dev-oidc.ts [--port <n>] [--users <file>] [--host <address>] [--issuer <url>] [--programs <audience>]'
const EMAIL = /^[^\s@<>"']{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

/** A problem that stops the script, with the message to print. */
export class DevOidcError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DevOidcError'
  }
}

export interface DevOidcArgs {
  port: number
  host: string
  /** Absolute path of the people file. */
  usersFile: string
  issuer?: string
  /** What the tokens for programs are made for. Missing: no program signs in here. */
  programs?: string
}

/** The command line. A relative `--users` resolves against `cwd`; the default against the repository root. */
export function parseDevOidcArgs(argv: readonly string[], cwd: string): DevOidcArgs {
  const args: DevOidcArgs = { port: DEV_OIDC_DEFAULT_PORT, host: '127.0.0.1', usersFile: DEV_OIDC_DEFAULT_USERS }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    const [name, inline] = flag.startsWith('--') && flag.includes('=') ? [flag.slice(0, flag.indexOf('=')), flag.slice(flag.indexOf('=') + 1)] : [flag, undefined]
    if (name === '--help' || name === '-h') throw new DevOidcError(USAGE)
    if (name !== '--port' && name !== '--users' && name !== '--host' && name !== '--issuer' && name !== '--programs') throw new DevOidcError(`Unknown option ${name.slice(0, 60)}\n${USAGE}`)
    const value = inline ?? argv[++i]
    if (value === undefined || value === '') throw new DevOidcError(`${name} needs a value\n${USAGE}`)
    if (name === '--port') {
      const port = Number(value)
      if (!/^\d{1,5}$/.test(value) || port > 65_535) throw new DevOidcError(`--port must be a number from 0 to 65535, not "${value.slice(0, 20)}"`)
      args.port = port
    } else if (name === '--users') {
      args.usersFile = isAbsolute(value) ? value : resolve(cwd, value)
    } else if (name === '--host') {
      if (!/^[A-Za-z0-9.:-]{1,253}$/.test(value)) throw new DevOidcError(`--host must be an address such as 127.0.0.1 or 0.0.0.0`)
      args.host = value
    } else if (name === '--programs') {
      if (!/^[\x21-\x7e]{1,200}$/.test(value)) throw new DevOidcError('--programs is a word without a space, such as nexgile-agents')
      args.programs = value
    } else {
      let url: URL
      try {
        url = new URL(value)
      } catch {
        throw new DevOidcError(`--issuer must be a URL such as http://dev-oidc:9400`)
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new DevOidcError('--issuer must be an http or https URL')
      args.issuer = value.replace(/\/+$/, '')
    }
  }
  return args
}

/** The people of the file, or the one fallback person (with a warning) when it does not exist. */
export function readDevPeople(file: string): { people: FakeOidcPerson[]; warning: string | null } {
  if (!existsSync(file)) {
    return { people: [DEV_OIDC_FALLBACK_PERSON], warning: `${file} does not exist; signing in as ${DEV_OIDC_FALLBACK_PERSON.email} only` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new DevOidcError(`${file} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!Array.isArray(parsed)) throw new DevOidcError(`${file} must hold a JSON array of { "email": string, "name": string }`)
  const people: FakeOidcPerson[] = []
  const seen = new Set<string>()
  parsed.forEach((entry, index) => {
    const e = entry as { email?: unknown; name?: unknown }
    if (typeof entry !== 'object' || entry === null || typeof e.email !== 'string' || !EMAIL.test(e.email)) {
      throw new DevOidcError(`${file}: entry ${index} needs an "email" like someone@acme.test`)
    }
    if (e.name !== undefined && (typeof e.name !== 'string' || e.name.length > 200)) throw new DevOidcError(`${file}: entry ${index} has a "name" that is not text of at most 200 characters`)
    const key = e.email.toLowerCase()
    if (seen.has(key)) throw new DevOidcError(`${file}: ${e.email} is listed twice`)
    seen.add(key)
    people.push({ email: e.email, ...(typeof e.name === 'string' && e.name.trim() !== '' ? { name: e.name.trim() } : {}) })
  })
  if (people.length === 0) return { people: [DEV_OIDC_FALLBACK_PERSON], warning: `${file} lists nobody; signing in as ${DEV_OIDC_FALLBACK_PERSON.email} only` }
  return { people, warning: null }
}

export interface DevOidc {
  server: FakeOidcServer
  people: FakeOidcPerson[]
  /** The three lines for apps/platform-api/.env.local. */
  envLines: string[]
  warning: string | null
}

/** Start the development identity. Throws DevOidcError for a refused environment, bad arguments or a busy port. */
export async function startDevOidc(input: { env: Record<string, string | undefined>; argv: readonly string[]; cwd: string }): Promise<DevOidc> {
  const nexgileEnv = input.env.NEXGILE_ENV
  if (nexgileEnv === 'staging' || nexgileEnv === 'production') {
    throw new DevOidcError(`dev-oidc does not start when NEXGILE_ENV is ${nexgileEnv}: the development sign-in runs only in development and test`)
  }
  const args = parseDevOidcArgs(input.argv, input.cwd)
  const { people, warning } = readDevPeople(args.usersFile)
  let server: FakeOidcServer
  try {
    server = await startFakeOidcServer({
      clientId: DEV_OIDC_CLIENT_ID,
      clientSecret: DEV_OIDC_CLIENT_SECRET,
      users: people,
      host: args.host,
      port: args.port,
      license: null,
      ...(args.issuer ? { issuer: args.issuer } : {}),
      ...(args.programs ? { programs: { audience: args.programs, clients: { [DEV_OIDC_PROGRAM.id]: DEV_OIDC_PROGRAM.secret } } } : {}),
    })
  } catch (err) {
    const code = (err as { code?: unknown }).code
    if (code === 'EADDRINUSE') throw new DevOidcError(`Port ${args.port} is in use (is dev-oidc already running?); pass --port <n> for another`)
    if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND') throw new DevOidcError(`Cannot listen on ${args.host}: not an address of this machine`)
    throw err
  }
  const envLines = [`PLATFORM_OIDC_ISSUER=${server.issuer}`, `PLATFORM_OIDC_CLIENT_ID=${DEV_OIDC_CLIENT_ID}`, `PLATFORM_OIDC_CLIENT_SECRET=${DEV_OIDC_CLIENT_SECRET}`]
  return { server, people, envLines, warning }
}

if (import.meta.main) {
  try {
    const dev = await startDevOidc({ env: process.env, argv: process.argv.slice(2), cwd: process.cwd() })
    if (dev.warning) console.error(`warning: ${dev.warning}`)
    for (const line of dev.envLines) console.log(line)
    const source = relative(process.cwd(), parseDevOidcArgs(process.argv.slice(2), process.cwd()).usersFile) || '.'
    console.error(
      `Development sign-in on ${dev.server.issuer} with ${dev.people.length} ${dev.people.length === 1 ? 'person' : 'people'}${dev.warning ? '' : ` from ${source}`}: ${dev.people.map((p) => p.email).join(', ')}. ` +
        'Copy the three lines above into apps/platform-api/.env.local (the local stack sets them itself). Ctrl+C stops it.',
    )
    let stopping = false
    const stop = (signal: string) => {
      if (stopping) process.exit(1)
      stopping = true
      console.error(`dev-oidc stopping (${signal})`)
      void dev.server.close().then(() => process.exit(0))
    }
    const signals = process as unknown as { on(event: 'SIGTERM' | 'SIGINT', listener: () => void): void }
    signals.on('SIGINT', () => stop('SIGINT'))
    signals.on('SIGTERM', () => stop('SIGTERM'))
  } catch (err) {
    console.error(err instanceof DevOidcError ? `dev-oidc: ${err.message}` : err)
    process.exit(1)
  }
}
