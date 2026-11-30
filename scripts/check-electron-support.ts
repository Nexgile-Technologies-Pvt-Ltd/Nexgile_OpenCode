/**
 * Is the Electron the app ships still supported (DSK-17, docs/release.md "Electron")? Electron supports "the latest
 * three stable major versions" (electronjs.org, "Electron Releases").
 *
 *   bun run scripts/check-electron-support.ts [--release] [--warn] [--releases-file <path>]
 *       [--eol-within <days>] [--eol-file <path>]
 *
 * The shipped version is `node_modules/electron/package.json`, or the version `bun.lock` resolves when nothing is
 * installed (a CI job that only runs this check need not install). The releases come from
 * `https://releases.electronjs.org/releases.json` (15 s timeout, 3 tries 5 s apart) or `--releases-file`; only
 * stable versions count (no `-` in `version`).
 *
 * Fails (exit 1) with `Electron <major> is not supported (supported: <a>, <b>, <c>)` when the shipped major is not
 * one of the latest three. With `--release` it also fails with `Electron <x.y.z> is behind <x.y.w>, released <date>`
 * when a newer release of the same major came out more than 7 days ago (by the dates releases.json gives). With `--eol-within <days>` (the weekly job)
 * it also fails when the shipped major's end of life on endoflife.date (`https://endoflife.date/api/electron.json`,
 * field `eol`, or `--eol-file`) is less than that many days away.
 *
 * When the releases cannot be read: exit 1 with `--release` (re-run the job), else a `::warning::` and exit 0.
 * `--warn` makes every failure a `::warning::` and exit 0 (only while the app is on an unsupported major, DSK-17
 * M1). The result goes to stdout and, when set, `$GITHUB_STEP_SUMMARY`.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dir, '..')
export const RELEASES_URL = 'https://releases.electronjs.org/releases.json'
export const EOL_URL = 'https://endoflife.date/api/electron.json'
/** Electron supports the latest three stable majors. */
export const SUPPORTED_MAJORS = 3
/** A newer patch of the shipped major must be taken within this many days (docs/release.md "Electron"). */
export const PATCH_WINDOW_DAYS = 7
export const FETCH_TIMEOUT_MS = 15_000
export const FETCH_TRIES = 3
export const FETCH_PAUSE_MS = 5_000
const DAY_MS = 24 * 60 * 60 * 1000

/** One entry of releases.json (it has more fields). */
export interface ElectronRelease {
  version: string
  date: string
}

/** One entry of endoflife.date's electron.json: `eol` is a date, or a boolean when the date is not known. */
export interface ElectronCycle {
  cycle: string
  eol: string | boolean
}

export interface CheckOptions {
  release: boolean
  warn: boolean
  releasesFile?: string
  eolWithinDays?: number
  eolFile?: string
}

/** `[major, minor, patch]` of a stable `x.y.z`, else null. */
export function stableParts(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim().replace(/^v/, ''))
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** Negative when `a` is older than `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = stableParts(a)!
  const pb = stableParts(b)!
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
}

/** The stable releases (prereleases such as `46.0.0-beta.1` dropped), grouped by major, newest first in each. */
export function stableByMajor(releases: readonly ElectronRelease[]): Map<number, ElectronRelease[]> {
  const byMajor = new Map<number, ElectronRelease[]>()
  for (const r of releases) {
    if (typeof r?.version !== 'string' || r.version.includes('-')) continue
    const parts = stableParts(r.version)
    if (!parts) continue
    const list = byMajor.get(parts[0]) ?? []
    list.push(r)
    byMajor.set(parts[0], list)
  }
  for (const list of byMajor.values()) list.sort((a, b) => compareVersions(b.version, a.version))
  return byMajor
}

/** The latest `count` stable majors, newest first. */
export function supportedMajors(releases: readonly ElectronRelease[], count = SUPPORTED_MAJORS): number[] {
  return [...stableByMajor(releases).keys()].sort((a, b) => b - a).slice(0, count)
}

/** Whole days from the UTC day of `now` to the day `day` (`YYYY-MM-DD`): negative when `day` is earlier. */
function daysUntil(now: Date, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`)) / DAY_MS)
}

