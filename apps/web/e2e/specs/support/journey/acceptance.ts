/**
 * Runs a finished repository's tests: its own, then the scenario's acceptance tests, copied in only now. The code was
 * written by a model, so it runs in a container of the runner image with no network, no capability, a read-only root and
 * the checkout mounted read-only. The tests run in a copy in the container's memory: a repository's own tests may write
 * to its files.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface TestOutcome {
  name: string
  passed: boolean
}

export interface TestRun {
  /** False when Bun never got to a test (a syntax error, a missing module). */
  ran: boolean
  tests: TestOutcome[]
  output: string
}

/** The tests of a `bun test` output, by its `(pass)` and `(fail)` lines. A long run lists its failures again at the end. */
export function parseBunTest(output: string): TestOutcome[] {
  const tests: TestOutcome[] = []
  for (const line of output.split(/\r?\n/)) {
    if (/^\d+ tests? failed:$/.test(line.trim())) break
    const m = /^\((pass|fail)\)\s+(.*?)(?:\s+\[[\d.]+m?s\])?$/.exec(line.trim())
    if (m) tests.push({ name: m[2]!, passed: m[1] === 'pass' })
  }
  return tests
}

/**
 * The test files Bun finds in `dir`, in the order of their paths. Left to itself Bun takes the order the disk lists them
 * in, and tests that leave something behind for the next file then pass on one machine and fail on another.
 */
export function testFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /[._](test|spec)\.[cm]?[jt]sx?$/.test(path) && !path.split('/').includes('node_modules'))
    .sort()
    .map((path) => `./${path}`)
}

/** `docker`'s arguments for `bun test <args>` on `dir`; the arguments reach the shell as its own, never as its script. */
export function testCommand(dir: string, args: readonly string[], image: string): string[] {
  return [
    'run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '1g', '--pids-limit', '256',
    '--tmpfs', '/tmp', '-e', 'HOME=/tmp', '-e', 'CI=1', '-v', `${dir}:/checkout:ro`, '-w', '/tmp', '--entrypoint', 'sh', image,
    '-c', 'cp -r /checkout /tmp/work && cd /tmp/work && exec bun test "$@"', 'sh', ...args,
  ]
}

/** Runs `args`, or every test file of `dir`. */
export function runBunTest(dir: string, args: readonly string[] = testFiles(dir), image = process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev'): TestRun {
  // a mkdtemp folder is its owner's alone, and the image runs as a person of its own
  chmodSync(dir, 0o755)
  const run = spawnSync('docker', testCommand(dir, args, image), { encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? `\n${run.error.message}` : ''}`
  const tests = parseBunTest(output)
  return { ran: tests.length > 0, tests, output }
}

/** Puts the scenario's acceptance tests in `dir`/acceptance. */
export function addAcceptance(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    const full = join(dir, 'acceptance', path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
}
