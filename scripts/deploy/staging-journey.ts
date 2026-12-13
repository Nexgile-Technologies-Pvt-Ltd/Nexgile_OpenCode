#!/usr/bin/env bun
/**
 * SPC-18's multi-person journey (`@phase4`) against staging, as a step of `deploy.ts deploy` (OPS-03 step 4.7). The
 * deploy runs it after the smoke tests and before it records the deployment, once the repository variable
 * `NEXGILE_STAGING_PHASE4` is `on`, so a release whose journey fails is recorded as a failed deploy and cannot be
 * promoted:
 *
 *   bun scripts/deploy/staging-journey.ts --base-url https://app.<staging domain>
 *
 * 1. Signs the journey's four people (`specs-asha`, `specs-ben`, `specs-chen`, `specs-vik` of
 *    `NEXGILE_STAGING_TEST_USERS`) in through the real sign-in page with staging-sign-in.ts, into a new folder (0700,
 *    files 0600).
 * 2. Runs `bun run test:e2e:web -- --project=chromium --grep @phase4` with `E2E_STORAGE_STATE_DIR`,
 *    `E2E_PHASE4_PEOPLE` (emails only) and `NEXGILE_E2E_WEB_URL` set, and without `NEXGILE_STAGING_TEST_USERS`: the
 *    journey never sees a password.
 * 3. Removes the folder, whatever happened.
 * 4. Fails the step when the journey ran no step: Playwright exits 0 when it skips the journey, which it does on
 *    staging until the test GitHub App and repository exist (#580 B), so a skip must not read as a pass. The proof
 *    that it ran is its step log (`apps/web/e2e/reports/phase4-journey.json`, or `E2E_PHASE4_REPORT`), removed
 *    before the run and read after it: at least one step, and every step passed.
 *
 * `E2E_PHASE4_MODEL_URL` (OPS-08's staging fake model, as the runner reaches it) is required; `E2E_PHASE4_MODEL_ID` is
 * optional (the journey's default is `fake-phase4`). Exits with the journey's code, 1 when a person was not signed in
 * or the journey ran no step, 2 for a wrong argument or a missing variable.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkBaseUrl, main as signInMain, parseTestUsers, phase4People, PHASE4_NAMES } from './staging-sign-in.ts'

export const USAGE = 'usage: bun scripts/deploy/staging-journey.ts --base-url <https://app.staging…>'
export const JOURNEY = ['bun', 'run', 'test:e2e:web', '--', '--project=chromium', '--grep', '@phase4'] as const

type Env = Record<string, string | undefined>

export interface JourneyDeps {
  signIn(argv: string[], env: Env): Promise<number>
  /** Runs the journey with this environment; returns its exit code. */
  run(argv: readonly string[], env: Env): number
  /** Where the folder of storage states is made. */
  tmp: string
  /** The journey's step log (SPC-18's Phase4Log), the proof that it ran. */
  report: string
  log(line: string): void
  error(line: string): void
}

/** The journey's environment: the caller's, without the passwords, with the folder, the people and the web app. */
export function journeyEnv(env: Env, stateDir: string, people: Record<string, string>, baseUrl: string): Env {
  const out: Env = { ...env, E2E_STORAGE_STATE_DIR: stateDir, E2E_PHASE4_PEOPLE: JSON.stringify(people), NEXGILE_E2E_WEB_URL: baseUrl }
  delete out.NEXGILE_STAGING_TEST_USERS
  return out
}

export async function main(argv: string[], env: Env = process.env, deps?: Partial<JourneyDeps>): Promise<number> {
  const d: JourneyDeps = {
    signIn: (args, e) => signInMain(args, e),
    run: (args, e) => spawnSync(args[0]!, args.slice(1), { stdio: 'inherit', env: e as NodeJS.ProcessEnv }).status ?? 1,
    tmp: env.RUNNER_TEMP || tmpdir(),
    report: env.E2E_PHASE4_REPORT?.trim() || join(dirname(dirname(import.meta.dir)), 'apps', 'web', 'e2e', 'reports', 'phase4-journey.json'),
    log: line => console.log(line),
    error: line => console.error(line),
    ...deps,
  }
  let base: URL
  try {
    if (argv.length !== 2 || argv[0] !== '--base-url') throw new Error('--base-url <url> is the only argument')
    base = checkBaseUrl(argv[1]!)
  } catch (err) {
    d.error(`error: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`)
    return 2
  }
  const raw = env.NEXGILE_STAGING_TEST_USERS?.trim()
  if (!raw) {
    d.error('error: NEXGILE_STAGING_TEST_USERS is not set; the journey needs the staging test people (#580 A)')
    return 2
  }
  if (!env.E2E_PHASE4_MODEL_URL?.trim()) {
    d.error("error: E2E_PHASE4_MODEL_URL is not set; the journey needs OPS-08's staging fake model (repository variable NEXGILE_PHASE4_MODEL_URL)")
    return 2
  }
  let people: Record<string, string> | null
  try {
    people = phase4People(parseTestUsers(raw))
  } catch (err) {
    d.error(`error: ${err instanceof Error ? err.message : String(err)}`)
    return 2
  }
  if (!people) {
    d.error(`error: NEXGILE_STAGING_TEST_USERS lacks one of ${Object.values(PHASE4_NAMES).join(', ')}`)
    return 2
  }
  const dir = mkdtempSync(join(d.tmp, 'nexgile-phase4-'))
  try {
    const signedIn = await d.signIn(['--base-url', base.origin, '--out', dir, '--only', Object.values(PHASE4_NAMES).join(',')], env)
    if (signedIn !== 0) {
      d.error('error: the journey did not run, because its people were not all signed in (above)')
      return 1
    }
    d.log(`SPC-18's journey (@phase4) against ${base.origin}, as ${Object.keys(people).length} people`)
    rmSync(d.report, { force: true })
    const code = d.run(JOURNEY, journeyEnv(env, dir, people, base.origin))
    if (code !== 0) {
      d.log(`The journey failed (exit ${code}); ${d.report} says at which step`)
      return code
    }
    const ran = journeySteps(d.report)
    if (ran.total === 0) {
      d.error(`error: the journey ran no step (Playwright skipped it, see above): on staging it skips until the test GitHub App and repository exist (#580 B), so NEXGILE_STAGING_PHASE4 stays off until then`)
      return 1
    }
    if (ran.failed > 0) {
      d.error(`error: ${ran.failed} of the journey's ${ran.total} steps failed in ${d.report}`)
      return 1
    }
    d.log(`The journey passed: ${ran.total} steps`)
    return 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The steps the journey's step log holds, and how many failed; none when it was not written. */
export function journeySteps(file: string): { total: number; failed: number } {
  if (!existsSync(file)) return { total: 0, failed: 0 }
  try {
    const steps = (JSON.parse(readFileSync(file, 'utf8')) as { steps?: { pass?: boolean }[] }).steps ?? []
    return { total: steps.length, failed: steps.filter(step => step.pass !== true).length }
  } catch {
    return { total: 0, failed: 0 }
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
