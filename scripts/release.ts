/**
 * Start a release: set the new version everywhere (issue #5).
 *
 *   bun run release <version>        e.g. bun run release 0.16.0
 *
 * Writes the version to the root package.json, apps/electron and every other
 * apps/* and packages/* package.json on the same version (bun.lock records the workspace versions too, so it is
 * refreshed with `bun install --lockfile-only`), then prints the commands that
 * commit and tag it. Pushing the tag starts .github/workflows/release.yml,
 * which builds, signs and publishes the installers (docs/release.md).
 */

import { execSync } from 'child_process'
import { readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { checkVersions, readVersion, versionedPackageFiles } from './check-version'

const REPO_ROOT = resolve(import.meta.dir, '..')
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** Replace the top-level "version" value without reformatting the file. */
export function setVersionInPackageJson(text: string, version: string): string {
  const updated = text.replace(/^(\s*"version"\s*:\s*)"[^"]*"/m, `$1"${version}"`)
  if (updated === text && !text.includes(`"version": "${version}"`)) {
    throw new Error('No "version" field found')
  }
  return updated
}

/** Set `version` in the root, the app and every workspace package that shares the app's current version. */
export function setVersion(root: string, version: string): string[] {
  const current = readVersion(join(root, 'apps', 'electron', 'package.json'))
  const changed: string[] = []
  for (const file of versionedPackageFiles(root)) {
    if (readVersion(file) !== current) continue
    const text = readFileSync(file, 'utf-8')
    const next = setVersionInPackageJson(text, version)
    if (next !== text) {
      writeFileSync(file, next)
      changed.push(file)
    }
  }
  return changed
}

if (import.meta.main) {
  const version = process.argv[2]?.replace(/^v/, '')
  if (!version || !SEMVER.test(version)) {
    console.error('Usage: bun run release <version>   (for example: bun run release 0.16.0)')
    process.exit(2)
  }
  const changed = setVersion(REPO_ROOT, version)
  console.log(`Set version ${version} in ${changed.length} package.json files`)
  execSync('bun install --lockfile-only', { cwd: REPO_ROOT, stdio: 'inherit' })
  const { problems } = checkVersions(REPO_ROOT, `v${version}`)
  if (problems.length) {
    console.error(`Version check failed:\n  - ${problems.join('\n  - ')}`)
    process.exit(1)
  }
  console.log(`
Next steps:
  git commit -am "Release ${version}"
  git tag v${version}
  git push origin main v${version}

Pushing the tag runs the Release workflow, which builds, signs, notarizes and
publishes ${version} to https://code.nexgile.com/releases (docs/release.md).`)
}
