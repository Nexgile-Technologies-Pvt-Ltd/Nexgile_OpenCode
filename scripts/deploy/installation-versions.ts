#!/usr/bin/env bun
/**
 * The versions of an installation for one customer (CTL-10, docs/cloud/single-customer.md#versions): whether this checkout can be the next one, and its name.
 *
 *   TEST_DATABASE_URL=<admin url> bun scripts/deploy/installation-versions.ts check [--from <version>]
 *   TEST_DATABASE_URL=<admin url> bun scripts/deploy/installation-versions.ts name 2027.1.1
 *
 * `check` does for each of the three versions before (`VERSIONS_BACK`; `--from`: one of them) what an installation goes through, with that version's own code in a checkout of its own:
 *
 * 1. The version before fills a new database: its migrations, its seeded people, project, document and work items, and what somebody writes through its API (a group, a sealed secret, an AI
 *    connection). Its platform then answers every GET of its API that needs nothing but numbers that other answers name.
 * 2. This checkout's migrations run on that database, as `migrations-forward.ts` checks them without data.
 * 3. The platform of this checkout starts with the settings of before, without a word more, and gives the same answers: nothing that was there is missing or different.
 * 4. Back: the platform of the version before starts on the tables of this one, gives its answers again, and somebody can write. This is promised for one version back, and looked at for each.
 *
 * `name` runs `check` and then writes the name, this commit and today into `apps/platform-api/src/modules/installation/versions.json`. Everything that it makes is taken away at the end. Exit 0
 * when everything holds, 1 when something does not, 2 on wrong usage.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { SQL } from 'bun'
import { InstallationVersionName } from '@nexgile/platform-client'
import { byName, isSupported, KNOWN_VERSIONS, type NamedVersion, supportedUntil, VERSIONS_BACK } from '../../apps/platform-api/src/modules/installation/versions.ts'
import { dropDatabase, testAdminUrl } from '../../packages/db/src/testing.ts'
import { withCredentials } from '../../packages/db/src/url.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const LIST = 'apps/platform-api/src/modules/installation/versions.json'
/** The addresses of a version's API. */
const SNAPSHOT = 'apps/platform-api/test/__snapshots__/openapi.json'
const START_MS = 90_000
const SETTLE_MS = 60_000
const ASKERS = 6

/** Runs in the checkout of a version, with its own code: the settings of its platform, or the people, the project and the accepted documents in the database. */
const IN_A_VERSION = `
import { SQL } from 'bun'
import { loadStackEnv } from './scripts/cloud-dev/env.ts'
import { stackPaths } from './scripts/cloud-dev/paths.ts'
import { localApiEnv } from './scripts/local-dev.ts'
const paths = stackPaths(process.cwd())
const { env } = loadStackEnv(paths.envExample, paths.envLocal, paths.repoRoot)
if (process.argv[1] === 'settings') console.log('SETTINGS ' + JSON.stringify(localApiEnv(env, paths)))
else {
  const { SEEDS } = await import('./infra/dev/seed/index.ts')
  const { ACCEPTED_DOCUMENTS, currentLegalVersion } = await import('./packages/platform-client/src/legal.ts')
  const databaseUrl = process.env.DATABASE_URL
  const ctx = { databaseUrl, apiUrl: '', runnerUrl: '', runnerToken: '', dataDir: paths.dataDir, repoRoot: paths.repoRoot, env: { ...env, DATABASE_URL: databaseUrl }, llm: 'fake', github: 'fake', log: () => {} }
  if (process.argv[1] === 'fill') for (const name of ['orgs-and-members', 'spec-project', 'spec-work-items']) await SEEDS.find((one) => one.name === name).run(ctx)
  const sql = new SQL(databaseUrl, { max: 1 })
  // everything that this version can do is switched on, so that there is as much to look at as there can be
  if (process.argv[1] === 'fill') {
    const { FLAG_KEYS } = await import('./packages/platform-client/src/schemas/flags.ts')
    for (const key of FLAG_KEYS) await sql\`insert into feature_flags (key, rules, updated_at, updated_by) values (\${key}, \${{ enabled: true, percent: 100 }}::jsonb, now(), 'owner@acme.test') on conflict (key) do update set rules = excluded.rules\`
  }
  // as the development stack does: a token counts when its person has accepted what stands there today
  for (const document of ACCEPTED_DOCUMENTS) await sql\`insert into legal_acceptances (user_id, document, version) select id, \${document}, \${currentLegalVersion(document).version} from users on conflict (user_id, document, version) do nothing\`
  await sql.close()
}
process.exit(0)
`

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
/** What the platform answered, by its path. */
export type Answers = Record<string, { status: number; body: Json }>

