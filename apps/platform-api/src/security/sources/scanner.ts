/**
 * What the platform wants of another scanner (SCN-3, docs/cloud/other-scanners.md#for-developers), the same of each: its projects, the entries of a project that
 * are open, how single entries stand now, and to write there what people here said. A reader changes nothing here and keeps nothing: read.ts does.
 *
 * No entry is closed because a page did not name it: a scanner that gives half of its pages, or orders them anew between two of them, would close what is
 * still there. So an entry that is missing is asked for by its name (`look`), and only the scanner's own word closes it.
 */
import type { CodeFindingSeverity } from '@nexgile/platform-client'
import type { IncomingFinding } from '../findings/types.ts'

/** Why a scanner cannot be read now. Each has a sentence in the app (`web.security.sources.problem.*`). */
export type SourceProblem =
  | 'key_refused' | 'no_right' | 'not_there' | 'wait' | 'away' | 'odd_answer' | 'address_refused' | 'not_switched_on' | 'connection_gone' | 'too_many' | 'no_file' | 'file_unreadable'

export class SourceTrouble extends Error {
  override name = 'SourceTrouble'
  constructor(
    readonly problem: SourceProblem,
    /** What was asked, as a short word: never an address with a key, and never a text of the scanner. */
    readonly op: string,
    /** `wait`: when it may be asked again. */
    readonly until: number | null = null,
    /** The status of the answer, for the log. */
    readonly status: number | null = null,
  ) {
    super(`${op}: ${problem}${status === null ? '' : ` (${status})`}`)
  }
}

/** The key is wrong or the right is missing: nothing gets better by asking again soon. */
export const isLasting = (problem: SourceProblem): boolean => !['wait', 'away', 'odd_answer'].includes(problem)

/** Before the number of a project of GitLab, where a scanner knows no name of it. */
export const GITLAB_ID = 'gitlab#'

export interface ThereProject {
  /** Its name for a program there. */
  key: string
  name: string
  branch: string | null
  /** The file or folder of the repository that it looks at, when it says one. */
  path: string | null
  url: string | null
  /** The repository, as an address, as `owner/name`, or as the number of its project at GitLab (`GITLAB_ID`), when it says so. */
  repository: string | null
}

/** How an entry stands at the scanner. `gone`: it does not know it any more. */
export type ThereState = 'open' | 'fixed' | 'not_a_problem' | 'accepted' | 'gone'

export interface ThereEntry {
  /** How the scanner knows it again. */
  key: string
  /** How people call it: `#12`, `SNYK-JS-LODASH-1040724`. */
  number: string | null
  url: string | null
  finding: IncomingFinding
  /** The scanner looked whether the program reaches it. */
  reach?: 'reached' | 'not_seen'
}

export interface ThereNow {
  state: ThereState
  /** What somebody there gave as the reason. */
  said: string | null
  /** Accepted until then. */
  until: Date | null
}

export interface Page {
  entries: ThereEntry[]
  /** Where the next page begins; null after the last one. */
  next: string | null
}

/** What a person here said, to be written there. */
export interface Wanted {
  state: 'open' | 'not_a_problem' | 'accepted'
  reason: string | null
  until: Date | null
}

export interface ScannerReader {
  /** The projects that the key may see; not there for a scanner whose projects are the repositories themselves. */
  projects?: (next: string | null) => Promise<{ items: ThereProject[]; next: string | null }>
  /** What the list of projects does not say: asked once for each, when it is new. */
  about?: (project: ThereProject) => Promise<Pick<ThereProject, 'branch' | 'repository'>>
  open: (project: ThereProject, next: string | null) => Promise<Page>
  /** How these stand now. One that is missing in the answer could not be asked: nothing is known of it. */
  look: (project: ThereProject, keys: readonly string[]) => Promise<Map<string, ThereNow>>
  /** Not there for a scanner in which nothing can be written. A refusal is a `SourceTrouble`. */
  say?: (project: ThereProject, key: string, wanted: Wanted) => Promise<void>
}

// ── what the readers share ──────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
/** A value somewhere in an answer that may have any form. */
export function at(value: unknown, ...path: ReadonlyArray<string | number>): unknown {
  let now = value
  for (const key of path) now = typeof key === 'number' ? (Array.isArray(now) ? now[key] : undefined) : obj(now)[key]
  return now
}
export const text = (value: unknown, ...path: ReadonlyArray<string | number>): string | null => {
  const found = at(value, ...path)
  return typeof found === 'string' && found.trim() !== '' ? found.trim() : typeof found === 'number' && Number.isFinite(found) ? String(found) : null
}
export const list = (value: unknown, ...path: ReadonlyArray<string | number>): unknown[] => {
  const found = at(value, ...path)
  return Array.isArray(found) ? found : []
}
/** A line number, also when it comes as a text. */
export const lineOf = (value: unknown, ...path: ReadonlyArray<string | number>): number | null => {
  const found = Number(text(value, ...path) ?? 'none')
  return Number.isInteger(found) && found >= 1 ? found : null
}
export const dateOf = (value: unknown, ...path: ReadonlyArray<string | number>): Date | null => {
  const found = Date.parse(text(value, ...path) ?? '')
  return Number.isNaN(found) ? null : new Date(found)
}