export interface SupportResult {
  shipped: string
  supported: number[]
  /** The newest stable release of all. */
  newest: ElectronRelease | null
  /** The newest stable release of the shipped major. */
  newestOfMajor: ElectronRelease | null
  problems: string[]
}

/**
 * The problems of `shipped` against `releases` on `now`: an unsupported major; with `release`, a newer release of
 * the same major out for more than `PATCH_WINDOW_DAYS` (named by the newest such release).
 */
export function checkSupport(shipped: string, releases: readonly ElectronRelease[], opts: { release: boolean; now: Date }): SupportResult {
  const parts = stableParts(shipped)
  if (!parts) throw new Error(`The shipped Electron version is not x.y.z: ${shipped}`)
  const byMajor = stableByMajor(releases)
  const supported = supportedMajors(releases)
  if (supported.length === 0) throw new Error('The Electron releases list has no stable release')
  const newest = byMajor.get(supported[0]!)![0]!
  const ofMajor = byMajor.get(parts[0]) ?? []
  const problems: string[] = []
  if (!supported.includes(parts[0])) problems.push(`Electron ${parts[0]} is not supported (supported: ${supported.join(', ')})`)
  if (opts.release) {
    const overdue = ofMajor.find(r => compareVersions(r.version, shipped) > 0 && -daysUntil(opts.now, r.date) > PATCH_WINDOW_DAYS)
    if (overdue) problems.push(`Electron ${shipped} is behind ${overdue.version}, released ${overdue.date}`)
  }
  return { shipped, supported, newest, newestOfMajor: ofMajor[0] ?? null, problems }
}

/** The problem when the shipped major's end of life is less than `withinDays` away (or passed), else null. */
export function eolProblem(major: number, cycles: readonly ElectronCycle[], withinDays: number, now: Date): string | null {
  const cycle = cycles.find(c => String(c?.cycle) === String(major))
  if (!cycle) return null
  if (cycle.eol === true) return `Electron ${major} has reached its end of life`
  if (typeof cycle.eol !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(cycle.eol)) return null
  const days = daysUntil(now, cycle.eol)
  if (days < 0) return `Electron ${major} reached its end of life on ${cycle.eol}`
  if (days < withinDays) return `Electron ${major} reaches its end of life on ${cycle.eol}, in ${days} days`
  return null
}

