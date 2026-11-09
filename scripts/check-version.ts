/**
 * Check that the app version is consistent before a release (issue #5).
 *
 *   bun run check-version [--tag v1.2.3]
 *
 * The desktop app's version (apps/electron/package.json, which the app reports
 * and electron-updater compares) must be a valid semver, the root package.json
 * must carry the same version, and a release tag, when given, must name that
 * version. (`bun run release <version>` also moves the workspace packages that
 * share the app version; their versions are not published anywhere.)
 */

import { existsSync, readdirSync, readFileSync } from 'fs'
import { join, relative, resolve } from 'path'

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

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const tagIndex = argv.findIndex(a => a === '--tag' || a.startsWith('--tag='))
  const tag = tagIndex < 0 ? undefined : (argv[tagIndex]!.includes('=') ? argv[tagIndex]!.split('=')[1] : argv[tagIndex + 1])
  const { version, problems } = checkVersions(REPO_ROOT, tag)
  if (problems.length) {
    console.error(`Version check failed:\n  - ${problems.join('\n  - ')}`)
    process.exit(1)
  }
  console.log(`Version ${version} OK${tag ? ` (tag ${tag})` : ''}`)
}
