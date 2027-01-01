/**
 * The first set-up of an installation's database, and the migrations of a version (CTL-10, docs/cloud/single-customer.md).
 * The database of an installation answers platform-api's own machines only, so this runs there, in platform-api's image:
 * `infra/single-customer/first-start.ts database` starts it as a job and hands it the addresses in files.
 *
 *   bun ../../packages/db/src/first-start.ts                  roles, their passwords, then the migrations
 *   bun ../../packages/db/src/first-start.ts --migrate-only   the migrations alone (a new version)
 *
 * The addresses are secrets and are read from FIRST_START_DIR (default /run/first-start): `admin`, `app`, `system` and
 * `migrator`, each a postgres:// URL; for --migrate-only `migrator` alone. Nothing of them is ever printed. Every step
 * may run again: what is there stays, and a password is set to the one in the address.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SQL } from 'bun'
import { type MigrationEvent, runMigrations } from './migrate.ts'
import { databaseName, databasePassword, databaseUser, isPostgresUrl, withCredentials } from './url.ts'

export const ROLES_SCRIPT = resolve(import.meta.dir, '../../../infra/db/bootstrap-roles.sql')
export const FIRST_START_DIR = '/run/first-start'
/** Who signs in with which file. The dump role (nexgile_backup) gets no password here: an installation is backed up by its cloud. */
export const ROLE_OF = { app: 'nexgile_app', system: 'nexgile_system', migrator: 'nexgile_migrator' } as const
type Whose = keyof typeof ROLE_OF
const EVERYBODY = Object.keys(ROLE_OF) as Whose[]

export class FirstStartError extends Error {}

/** `run`: statements for one call. `each`: a query whose every answer is a statement of its own (`gexec` of psql). */
type Step = { run: string } | { each: string }

/** The commands of psql that bootstrap-roles.sql uses and that mean nothing here: they only give the database its usual name. */
const ONLY_FOR_PSQL = ['set', 'if', 'else', 'endif']

/**
 * infra/db/bootstrap-roles.sql without psql, which platform-api's image does not have: the few commands of psql that
 * the script uses, and an error for any other, so that the two never drift apart without a word.
 */
export function readRolesScript(text: string, database: string): { server: Step[]; database: Step[] } {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(database)) throw new FirstStartError('the name of the database must be lower-case letters, digits and underscores')
  const parts: Step[][] = [[]]
  let lines: string[] = []
  const take = () => {
    const sql = lines.join('\n').replaceAll(":'dbname'", `'${database}'`).trim()
    lines = []
    return sql
  }
  const add = (step: Step) => parts[parts.length - 1]!.push(step)
  const unknown = (command: string) => new FirstStartError(`bootstrap-roles.sql has a command of psql that first-start.ts does not know: ${command}`)
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('--')) continue
    const at = line.indexOf('\\')
    if (at < 0) {
      lines.push(line)
      continue
    }
    const command = line.slice(at + 1).split(/\s/)[0]!
    const before = line.slice(0, at).trim()
    if (command === 'gexec') {
      lines.push(before)
      const sql = take()
      // the query is the last statement; the ones before it run as they are
      const end = sql.lastIndexOf(';\n')
      if (end >= 0) add({ run: sql.slice(0, end + 1) })
      add({ each: sql.slice(end + 1).trim() })
    } else if (before !== '') {
      throw unknown(command)
    } else if (command === 'connect') {
      const sql = take()
      if (sql) add({ run: sql })
      parts.push([])
    } else if (!ONLY_FOR_PSQL.includes(command)) {
      throw unknown(command)
    }
  }
  const rest = take()
  if (rest) add({ run: rest })
  if (parts.length !== 2) throw new FirstStartError('bootstrap-roles.sql must change to the database of the product exactly once')
  return { server: parts[0]!, database: parts[1]! }
}

/**
 * What PostgreSQL keeps of a password (RFC 5803), worked out here as psql's own command for passwords does: the
 * password itself is in no statement, so neither the server's log nor anybody who watches its statements sees it.
 */
export function scramVerifier(password: string, salt: Uint8Array = randomBytes(16), iterations = 4096): string {
  // SASLprep changes only what is not plain ASCII, and the passwords of infra/single-customer/first-start.ts are
  if (!/^[\x21-\x7e]{1,200}$/.test(password)) throw new FirstStartError('a password of the database must be letters, digits and signs without spaces')
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256')
  const hmac = (words: string) => createHmac('sha256', salted).update(words).digest()
  const stored = createHash('sha256').update(hmac('Client Key')).digest('base64')
  return ['SCRAM-SHA-256', `${iterations}:${Buffer.from(salt).toString('base64')}`, `${stored}:${hmac('Server Key').toString('base64')}`].join('$')
}

async function withServer<T>(url: string, run: (sql: SQL) => Promise<T>): Promise<T> {
  const sql = new SQL(url, { max: 1, connectionTimeout: 20 })
  try {
    return await run(sql)
  } finally {
    await sql.close()
  }
}

