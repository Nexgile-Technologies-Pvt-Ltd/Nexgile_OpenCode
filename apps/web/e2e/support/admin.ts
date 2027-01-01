/**
 * Platform-api scripts against the local stack (PLT-01 step 2: run from the package folder with the stack's env):
 * `platformScript(args)`, and `setFlag(key, ...options)` for OPS-16's `admin flags set` (for example
 * `setFlag('cloud.tasks.start', '--deny-org', org.slug)`: one organisation only, since `flags kill` would turn the
 * feature off for every parallel test). The env file names paths as `${NEXGILE_REPO_ROOT}/…`, which Bun expands
 * from the process environment.
 *
 * `internalMetric(name)` reads one metric without labels from platform-api's internal listener (PLT-08 step 11), with
 * the stack's generated metrics token from `infra/.env.local` (never printed).
 */
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { oneProgram } from './one-program.ts'
import { REPO_ROOT } from './people.ts'

const run = promisify(execFile)
export const PLATFORM_DIR = join(REPO_ROOT, 'apps', 'platform-api')

const ENV_FILE = '--env-file=../../infra/.env.local'

// A small database pool: Bun's pool opens its connections eagerly (20 by default), and with platform-api's own
// pools and the scripts of two workers at once the stack's PostgreSQL (100 connections) answered "too many clients"
const platformEnv = (): NodeJS.ProcessEnv => ({ ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT, DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '4' })

export async function platformScript(args: string[], { timeout = 60_000 }: { timeout?: number } = {}): Promise<string> {
  const { stdout } = await run('bun', [ENV_FILE, ...args], { cwd: PLATFORM_DIR, env: platformEnv(), timeout })
  return stdout
}

/** One for each worker: a start costs two to five seconds of a processor, and a test sets several switches and texts. */
let program: ReturnType<typeof oneProgram> | undefined
const ask = (...args: string[]): Promise<string> => {
  program ??= oneProgram('bun', [ENV_FILE, 'scripts/e2e-program.ts'], { cwd: PLATFORM_DIR, env: platformEnv() })
  return program(args)
}

/** With every part on for everybody (`parts.ts`), an organisation that is only taken off the list would have the part all the same. */
const asMeant = (key: string, option: string): string => (option === '--remove-allow-org' && (process.env.NEXGILE_TEST_PARTS_ON ?? '').split(' ').includes(key) ? '--deny-org' : option)

export const setFlag = (key: string, ...options: string[]): Promise<string> => ask('flag', key, ...options.map((option) => asMeant(key, option)), '--reason', 'e2e', '--operator', 'e2e@example.test')

/** One notification to somebody, by platform-api's `scripts/dev-notify.ts`; answers its line. */
export const sendNotification = (...args: string[]): Promise<string> => ask('notify', ...args)

/** Every switch of Cowork and Settings that is delivered off is on for everybody, or for nobody but the organisations that are named in it. Answers their names. */
export const everyPart = async (to: 'on' | 'off'): Promise<string[]> => (await ask('parts', to)).split('\n').filter(Boolean)

/** The same for one organisation alone: it has all of them, none of them, or again what everybody has. */
export const everyPartOf = async (org: { slug: string }, to: 'on' | 'off' | 'asBefore'): Promise<string[]> => (await ask('parts', to, org.slug)).split('\n').filter(Boolean)

/** The file of weaknesses of one system of packages is read now, and not tomorrow, and every repository of the organisation is compared with it (SCN-4). */
export async function readWeaknesses(orgId: string, system = 'npm'): Promise<void> {
  await ask('weaknesses', system)
  for (const until = Date.now() + 150_000; (await ask('weaknesses', system, orgId)).trim() !== 'compared'; ) {
    if (Date.now() > until) throw new Error(`the repositories were not compared with the weaknesses of ${system} within 150 seconds`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** `seed`, `seed-all` and `lock` of platform-api's `scripts/spec-document.ts`. */
export const documentTexts = (command: 'seed' | 'seed-all' | 'lock', ...options: string[]): Promise<string> => ask(command, ...options)

/** The value `key` has in `infra/.env.local` (the stack's settings and generated secrets), or undefined. */
export function stackSetting(key: string): string | undefined {
  const line = readFileSync(join(REPO_ROOT, 'infra', '.env.local'), 'utf8').split('\n').find(l => l.startsWith(`${key}=`))
  const value = line?.slice(key.length + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
  return value || undefined
}

/** A metric without labels (a gauge such as `gateway_connections_open`) on platform-api's internal listener; 0 before its first sample. */
export async function internalMetric(name: string): Promise<number> {
  const port = process.env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || stackSetting('NEXGILE_DEV_PLATFORM_INTERNAL_PORT') || '4101'
  const token = stackSetting('PLATFORM_METRICS_TOKEN')
  const response = await fetch(`http://127.0.0.1:${port}/metrics`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  if (!response.ok) throw new Error(`the internal /metrics answered ${response.status}`)
  const lines = (await response.text()).split('\n')
  const sample = lines.find(l => l.startsWith(`${name} `))
  if (sample) return Number(sample.slice(name.length + 1).trim())
  // A gauge never set has no sample yet
  if (lines.some(l => l.startsWith(`# TYPE ${name} `))) return 0
  throw new Error(`no ${name} on the internal /metrics`)
}

/** The platform ends in the middle of its work and begins anew, as with a new version of it: the stack starts its service again when one of its files was written. `meanwhile`: done while nothing answers. */
export async function renewPlatform(meanwhile?: () => Promise<void>): Promise<void> {
  const answers = () => internalMetric('process_cpu_seconds_total').then(() => true, () => false)
  const file = join(PLATFORM_DIR, 'src', 'index.ts')
  writeFileSync(file, readFileSync(file))
  for (const isBack of [false, true]) {
    for (const end = Date.now() + 60_000; await answers() !== isBack;) {
      if (Date.now() > end) throw new Error(isBack ? 'the platform did not come back' : 'the platform did not end')
      await wait(100)
    }
    if (!isBack) await meanwhile?.()
  }
}
