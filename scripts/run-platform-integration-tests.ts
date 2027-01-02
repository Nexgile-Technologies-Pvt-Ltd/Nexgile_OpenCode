/**
 * `bun run test:platform`: the database integration tests (`*.integration.ts`) of the platform packages, each file in a
 * process and a database of its own, against TEST_DATABASE_URL (an admin URL of a PostgreSQL 16 server; docs/cloud/database.md).
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform
 *   bun scripts/run-platform-integration-tests.ts --list      print the files it would run
 *   bun scripts/run-platform-integration-tests.ts <filter>    only files whose path contains <filter>
 *   ... --without=agent-runtime     all but the files whose path contains this
 *   ... --jobs=2       two files at a time (one without it), quicker on a machine of your own; a file's output is
 *                      printed once it is done. A test that measures a time can fail beside others, and more than two
 *                      need more connections than the local stack's PostgreSQL allows (docs/cloud/database.md)
 *   ... --shard=1/4    the first of four parts that take about as long, to divide the files over four machines
 *
 * Each file runs as `bun test ./<file>` (the leading `./` is needed: on Bun 1.3.10 a bare path is read as a name
 * filter) with this process's environment. Afterwards the captured output is searched for database passwords
 * (`nexgile-dev` and the password of each database URL in the environment): finding one fails the run.
 *
 * The log guard of PLT-09: every secret value a test writes (apps/platform-api/test/helpers/secret-guard.ts) is
 * appended to the file named by NEXGILE_SECRET_GUARD_FILE, which this runner sets for the run. Each test world
 * searches its own logs, answers, job payloads and audit rows before its database is dropped; at the end this
 * runner searches the output of every file for every value, and finding one fails the run.
 *
 * OPS-04's log check: every JSON line a `test` logger of platform-api writes is also appended to the file named by
 * NEXGILE_LOG_CAPTURE_FILE, which this runner sets for the run. After the last file it runs
 * apps/platform-api/src/observability/__tests__/logging.test.ts with NEXGILE_LOG_CAPTURE_CHECK pointing at it: every
 * line must be JSON with the required fields and hold no email address or secret shape, and no request may have two
 * access lines. A failure there fails the run.
 *
 * OPS-07's local log scan: every span platform-api's test tracer ends is appended to NEXGILE_TRACE_CAPTURE_FILE too.
 * Both captures are kept after the run in `infra/.data/logs/test-platform/` (`platform-api.log`, the log lines;
 * `platform-api.traces.jsonl`, the spans), which `bun run infra/observability/scan-logs.ts --source local` reads with
 * the stack's own logs. Each run replaces them.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { createTestDatabase, NOT_REACHABLE_MESSAGE, testDatabaseReachable } from '../packages/db/src/testing.ts'
import { databasePassword } from '../packages/db/src/url.ts'
import { evenPart, readPart } from './ci/even-parts.ts'

/** Folders searched for `*.integration.ts`; later issues add theirs. */
export const PLATFORM_TEST_FOLDERS = ['packages/db', 'packages/agent-runtime', 'apps/agent-runtime', 'apps/platform-api', 'infra/dev/company', 'infra/dev/company-network', 'infra/dr', 'infra/load/agents', 'infra/load/company-map', 'infra/load/cowork', 'infra/load/specs', 'scripts/company-map', 'scripts/deploy'] // gitleaks:allow: names of folders; the generic rule takes what follows "api" for a key

export const ROOT = resolve(import.meta.dir, '..')

/** Every `*.integration.ts` under the folders, sorted, as paths relative to the repository root (with `/`, on Windows too). */
export function findIntegrationTests(root = ROOT, folders = PLATFORM_TEST_FOLDERS): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name.endsWith('.integration.ts')) found.push(relative(root, path).split(sep).join('/'))
    }
  }
  for (const folder of folders) {
    const dir = join(root, folder)
    if (existsSync(dir)) walk(dir)
  }
  return found.sort()
}

/** The value of `--<name>=` in `args`, or undefined. */
const option = (args: string[], name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)

/**
 * The seconds that the longest files took on GitHub's machine (31 December 2026; those of packages/agent-runtime on a
 * developer's); each of the others took under 100. A file that got longer or shorter only makes the shards less even.
 */
