/**
 * `bun run test:day <day> [files]`: runs tests as if it were another day (docs/cloud/database.md, "Tests on another day").
 *
 *   bun run test:day 2028-02-29 apps/platform-api/src/specs/release-fixes     unit tests, on that day at this time of day
 *   bun run test:day 2027-03-28 --at=01:30 --zone=Europe/Berlin packages/spec-model     in the night when the clock jumps
 *   bun run test:day +45 --db specs/handoff       database tests, 45 days from now
 *   bun run test:day 2027-03-01 apps/platform-api/src/studio/rules/__tests__/sets.integration.ts     the same, by their name
 *
 * Without `--db` (and without the name of an `*.integration.ts` file) it is `bun test` with these files. With it, it is
 * `bun run test:platform` with each of them as the filter, against a PostgreSQL of its own in `infra/.data/another-day`,
 * which has the same clock and is stopped afterwards; TEST_DATABASE_URL is not used.
 *
 * Why: a test that names a day of next month is green until that day, and then red on a morning when nobody changed
 * anything. And the product does things by the calendar: months of 28 days, a day that is 23 hours long.
 *
 * It needs Linux and a C compiler (`cc`): the clock is a small library in front of both programs (on-another-day/clock.c).
 * The programs that a test starts get it too (on-another-day/programs.ts). The times of files are today's: a test that
 * compares one of them with now is red on every other day, so a red test tells something only when it is green with `+0`.
 */
import { spawnSync } from 'node:child_process'
import { chownSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { clusterOwner, clusterUrl, lockOf, makeCluster, releaseStaleLock, startCluster, stopCluster, type Cluster } from './agents-dev/cluster.ts'
import { locatePostgres, MIN_POSTGRES_MAJOR, postgresBinCandidates } from './cloud-dev/local-postgres.ts'

const ROOT = resolve(import.meta.dir, '..')
const DAY_S = 86_400

export const USAGE = `bun run test:day <day> [--at=HH:MM] [--zone=Area/City] [--db] <files or part of a path>...
  <day>     2028-02-29, or +45 for 45 days from now
  --at      the time of day, in the zone (without it: the time of day that it is now)
  --zone    the time zone of the tests, for example Pacific/Auckland (without it: the one of this shell)
  --db      the files are database tests (*.integration.ts), which get a PostgreSQL with the same clock`

export interface AnotherDay {
  /** How many seconds the clock is ahead; less than 0 for a day that is over. */
  ahead: number
  zone: string | null
  db: boolean
  files: string[]
}

/** What a clock in `zone` shows at this moment, as `2027-03-28T01:30:00`. */
function shownIn(zone: string, at: number): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

/** The moment at which a clock in `zone` shows this. In an hour that comes twice it is the first one; an hour that is left out is the one after it. */
function momentOf(shown: string, zone: string): number {
  const wanted = Date.parse(`${shown}Z`)
  // How far the zone is from UTC on the day before and after: one of them is right, and the larger one is the earlier moment
  const distances = [-1, 1].map((d) => wanted + d * DAY_S * 1000).map((at) => Date.parse(`${shownIn(zone, at)}Z`) - at).sort((a, b) => b - a)
  return distances.map((d) => wanted - d).find((at) => shownIn(zone, at) === shown) ?? wanted - distances[1]!
}

/** What the command line asks for, or the sentence that says what is wrong with it. */
export function readArgs(args: readonly string[], now = Date.now(), here = Intl.DateTimeFormat().resolvedOptions().timeZone): AnotherDay | { problem: string } {
  const [day, ...files] = args.filter((a) => !a.startsWith('--'))
  const flags = args.filter((a) => a.startsWith('--'))
  const unknown = flags.find((f) => f !== '--db' && !/^--(at|zone)=./.test(f))
  if (unknown) return { problem: `${unknown} is not known here` }
  const value = (name: string) => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null
  const [at, zone] = [value('at'), value('zone')]
  if (!day) return { problem: 'say which day' }
  if (files.length === 0) return { problem: 'say which tests: all of them take hours' }
  if (at !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) return { problem: `${at} is not a time of day like 01:30` }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone ?? here })
  } catch {
    return { problem: `${zone} is not a time zone like Europe/Berlin` }
  }
  const inZone = zone ?? here
  const days = /^[+-]\d{1,5}$/.test(day) ? Number(day) : null
  // 2027-02-29 is the 1st of March for JavaScript: that is not what somebody means who writes it
  if (days === null && !(/^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day))) return { problem: `${day} is not a day like 2028-02-29 or +45` }
  const time = at === null ? shownIn(inZone, now).slice(11) : `${at}:00`
  const then = momentOf(`${days === null ? day : shownIn(inZone, now + days * DAY_S * 1000).slice(0, 10)}T${time}`, inZone)
  return { ahead: Math.round((then - now) / 1000), zone, db: flags.includes('--db') || files.some((f) => f.endsWith('.integration.ts')), files }
}

/** What each Bun of the run loads first, so that the programs which a test starts with an environment of their own have the other day too. */
const PROGRAMS = join(import.meta.dir, 'on-another-day', 'programs.ts')

