/**
 * Which versions of the libraries are on the public registries, and which Runtime each one fits (RDY-5, docs/agents/publish-libraries.md). The list
 * `releases.json` grows with `bun run libraries:publish note <version>`, which looks first whether every registry has it. While it is empty, a page
 * shows the way with a file: whoever took a name before us would get our customers.
 *
 * A Runtime is built before its own libraries are at the registries, so its list never holds its own number. Every release brings both, so a Runtime
 * that is not older than the first of the list knows that its own is there too (`knownTo`).
 */
import list from './releases.json' with { type: 'json' }
import type { ProgramLibrary } from './index.ts'

export interface LibraryRelease {
  /** `1.8.0`, the version of the Runtime that it came with. */
  version: string
  /** Why nobody should take it any more. It stays at the registries, so that nothing breaks. */
  wrong?: string
}
/** The newest first. */
export const LIBRARY_RELEASES: readonly LibraryRelease[] = list

type Numbers = readonly [major: number, minor: number, patch: number]
const numbersOf = (version: string): Numbers | null => {
  const found = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9a-z.-]+)?$/.exec(version)
  return found && [Number(found[1]), Number(found[2]), Number(found[3])]
}
/** Above zero: `one` is newer. */
export function compareVersions(one: string, other: string): number {
  const [a, b] = [numbersOf(one) ?? [0, 0, 0], numbersOf(other) ?? [0, 0, 0]]
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/** A library goes with the Runtime of its own number, with the one before and with the one after. */
export function fits(library: string, runtime: string): boolean {
  const [a, b] = [numbersOf(library), numbersOf(runtime)]
  return a !== null && b !== null && a[0] === b[0] && Math.abs(a[1] - b[1]) <= 1
}

export interface LibraryLine {
  /** `1.8`, or `1.8.1` for one that is marked as wrong. */
  library: string
  /** The Runtimes that it goes with: `1.7` and `1.9`. Null: with none, because it is marked as wrong. */
  runtimes: readonly [from: string, to: string] | null
  state: 'newest' | 'supported' | 'wrong'
  why?: string
}

/** The table "Which library for which Runtime": each line of versions once, and each version that is marked as wrong. */
export function libraryLines(releases: readonly LibraryRelease[] = LIBRARY_RELEASES): LibraryLine[] {
  const sorted = [...releases].sort((one, other) => compareVersions(other.version, one.version))
  const lines: LibraryLine[] = []
  for (const { version, wrong } of sorted) {
    const [major, minor] = numbersOf(version)!
    const library = `${major}.${minor}`
    if (wrong !== undefined) lines.push({ library: version, runtimes: null, state: 'wrong', why: wrong })
    else if (!lines.some((line) => line.library === library)) lines.push({ library, runtimes: [`${major}.${Math.max(0, minor - 1)}`, `${major}.${minor + 1}`], state: lines.some(({ state }) => state === 'newest') ? 'supported' : 'newest' })
  }
  return lines
}

/** Null: a build that no release has made, such as that of a developer. */
const releaseOf = (runtime: string): string | null => (numbersOf(runtime) === null || /^0\.0\.0/.test(runtime) ? null : runtime)

/** What a Runtime knows: the list that it was built with, and the libraries of its own release. */
export function knownTo(runtime: string, releases: readonly LibraryRelease[] = LIBRARY_RELEASES): LibraryRelease[] {
  const sorted = [...releases].sort((one, other) => compareVersions(other.version, one.version))
  const oldest = sorted.at(-1)
  const isOneMore = /^\d+\.\d+\.\d+$/.test(runtime) && releaseOf(runtime) !== null && oldest !== undefined && compareVersions(runtime, oldest.version) >= 0 && !sorted.some(({ version }) => version === runtime)
  return isOneMore ? [...sorted, { version: runtime }].sort((one, other) => compareVersions(other.version, one.version)) : sorted
}

/** The version to install beside this Runtime: the newest good one that fits. Null as the Runtime: any, so the newest of all. */
export function libraryFor(runtime: string | null, releases: readonly LibraryRelease[] = LIBRARY_RELEASES): string | null {
  const good = releases.filter(({ wrong }) => wrong === undefined).map(({ version }) => version).sort((one, other) => compareVersions(other, one))
  return good.find((version) => runtime === null || fits(version, runtime)) ?? null
}

export const LIBRARY_REGISTRIES: Readonly<Record<ProgramLibrary, string>> = { python: 'PyPI', typescript: 'npm', java: 'Maven Central', csharp: 'NuGet' }
/** The one line for each language. That of Java stands in the `pom.xml`, or behind `implementation` for Gradle. */
export const INSTALL_LINES: Readonly<Record<ProgramLibrary, (version: string) => string>> = {
  python: (version) => `pip install nexgile-runtime==${version}`,
  typescript: (version) => `npm install @nexgile/runtime@${version}`,
  java: (version) => `com.nexgile:nexgile-runtime:${version}`,
  csharp: (version) => `dotnet add package Nexgile.Runtime --version ${version}`,
}

export interface LibrariesFor {
  /** `1.8`, the Runtime that was asked about. Null: it says no number, as the build of a developer does. */
  runtime: string | null
  /** `1.8.0`, the version to install. Null: none is at the registries, or none that goes with this Runtime. */
  version: string | null
  /** Whether any is at the registries. */
  isAtRegistries: boolean
  lines: LibraryLine[]
}
/** All that a page says about the way to a library. `runtime`: the version of the Runtime whose page it is. Null: a page for every Runtime, such as that of Studio. */
export function librariesFor(runtime: string | null, releases: readonly LibraryRelease[] = LIBRARY_RELEASES): LibrariesFor {
  const release = runtime === null ? null : releaseOf(runtime)
  const known = release === null ? releases : knownTo(release, releases)
  return { runtime: release === null ? null : numbersOf(release)!.slice(0, 2).join('.'), version: libraryFor(release, known), isAtRegistries: known.some(({ wrong }) => wrong === undefined), lines: libraryLines(known) }
}