async function runSteps(sql: SQL, steps: Step[]): Promise<void> {
  for (const step of steps) {
    if ('run' in step) {
      await sql.unsafe(step.run)
      continue
    }
    const rows = (await sql.unsafe(step.each)) as Array<Record<string, string>>
    for (const row of rows) await sql.unsafe(Object.values(row)[0]!)
  }
}

export interface Addresses {
  admin: string
  app: string
  system: string
  migrator: string
}

/** The roles of bootstrap-roles.sql with the passwords of the addresses, and a look whether each of them can sign in. */
export async function setUpRoles(urls: Addresses, say: (line: string) => void, script = readFileSync(ROLES_SCRIPT, 'utf8')): Promise<void> {
  const database = databaseName(urls.app)!
  const steps = readRolesScript(script, database)
  await withServer(urls.admin, (sql) => runSteps(sql, steps.server))
  const vector = await withServer(withCredentials(urls.admin, { database }), async (sql) => {
    await runSteps(sql, steps.database)
    for (const whose of EVERYBODY) {
      // A fixed name of ours, and a verifier that scramVerifier() writes with digits, base64 and `$ : -` alone.
      // nosemgrep: sql-built-from-strings
      await sql.unsafe(`alter role ${ROLE_OF[whose]} password '${scramVerifier(databasePassword(urls[whose])!)}'`)
    }
    const [found] = (await sql.unsafe("select extversion as version from pg_extension where extname = 'vector'")) as Array<{ version: string }>
    return found?.version
  })
  say(`roles: ${Object.values(ROLE_OF).join(', ')} are there, in the database ${database}`)
  say(vector ? `search by meaning: pgvector ${vector}` : 'search by meaning: off, the server has no pgvector 0.8.0 or later (docs/cloud/database.md)')
  for (const whose of EVERYBODY) {
    await withServer(urls[whose], (sql) => sql.unsafe('select 1')).catch((error: Error) => {
      throw new FirstStartError(`${ROLE_OF[whose]} cannot sign in with its new password: ${error.message}`)
    })
  }
  say('passwords: each role signs in with its own')
}

/** The addresses from their files. Says which file is wrong, never what is in it. */
export function readAddresses(dir: string, names: readonly (keyof Addresses)[]): Partial<Addresses> {
  const urls: Partial<Addresses> = {}
  for (const name of names) {
    const file = join(dir, name)
    let url: string
    try {
      url = readFileSync(file, 'utf8').trim()
    } catch {
      throw new FirstStartError(`${file} is missing: infra/single-customer/first-start.ts puts it there`)
    }
    if (!isPostgresUrl(url) || !databaseName(url) || !databasePassword(url)) throw new FirstStartError(`${file} is not a postgres:// address with a password and a database`)
    if (name !== 'admin' && databaseUser(url) !== ROLE_OF[name]) throw new FirstStartError(`${file} must be the address of ${ROLE_OF[name]}`)
    urls[name] = url
  }
  const own = names.filter((name) => name !== 'admin').map((name) => urls[name]!)
  if (new Set(own.map((url) => `${new URL(url).host} ${databaseName(url)}`)).size > 1) throw new FirstStartError('the addresses name more than one database')
  if (urls.admin && new URL(urls.admin).host !== new URL(own[0]!).host) throw new FirstStartError('the addresses name more than one database server')
  return urls
}

/** A person reads this, and a new database gets hundreds of migrations: they are one line, and everything else is its own. */
export function forAPerson(say: (line: string) => void) {
  let count = 0
  let last = ''
  const end = () => {
    if (count > 0) say(`migrations: ${count} applied, the last is ${last}`)
    count = 0
  }
  return {
    end,
    report(event: MigrationEvent) {
      if (event.event === 'migration_applied') {
        count++
        last = event.migration!
        return
      }
      end()
      say(event.event === 'migrations_up_to_date' ? 'migrations: nothing to apply' : event.msg)
    },
  }
}

export async function cli(argv: string[], env: Record<string, string | undefined> = process.env, say: (line: string) => void = (line) => console.log(line)): Promise<number> {
  const isMigrateOnly = argv[0] === '--migrate-only'
  if (argv.length > (isMigrateOnly ? 1 : 0)) {
    console.error('usage: bun packages/db/src/first-start.ts [--migrate-only]')
    return 2
  }
  try {
    const urls = readAddresses(env.FIRST_START_DIR ?? FIRST_START_DIR, isMigrateOnly ? ['migrator'] : ['admin', 'app', 'system', 'migrator'])
    if (!isMigrateOnly) await setUpRoles(urls as Addresses, say)
    const told = forAPerson(say)
    const { code } = await runMigrations({ url: urls.migrator!, env: env.NEXGILE_ENV, report: told.report })
    told.end()
    return code
  } catch (error) {
    // what the server says names a role or a table, never a password
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exit(await cli(process.argv.slice(2)))
