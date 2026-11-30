/**
 * Where the agent-facing resources live (FND-05, #440): every folder of AGENT_RESOURCE_FOLDERS and
 * config-defaults.json is in packages/agent-resources/resources/, none is back in apps/electron/resources/,
 * and no file outside ALLOWED_REFERENCE_FOLDERS (docs/ and a recorded corpus) names one at its old path.
 * The check is a pure function over two listings and `git grep` hits, so it is tested on fixtures as well
 * as on the repository
 * (scripts/__tests__/agent-resources-location.test.ts).
 */

import { AGENT_RESOURCE_FOLDERS } from '@nexgile/agent-resources'

export const OLD_RESOURCES_PREFIX = 'apps/electron/resources/'
export const NEW_RESOURCES_PREFIX = 'packages/agent-resources/resources/'

/** The moved entries: the ten folders and config-defaults.json. */
export const MOVED_RESOURCE_ENTRIES: readonly string[] = [...AGENT_RESOURCE_FOLDERS, 'config-defaults.json']

/**
 * The old path of a moved entry as a path (`apps/electron/resources/<name>`, also with backslashes), a
 * list of path parts (`'electron', 'resources', '<name>'`, or `"electron" / "resources" / "<name>"` in
 * Python) or a Python module path (`apps.electron.resources.<name>`). The issue's `git grep` caught only
 * the first form: the document tools' test harness and three e2e files built the path from parts.
 */
const SEP = `['"]?\\s*[,/.\\\\]\\s*['"]?`

function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Matches the old path of a moved entry in any of those forms, ignoring case. */
export function oldPathPattern(entries: readonly string[] = MOVED_RESOURCE_ENTRIES): RegExp {
  return new RegExp(`electron${SEP}resources${SEP}(${entries.map(escapeName).join('|')})(?![\\w-])`, 'i')
}

/** The extended regular expression given to `git grep -E` for the same forms (no look-ahead there). */
export function oldPathGrepPattern(entries: readonly string[] = MOVED_RESOURCE_ENTRIES): string {
  const sep = `['"]? *[,/.\\\\] *['"]?`
  return `electron${sep}resources${sep}(${entries.map(name => name.replace(/\./g, '\\.')).join('|')})`
}

export interface ResourceLocationInput {
  /** Repository paths (forward slashes) under packages/agent-resources/resources/ */
  packageListing: readonly string[]
  /** Repository paths (forward slashes) under apps/electron/resources/ */
  electronListing: readonly string[]
  /** `git grep -n` output lines: `<file>:<line>:<text>` */
  grepHits: readonly string[]
  /** Defaults to MOVED_RESOURCE_ENTRIES */
  entries?: readonly string[]
}

export interface ResourceLocationProblem {
  kind: 'missing' | 'old-path-file' | 'old-path-reference'
  /** The moved entry concerned */
  entry: string
  /** The file at the old path, or the file that names the old path */
  file?: string
  line?: number
  message: string
}

/**
 * Folders whose files may name the old paths:
 * - top-level docs/: plans and history (the issue's `':!docs'`);
 * - the spec editor's Markdown corpus (SPC-15): documents recorded byte for byte, with their checksums in
 *   its SHA256SUMS, so a steering draft generated before the move keeps the paths it was written with.
 */
export const ALLOWED_REFERENCE_FOLDERS: readonly string[] = ['docs/', 'packages/spec-editor/src/__fixtures__/corpus/']

export function isAllowedReferenceFile(file: string): boolean {
  return ALLOWED_REFERENCE_FOLDERS.some(folder => file.startsWith(folder))
}

function entryUnder(path: string, prefix: string, entries: readonly string[]): string | undefined {
  if (!path.toLowerCase().startsWith(prefix.toLowerCase())) return undefined
  const rest = path.slice(prefix.length)
  const first = rest.split('/')[0]!.toLowerCase()
  return entries.find(entry => entry.toLowerCase() === first)
}

/** Parses one `git grep -n` line. Windows drive letters are not expected: git prints repository paths. */
function parseHit(hit: string): { file: string; line: number; text: string } | undefined {
  const match = /^(.+?):(\d+):(.*)$/.exec(hit)
  if (!match) return undefined
  return { file: match[1]!, line: Number(match[2]), text: match[3]! }
}

/** Every problem found, in the order: missing entries, files at the old path, references to the old path. */
export function findResourceLocationProblems(input: ResourceLocationInput): ResourceLocationProblem[] {
  const entries = input.entries ?? MOVED_RESOURCE_ENTRIES
  const problems: ResourceLocationProblem[] = []

  const present = new Set<string>()
  for (const path of input.packageListing) {
    const entry = entryUnder(path, NEW_RESOURCES_PREFIX, entries)
    if (entry) present.add(entry)
  }
  for (const entry of entries) {
    if (!present.has(entry)) {
      problems.push({ kind: 'missing', entry, message: `${NEW_RESOURCES_PREFIX}${entry} is missing` })
    }
  }

  for (const path of input.electronListing) {
    const entry = entryUnder(path, OLD_RESOURCES_PREFIX, entries)
    if (!entry) continue
    problems.push({
      kind: 'old-path-file',
      entry,
      file: path,
      message: `${path} is at the old path: ${entry} belongs in ${NEW_RESOURCES_PREFIX}${entry}`,
    })
  }

  const pattern = oldPathPattern(entries)
  for (const raw of input.grepHits) {
    const hit = parseHit(raw)
    if (!hit || isAllowedReferenceFile(hit.file)) continue
    const match = pattern.exec(hit.text)
    if (!match) continue
    const entry = entries.find(name => name.toLowerCase() === match[1]!.toLowerCase())!
    problems.push({
      kind: 'old-path-reference',
      entry,
      file: hit.file,
      line: hit.line,
      message: `${hit.file}:${hit.line} names the old path of ${entry} (${OLD_RESOURCES_PREFIX}${entry}); use ${NEW_RESOURCES_PREFIX}${entry} (AGENT_RESOURCES_ROOT in code)`,
    })
  }
  return problems
}