export const LONG_FILES: Readonly<Record<string, number>> = {
  'apps/agent-runtime/src/__tests__/every-route.integration.ts': 2057,
  'apps/platform-api/test/guest-project-routes.integration.ts': 777,
  'apps/platform-api/src/specs/__tests__/api.integration.ts': 642,
  'infra/load/agents/monday.integration.ts': 640,
  'apps/agent-runtime/src/__tests__/microsoft-teams-killed.integration.ts': 633,
  'apps/agent-runtime/src/__tests__/excel-killed.integration.ts': 557,
  'apps/platform-api/src/studio/access/__tests__/every-route.integration.ts': 541,
  'apps/platform-api/test/tenant-isolation.integration.ts': 495,
  'apps/platform-api/src/studio/decision-tables/__tests__/tables-killed.integration.ts': 494,
  'apps/agent-runtime/src/__tests__/github-killed.integration.ts': 482,
  'apps/agent-runtime/src/__tests__/every-route-away.integration.ts': 450,
  'apps/agent-runtime/src/__tests__/project-systems-killed.integration.ts': 434,
  'apps/agent-runtime/src/__tests__/confluence-killed.integration.ts': 400,
  'apps/agent-runtime/src/__tests__/repairs-killed.integration.ts': 392,
  'apps/agent-runtime/src/package-tests/__tests__/from-ready-cases.integration.ts': 390,
  'apps/agent-runtime/src/__tests__/schedules-killed.integration.ts': 371,
  'apps/agent-runtime/src/__tests__/salesforce-killed.integration.ts': 311,
  'infra/load/cowork/walk.integration.ts': 300,
  'apps/platform-api/src/company-map/across/__tests__/by-chance-warehouses.integration.ts': 300,
  'infra/load/company-map/walk.integration.ts': 295,
  'apps/platform-api/test/area-routes.integration.ts': 298,
  'apps/agent-runtime/src/__tests__/studio-improving-killed.integration.ts': 296,
  'apps/agent-runtime/src/__tests__/worker-load.integration.ts': 296,
  'apps/agent-runtime/src/__tests__/social-systems-killed.integration.ts': 285,
  'infra/load/agents/agents.integration.ts': 283,
  'infra/load/specs/walk.integration.ts': 280,
  'apps/agent-runtime/src/__tests__/connection-proofs-killed.integration.ts': 253,
  'apps/platform-api/src/knowledge/__tests__/knowledge-confluence.integration.ts': 253,
  'apps/agent-runtime/src/__tests__/studio-tests.integration.ts': 251,
  'apps/platform-api/src/company-map/across/__tests__/by-chance-apps.integration.ts': 253,
  'apps/agent-runtime/src/__tests__/microsoft-killed.integration.ts': 248,
  'apps/agent-runtime/src/__tests__/case-sets-killed.integration.ts': 242,
  'apps/agent-runtime/src/__tests__/quiet-work-killed.integration.ts': 240,
  'apps/agent-runtime/src/__tests__/customers-killed.integration.ts': 238,
  'apps/agent-runtime/src/__tests__/connection-checks-killed.integration.ts': 236,
  'apps/platform-api/src/company-map/across/__tests__/by-chance.integration.ts': 235,
  'apps/agent-runtime/src/__tests__/business-killed.integration.ts': 234,
  'apps/agent-runtime/src/__tests__/message-systems-killed.integration.ts': 231,
  'apps/agent-runtime/src/__tests__/conversations-killed.integration.ts': 228,
  'apps/agent-runtime/src/__tests__/new-parts-killed.integration.ts': 220,
  'apps/agent-runtime/src/__tests__/google-docs-killed.integration.ts': 213,
  'packages/agent-runtime/src/connectors/sql/__tests__/snowflake.integration.ts': 213,
  'apps/platform-api/test/wrong-requests.integration.ts': 213,
  'apps/agent-runtime/src/__tests__/changed-settings.integration.ts': 210,
  'packages/db/test/migrate.integration.ts': 210,
  'packages/agent-runtime/src/agent-memory/service/__tests__/clouds.integration.ts': 207,
  'apps/agent-runtime/src/__tests__/dev-replay.integration.ts': 201,
  'apps/agent-runtime/src/__tests__/outside-killed.integration.ts': 201,
  'apps/agent-runtime/src/__tests__/programs-killed.integration.ts': 199,
  'apps/agent-runtime/src/__tests__/guard-killed.integration.ts': 198,
  'apps/agent-runtime/src/__tests__/studio-improving-looks.integration.ts': 197,
  'apps/agent-runtime/src/__tests__/sharepoint-killed.integration.ts': 196,
  'apps/agent-runtime/src/__tests__/alerts-killed.integration.ts': 192,
  'apps/platform-api/src/studio/company-map/__tests__/map-killed.integration.ts': 192,
  'apps/agent-runtime/src/__tests__/event-addresses-killed.integration.ts': 192,
  'apps/platform-api/src/company-map/across/__tests__/kept-and-matched-by-chance-apps.integration.ts': 190,
  'apps/agent-runtime/src/__tests__/data-troubles.integration.ts': 189,
  'apps/agent-runtime/src/__tests__/work-systems-killed.integration.ts': 187,
  'apps/agent-runtime/src/__tests__/studio-improving-bounds.integration.ts': 185,
  'packages/agent-runtime/src/connectors/sql/__tests__/redshift.integration.ts': 183,
  'infra/load/agents/as-tested.integration.ts': 181,
  'apps/agent-runtime/src/__tests__/web-killed.integration.ts': 179,
  'apps/agent-runtime/src/__tests__/google-killed.integration.ts': 178,
  'infra/load/agents/change-secrets.integration.ts': 178,
  'packages/agent-runtime/src/engine/__tests__/stops.integration.ts': 172,
  'apps/platform-api/src/studio/git/__tests__/any-order-git.integration.ts': 169,
  'apps/agent-runtime/src/__tests__/slack-killed.integration.ts': 167,
  'packages/agent-runtime/src/conversations/__tests__/history.integration.ts': 165,
  'apps/agent-runtime/src/__tests__/sheets-killed.integration.ts': 161,
  'apps/agent-runtime/src/__tests__/tries.integration.ts': 159,
  'apps/platform-api/src/specs/agent-chat/__tests__/turns.integration.ts': 156,
  'apps/agent-runtime/src/__tests__/dev.integration.ts': 154,
  'packages/agent-runtime/src/gateway/__tests__/in-a-conversation.integration.ts': 152,
  'apps/agent-runtime/src/__tests__/use-planned-killed.integration.ts': 151,
  'apps/platform-api/src/knowledge/__tests__/knowledge-places.integration.ts': 151,
  'apps/platform-api/src/studio/hosted/real/__tests__/hosted-work.integration.ts': 150,
  'apps/agent-runtime/src/__tests__/connection-repairs-killed.integration.ts': 148,
  'infra/load/agents/faults/bad-day.integration.ts': 148,
  'apps/agent-runtime/src/__tests__/quality-rounds-killed.integration.ts': 145,
  'apps/agent-runtime/src/__tests__/area-proofs-killed.integration.ts': 144,
  'packages/agent-runtime/src/calculations/__tests__/killed.integration.ts': 142,
  'apps/agent-runtime/src/__tests__/test-command.integration.ts': 141,
  'apps/agent-runtime/src/__tests__/test-workers.integration.ts': 136,
  'apps/agent-runtime/src/__tests__/quality.integration.ts': 135,
  'apps/agent-runtime/src/__tests__/run-questions-killed.integration.ts': 133,
  'apps/platform-api/src/studio/assistant/__tests__/ready-systems.integration.ts': 133,
  'apps/platform-api/test/lists-to-their-end.integration.ts': 132,
  'apps/agent-runtime/src/__tests__/quality-rounds.integration.ts': 131,
  'apps/agent-runtime/src/__tests__/chats-killed.integration.ts': 130,
  'apps/platform-api/src/company-map/across/__tests__/ways-by-chance.integration.ts': 130,
  'apps/agent-runtime/src/__tests__/other-agents-killed.integration.ts': 126,
  'apps/agent-runtime/src/__tests__/search-killed.integration.ts': 124,
  'infra/load/agents/templates-as-tested.integration.ts': 123,
  'apps/agent-runtime/src/package-tests/__tests__/bench.integration.ts': 122,
  'apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts': 122,
  'apps/platform-api/test/guest-routes.integration.ts': 122,
  'apps/agent-runtime/src/__tests__/usage-killed.integration.ts': 120,
  'apps/platform-api/src/company-map/across/__tests__/odd-by-chance-apps.integration.ts': 120,
  'apps/platform-api/src/company-map/across/__tests__/rated-by-chance-apps.integration.ts': 120,
  'apps/agent-runtime/src/__tests__/tables-killed.integration.ts': 119,
  'apps/platform-api/src/specs/rule-evidence/__tests__/pushes.integration.ts': 119,
  'apps/platform-api/src/specs/__tests__/recovery-work.integration.ts': 118,
  'packages/agent-runtime/src/gateway/__tests__/any-order.integration.ts': 117,
  'packages/agent-runtime/src/connectors/sql/__tests__/databricks.integration.ts': 116,
  'apps/agent-runtime/src/__tests__/set-up-project.integration.ts': 114,
  'infra/load/agents/faults/faults.integration.ts': 114,
  'packages/agent-runtime/src/knowledge-bases/__tests__/own-index-killed.integration.ts': 113,
  'apps/platform-api/src/knowledge/meetings/__tests__/arriving-meetings-week-teams.integration.ts': 111,
  'apps/agent-runtime/src/__tests__/models-list-killed.integration.ts': 110,
  'packages/agent-runtime/src/knowledge-bases/__tests__/own-index-many.integration.ts': 110,
  'apps/agent-runtime/src/__tests__/test-groups.integration.ts': 106,
  'apps/agent-runtime/src/__tests__/area-settings.integration.ts': 105,
  'apps/agent-runtime/src/__tests__/case-tests-killed.integration.ts': 105,
  'apps/agent-runtime/src/__tests__/returned-goods.integration.ts': 104,
  'apps/platform-api/src/specs/search/__tests__/search.integration.ts': 104,
  'apps/agent-runtime/src/__tests__/judges-a-group-killed.integration.ts': 103,
  'apps/agent-runtime/src/__tests__/studio-rounds.integration.ts': 103,
  'apps/agent-runtime/src/__tests__/memory-of-me-killed.integration.ts': 102,
  'apps/agent-runtime/src/__tests__/proposed-memory-killed.integration.ts': 102,
  'apps/agent-runtime/security/console.integration.ts': 100,
  'apps/agent-runtime/src/__tests__/every-route-stopped.integration.ts': 90,
  'apps/platform-api/src/company-map/across/__tests__/middle-by-chance.integration.ts': 90,
  'infra/load/agents/files.integration.ts': 65,
}
/** The seconds of a file that is not one of them: 362 of the Runtime took 30 on average, 55 of platform-api 17. */
export const OTHER_FILE = 25

