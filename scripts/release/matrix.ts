#!/usr/bin/env bun
/**
 * The build matrix of release.yml and the manifest keys a release must hold (DSK-04 step 2), in one place so they
 * cannot drift apart. The `prepare` job writes the matrix, filtered by the by-hand input `only`, as a job output; the
 * `build` job reads it with `fromJSON`, and `publish` gets the required keys of the same platforms.
 *
 *   bun scripts/release/matrix.ts --only <all|darwin|win32|linux> [--edition <standard|taa>] [--dry-run] [--github-output "$GITHUB_OUTPUT"]
 *
 * Writes (or prints) `matrix` (`{"include":[...]}`), `required` (comma-separated manifest keys), `linux` (whether a
 * Linux build runs, for the package tests), `terminal` (whether the program for the terminal is built, on the same
 * machines: the TAA edition has none) and `publish`: a run with `only` other than `all` publishes nothing and
 * creates no GitHub Release unless it is a dry run, where `--require` gets only that platform's keys.
 */
import { appendFileSync } from 'node:fs'
import { manifestKey, type System } from '../../apps/terminal/scripts/systems.ts'

export type Platform = 'darwin' | 'win32' | 'linux'
export type Arch = 'arm64' | 'x64'

export interface BuildEntry {
  /** The GitHub-hosted runner image (the x64 Windows build may run on NEXGILE_WIN_RUNNER instead, see release.yml). */
  os: string
  platform: Platform
  arch: Arch
}

/** Native runners for each architecture: bun install fetches the matching native modules, ripgrep and Agent SDK binary. */
export const BUILD_MATRIX: readonly BuildEntry[] = [
  { os: 'macos-15', platform: 'darwin', arch: 'arm64' },
  { os: 'macos-15-intel', platform: 'darwin', arch: 'x64' },
  { os: 'windows-latest', platform: 'win32', arch: 'x64' },
  { os: 'windows-11-arm', platform: 'win32', arch: 'arm64' },
  { os: 'ubuntu-latest', platform: 'linux', arch: 'x64' },
  { os: 'ubuntu-24.04-arm', platform: 'linux', arch: 'arm64' },
]

/** The Linux package formats each Linux build adds to the manifest, next to the AppImage (`linux-<arch>`). */
export const LINUX_FORMAT_KEYS = ['deb', 'rpm', 'pacman'] as const

export const ONLY_VALUES = ['all', 'darwin', 'win32', 'linux'] as const
export type Only = (typeof ONLY_VALUES)[number]

export function parseOnly(value: string | undefined): Only {
  const only = value === undefined || value === '' ? 'all' : value
  if (!(ONLY_VALUES as readonly string[]).includes(only)) throw new Error(`only must be one of ${ONLY_VALUES.join(', ')} (got ${JSON.stringify(value)})`)
  return only as Only
}

/** The build entries of one `only` value. */
export function matrixFor(only: Only): BuildEntry[] {
  return BUILD_MATRIX.filter(entry => only === 'all' || entry.platform === only)
}

/** The manifest keys (`manifest.json`) the desktop builds of `only` produce: a release needs every one of them. */
export function requiredBuildsFor(only: Only): string[] {
  const keys: string[] = []
  for (const { platform, arch } of matrixFor(only)) {
    keys.push(`${platform}-${arch}`)
    if (platform === 'linux') for (const format of LINUX_FORMAT_KEYS) keys.push(`${platform}-${arch}-${format}`)
  }
  return keys
}

/** The manifest keys of the program for the terminal: a release of the standard edition needs them as well. */
export function requiredTerminalBuildsFor(only: Only): string[] {
  return matrixFor(only).map(({ platform, arch }) => manifestKey(`${platform}-${arch}` as System))
}

/** Whether `publish` (and the GitHub Release after it) runs: always for `all`, for one platform only in a dry run. */
export function publishes(only: Only, dryRun: boolean): boolean {
  return only === 'all' || dryRun
}

export interface MatrixOutputs {
  matrix: string
  required: string
  linux: string
  terminal: string
  publish: string
}

export function matrixOutputs(only: Only, dryRun: boolean, edition = 'standard'): MatrixOutputs {
  const withTerminal = edition === 'standard'
  return {
    matrix: JSON.stringify({ include: matrixFor(only) }),
    required: [...requiredBuildsFor(only), ...(withTerminal ? requiredTerminalBuildsFor(only) : [])].join(','),
    linux: String(matrixFor(only).some(entry => entry.platform === 'linux')),
    terminal: String(withTerminal),
    publish: String(publishes(only, dryRun)),
  }
}

export function main(argv: string[], write: (line: string) => void = line => console.log(line)): number {
  const at = argv.indexOf('--only')
  const githubOutputAt = argv.indexOf('--github-output')
  const editionAt = argv.indexOf('--edition')
  try {
    const only = parseOnly(at >= 0 ? argv[at + 1] : undefined)
    const outputs = matrixOutputs(only, argv.includes('--dry-run'), editionAt >= 0 ? argv[editionAt + 1] : undefined)
    const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`)
    if (githubOutputAt >= 0) appendFileSync(argv[githubOutputAt + 1]!, `${lines.join('\n')}\n`)
    for (const line of lines) write(line)
    return 0
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
