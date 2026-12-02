/**
 * `bun run test:isolation` (OPS-12 step 9): the tenant-isolation suites, `infra/tests/isolation/*.isolation.ts`, which
 * `bun test`'s default file patterns do not match, so a plain `bun test` never starts them.
 *
 *   bun scripts/run-isolation-tests.ts            every suite against NEXGILE_ISOLATION_TARGET (default local)
 *   bun scripts/run-isolation-tests.ts --list     the files it would run
 *   bun scripts/run-isolation-tests.ts <filter>   only files whose name contains <filter>
 *
 * `local` needs OPS-01's stack (`bun run cloud:dev`): the web origin `http://localhost:5180` must answer, else it exits 1
 * with "start the stack: bun run cloud:dev". `staging` arrives with OPS-12 M3. Each file runs as `bun test ./<file>`
 * (the leading `./` makes Bun 1.3.10 run a file whose name does not match its patterns); the cases append their outcome
 * to a temporary file (`NEXGILE_ISOLATION_RESULTS`), and the run's result file, every case with its outcome and the
 * number of routes tested, is written to `infra/tests/isolation/results/<time>.json`. Exit 0 when nothing failed.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { RESULTS_VAR } from '../infra/tests/isolation/helpers/cases.ts'
import { buildResultFile, runFailed, summaryLines, type FileRun, type ResultFile } from '../infra/tests/isolation/helpers/results.ts'
import { isolationTarget, type IsolationTarget } from '../infra/tests/isolation/helpers/target.ts'

export const ROOT = resolve(import.meta.dir, '..')
export const ISOLATION_DIR = join(ROOT, 'infra', 'tests', 'isolation')
export const RESULTS_DIR = join(ISOLATION_DIR, 'results')
export const START_THE_STACK = 'start the stack: bun run cloud:dev'

/** The suite files of `dir`, sorted, as paths relative to the repository root (with `/` on every OS, as the result file keeps them). */
export function isolationFiles(dir = ISOLATION_DIR, root = ROOT): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.isolation.ts'))
    .sort()
    .map((name) => relative(root, join(dir, name)).split(sep).join('/'))
}

export interface RunDeps {
  /** Answers whether the target is up (the web origin answers its OpenAPI document). */
  reachable(target: IsolationTarget): Promise<boolean>
  /** Runs one file (`bun test ./<file>`) and answers its exit code. */
  runFile(file: string, env: Record<string, string>): number
  now(): Date
  commit(): string
  print(line: string): void
}

export const defaultDeps: RunDeps = {
  async reachable(target) {
    try {
      const res = await fetch(`${target.web}/api/v1/openapi.json`, { signal: AbortSignal.timeout(5_000) })
      return res.status === 200
    } catch {
      return false
    }
  },
  runFile(file, env) {
    const r = spawnSync('bun', ['test', `./${file}`, '--timeout', '120000'], { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' })
    return r.status ?? 1
  },
  now: () => new Date(),
  commit() {
    const r = spawnSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
    return r.status === 0 ? r.stdout.trim() : 'unknown'
  },
  print: (line) => console.log(line),
}

export interface RunOptions {
  env?: Record<string, string | undefined>
  filter?: string
  dir?: string
  resultsDir?: string
}

/** Runs the suites and writes the result file; answers it and where it was written, or an exit code before any run. */
export async function runIsolation(opts: RunOptions = {}, deps: RunDeps = defaultDeps): Promise<{ code: number; result?: ResultFile; file?: string }> {
  const env = opts.env ?? process.env
  let target: IsolationTarget
  try {
    target = isolationTarget(env)
  } catch (error) {
    deps.print(`run-isolation-tests: ${error instanceof Error ? error.message : String(error)}`)
    return { code: 2 }
  }
  if (target.name === 'staging') {
    deps.print('run-isolation-tests: staging runs (PLT-04\'s route suite, the nightly job) arrive with OPS-12 M3')
    return { code: 1 }
  }
  if (!(await deps.reachable(target))) {
    deps.print(`run-isolation-tests: ${target.web} does not answer; ${START_THE_STACK}`)
    return { code: 1 }
  }
  const files = isolationFiles(opts.dir).filter((f) => !opts.filter || f.includes(opts.filter))
  if (files.length === 0) {
    deps.print(`run-isolation-tests: no *.isolation.ts file${opts.filter ? ` matches ${opts.filter}` : ''}`)
    return { code: 1 }
  }
  const work = mkdtempSync(join(tmpdir(), 'isolation-run-'))
  const linesFile = join(work, 'cases.jsonl')
  writeFileSync(linesFile, '')
  const startedAt = deps.now()
  const runs: FileRun[] = []
  try {
    for (const file of files) {
      deps.print(`== ${file}`)
      const t0 = deps.now().getTime()
      const exitCode = deps.runFile(file, { [RESULTS_VAR]: linesFile, NEXGILE_ISOLATION_TARGET: target.name })
      runs.push({ file, exitCode, seconds: Math.round((deps.now().getTime() - t0) / 100) / 10 })
    }
    const result = buildResultFile(
      { target: target.name, commit: deps.commit(), startedAt: startedAt.toISOString(), finishedAt: deps.now().toISOString(), files: runs },
      readFileSync(linesFile, 'utf8'),
    )
    const dir = opts.resultsDir ?? RESULTS_DIR
    mkdirSync(dir, { recursive: true })
    const out = join(dir, `${startedAt.toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
    for (const line of summaryLines(result)) deps.print(line)
    deps.print(`result file: ${relative(ROOT, out)}`)
    return { code: runFailed(result) ? 1 : 0, result, file: out }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.includes('--list')) {
    for (const f of isolationFiles()) console.log(f)
    process.exit(0)
  }
  const { code } = await runIsolation({ filter: args.find((a) => !a.startsWith('-')) })
  process.exit(code)
}
