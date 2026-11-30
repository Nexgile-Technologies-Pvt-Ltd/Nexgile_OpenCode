/**
 * Source maps for crash reports (DSK-08, #484).
 *
 * The main process (`dist/main.cjs`), the three preloads and the renderer are bundled with source
 * maps. When SENTRY_AUTH_TOKEN is set, `scripts/build.ts` runs this after the bundles are built and
 * before electron-builder packages them:
 *
 *   sentry-cli sourcemaps inject <paths>                     (a debug ID in each bundle and its map)
 *   sentry-cli sourcemaps upload --release <version> <paths> (to SENTRY_ORG / SENTRY_PROJECT)
 *
 * Debug IDs tie each bundle to its own map, so the build jobs of the six platforms and two editions,
 * which share one release name, cannot mix them up. The maps never ship: electron-builder.yml leaves
 * out `**\/*.map` and scripts/release/check-source-maps.ts fails a build that has one.
 *
 * The token reaches sentry-cli through its environment only, never its arguments. Without a token
 * nothing is uploaded and the build says so. A --release build fails when the upload fails, when the
 * token is set without SENTRY_ORG and SENTRY_PROJECT, and when the build has a Sentry DSN but no
 * token, since its crash reports would point into bundled code. Other builds only warn.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'

export type Env = Record<string, string | undefined>

/** What gets a debug ID and is uploaded, relative to apps/electron/dist. */
export const SOURCE_MAP_TARGETS = [
  'main.cjs',
  'bootstrap-preload.cjs',
  'browser-toolbar-preload.cjs',
  'browser-page-preload.cjs',
  'renderer',
] as const

/**
 * The paths given to sentry-cli: each bundle with its map, and the renderer folder. sentry-cli only
 * finds a map among the paths it is given, so a bundle named without its map would get a debug ID
 * that its map lacks, and would be uploaded without it.
 */
export function sentryCliPaths(): string[] {
  return SOURCE_MAP_TARGETS.flatMap(target => (target === 'renderer' ? [target] : [target, `${target}.map`]))
}

export type SourceMapPlan =
  | { action: 'upload'; org: string; project: string; release: string }
  | { action: 'skip'; reason: string }
  | { action: 'fail'; reason: string }

const DOCS = 'docs/release.md, "Built into the app"'

export function planSourceMapUpload(env: Env, options: { release: boolean; version: string }): SourceMapPlan {
  const token = env.SENTRY_AUTH_TOKEN?.trim()
  const dsn = env.NEXGILE_SENTRY_DSN?.trim()
  if (!token) {
    if (options.release && dsn) {
      return {
        action: 'fail',
        reason: `NEXGILE_SENTRY_DSN is set but SENTRY_AUTH_TOKEN is not: this release's crash reports would point into bundled code. Set SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT (${DOCS}), or build without the DSN.`,
      }
    }
    return {
      action: 'skip',
      reason: dsn
        ? 'SENTRY_AUTH_TOKEN is not set: source maps are not uploaded.'
        : 'SENTRY_AUTH_TOKEN is not set and this build has no NEXGILE_SENTRY_DSN (crash reporting is off): source maps are not uploaded.',
    }
  }
  const missing = (['SENTRY_ORG', 'SENTRY_PROJECT'] as const).filter(name => !env[name]?.trim())
  if (missing.length) {
    const reason = `SENTRY_AUTH_TOKEN is set but ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not (${DOCS}).`
    return options.release ? { action: 'fail', reason } : { action: 'skip', reason: `${reason} Source maps are not uploaded.` }
  }
  if (!options.version.trim()) return { action: 'fail', reason: 'apps/electron/package.json has no version to name the release.' }
  return { action: 'upload', org: env.SENTRY_ORG!.trim(), project: env.SENTRY_PROJECT!.trim(), release: options.version.trim() }
}

/** The release name the app reports (`app.getVersion()`, the version in apps/electron/package.json). */
export function appVersion(electronDir: string): string {
  return String((JSON.parse(readFileSync(join(electronDir, 'package.json'), 'utf8')) as { version?: unknown }).version ?? '')
}

/** Every `.map` file under `dir`, relative to it, sorted. */
export function findSourceMaps(dir: string): string[] {
  const found: string[] = []
  const walk = (current: string) => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.map')) found.push(relative(dir, path).split(sep).join('/'))
    }
  }
  walk(dir)
  return found.sort()
}