/** Moments, numbers that go on by themselves while nobody does anything, and how many addresses the product itself lets a workspace reach. */
const MOVES = /(?:At|Time|Until|Ms|Seconds|cursor|Cursor|now|etag|version|build|commit|release)$|^(?:at|asOf|after|sealed|unsealed|chainSeq|usual)$/
/** What somebody writes meanwhile adds to these. They may not get smaller. */
const GROWS = /^(?:used|bytes|objects)$/
/** Counted anew in the background with the week in which it is asked, what a version says about itself, and where a workspace could start right now: here nowhere. */
const NO_DATA = ['/benefit', '/config', '/workspace-places']
/** What is another answer on purpose, for who comes from this version. */
const ON_PURPOSE: Record<string, Record<string, string>> = {
  '2027.1.0': { '/studio/registry/csv': 'this version alone had its new columns in the middle; they stand at the end again, as programs that read the older ones by their place expect' },
}
/** Of a list that goes on, as far as anybody would turn the pages of a check. */
const PAGES = 20

const short = (value: Json | undefined) => (value === undefined ? 'nothing' : JSON.stringify(value).slice(0, 80))

/**
 * What was in an answer and is not in the other one any more, or differs: where, and what it was and is. What is new there is no loss. Members of a list are compared by their id, wherever they
 * stand.
 */
export function lost(before: Json, after: Json | undefined, at = ''): string[] {
  if (Array.isArray(before)) {
    if (!Array.isArray(after)) return [`${at}: ${short(before)} is now ${short(after)}`]
    const named = ['id', 'key', 'slug', 'kind', 'name'].find((name) => new Set(before.map((one) => (one as Record<string, Json>)?.[name] ?? null)).size === before.length && before.every((one) => typeof (one as Record<string, Json>)?.[name] === 'string'))
    const idOf = (one: Json) => (named && one && typeof one === 'object' && !Array.isArray(one) ? (one[named] ?? null) : null)
    return before.flatMap((one, i) => {
      const id = idOf(one)
      const there = id === null ? after.find((other) => JSON.stringify(other) === JSON.stringify(one)) ?? after[i] : after.find((other) => idOf(other) === id)
      return lost(one, there, `${at}[${id ?? i}]`)
    })
  }
  if (before && typeof before === 'object') {
    if (!after || typeof after !== 'object' || Array.isArray(after)) return [`${at}: ${short(before)} is now ${short(after)}`]
    return Object.entries(before).flatMap(([key, value]) => {
      const now = after[key]
      return MOVES.test(key) || (GROWS.test(key) && typeof value === 'number' && typeof now === 'number' && now >= value) ? [] : lost(value, now, at ? `${at}.${key}` : key)
    })
  }
  // a file for a spreadsheet: a new column goes to the end, and a new row anywhere
  if (at === '' && typeof before === 'string' && typeof after === 'string') {
    const rows = after.split(/\r?\n/)
    return before.split(/\r?\n/).filter((row) => !rows.some((one) => one.startsWith(row))).map((row) => `no row begins with ${short(row)}`)
  }
  return before === after ? [] : [`${at}: ${short(before)} is now ${short(after)}`]
}

/** The addresses of an API that can be asked with what is known: each `{x}` of `A/{x}/B` is the id of the first thing that `A` lists. */
export function askable(template: string, answers: Answers, org: string): string | null {
  const parts = template.split('/')
  for (let i = 0; i < parts.length; i++) {
    if (!/^\{\w+\}$/.test(parts[i]!)) {
      if (parts[i]!.includes('{')) return null
      continue
    }
    if (parts[i] === '{orgId}') {
      parts[i] = org
      continue
    }
    const body = answers[parts.slice(0, i).join('/')]?.body
    const list = Array.isArray(body) ? body : body && typeof body === 'object' ? Object.values(body).find((one) => Array.isArray(one) && one.length > 0) : undefined
    const first = Array.isArray(list) ? list[0] : undefined
    const id = first && typeof first === 'object' && !Array.isArray(first) ? first.id : undefined
    if (typeof id !== 'string') return null
    parts[i] = encodeURIComponent(id)
  }
  return parts.join('/')
}

/** The versions that `to` has to be able to follow: the three before it, the oldest first. */
export const before = (all: readonly NamedVersion[], to: Pick<NamedVersion, 'name'> | null): NamedVersion[] => all.filter((one) => to === null || byName(one, to) < 0).slice(-VERSIONS_BACK)

