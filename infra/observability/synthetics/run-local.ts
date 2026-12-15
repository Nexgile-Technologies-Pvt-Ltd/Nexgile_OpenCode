#!/usr/bin/env bun
/**
 * Runs the synthetic checks against the local stack with k6 (OPS-04 step 6's stand-in for Synthetic Monitoring while
 * the stack is an owner item, #580 D): the same scripts, the web origin given as NEXGILE_BASE_URL instead of written
 * in, and the synthetic person's secrets from a file that only this run reads.
 *
 *   bun run cloud:dev                                                    # the local stack
 *   bun run scripts/ops/synthetic-setup.ts --env local                   # the organisation and workspace, once
 *   bun infra/observability/synthetics/run-local.ts [--web http://localhost:5180] [--checks web,api,workspace]
 *     [--rounds 1] [--every 60]
 *
 * Each round runs every check once (the pinned k6 image, `--network host`), prints one line per check (passed or the
 * step it failed at, and how long it took) and, after the last round, how many runs passed. Locally the person is
 * synthetic@nexgile.test (the development sign-in takes any email; NEXGILE_SYNTHETIC_USER overrides it, as for
 * synthetic-setup.ts). Exit 0 when every run passed, 1 when one failed, 2 usage or no Docker.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHECKS, SYNTHETICS_DIR, type SyntheticCheck } from './checks.ts'

/** grafana/k6 2.4.0 with Chromium for the browser check, by digest. */
export const K6_IMAGE = 'grafana/k6:2.4.0-with-browser@sha256:61192a56b64554ed96ef4c657cd936af5847a9335457299cf6d2d04122bb493a'
export const LOCAL_PERSON = { email: 'synthetic@nexgile.test', password: 'not-used-by-the-development-sign-in' }

export interface RunResult {
  job: string
  passed: boolean
  seconds: number
  /** The step a failed run stopped at (the script's `fail` message), or the k6 exit when it gave none. */
  reason: string
}

export interface Options {
  web: string
  checks: SyntheticCheck[]
  rounds: number
  everySeconds: number
}

export function parseOptions(argv: string[]): Options | string {
  const o: Options = { web: 'http://localhost:5180', checks: CHECKS, rounds: 1, everySeconds: 60 }
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = [argv[i], argv[i + 1]]
    if (value === undefined) return `${flag} needs a value`
    i++
    if (flag === '--web') {
      if (!/^https?:\/\/[^/\s]+$/.test(value)) return '--web takes an origin such as http://localhost:5180'
      o.web = value
    } else if (flag === '--checks') {
      const names = value.split(',').map((s) => s.trim().replace(/^nexgile-/, ''))
      const picked = CHECKS.filter((c) => names.includes(c.job.replace(/^nexgile-/, '')))
      if (picked.length !== names.length) return `--checks takes ${CHECKS.map((c) => c.job.replace(/^nexgile-/, '')).join(', ')}`
      o.checks = picked
    } else if (flag === '--rounds' || flag === '--every') {
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1 || n > 1440) return `${flag} takes a whole number from 1 to 1440`
      if (flag === '--rounds') o.rounds = n
      else o.everySeconds = n
    } else return `unknown argument ${flag}`
  }
  return o
}

/** The message of k6's error line for a failed run (`fail()` throws a GoError with it), without k6's stack. */
export function failureReason(output: string, exit: number | null): string {
  const m = /level=error msg="(?:Uncaught \(in promise\) )?(?:GoError: )?((?:[^"\\]|\\.)*)"/.exec(output)
  if (m) return m[1]!.split('\\n')[0]!.replace(/\\"/g, '"')
  return `k6 exited ${exit}`
}

/** One run of one check, as Synthetic Monitoring would run it, against `web`. */
export function runCheck(check: SyntheticCheck, web: string, secretsDir: string): RunResult {
  const started = performance.now()
  const out = spawnSync(
    'docker',
    [
      'run', '--rm', '--network', 'host',
      // as this user, so the secrets file stays readable by it alone
      '--user', `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`, '-e', 'HOME=/tmp',
      '-v', `${SYNTHETICS_DIR}:/scripts:ro`,
      '-v', `${secretsDir}:/secrets:ro`,
      '-e', `NEXGILE_BASE_URL=${web}`,
      K6_IMAGE, 'run', '--quiet', '--no-usage-report', '--secret-source=file=/secrets/secrets.txt', `/scripts/${check.script}`,
    ],
    { encoding: 'utf8', timeout: check.timeoutMs + 60_000 },
  )
  const seconds = (performance.now() - started) / 1000
  const passed = out.status === 0
  return { job: check.job, passed, seconds, reason: passed ? '' : failureReason(`${out.stdout}${out.stderr}`, out.status) }
}

export async function main(argv: string[], io: { out: (l: string) => void; err: (l: string) => void; env: Record<string, string | undefined> }): Promise<number> {
  const options = parseOptions(argv)
  if (typeof options === 'string') {
    io.err(`run-local.ts: ${options}`)
    return 2
  }
  if (spawnSync('docker', ['image', 'inspect', K6_IMAGE], { encoding: 'utf8' }).status !== 0) {
    io.err(`run-local.ts: needs Docker and ${K6_IMAGE} (docker pull it)`)
    return 2
  }
  let person = LOCAL_PERSON
  if (io.env.NEXGILE_SYNTHETIC_USER?.trim()) {
    const parsed = JSON.parse(io.env.NEXGILE_SYNTHETIC_USER) as { email?: string; password?: string }
    person = { email: String(parsed.email ?? ''), password: String(parsed.password ?? LOCAL_PERSON.password) }
  }
  // The secrets live only for this run, readable by this user alone (k6 runs as it)
  const secretsDir = mkdtempSync(join(tmpdir(), 'nexgile-synthetics-'))
  chmodSync(secretsDir, 0o700)
  const file = join(secretsDir, 'secrets.txt')
  writeFileSync(file, `nexgile-synthetic-email=${person.email}\nnexgile-synthetic-password=${person.password}\n`, { mode: 0o600 })
  const results: RunResult[] = []
  try {
    for (let round = 1; round <= options.rounds; round++) {
      const began = Date.now()
      for (const check of options.checks) {
        const r = runCheck(check, options.web, secretsDir)
        results.push(r)
        io.out(`round ${round} ${r.job.padEnd(18)} ${r.passed ? 'passed' : 'FAILED'} in ${r.seconds.toFixed(1)} s${r.passed ? '' : `: ${r.reason}`}`)
      }
      if (round < options.rounds) await Bun.sleep(Math.max(0, options.everySeconds * 1000 - (Date.now() - began)))
    }
  } finally {
    rmSync(secretsDir, { recursive: true, force: true })
  }
  const passed = results.filter((r) => r.passed).length
  io.out(`${passed} of ${results.length} runs passed`)
  return passed === results.length ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), { out: (l) => console.log(l), err: (l) => console.error(l), env: process.env }))