/** The environment that moves the clock of a program and of what it starts. */
export function clockEnv(library: string, ahead: number, preload = process.env.LD_PRELOAD, options = process.env.BUN_OPTIONS): Record<string, string> {
  return { LD_PRELOAD: [preload, library].filter(Boolean).join(':'), CLOCK_AHEAD_SECONDS: String(ahead), BUN_OPTIONS: [options, `--preload=${PROGRAMS}`].filter(Boolean).join(' ') }
}

/** Builds the library once for each version of its source. Its path, or why there is none. */
export function buildClock(dir: string): { library: string } | { problem: string } {
  if (process.platform !== 'linux') return { problem: 'this works on Linux only (on Windows: in WSL)' }
  const source = join(import.meta.dir, 'on-another-day', 'clock.c')
  const library = join(dir, `clock-${Bun.hash(readFileSync(source)).toString(16)}.so`)
  if (existsSync(library)) return { library }
  mkdirSync(dir, { recursive: true })
  const made = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', library, source, '-ldl'], { encoding: 'utf8' })
  if (made.error) return { problem: 'there is no C compiler (`cc`): install gcc or clang' }
  return made.status === 0 ? { library } : { problem: `the clock could not be built: ${made.stderr.trim()}` }
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => done(port))
    })
  })
}

/** Starts the PostgreSQL with the moved clock. It is made at the first run and kept: its template takes a while. */
async function startDatabase(dir: string, clock: Record<string, string>): Promise<Cluster | { problem: string }> {
  const found = locatePostgres(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
  if (!('dir' in found)) return { problem: `database tests need PostgreSQL ${MIN_POSTGRES_MAJOR} or later on this machine` }
  const cluster: Cluster = { binDir: found.dir, dir: join(dir, 'pg'), port: await freePort(), logFile: join(dir, 'postgres.log'), owner: clusterOwner() }
  if (!existsSync(join(cluster.dir, 'PG_VERSION'))) {
    makeCluster(cluster, 'NEXGILE_ANOTHER_DAY_DIR', 'C.UTF-8')
    const more = join(cluster.dir, 'another-day.conf')
    writeFileSync(more, '# Written by `bun run test:day`: test data that nobody needs again\nmax_connections = 400\nfsync = off\nfull_page_writes = off\n')
    if (cluster.owner) chownSync(more, cluster.owner.uid, cluster.owner.gid)
    writeFileSync(join(cluster.dir, 'postgresql.conf'), "include 'another-day.conf'\n", { flag: 'a' })
  }
  const lock = lockOf(cluster.dir)
  if (lock === 'held') return { problem: `another \`bun run test:day\` uses the database in ${cluster.dir}: wait for it, or name another folder with NEXGILE_ANOTHER_DAY_DIR` }
  if (lock === 'stale') releaseStaleLock(cluster.dir)
  const before = { ...process.env }
  Object.assign(process.env, clock)
  try {
    startCluster(cluster)
  } finally {
    for (const name of Object.keys(clock)) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]
  }
  return cluster
}

export async function main(args: string[], out = { say: (line: string) => console.log(line), wrong: (line: string) => console.error(line) }): Promise<number> {
  const asked = readArgs(args)
  if ('problem' in asked) {
    out.wrong(`${asked.problem}\n\n${USAGE}`)
    return 2
  }
  const dir = resolve(process.env.NEXGILE_ANOTHER_DAY_DIR || join(ROOT, 'infra', '.data', 'another-day'))
  const built = buildClock(dir)
  if ('problem' in built) {
    out.wrong(built.problem)
    return 1
  }
  const clock = { ...clockEnv(built.library, asked.ahead), ...(asked.zone && { TZ: asked.zone }) }
  const then = new Date(Date.now() + asked.ahead * 1000)
  out.say(`The clock says ${then.toISOString().slice(0, 16)} UTC${asked.zone ? `, in ${asked.zone} ${then.toLocaleString('en-CA', { timeZone: asked.zone, hourCycle: 'h23' }).slice(0, 17)}` : ''}`)
  const run = (command: string[], env: Record<string, string>) =>
    Bun.spawn([process.execPath, ...command], { cwd: ROOT, env: { ...process.env, ...clock, ...env }, stdio: ['inherit', 'inherit', 'inherit'] }).exited
  if (!asked.db) return await run(['test', ...asked.files], {})

  const database = await startDatabase(dir, clock)
  if ('problem' in database) {
    out.wrong(database.problem)
    return 1
  }
  const stop = () => stopCluster(database)
  process.once('SIGINT', () => { stop(); process.exit(130) })
  process.once('SIGTERM', () => { stop(); process.exit(143) })
  try {
    let code = 0
    for (const file of asked.files) code = (await run([join('scripts', 'run-platform-integration-tests.ts'), file.replace(/^\.\//, '')], { TEST_DATABASE_URL: clusterUrl(database.port, 'postgres') })) || code
    return code
  } finally {
    const stopped = stop()
    if (!stopped.ok) out.wrong(`the database did not stop: ${stopped.says}`)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