const SEVERITIES: Readonly<Record<string, CodeFindingSeverity>> = {
  critical: 'critical', blocker: 'critical', high: 'high', error: 'high', major: 'medium', medium: 'medium', moderate: 'medium', warning: 'medium', low: 'low', minor: 'low', note: 'low', info: 'low', unknown: 'low',
}
/** The first of these words that says how bad it is. */
export function severityOf(...words: ReadonlyArray<string | null | undefined>): CodeFindingSeverity {
  for (const word of words) {
    const known = word && SEVERITIES[word.toLowerCase()]
    if (known) return known
  }
  return 'medium'
}

/** The numbers of `CWE-89`, `cwe:89` and `external/cwe/cwe-089`. */
export const cwesOf = (words: ReadonlyArray<string | null | undefined>): number[] =>
  [...new Set(words.flatMap((word) => { const number = /cwe[-:_/ ]*0*(\d{1,5})/i.exec(word ?? '')?.[1]; return number ? [Number(number)] : [] }))]
const ADVISORY = /^(?:CVE-\d{4}-\d{4,}|GHSA(?:-[0-9a-z]{4}){3}|OSV-\S{1,40}|PYSEC-\S{1,40}|RUSTSEC-\S{1,40}|GO-\d{4}-\d+|SNYK-\S{1,55})$/i
export const advisoriesOf = (words: ReadonlyArray<string | null | undefined>): string[] => [...new Set(words.flatMap((word) => (word && ADVISORY.test(word) ? [/^(?:CVE|GHSA)/i.test(word) ? asWritten(word) : word] : [])))]
/** `CVE-…` in capitals, `GHSA-` with small letters after it: as both are published. */
const asWritten = (id: string): string => (id.toUpperCase().startsWith('GHSA-') ? `GHSA-${id.slice(5).toLowerCase()}` : id.toUpperCase())

const ECOSYSTEMS: Readonly<Record<string, string>> = {
  npm: 'npm', yarn: 'npm', pnpm: 'npm', pip: 'pypi', pypi: 'pypi', pipenv: 'pypi', poetry: 'pypi', uv: 'pypi', maven: 'maven', gradle: 'maven', sbt: 'maven', go: 'golang', golang: 'golang', gomodules: 'golang', golangdep: 'golang',
  rubygems: 'gem', rubygem: 'gem', gem: 'gem', nuget: 'nuget', paket: 'nuget', composer: 'composer', packagist: 'composer', rust: 'cargo', cargo: 'cargo', 'crates.io': 'cargo', pub: 'pub', erlang: 'hex', hex: 'hex', swift: 'swift', cocoapods: 'cocoapods',
  actions: 'githubactions', githubactions: 'githubactions', docker: 'docker', dockerfile: 'docker', linux: 'docker', apk: 'docker', deb: 'docker', rpm: 'docker', conan: 'conan',
}
/** How the package URL names the ecosystem that a scanner calls otherwise (https://github.com/package-url/purl-spec). */
export const ecosystemOf = (word: string | null): string => (word && (ECOSYSTEMS[word.toLowerCase()] ?? word.toLowerCase().replace(/[^a-z0-9.+-]/g, '').slice(0, 60))) || 'package'
/** Which one a lock file or a list of packages belongs to. */
export function ecosystemOfFile(path: string | null): string | null {
  const name = path?.slice(path.lastIndexOf('/') + 1).toLowerCase() ?? ''
  for (const [pattern, ecosystem] of [
    [/^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock)$/, 'npm'], [/^(?:requirements.*\.txt|pipfile(?:\.lock)?|poetry\.lock|pyproject\.toml|setup\.py|uv\.lock)$/, 'pypi'],
    [/^(?:pom\.xml|build\.gradle(?:\.kts)?|gradle\.lockfile|build\.sbt)$/, 'maven'], [/^go\.(?:mod|sum)$/, 'golang'], [/^(?:gemfile(?:\.lock)?|.*\.gemspec)$/, 'gem'], [/^(?:packages\.lock\.json|packages\.config|.*\.(?:cs|vb|fs)proj|directory\.packages\.props)$/, 'nuget'],
    [/^composer\.(?:json|lock)$/, 'composer'], [/^cargo\.(?:toml|lock)$/, 'cargo'], [/^pubspec\.(?:yaml|lock)$/, 'pub'], [/^mix\.(?:exs|lock)$/, 'hex'], [/^dockerfile/, 'docker'],
  ] as const) if (pattern.test(name)) return ecosystem
  return null
}
