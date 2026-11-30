/**
 * Check that the app version is consistent before a release (issue #5), and that a release follows the version
 * policy of docs/release.md "Versions" (DSK-04).
 *
 *   bun run check-version                                  versions consistent
 *   bun run check-version --tag v0.16.0-rc.1 [options]     a tag push: also the release checks below
 *   bun run check-version --release [options]              a by-hand release of the app version: the same checks
 *
 * The desktop app's version (apps/electron/package.json, which the app reports
 * and electron-updater compares) must be a valid semver, the root package.json
 * must carry the same version, and a release tag, when given, must name that
 * version. (`bun run release <version>` also moves the workspace packages that
 * share the app version; their versions are not published anywhere.)
 *
 * The release checks (--tag or --release):
 * - the tag is `v` plus MAJOR.MINOR.PATCH, optionally `-rc.N` or `-beta.N` (so `v0.16`, `v0.16.0.1` and
 *   `release-0.16.0` are refused);
 * - the version has its release notes (scripts/release/notes.ts);
 * - the version is newer than every version of its line (MAJOR.MINOR) in the edition's versions.json, read from
 *   NEXGILE_SITE_URL (default https://code.nexgile.com; a 404 means nothing is published yet).
 *
 * Options: --edition standard|taa (whose versions.json), --dry-run (a feed that cannot be read, or a version that
 * is not newer, is a warning instead of a failure), --allow-republish (the version itself may be listed already:
 * the workflow's `force` input).
 */

import { existsSync, readdirSync, readFileSync } from 'fs'
import { join, relative, resolve } from 'path'
import { releaseNotesFor } from './release/notes'
import { DEFAULT_NEXGILE_SITE_URL, editionReleasesFolder } from '../packages/shared/src/nexgile-services'
import type { NexgileEdition } from '../packages/shared/src/config/taa'
import { compareVersions, parseVersionsIndex } from '../packages/shared/src/version/manifest'

const REPO_ROOT = resolve(import.meta.dir, '..')
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** package.json files of the root, apps/* and packages/*. */
export function versionedPackageFiles(root: string = REPO_ROOT): string[] {
  const files = [join(root, 'package.json')]
  for (const group of ['apps', 'packages']) {
    const dir = join(root, group)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name, 'package.json')
      if (entry.isDirectory() && existsSync(file)) files.push(file)
    }
  }
  return files
}

export function readVersion(file: string): string | undefined {
  return (JSON.parse(readFileSync(file, 'utf-8')) as { version?: string }).version
}

/** Problems with the versions (empty = consistent). */
export function checkVersions(root: string = REPO_ROOT, tag?: string): { version: string; problems: string[] } {
  const appFile = join(root, 'apps', 'electron', 'package.json')
  const version = readVersion(appFile) ?? ''
  const problems: string[] = []
  if (!SEMVER.test(version)) problems.push(`apps/electron/package.json: "${version}" is not a valid version`)
  for (const file of [join(root, 'package.json')]) {
    const v = readVersion(file)
    if (v !== undefined && v !== version) {
      problems.push(`${relative(root, file)}: version ${v}, but the app is ${version}`)
    }
  }
  if (tag !== undefined) {
    const tagVersion = tag.replace(/^refs\/tags\//, '').replace(/^v/, '')
    if (tagVersion !== version) problems.push(`Tag ${tag} does not match the app version ${version}`)
  }
  return { version, problems }
}

/** A release tag (docs/release.md "Versions"): v + MAJOR.MINOR.PATCH, optionally -rc.N or -beta.N (N from 1). */
export const RELEASE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:rc|beta)\.[1-9]\d*)?$/

/** Why `tag` cannot start a release, or undefined when it can. */
export function releaseTagProblem(tag: string): string | undefined {
  const name = tag.replace(/^refs\/tags\//, '')
  if (RELEASE_TAG.test(name)) return undefined
  return `${JSON.stringify(tag)} is not a release tag: use v<MAJOR>.<MINOR>.<PATCH>, optionally with -rc.<N> or -beta.<N>, `
    + 'for example v0.16.0 or v0.16.0-rc.1 (docs/release.md "Versions")'
}

/** The line a version belongs to: MAJOR.MINOR (`0.16.0-rc.1` -> `0.16`). */
export function releaseLine(version: string): string {
  return version.replace(/^v/, '').split('.').slice(0, 2).join('.')
}

/**
 * Why `version` cannot be released next to the versions already in `index` (a versions.json document): it must be
 * newer than every version of its line. Another line does not count, so a hotfix of an older line is allowed.
 */
export function notNewerProblem(version: string, index: unknown, options: { allowRepublish?: boolean } = {}): string | undefined {
  const line = releaseLine(version)
  const sameLine = parseVersionsIndex(index).filter(v => releaseLine(v.version) === line)
  const newest = sameLine[0]
  if (!newest) return undefined
  const order = compareVersions(version, newest.version)
  if (order > 0) return undefined
  if (order === 0) {
    if (options.allowRepublish) return undefined
    return `${version} is already in versions.json: use the next version, or the force input to re-publish a failed publish (docs/release.md)`
  }
  return `${version} is not newer than ${newest.version}, already in versions.json (the ${line} line): use a version after ${newest.version}`
}

export type FeedRead = { url: string; index: unknown } | { url: string; unreachable: string }

/** The edition's versions.json on the release host; a 404 is an empty list (nothing published yet). */
export async function readPublishedVersions(siteUrl: string, edition: NexgileEdition, fetchImpl: typeof fetch = fetch): Promise<FeedRead> {
  const url = `${siteUrl.replace(/\/+$/, '')}/${editionReleasesFolder(edition)}/versions.json`
  let response: Response
  try {
    response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(15_000) } as RequestInit)
  } catch (error) {
    return { url, unreachable: error instanceof Error ? error.message : String(error) }
  }
  if (response.status === 404) return { url, index: { versions: [] } }
  if (!response.ok) return { url, unreachable: `HTTP ${response.status}` }
  try {
    return { url, index: JSON.parse(await response.text()) as unknown }
  } catch {
    return { url, unreachable: 'the answer is not valid JSON' }
  }
}