function run(what: string, command: string[], cwd: string, env: Record<string, string> = {}): string {
  const done = spawnSync(command[0]!, command.slice(1), { cwd, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (done.status !== 0) throw new Error(`${what} failed (${done.status ?? done.signal}): ${`${done.stdout}${done.stderr}`.trim().slice(-2_000)}`)
  return done.stdout
}

const freePort = (): Promise<number> =>
  new Promise((done, failed) => {
    const server = createServer().once('error', failed)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })

/** A platform of one of the two checkouts, as long as `use` takes. */
async function withPlatform<T>(tree: string, env: Record<string, string>, use: (ask: (method: string, path: string, body?: Json) => Promise<{ status: number; body: Json }>) => Promise<T>, token: string): Promise<T> {
  const [port, internal] = [await freePort(), await freePort()]
  const child = Bun.spawn([process.execPath, 'src/index.ts'], { cwd: join(tree, 'apps/platform-api'), env: { ...process.env, ...env, PLATFORM_PORT: String(port), PLATFORM_INTERNAL_PORT: String(internal) }, stdout: 'pipe', stderr: 'pipe' })
  const said: string[] = []
  const reads = [child.stdout, child.stderr].map(async (stream) => { for await (const part of stream) { said.push(new TextDecoder().decode(part)); if (said.length > 200) said.shift() } })
  try {
    for (const until = Date.now() + START_MS; ; await Bun.sleep(250)) {
      if (await fetch(`http://127.0.0.1:${port}/readyz`).then((answer) => answer.ok, () => false)) break
      if (child.exitCode !== null || Date.now() > until) throw new Error(`the platform did not start:\n${said.join('').slice(-3_000)}`)
    }
    return await use(async (method, path, body) => {
      const answer = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const text = await answer.text()
      return { status: answer.status, body: /json/.test(answer.headers.get('content-type') ?? '') ? (JSON.parse(text) as Json) : text }
    })
  } finally {
    child.kill('SIGTERM')
    await child.exited
    await Promise.all(reads)
  }
}

type Ask = Parameters<Parameters<typeof withPlatform>[2]>[0]

/** An answer with all pages of its list: what was on the first one moves on when something new comes. */
export async function whole(ask: Ask, path: string): Promise<{ status: number; body: Json }> {
  const first = await ask('GET', path)
  const body = first.body as { items?: Json; nextCursor?: Json } | null
  if (first.status !== 200 || !body || !Array.isArray(body.items) || typeof body.nextCursor !== 'string') return first
  const items = [...body.items]
  for (let next: Json | undefined = body.nextCursor, page = 1; typeof next === 'string' && page < PAGES; page++) {
    const more = (await ask('GET', `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(next)}`)).body as typeof body
    if (!Array.isArray(more?.items)) break
    items.push(...more.items)
    next = more.nextCursor
  }
  return { status: first.status, body: { ...body, items } }
}

/** Everything that somebody can look at, step by step: an answer names what the next one is asked for. */
async function look(ask: Ask, tree: string, org: string): Promise<Answers> {
  const { paths } = JSON.parse(readFileSync(join(tree, SNAPSHOT), 'utf8')) as { paths: Record<string, Record<string, unknown>> }
  const answers: Answers = {}
  const templates = Object.keys(paths).filter((path) => path.startsWith('/api/v1/orgs/{orgId}') && 'get' in paths[path]!).sort((a, b) => a.split('{').length - b.split('{').length)
  for (const level of new Set(templates.map((path) => path.split('{').length))) {
    const left = templates.filter((path) => path.split('{').length === level).map((path) => askable(path, answers, org)).filter((path) => path !== null)
    await Promise.all(Array.from({ length: ASKERS }, async () => {
      for (let path = left.pop(); path; path = left.pop()) answers[path] = await ask('GET', path)
    }))
  }
  return answers
}

/** What somebody writes, at the addresses that the older version knew: their token keeps the rights that it was given there. `mark` makes it another one each time. */
async function write(ask: Ask, tree: string, org: string, mark: string): Promise<void> {
  const { paths } = JSON.parse(readFileSync(join(tree, SNAPSHOT), 'utf8')) as { paths: Record<string, object> }
  const bodies: Record<string, Json> = {
    'knowledge-folders': { name: `Folder ${mark}` },
    'knowledge/notes': { name: `Note ${mark}`, markdown: '# A note\n\nWritten by the check of a version.' },
    'config/groups': { value: { name: `Group ${mark}`, description: 'Written by the check of a version' } },
    'config/secrets': { value: { name: `CHECK_${mark.toUpperCase()}`, kind: 'env', value: 'a made-up value' } },
    'config/ai-connections': { value: { slug: `check-${mark}`, name: `Model ${mark}`, presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.acme.test/v1', models: ['acme-large'], defaultModel: 'acme-large', apiKey: 'made-up-key', workspaceScope: 'all' } },
  }
  const known = Object.entries(bodies).filter(([path]) => 'post' in (paths[`/api/v1/orgs/{orgId}/${path}`] ?? {}))
  if (known.length < 2) throw new Error('hardly anything that is written here has an address there')
  for (const [path, value] of known) {
    const { status, body } = await ask('POST', `/api/v1/orgs/${org}/${path}`, value)
    if (status >= 300) throw new Error(`writing ${path} was answered with ${status}: ${JSON.stringify(body).slice(0, 400)}`)
  }
  // a note is read in the background: what is asked before that is another answer a moment later
  for (const until = Date.now() + SETTLE_MS; ; await Bun.sleep(500)) {
    const { items } = (await whole(ask, `/api/v1/orgs/${org}/knowledge`)).body as { items: Array<{ status: string }> }
    if (items.every((one) => one.status === 'ready' || one.status === 'failed')) return
    if (Date.now() > until) throw new Error(`a note was not read: ${JSON.stringify(items.map((one) => one.status))}`)
  }
}

export interface Checked { from: string; problems: string[]; answers: number; tables: number; rows: number }

async function checkFrom(version: NamedVersion, adminUrl: string, print: (line: string) => void): Promise<Checked> {
  const problems: string[] = []
  const folder = mkdtempSync(join(tmpdir(), 'installation-version-'))
  const tree = join(folder, version.name)
  const name = `nexgile_version_${process.pid}_${Date.now().toString(36)}`
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 1 })
  const url = withCredentials(adminUrl, { database: name })
  const own = { DATABASE_URL: url }
  const inTree = (word: string, at = tree) => run(`${word} in ${version.name}`, [process.execPath, '-e', IN_A_VERSION, word], at, own)
  try {
    run(`the checkout of ${version.name}`, ['git', 'worktree', 'add', '--detach', tree, version.commit], ROOT)
    run(`the packages of ${version.name}`, [process.execPath, 'install', '--frozen-lockfile'], tree)
    await admin.unsafe(`create database "${name}"`)

    run(`the migrations of ${version.name}`, [process.execPath, 'packages/db/src/migrate.ts', 'up'], tree, own)
    inTree('fill')
    // before there was a mode of its own, the one organisation stood in a platform like ours
    const isOfOne = readFileSync(join(tree, 'apps/platform-api/src/config.ts'), 'utf8').includes('PLATFORM_SINGLE_ORG')
    const settings = { ...(JSON.parse(/^SETTINGS (.+)$/m.exec(inTree('settings'))![1]!) as Record<string, string>), ...own, ...(isOfOne && { PLATFORM_SINGLE_ORG: '1' }) }
    const tokens = run('the tokens of the made-up people', [process.execPath, 'scripts/dev-tokens.ts', 'ensure', '--org', 'acme-dev'], join(tree, 'apps/platform-api'), settings)
    const token = /^owner@acme\.test (\S+)$/m.exec(tokens)?.[1] ?? ''
    const db = new SQL(url, { max: 1 })
    const org = ((await db`select id from organizations where slug = 'acme-dev'`) as Array<{ id: string }>)[0]!.id
    const count = async () => {
      const tables = (await db`select relname as name from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace order by 1`) as Array<{ name: string }>
      return Object.fromEntries(await Promise.all(tables.map(async (one) => [one.name, Number(((await db.unsafe(`select count(*) as n from "${one.name}"`)) as Array<{ n: string }>)[0]!.n)] as const)))
    }
    const was = await withPlatform(tree, settings, async (ask) => { await write(ask, tree, org, 'before'); return look(ask, tree, org) }, token)
    const answered = Object.entries(was).filter(([path, one]) => one.status === 200 && !NO_DATA.some((end) => path.endsWith(end)))
    const rows = await count()

    /** The same questions to another platform: each answer that was there still is. */
    const compare = async (ask: Ask, who: string) => {
      for (const [path, one] of answered) {
        const now = await whole(ask, path)
        const less = now.status === 200 ? lost(one.body, now.body) : [`answered with ${now.status}`]
        const why = Object.entries(ON_PURPOSE[version.name] ?? {}).find(([end]) => path.endsWith(end))?.[1]
        if (less.length > 0 && why) print(`${version.name}: ${who}: ${path.replace(org, '{orgId}')} is different on purpose: ${why}`)
        else if (less.length > 0) problems.push(`${who}: ${path.replace(org, '{orgId}')}: ${less.slice(0, 5).join(', ')}${less.length > 5 ? ` and ${less.length - 5} more` : ''}`)
      }
    }

    const up = run('the migrations of this checkout', [process.execPath, 'packages/db/src/migrate.ts', 'up'], ROOT, own).split('\n').filter((line) => line.startsWith('applied ')).length
    for (const [table, n] of Object.entries(await count())) if (table in rows && n < rows[table]!) problems.push(`the table ${table} had ${rows[table]} rows and has ${n}`)
    run('the documents of this checkout', [process.execPath, '-e', IN_A_VERSION, 'accept'], ROOT, own)
    await withPlatform(ROOT, settings, async (ask) => { await compare(ask, 'this checkout'); await write(ask, tree, org, 'after') }, token)
    await withPlatform(tree, settings, async (ask) => { await compare(ask, `back in ${version.name}`); await write(ask, tree, org, 'back') }, token)
    await db.close()
    const filled = Object.values(rows).filter((n) => n > 0)
    print(`${version.name} (${version.commit.slice(0, 10)}): ${up} migrations; ${answered.length} answers compared there and back; ${filled.length} tables with ${filled.reduce((a, b) => a + b, 0)} rows; ${problems.length} problems`)
    return { from: version.name, problems, answers: answered.length, tables: filled.length, rows: filled.reduce((a, b) => a + b, 0) }
  } finally {
    await admin.close().catch(() => {})
    await dropDatabase(adminUrl, name).catch(() => {})
    spawnSync('git', ['worktree', 'remove', '--force', tree], { cwd: ROOT })
    rmSync(folder, { recursive: true, force: true })
  }
}

/** versions.json with one more at its end, in the shape that it has. */
export function withName(text: string, next: NamedVersion): string {
  const { versions } = JSON.parse(text) as { versions: NamedVersion[] }
  const last = versions.at(-1)
  if (last && byName(next, last) <= 0) throw new Error(`${next.name} does not come after ${last.name}`)
  return `{\n  "versions": [\n${[...versions, next].map((one) => `    { "name": "${one.name}", "commit": "${one.commit}", "from": "${one.from}", "postgres": ${one.postgres} }`).join(',\n')}\n  ]\n}\n`
}

async function main(argv: string[]): Promise<number> {
  const usage = 'TEST_DATABASE_URL=<admin url> bun scripts/deploy/installation-versions.ts check [--from <version>] | name <version>'
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { from: { type: 'string' } } })
  const [command, given] = positionals
  if (command !== 'check' && command !== 'name') return console.error(usage), 2
  const next = command === 'name' ? InstallationVersionName.safeParse(given) : null
  if (next && !next.success) return console.error(`${usage}\n"${given ?? ''}" is no name of a version: the year, the month and the repairs since, such as 2027.1.0`), 2
  const from = before(KNOWN_VERSIONS, next ? { name: next.data } : null).filter((one) => !values.from || one.name === values.from)
  if (from.length === 0) return console.error(`${values.from ?? 'this checkout'}: there is no such version before it. Known: ${KNOWN_VERSIONS.map((one) => one.name).join(', ')}`), 2
  const commit = run('git', ['git', 'rev-parse', 'HEAD'], ROOT).trim()
  const file = join(ROOT, LIST)
  // said before the long part: a name that cannot be
  const named = next ? withName(readFileSync(file, 'utf8'), { name: next.data, commit, from: new Date().toISOString().slice(0, 10), postgres: KNOWN_VERSIONS.at(-1)?.postgres ?? 16 }) : null
  if (named && run('git', ['git', 'status', '--porcelain', '--untracked-files=no'], ROOT).trim()) return console.error('There are changes that no commit has: a version is a commit.'), 1

  const problems: string[] = []
  for (const version of from) {
    if (!isSupported(version, new Date())) console.log(`${version.name} got repairs until ${supportedUntil(version)}; an installation can still go on from it.`)
    problems.push(...(await checkFrom(version, testAdminUrl(process.env), console.log)).problems.map((one) => `${version.name}: ${one}`))
  }
  for (const problem of problems) console.error(`problem: ${problem}`)
  if (problems.length > 0) return 1
  if (named && existsSync(file)) {
    writeFileSync(file, named)
    console.log(`${next!.data} is ${commit.slice(0, 10)}. Commit ${LIST}.`)
  }
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)).catch((error) => (console.error(`error: ${(error as Error).message}`), 1)))