/**
 * The files of `--shard=<i>/<n>`, in their order. The longest file goes first, each to the shard with the least to do, so
 * that two long ones are not in one job (which then ran out of its hour) and neighbours are in different ones.
 */
export function shardOf(files: string[], shard: string | undefined): string[] {
  if (shard === undefined) return files
  const part = readPart(shard)
  if (!part) throw new Error(`--shard is <i>/<n>, from 1/n to n/n; got ${JSON.stringify(shard)}`)
  return evenPart(files, part, (file) => LONG_FILES[file] ?? OTHER_FILE)
}

/** How many files run at a time: `--jobs=<n>`, else one. */
export function jobsOf(jobs: string | undefined): number {
  if (jobs === undefined) return 1
  if (!/^[1-9]\d?$/.test(jobs)) throw new Error(`--jobs is a number from 1 to 99; got ${JSON.stringify(jobs)}`)
  return Number(jobs)
}

/** Tests the command that drops every test database, so it would take those of the files beside it. */
export const RUNS_ALONE = 'packages/db/test/drop-all.integration.ts'

/** The files that may run beside others, and the one that runs by itself after them. */
export function turnsOf(files: string[]): string[][] {
  return [files.filter((f) => f !== RUNS_ALONE), files.filter((f) => f === RUNS_ALONE)]
}