/** The installed Electron's version, else the one bun.lock resolves. */
export function shippedVersion(root: string = REPO_ROOT): string {
  const installed = join(root, 'node_modules', 'electron', 'package.json')
  if (existsSync(installed)) return (JSON.parse(readFileSync(installed, 'utf-8')) as { version: string }).version
  const lock = join(root, 'bun.lock')
  if (existsSync(lock)) {
    const match = /^\s*"electron": \["electron@(\d+\.\d+\.\d+)"/m.exec(readFileSync(lock, 'utf-8'))
    if (match) return match[1]!
  }
  throw new Error('Electron is neither installed (node_modules/electron) nor in bun.lock')
}

export interface Deps {
  root: string
  now: () => Date
  /** Reads a URL as JSON; throws on a failure. */
  fetchJson: (url: string) => Promise<unknown>
  sleep: (ms: number) => Promise<void>
  log: (line: string) => void
  summary: (markdown: string) => void
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

const defaultDeps = (): Deps => ({
  root: REPO_ROOT,
  now: () => new Date(),
  fetchJson: defaultFetchJson,
  sleep: ms => Bun.sleep(ms),
  log: line => console.log(line),
  summary: markdown => {
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
  },
})

/** `url` read as JSON, tried `FETCH_TRIES` times `FETCH_PAUSE_MS` apart; the last error is thrown. */
export async function fetchWithRetries(url: string, deps: Pick<Deps, 'fetchJson' | 'sleep'>): Promise<unknown> {
  let last: unknown
  for (let attempt = 1; attempt <= FETCH_TRIES; attempt++) {
    try {
      return await deps.fetchJson(url)
    } catch (error) {
      last = error
      if (attempt < FETCH_TRIES) await deps.sleep(FETCH_PAUSE_MS)
    }
  }
  throw last
}

async function readList<T>(file: string | undefined, url: string, deps: Deps): Promise<T[]> {
  const value = file ? JSON.parse(readFileSync(resolve(deps.root, file), 'utf-8')) : await fetchWithRetries(url, deps)
  if (!Array.isArray(value)) throw new Error(`${file ?? url} is not a list`)
  return value as T[]
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Runs the check and returns the exit code. */
export async function runCheck(opts: CheckOptions, given: Partial<Deps> = {}): Promise<number> {
  const deps = { ...defaultDeps(), ...given }
  const fail = (lines: string[]): number => {
    for (const line of lines) deps.log(opts.warn ? `::warning::${line}` : `::error::${line}`)
    return opts.warn ? 0 : 1
  }
  let shipped: string
  try {
    shipped = shippedVersion(deps.root)
  } catch (error) {
    return fail([message(error)])
  }
  let releases: ElectronRelease[]
  try {
    releases = await readList<ElectronRelease>(opts.releasesFile, RELEASES_URL, deps)
  } catch (error) {
    const line = `Could not read the Electron releases (${message(error)}), so Electron ${shipped} was not checked`
    if (opts.release && !opts.warn) return fail([line])
    deps.log(`::warning::${line}`)
    return 0
  }
  let result: SupportResult
  try {
    result = checkSupport(shipped, releases, { release: opts.release, now: deps.now() })
  } catch (error) {
    return fail([message(error)])
  }
  if (opts.eolWithinDays !== undefined) {
    try {
      const cycles = await readList<ElectronCycle>(opts.eolFile, EOL_URL, deps)
      const problem = eolProblem(stableParts(shipped)![0], cycles, opts.eolWithinDays, deps.now())
      if (problem) result.problems.push(problem)
    } catch (error) {
      deps.log(`::warning::Could not read Electron's end-of-life dates (${message(error)})`)
    }
  }
  const newest = result.newest ? `${result.newest.version} (${result.newest.date})` : 'none'
  const newestOfMajor = result.newestOfMajor ? `${result.newestOfMajor.version} (${result.newestOfMajor.date})` : 'none'
  deps.log(`Shipped: Electron ${shipped}. Supported majors: ${result.supported.join(', ')}. Newest: ${newest}. Newest of ${stableParts(shipped)![0]}: ${newestOfMajor}.`)
  deps.summary([
    '## Electron support',
    '',
    '| Shipped | Supported majors | Newest | Newest of the shipped major |',
    '| --- | --- | --- | --- |',
    `| ${shipped} | ${result.supported.join(', ')} | ${newest} | ${newestOfMajor} |`,
    '',
    ...(result.problems.length ? result.problems.map(p => `- ${p}`) : ['Supported.']),
    '',
  ].join('\n'))
  if (result.problems.length) return fail(result.problems)
  deps.log(`Electron ${shipped} is supported`)
  return 0
}

export function parseArgs(argv: readonly string[]): CheckOptions {
  const opts: CheckOptions = { release: false, warn: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const value = () => {
      const next = argv[++i]
      if (next === undefined || next.startsWith('--')) throw new Error(`${arg} needs a value`)
      return next
    }
    if (arg === '--release') opts.release = true
    else if (arg === '--warn') opts.warn = true
    else if (arg === '--releases-file') opts.releasesFile = value()
    else if (arg === '--eol-file') opts.eolFile = value()
    else if (arg === '--eol-within') {
      const days = Number(value())
      if (!Number.isInteger(days) || days < 0) throw new Error('--eol-within needs a whole number of days')
      opts.eolWithinDays = days
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return opts
}

if (import.meta.main) {
  try {
    process.exit(await runCheck(parseArgs(process.argv.slice(2))))
  } catch (error) {
    console.error(`::error::${message(error)}`)
    process.exit(1)
  }
}
