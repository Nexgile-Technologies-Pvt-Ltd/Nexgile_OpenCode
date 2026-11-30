#!/usr/bin/env bun
/**
 * The runs of .github/workflows/update-e2e.yml (DSK-05): the runners, the package format each one installs and
 * updates, and the version B each job builds next to the checked-out version A.
 *
 *   bun scripts/release/update-e2e.ts matrix [--only all|darwin|win32] [--wrong-publisher] [--github-output <file>]
 *   bun scripts/release/update-e2e.ts version <A> <run number>
 *
 * `matrix` writes (or prints) `matrix` (`{"include":[...]}`): the macOS and Windows runners of release.yml
 * (scripts/release/matrix.ts), filtered by `--only`. `--wrong-publisher` keeps the Windows runners only: electron-updater
 * checks an update's publisher on Windows alone.
 *
 * `version` prints B: A's patch number raised, with the prerelease tag `rc.<run number>` (0.16.0 -> 0.16.1-rc.42), so
 * B is newer than A and follows the release tag policy, which `bun run release <B>` enforces (docs/release.md
 * "Versions"). Linux updates are tested elsewhere: updates.e2e.ts in test.yml, installed-package.e2e.ts in
 * linux-packages.yml.
 */
import { appendFileSync } from 'node:fs'
import { nextTestVersion } from '../ci/linux-packages'
import { BUILD_MATRIX, type BuildEntry } from './matrix'

export type UpdatePackageType = 'mac-zip' | 'nsis'

export interface UpdateE2eEntry extends BuildEntry {
  /** NEXGILE_E2E_PACKAGE_TYPE of installed-package.e2e.ts. */
  type: UpdatePackageType
}

export const UPDATE_E2E_ONLY = ['all', 'darwin', 'win32'] as const

export function updateE2eMatrix(options: { only?: string; wrongPublisher?: boolean } = {}): UpdateE2eEntry[] {
  const only = options.only === undefined || options.only === '' ? 'all' : options.only
  if (!(UPDATE_E2E_ONLY as readonly string[]).includes(only)) {
    throw new Error(`only must be one of ${UPDATE_E2E_ONLY.join(', ')} (got ${JSON.stringify(options.only)})`)
  }
  if (options.wrongPublisher && only === 'darwin') {
    throw new Error('wrong_publisher runs on Windows only (electron-updater checks the publisher of a Windows update alone)')
  }
  return BUILD_MATRIX
    .filter(entry => entry.platform === 'darwin' || entry.platform === 'win32')
    .filter(entry => only === 'all' || entry.platform === only)
    .filter(entry => !options.wrongPublisher || entry.platform === 'win32')
    .map(entry => ({ ...entry, type: entry.platform === 'darwin' ? 'mac-zip' as const : 'nsis' as const }))
}

/**
 * B for version A: the patch number raised and `-rc.<run number>`, newer than A whatever A's own prerelease tag. The
 * same version linux-packages.yml builds B at (scripts/ci/linux-packages.ts).
 */
export const updateTestVersion: (a: string, runNumber: number | string) => string = nextTestVersion

export function main(argv: string[], out: (line: string) => void = console.log): number {
  const [command, ...rest] = argv
  try {
    if (command === 'version') {
      if (rest.length !== 2) throw new Error('Usage: bun scripts/release/update-e2e.ts version <A> <run number>')
      out(updateTestVersion(rest[0]!, rest[1]!))
      return 0
    }
    if (command === 'matrix') {
      let only: string | undefined
      let wrongPublisher = false
      let githubOutput: string | undefined
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i]!
        if (arg === '--only') only = rest[++i]
        else if (arg === '--wrong-publisher') wrongPublisher = true
        else if (arg === '--github-output') githubOutput = rest[++i]
        else throw new Error(`Unknown option ${arg}`)
      }
      const matrix = JSON.stringify({ include: updateE2eMatrix({ only, wrongPublisher }) })
      if (githubOutput) appendFileSync(githubOutput, `matrix=${matrix}\n`)
      out(`matrix=${matrix}`)
      return 0
    }
    throw new Error('Usage: bun scripts/release/update-e2e.ts matrix [--only all|darwin|win32] [--wrong-publisher] [--github-output <file>]\n'
      + '       bun scripts/release/update-e2e.ts version <A> <run number>')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