/**
 * These count the databases that the tests of a package make for themselves (`nexgile_tests_…`), on the whole server. So one of them would
 * find those of another one that runs beside it, and be red without a fault.
 */
export const COUNT_THE_SAME: ReadonlySet<string> = new Set([
  'apps/agent-runtime/src/__tests__/studio-improving-killed.integration.ts',
  'apps/agent-runtime/src/__tests__/studio-rounds-killed.integration.ts',
  'apps/agent-runtime/src/__tests__/studio-rounds.integration.ts',
  'apps/agent-runtime/src/__tests__/studio-tests.integration.ts',
  'apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts',
])

/** Does the files with so many at a time as `jobs` says, in their order, but never two of `COUNT_THE_SAME` beside each other. */
export async function doTurn(files: string[], jobs: number, run: (file: string) => Promise<void>): Promise<void> {
  const waiting = [...files]
  let counts = false
  const work = async () => {
    for (;;) {
      const at = waiting.findIndex((file) => !(counts && COUNT_THE_SAME.has(file)))
      // none is left, or only those that the worker does next who has one of them now
      if (at < 0) return
      const [file] = waiting.splice(at, 1) as [string]
      const one = COUNT_THE_SAME.has(file)
      if (one) counts = true
      await run(file)
      if (one) counts = false
    }
  }
  await Promise.all(Array.from({ length: jobs }, work))
}