export interface ReleaseCheckOptions {
  root?: string
  /** The pushed tag; without it, the app version's own tag (`v<version>`, a by-hand release). */
  tag?: string
  edition?: NexgileEdition
  siteUrl?: string
  /** A by-hand dry run: the feed's problems are warnings. */
  dryRun?: boolean
  allowRepublish?: boolean
  notesDir?: string
  fetchImpl?: typeof fetch
}

/** The checks of a release run's `prepare` job. Problems fail it; warnings are only printed. */
export async function checkRelease(options: ReleaseCheckOptions = {}): Promise<{ version: string; problems: string[]; warnings: string[] }> {
  const root = options.root ?? REPO_ROOT
  const { version, problems } = checkVersions(root, options.tag)
  const warnings: string[] = []
  const tagProblem = releaseTagProblem(options.tag ?? `v${version}`)
  if (tagProblem) problems.push(options.tag ? `Tag ${tagProblem}` : `The app version ${version} cannot be released: ${tagProblem}`)
  try {
    releaseNotesFor(version, options.notesDir ?? join(root, 'apps', 'electron', 'resources', 'release-notes'))
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error))
  }
  if (!SEMVER.test(version)) return { version, problems, warnings }

  const feedProblems = options.dryRun ? warnings : problems
  const feed = await readPublishedVersions(options.siteUrl ?? DEFAULT_NEXGILE_SITE_URL, options.edition ?? 'standard', options.fetchImpl)
  if ('unreachable' in feed) {
    feedProblems.push(`Could not read ${feed.url} (${feed.unreachable}), so ${version} was not compared with the published versions${options.dryRun ? '' : ' (set NEXGILE_SITE_URL, or fix the release host)'}`)
  } else {
    const problem = notNewerProblem(version, feed.index, { allowRepublish: options.allowRepublish })
    if (problem) feedProblems.push(problem)
  }
  return { version, problems, warnings }
}

function optionValue(argv: string[], name: string): string | undefined {
  const at = argv.findIndex(a => a === name || a.startsWith(`${name}=`))
  if (at < 0) return undefined
  return argv[at]!.includes('=') ? argv[at]!.slice(argv[at]!.indexOf('=') + 1) : argv[at + 1]
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<number> {
  const tag = optionValue(argv, '--tag')
  const edition = optionValue(argv, '--edition') ?? 'standard'
  if (edition !== 'standard' && edition !== 'taa') {
    console.error('--edition must be standard or taa')
    return 2
  }
  if (tag === undefined && !argv.includes('--release')) {
    const { version, problems } = checkVersions(REPO_ROOT)
    if (problems.length) {
      console.error(`Version check failed:\n  - ${problems.join('\n  - ')}`)
      return 1
    }
    console.log(`Version ${version} OK`)
    return 0
  }
  const { version, problems, warnings } = await checkRelease({
    tag,
    edition,
    siteUrl: env.NEXGILE_SITE_URL || DEFAULT_NEXGILE_SITE_URL,
    dryRun: argv.includes('--dry-run'),
    allowRepublish: argv.includes('--allow-republish'),
    fetchImpl,
  })
  for (const warning of warnings) console.log(env.GITHUB_ACTIONS === 'true' ? `::warning title=Version check::${warning}` : `warning: ${warning}`)
  if (problems.length) {
    console.error(`Version check failed:\n  - ${problems.join('\n  - ')}`)
    return 1
  }
  const withWarnings = warnings.length ? `, with ${warnings.length} warning${warnings.length === 1 ? '' : 's'} above` : ''
  console.log(`Version ${version} OK${tag ? ` (tag ${tag})` : ''}: release tag, release notes and published versions checked${withWarnings}`)
  return 0
}

if (import.meta.main) void main(process.argv.slice(2)).then(code => process.exit(code))