/** Which targets have a bundle but no map next to it (the renderer counts when it has any map). */
export function targetsWithoutMaps(distDir: string): string[] {
  const missing: string[] = []
  for (const target of SOURCE_MAP_TARGETS) {
    const path = join(distDir, target)
    if (!existsSync(path)) missing.push(`${target} (not built)`)
    else if (statSync(path).isDirectory() ? !findSourceMaps(path).length : !existsSync(`${path}.map`)) missing.push(target)
  }
  return missing
}

/**
 * Delete the `.map` files of the packages the build stages into apps/electron/node_modules for
 * electron-builder's extraResources (the language server, ripgrep's helpers). Returns what it removed.
 */
export function removeSourceMaps(dir: string): string[] {
  const maps = findSourceMaps(dir)
  for (const map of maps) rmSync(join(dir, map), { force: true })
  return maps
}

export interface CommandResult {
  exitCode: number
}

/** Runs one command with the given environment; output goes to the build log. */
export type RunCommand = (cmd: string[], options: { cwd: string; env: Env }) => Promise<CommandResult>

export const runCommand: RunCommand = async (cmd, options) => {
  const proc = Bun.spawn({ cmd, cwd: options.cwd, env: options.env, stdout: 'inherit', stderr: 'inherit' })
  return { exitCode: await proc.exited }
}

/** sentry-cli from the installed @sentry/cli package, run with this Bun. */
export function sentryCliCommand(rootDir: string): string[] {
  const require = createRequire(join(rootDir, 'package.json'))
  return [process.execPath, require.resolve('@sentry/cli/bin/sentry-cli')]
}

export interface UploadSourceMapsOptions {
  /** apps/electron/dist */
  distDir: string
  plan: SourceMapPlan
  /** A --release build: problems fail the build instead of warning */
  release: boolean
  env?: Env
  cli?: string[]
  run?: RunCommand
  log?: (line: string) => void
  now?: () => number
}

export interface UploadSourceMapsResult {
  uploaded: boolean
  /** Wall time of inject and upload, in seconds (DSK-08: under 2 minutes per build job) */
  seconds?: number
  warning?: string
}

export class SourceMapUploadError extends Error {}

/**
 * Inject debug IDs and upload the maps when the plan says so. Throws SourceMapUploadError when a
 * release build cannot upload them; returns a warning for any other build.
 */
export async function uploadSourceMaps(options: UploadSourceMapsOptions): Promise<UploadSourceMapsResult> {
  const log = options.log ?? (line => console.log(line))
  const env = options.env ?? process.env
  const now = options.now ?? Date.now
  const problem = (reason: string): UploadSourceMapsResult => {
    if (options.release) throw new SourceMapUploadError(reason)
    log(`WARNING: ${reason}`)
    return { uploaded: false, warning: reason }
  }

  const { plan } = options
  if (plan.action === 'fail') return problem(plan.reason)
  if (plan.action === 'skip') {
    log(`Source maps: ${plan.reason}`)
    return { uploaded: false }
  }

  const missing = targetsWithoutMaps(options.distDir)
  if (missing.length) return problem(`no source map for ${missing.join(', ')} in ${options.distDir}: source maps are not uploaded.`)

  const cli = options.cli ?? sentryCliCommand(resolve(options.distDir, '..', '..', '..'))
  const run = options.run ?? runCommand
  const targets = sentryCliPaths()
  // The token stays in the environment, where sentry-cli reads it; it is never an argument
  const childEnv: Env = { ...env, SENTRY_ORG: plan.org, SENTRY_PROJECT: plan.project }
  const started = now()

  log(`Source maps: adding debug IDs to ${SOURCE_MAP_TARGETS.join(', ')}...`)
  const inject = await run([...cli, 'sourcemaps', 'inject', ...targets], { cwd: options.distDir, env: childEnv })
  if (inject.exitCode !== 0) return problem(`sentry-cli sourcemaps inject failed (exit code ${inject.exitCode}): source maps are not uploaded.`)

  log(`Source maps: uploading to ${plan.org}/${plan.project} for release ${plan.release}...`)
  const upload = await run(
    [...cli, 'sourcemaps', 'upload', '--release', plan.release, '--org', plan.org, '--project', plan.project, ...targets],
    { cwd: options.distDir, env: childEnv },
  )
  if (upload.exitCode !== 0) return problem(`sentry-cli sourcemaps upload failed (exit code ${upload.exitCode}): release ${plan.release} has no source maps in Sentry.`)

  const seconds = Math.round((now() - started) / 100) / 10
  log(`Source maps: uploaded for release ${plan.release} in ${seconds} s`)
  return { uploaded: true, seconds }
}