/** Passwords that must never appear in test output: the local one and each database URL's in `env`. */
export function secretsToFind(env: Record<string, string | undefined>): string[] {
  const secrets = new Set(['nexgile-dev'])
  for (const [name, value] of Object.entries(env)) {
    if (!value || !/DATABASE_.*URL$|^TEST_DATABASE_URL$/.test(name)) continue
    const password = databasePassword(value)
    if (password && password.length >= 4) secrets.add(password)
  }
  return [...secrets]
}

/** The variable that names the file of guarded secret values (test/helpers/secret-guard.ts). */
export const SECRET_GUARD_FILE_VAR = 'NEXGILE_SECRET_GUARD_FILE'

/** The variable naming the file platform-api's test loggers append their lines to (observability/logger.ts). */
export const LOG_CAPTURE_FILE_VAR = 'NEXGILE_LOG_CAPTURE_FILE'
/** The file OPS-04's logging test checks every line of. */
export const LOG_CAPTURE_CHECK_VAR = 'NEXGILE_LOG_CAPTURE_CHECK'
export const LOGGING_TEST = 'apps/platform-api/src/observability/__tests__/logging.test.ts'
/** The variable naming the file platform-api's test tracer appends its spans to (observability/tracing.ts). */
export const TRACE_CAPTURE_FILE_VAR = 'NEXGILE_TRACE_CAPTURE_FILE'
/** Where the run's log lines and spans are kept for `scan-logs.ts --source local` (OPS-07 step 6). */
export const KEPT_CAPTURE_DIR = join('infra', '.data', 'logs', 'test-platform')

/** Copies the run's captures to `dir` (replacing an earlier run's); the paths written. */
export function keepCaptures(captures: Array<[from: string, name: string]>, dir: string): string[] {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const kept: string[] = []
  for (const [from, name] of captures) {
    if (!existsSync(from)) continue
    copyFileSync(from, join(dir, name))
    kept.push(join(dir, name))
  }
  return kept
}

/** The guarded values written to `file` (one per line); none when it does not exist. */
export function readGuardedValues(file: string): string[] {
  if (!existsSync(file)) return []
  return [...new Set(readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length >= 16))]
}

/** The secrets of `secrets` that occur in `text`. */
export function leakedSecrets(text: string, secrets: string[]): string[] {
  return secrets.filter((s) => text.includes(s))
}

interface FileResult {
  file: string
  code: number
  pass: number
  fail: number
  ms: number
}

/** So many tests of a file go beside each other, where it says so (`test.concurrent`), and not Bun's twenty: each may have a whole program with eight connections, and a server of PostgreSQL gives 97. */
const MOST_BESIDE = 10

/**
 * How one file is run. A test or a hook without a time of its own may take half a minute and not Bun's five seconds: the first file after a new
 * migration makes the database that the others copy, and that alone takes longer than five seconds on a busy machine.
 */
export const testCommand = (file: string): string[] => [process.execPath, 'test', '--timeout', '30000', '--max-concurrency', String(MOST_BESIDE), `./${file}`]

/** Runs one file. Its output goes to this process's as it comes, or with `whole` in one piece once the file is done. */
async function runFile(file: string, sink: string[], env: Record<string, string | undefined>, whole = false): Promise<FileResult> {
  const started = performance.now()
  const proc = Bun.spawn(testCommand(file), { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
  let output = ''
  const pump = async (stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true })
      output += text
      if (!whole) out.write(text)
    }
  }
  await Promise.all([pump(proc.stdout, process.stdout), pump(proc.stderr, process.stderr)])
  const code = await proc.exited
  if (whole) process.stdout.write(`\n== ${file}\n${output}`)
  sink.push(output)
  const count = (word: string) => Number(new RegExp(`^\\s*(\\d+) ${word}$`, 'm').exec(output)?.[1] ?? 0)
  return { file, code, pass: count('pass'), fail: count('fail'), ms: performance.now() - started }
}

export async function main(args: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const filter = args.find((a) => !a.startsWith('-'))
  const without = option(args, 'without')
  const files = shardOf(findIntegrationTests().filter((f) => (!filter || f.includes(filter)) && (!without || !f.includes(without))), option(args, 'shard'))
  const jobs = jobsOf(option(args, 'jobs'))
  if (args.includes('--list')) {
    for (const f of files) console.log(f)
    return 0
  }
  if (!(await testDatabaseReachable(env))) {
    console.error(NOT_REACHABLE_MESSAGE)
    return 1
  }
  if (files.length === 0) {
    console.error(filter ? `no *.integration.ts file matches ${JSON.stringify(filter)}` : 'no *.integration.ts files found')
    return 1
  }
  // The template takes longer than the 5 s a test's beforeAll has, on a busy machine: made in there, it was never finished
  try {
    await (await createTestDatabase({ report: false })).drop()
  } catch (err) {
    console.error((err as Error).message)
    return 1
  }
  const outputs: string[] = []
  const results: FileResult[] = []
  const guardDir = mkdtempSync(join(tmpdir(), 'nexgile-secret-guard-'))
  const guardFile = join(guardDir, 'values.txt')
  const logFile = join(guardDir, 'log-lines.jsonl')
  const traceFile = join(guardDir, 'spans.jsonl')
  let guarded: string[] = []
  let logCheck: FileResult | null = null
  try {
    for (const turn of turnsOf(files)) {
      await doTurn(turn, jobs, async (file) => {
        if (jobs === 1) console.log(`\n== ${file}`)
        results.push(await runFile(file, outputs, { ...process.env, [SECRET_GUARD_FILE_VAR]: guardFile, [LOG_CAPTURE_FILE_VAR]: logFile, [TRACE_CAPTURE_FILE_VAR]: traceFile }, jobs > 1))
      })
    }
    guarded = readGuardedValues(guardFile)
    if (existsSync(logFile)) {
      console.log(`\n== ${LOGGING_TEST} (every log line the suite wrote, OPS-04)`)
      const { [LOG_CAPTURE_FILE_VAR]: _off, [TRACE_CAPTURE_FILE_VAR]: _spansOff, ...rest } = process.env
      logCheck = await runFile(LOGGING_TEST, outputs, { ...rest, [LOG_CAPTURE_CHECK_VAR]: logFile })
    }
    const kept = keepCaptures([[logFile, 'platform-api.log'], [traceFile, 'platform-api.traces.jsonl']], join(ROOT, KEPT_CAPTURE_DIR))
    if (kept.length > 0) console.log(`\nkept for scan-logs --source local: ${kept.map((p) => relative(ROOT, p).split(sep).join('/')).join(', ')}`)
  } finally {
    rmSync(guardDir, { recursive: true, force: true })
  }
  console.log('\n== test:platform summary')
  for (const r of results) console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.file}: ${r.pass} pass, ${r.fail} fail (${(r.ms / 1000).toFixed(1)} s)`)
  const pass = results.reduce((n, r) => n + r.pass, 0)
  const fail = results.reduce((n, r) => n + r.fail, 0)
  const failedFiles = results.filter((r) => r.code !== 0)
  console.log(`${results.length} files, ${pass} pass, ${fail} fail`)
  const leaked = leakedSecrets(outputs.join('\n'), secretsToFind(env))
  if (leaked.length > 0) {
    console.error(`error: the test output contains ${leaked.length} database password(s); find and remove what printed it`)
    return 1
  }
  console.log('no database password in the test output')
  const found = leakedSecrets(outputs.join('\n'), guarded)
  if (found.length > 0) {
    console.error(`error: the test output contains ${found.length} of the ${guarded.length} secret values the tests wrote (log guard, PLT-09)`)
    return 1
  }
  console.log(`log guard: none of the ${guarded.length} secret values the tests wrote is in the test output`)
  if (logCheck && logCheck.code !== 0) {
    console.error('error: a log line the suite wrote breaks OPS-04\'s schema or holds personal data (see the logging test above)')
    return 1
  }
  if (logCheck) console.log('log lines: every line the suite wrote passes OPS-04\'s schema')
  return failedFiles.length > 0 ? 1 : 0
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
