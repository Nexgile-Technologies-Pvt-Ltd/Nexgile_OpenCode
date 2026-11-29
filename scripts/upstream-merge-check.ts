/**
 * Dry run of an upstream Craft Agents merge (FND-07, docs/upstream-merges.md).
 *
 *   bun run upstream:check <upstream-ref> [--base <ref>] [--json]
 *
 * Merges <upstream-ref> into HEAD with `git merge-tree --write-tree`, which
 * writes only Git objects: the working tree, the index and every ref stay as
 * they are. It reports
 *
 *   - the conflicts, grouped by kind and folder;
 *   - files that land under an old path of the rename map (upstream added or
 *     edited a file in a folder this repository moved, and Git left it at the
 *     old path);
 *   - files under a path this repository removed that the merge brings back;
 *
 * and how many extra conflicts the merge would have without
 * `merge.directoryRenames=true`. The rename map and the removed paths are read
 * from docs/upstream-merges.md, between its `<!-- rename-map:start -->` and
 * `<!-- removed-paths:start -->` markers.
 *
 * Exit codes: 0 when there are no conflicts, no files at old paths and no
 * removed paths re-added; 1 when any of the three is not 0; 2 on a usage or Git
 * error.
 */

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

/** Git options for every upstream merge (docs/upstream-merges.md, "Git settings"). */
export const MERGE_SETTINGS: ReadonlyArray<readonly [string, string]> = [
  ['merge.directoryRenames', 'true'],
  ['merge.renames', 'true'],
  ['merge.renameLimit', '0'],
  ['diff.renameLimit', '0'],
  ['merge.conflictStyle', 'zdiff3'],
]

/**
 * Strategy options (`-X`) for every upstream merge (docs/upstream-merges.md, "Git settings"). A file this
 * repository moved and changed a lot (FND-04's `protocol/channels.ts` is 24% like upstream's) is paired
 * with upstream's file from 20% similarity instead of Git's 50%, so upstream's edits merge into it
 * instead of stopping as a modify/delete at the old path.
 */
export const MERGE_STRATEGY_OPTIONS: readonly string[] = ['find-renames=20%']

export const MIN_GIT_VERSION: readonly [number, number] = [2, 38]
export const MAP_FILE = 'docs/upstream-merges.md'
export const UPSTREAM_URL = 'https://github.com/craft-ai-agents/craft-agents-oss.git'
export const FETCH_COMMAND = "git fetch --no-tags upstream '+refs/tags/*:refs/tags/upstream-tags/*'"

const USAGE = `Usage: bun run upstream:check <upstream-ref> [--base <ref>] [--json]

Dry-runs the merge of <upstream-ref> (for example upstream-tags/v0.16.2) into
HEAD and reports conflicts, files at old paths and removed paths re-added.

  --base <ref>  use <ref> as the merge base (git merge-tree --merge-base)
  --json        print the report as JSON
  --help        print this help

Exit codes: 0 clean, 1 something to resolve, 2 usage or Git error.
See ${MAP_FILE}.`

/** A usage, configuration or Git problem: exit code 2. */
export class CheckError extends Error {}

// ---------------------------------------------------------------- arguments

export interface CheckOptions {
  upstreamRef: string
  base?: string
  json: boolean
}

export function parseArgs(argv: string[]): CheckOptions | 'help' {
  let upstreamRef: string | undefined
  let base: string | undefined
  let json = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--help' || arg === '-h') return 'help'
    if (arg === '--json') {
      json = true
    } else if (arg === '--base' || arg.startsWith('--base=')) {
      const value = arg === '--base' ? argv[++i] : arg.slice('--base='.length)
      if (!value) throw new CheckError('--base needs a ref, for example --base 23ba701e')
      if (base !== undefined) throw new CheckError('--base was given twice')
      base = value
    } else if (arg.startsWith('-')) {
      throw new CheckError(`Unknown option: ${arg}`)
    } else if (upstreamRef === undefined) {
      upstreamRef = arg
    } else {
      throw new CheckError(`Only one upstream ref is allowed (got "${upstreamRef}" and "${arg}")`)
    }
  }
  if (upstreamRef === undefined) throw new CheckError('Name the upstream ref to check, for example upstream-tags/v0.16.2')
  for (const ref of [upstreamRef, base]) {
    if (ref !== undefined && (ref.startsWith('-') || /[\0\r\n]/.test(ref))) throw new CheckError(`Not a valid ref: ${JSON.stringify(ref)}`)
  }
  return { upstreamRef, base, json }
}

// ---------------------------------------------------------------- git

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

export type GitRunner = (args: string[]) => GitResult

/** Runs git in `cwd` with untranslated messages, so the report can parse them. */
export function gitRunner(cwd: string): GitRunner {
  return (args) => {
    let proc: ReturnType<typeof Bun.spawnSync>
    try {
      proc = Bun.spawnSync(['git', ...args], {
        cwd,
        env: { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: '', GIT_TERMINAL_PROMPT: '0' },
        stdout: 'pipe',
        stderr: 'pipe',
      })
    } catch (error) {
      throw new CheckError(`Could not run git: ${error instanceof Error ? error.message : String(error)}. Install Git 2.38 or newer and put it on PATH.`)
    }
    return {
      code: proc.exitCode ?? 1,
      stdout: proc.stdout ? proc.stdout.toString() : '',
      stderr: proc.stderr ? proc.stderr.toString() : '',
    }
  }
}

function gitOrThrow(git: GitRunner, args: string[], what: string): string {
  const result = git(args)
  if (result.code !== 0) {
    const message = result.stderr.trim() || result.stdout.trim() || `git exited with code ${result.code}`
    throw new CheckError(`${what} failed: ${message}`)
  }
  return result.stdout
}

/** Parses `git --version` output ("git version 2.43.0", "2.39.3 (Apple Git-145)", "2.45.1.windows.1"). */
export function parseGitVersion(output: string): [number, number, number] | null {
  const match = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(output)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
}

/** Throws a CheckError naming the version found when it is older than 2.38. */
export function assertGitVersion(output: string): [number, number, number] {
  const version = parseGitVersion(output)
  if (!version) throw new CheckError(`Could not read the Git version from "${output.trim()}". upstream:check needs Git ${MIN_GIT_VERSION.join('.')} or newer.`)
  const [major, minor] = version
  if (major < MIN_GIT_VERSION[0] || (major === MIN_GIT_VERSION[0] && minor < MIN_GIT_VERSION[1])) {
    throw new CheckError(
      `upstream:check needs Git ${MIN_GIT_VERSION.join('.')} or newer (for git merge-tree --write-tree); found Git ${version.join('.')}. Update Git and run it again.`,
    )
  }
  return version
}

// ---------------------------------------------------------------- rename map

export interface RenameRow {
  oldPath: string
  newPath: string
  since: string
  issue: string
}

export interface RemovedRow {
  path: string
  removedIn: string
  reason: string
}

export interface MergeMap {
  renames: RenameRow[]
  removed: RemovedRow[]
}

function section(text: string, name: string): string[] {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(l => l.trim() === `<!-- ${name}:start -->`)
  const end = lines.findIndex(l => l.trim() === `<!-- ${name}:end -->`)
  if (start < 0 || end < 0) throw new CheckError(`${MAP_FILE} has no <!-- ${name}:start --> ... <!-- ${name}:end --> section`)
  if (end < start) throw new CheckError(`${MAP_FILE}: <!-- ${name}:end --> comes before <!-- ${name}:start -->`)
  if (lines.filter(l => l.trim() === `<!-- ${name}:start -->`).length > 1) throw new CheckError(`${MAP_FILE} has more than one <!-- ${name}:start --> marker`)
  return lines.slice(start + 1, end)
}

/** Table rows between the markers, as cells; header and separator rows skipped. */
function tableRows(lines: string[], name: string, columns: number): string[][] {
  const rows: string[][] = []
  let header = true
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (!line.startsWith('|')) throw new CheckError(`${MAP_FILE}, ${name} section: not a table row: ${line}`)
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    if (cells.every(c => /^:?-{3,}:?$/.test(c))) continue
    if (header) {
      header = false
      continue
    }
    if (cells.length !== columns) throw new CheckError(`${MAP_FILE}, ${name} section: expected ${columns} columns, got ${cells.length}: ${line}`)
    rows.push(cells)
  }
  return rows
}

/** A repository path from a table cell: backticks removed, forward slashes, no leading slash or "..". */
function pathCell(cell: string, name: string): string {
  const path = cell.replace(/^`|`$/g, '').trim()
  if (!path) throw new CheckError(`${MAP_FILE}, ${name} section: empty path`)
  if (path.includes('\\')) throw new CheckError(`${MAP_FILE}, ${name} section: use forward slashes in "${path}"`)
  if (path.startsWith('/') || path.split('/').includes('..') || path.split('/').includes('.')) {
    throw new CheckError(`${MAP_FILE}, ${name} section: "${path}" must be relative to the repository root`)
  }
  return path
}

export function parseMergeMap(text: string): MergeMap {
  const renames = tableRows(section(text, 'rename-map'), 'rename-map', 4).map(([oldPath, newPath, since, issue]) => ({
    oldPath: pathCell(oldPath!, 'rename-map'),
    newPath: pathCell(newPath!, 'rename-map'),
    since: since!.replace(/`/g, ''),
    issue: issue!,
  }))
  const removed = tableRows(section(text, 'removed-paths'), 'removed-paths', 3).map(([path, removedIn, reason]) => ({
    path: pathCell(path!, 'removed-paths'),
    removedIn: removedIn!.replace(/`/g, ''),
    reason: reason!,
  }))
  if (renames.length === 0) throw new CheckError(`${MAP_FILE}: the rename map has no rows`)
  const seen = new Map<string, string>()
  for (const row of renames) {
    if (row.oldPath.endsWith('/') !== row.newPath.endsWith('/')) {
      throw new CheckError(`${MAP_FILE}: "${row.oldPath}" and "${row.newPath}" must both be folders (ending in /) or both files`)
    }
    const previous = seen.get(row.oldPath)
    if (previous !== undefined && previous !== row.newPath) {
      throw new CheckError(`${MAP_FILE}: "${row.oldPath}" is mapped twice, to "${previous}" and "${row.newPath}"`)
    }
    seen.set(row.oldPath, row.newPath)
  }
  return { renames, removed }
}

/** True when `path` is `prefix` itself or inside it (a prefix ending in / is a folder). */
export function underPrefix(path: string, prefix: string): boolean {
  if (prefix.endsWith('/')) return path.startsWith(prefix)
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** The rename-map row whose old path holds `path` (the longest match wins). */
export function renameFor(path: string, renames: RenameRow[]): RenameRow | undefined {
  let best: RenameRow | undefined
  for (const row of renames) {
    if (underPrefix(path, row.oldPath) && (!best || row.oldPath.length > best.oldPath.length)) best = row
  }
  return best
}

export function removedFor(path: string, removed: RemovedRow[]): RemovedRow | undefined {
  return removed.find(row => underPrefix(path, row.path))
}

// ---------------------------------------------------------------- merge-tree output

export interface MergeMessage {
  paths: string[]
  type: string
  message: string
}

export interface MergeTreeOutput {
  tree: string
  conflictedPaths: string[]
  messages: MergeMessage[]
}

/** Parses `git merge-tree --write-tree --name-only -z --messages` output. */
export function parseMergeTreeZ(output: string): MergeTreeOutput {
  const fields = output.split('\0')
  const tree = fields[0] ?? ''
  if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new CheckError(`Unexpected git merge-tree output: ${JSON.stringify(output.slice(0, 200))}`)
  const conflictedPaths: string[] = []
  let i = 1
  for (; i < fields.length; i++) {
    if (fields[i] === '') break
    conflictedPaths.push(fields[i]!)
  }
  i++ // the empty field after the conflicted file info
  const messages: MergeMessage[] = []
  while (i < fields.length) {
    const countField = fields[i]
    if (countField === undefined || countField === '') break
    const count = Number(countField)
    if (!Number.isInteger(count) || count < 0) throw new CheckError(`Unexpected git merge-tree message header: ${JSON.stringify(countField)}`)
    const paths = fields.slice(i + 1, i + 1 + count)
    const type = fields[i + 1 + count] ?? ''
    const message = (fields[i + 2 + count] ?? '').trim()
    messages.push({ paths, type, message })
    i += count + 3
  }
  return { tree, conflictedPaths, messages }
}

/** "content", "add/add", "modify/delete", "file location", ... from a CONFLICT message. */
export function conflictKind(message: MergeMessage): string {
  const match = /^CONFLICT ?\(([^)]+)\)/.exec(message.message) ?? /^CONFLICT ?\(([^)]+)\)/.exec(message.type)
  const kind = match?.[1] ?? 'other'
  return kind === 'contents' ? 'content' : kind
}

export function isConflictMessage(message: MergeMessage): boolean {
  return message.type.startsWith('CONFLICT')
}

// ---------------------------------------------------------------- report

export type ConflictArea = 'source' | 'versions' | 'other'
export type ModifyDeleteLocation = 'removed-path' | 'old-path' | 'other'

export interface ConflictEntry {
  path: string
  kind: string
  /** For content conflicts: source folder, version or lock file, other file. */
  area?: ConflictArea
  /** `apps/<name>/src` or `packages/<name>/src` for a source-folder conflict. */
  folder?: string
  /** For modify/delete conflicts: where the file was left. */
  location?: ModifyDeleteLocation
}

export interface OldPathEntry {
  path: string
  oldPath: string
  newPath: string
  /** Where the rename map puts this file. */
  suggestedPath: string
  /** True when the suggested path already exists on HEAD (apply upstream's change there by hand). */
  suggestedPathOnHead: boolean
  /** True when HEAD itself already has this file at the old path. */
  onHead: boolean
  /**
   * What to do with it:
   * - `port-to-new-path`: the new path exists on HEAD; apply upstream's change to it by hand;
   * - `deleted-here`: a modify/delete conflict and the new path is not on HEAD either, so this
   *   repository deleted the file; keep it deleted and port what still applies;
   * - `move-to-new-path`: a file upstream added that stayed at the old path; move it;
   * - `already-on-head`: HEAD already has it at the old path (the rename map or an earlier merge is off).
   */
  action: 'port-to-new-path' | 'deleted-here' | 'move-to-new-path' | 'already-on-head'
}

export interface RemovedEntry {
  path: string
  removedPath: string
  onHead: boolean
}

export interface CheckReport {
  upstreamRef: string
  upstreamCommit: string
  head: string
  mergeBase: string | null
  mergeBaseGiven: boolean
  tree: string
  settings: Record<string, string>
  strategyOptions: string[]
  conflicts: number
  atOldPaths: number
  removedPathsReAdded: number
  conflictKinds: Record<string, number>
  groups: {
    content: { sourceFolders: number; byFolder: Record<string, number>; versionAndLockFiles: number; otherFiles: number }
    modifyDelete: { underRemovedPath: number; atOldPath: number; other: number }
    otherKinds: Record<string, number>
  }
  conflictList: ConflictEntry[]
  atOldPathList: OldPathEntry[]
  removedList: RemovedEntry[]
  withoutDirectoryRenames: {
    conflicts: number
    conflictMessages: number
    fileLocationConflicts: number
    extraConflicts: number
  }
  durationMs: number
}

const SOURCE_FOLDER = /^((?:apps|packages)\/[^/]+\/src)\//

export function contentArea(path: string): { area: ConflictArea; folder?: string } {
  const source = SOURCE_FOLDER.exec(path)
  if (source) return { area: 'source', folder: source[1] }
  const base = path.slice(path.lastIndexOf('/') + 1)
  if (base === 'package.json' || base === 'bun.lock' || base === 'bun.lockb') return { area: 'versions' }
  return { area: 'other' }
}

/** One entry per conflicted path, with the kind of its first CONFLICT message and its group. */
export function classifyConflicts(parsed: MergeTreeOutput, map: MergeMap): ConflictEntry[] {
  const kindByPath = new Map<string, string>()
  for (const message of parsed.messages) {
    if (!isConflictMessage(message)) continue
    for (const path of message.paths) {
      if (!kindByPath.has(path)) kindByPath.set(path, conflictKind(message))
    }
  }
  return parsed.conflictedPaths.map((path) => {
    const kind = kindByPath.get(path) ?? 'content'
    const entry: ConflictEntry = { path, kind }
    if (kind === 'content') Object.assign(entry, contentArea(path))
    if (kind === 'modify/delete') {
      entry.location = removedFor(path, map.removed) ? 'removed-path' : renameFor(path, map.renames) ? 'old-path' : 'other'
    }
    return entry
  })
}

function countBy<T>(items: T[], key: (item: T) => string | undefined): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) {
    const k = key(item)
    if (k !== undefined) counts[k] = (counts[k] ?? 0) + 1
  }
  return counts
}

function sortedRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

function lsTree(git: GitRunner, treeish: string): string[] {
  return gitOrThrow(git, ['ls-tree', '-r', '--name-only', '-z', treeish], `git ls-tree ${treeish}`).split('\0').filter(Boolean)
}

function settingsArgs(settings: ReadonlyArray<readonly [string, string]>): string[] {
  return settings.flatMap(([key, value]) => ['-c', `${key}=${value}`])
}

function mergeTree(git: GitRunner, settings: ReadonlyArray<readonly [string, string]>, head: string, upstream: string, base: string | undefined): MergeTreeOutput {
  const args = [...settingsArgs(settings), 'merge-tree', '--write-tree', '--name-only', '-z', '--messages']
  for (const option of MERGE_STRATEGY_OPTIONS) args.push('-X', option)
  if (base !== undefined) args.push('--merge-base', base)
  args.push(head, upstream)
  const result = git(args)
  // 0: clean merge, 1: conflicts; anything else is an error (unrelated histories, bad object, ...).
  if (result.code !== 0 && result.code !== 1) {
    throw new CheckError(`git merge-tree failed: ${result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`}`)
  }
  return parseMergeTreeZ(result.stdout)
}

/** `git merge-tree -h` output (Git prints usage and exits 129; it lists the option as `--[no-]merge-base`). */
function mergeTreeHelp(git: GitRunner): string {
  const help = git(['merge-tree', '-h'])
  return help.stdout + help.stderr
}

function resolveCommit(git: GitRunner, ref: string, role: string, hasUpstreamRemote: boolean): string {
  const result = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  const sha = result.stdout.trim()
  if (result.code === 0 && sha) return sha
  const hint = hasUpstreamRemote
    ? `Fetch the upstream tags first:\n  ${FETCH_COMMAND}`
    : `Add the upstream remote and fetch its tags first:\n  git remote add upstream ${UPSTREAM_URL}\n  ${FETCH_COMMAND}`
  throw new CheckError(`The ${role} "${ref}" is not a commit in this repository.${role === 'upstream ref' ? `\n${hint}` : ''}`)
}

/** Runs the whole check in `cwd`. Throws CheckError for exit code 2. */
export function runCheck(options: CheckOptions, cwd: string = process.cwd(), git: GitRunner = gitRunner(cwd)): CheckReport {
  const started = performance.now()
  assertGitVersion(gitOrThrow(git, ['--version'], 'git --version'))
  const help = mergeTreeHelp(git)
  if (!/(?:^|\s)-X\b/.test(help)) {
    throw new CheckError('upstream:check needs a Git whose merge-tree has -X (Git 2.42 or newer), for the rename threshold. Update Git and run it again.')
  }
  if (options.base !== undefined && !/--(?:\[no-\])?merge-base\b/.test(help)) {
    throw new CheckError('--base needs a Git whose merge-tree has --merge-base (Git 2.40 or newer). Update Git or leave out --base.')
  }
  const root = gitOrThrow(git, ['rev-parse', '--show-toplevel'], 'Finding the repository').trim()
  const mapFile = join(root, MAP_FILE)
  if (!existsSync(mapFile)) throw new CheckError(`${MAP_FILE} was not found in ${root}; the rename map and the removed paths are read from it.`)
  const map = parseMergeMap(readFileSync(mapFile, 'utf-8'))

  const head = git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).stdout.trim()
  if (!head) throw new CheckError('HEAD has no commit yet.')
  const hasUpstreamRemote = git(['remote']).stdout.split(/\r?\n/).includes('upstream')
  const upstreamCommit = resolveCommit(git, options.upstreamRef, 'upstream ref', hasUpstreamRemote)
  const base = options.base === undefined ? undefined : resolveCommit(git, options.base, 'merge base', hasUpstreamRemote)
  const mergeBase = base ?? (git(['merge-base', head, upstreamCommit]).stdout.trim() || null)

  const withSettings = mergeTree(git, MERGE_SETTINGS, head, upstreamCommit, base)
  const withoutSettings = mergeTree(
    git,
    MERGE_SETTINGS.map(([key, value]) => [key, key === 'merge.directoryRenames' ? 'conflict' : value] as const),
    head,
    upstreamCommit,
    base,
  )

  const conflictList = classifyConflicts(withSettings, map)
  const modifyDeletePaths = new Set(conflictList.filter(c => c.kind === 'modify/delete').map(c => c.path))
  const headPaths = new Set(lsTree(git, head))
  const atOldPathList: OldPathEntry[] = []
  const removedList: RemovedEntry[] = []
  for (const path of lsTree(git, withSettings.tree)) {
    const removed = removedFor(path, map.removed)
    if (removed) removedList.push({ path, removedPath: removed.path, onHead: headPaths.has(path) })
    const rename = renameFor(path, map.renames)
    if (rename) {
      const suggestedPath = rename.newPath + path.slice(rename.oldPath.length)
      const onHead = headPaths.has(path)
      const suggestedPathOnHead = headPaths.has(suggestedPath)
      atOldPathList.push({
        path,
        oldPath: rename.oldPath,
        newPath: rename.newPath,
        suggestedPath,
        suggestedPathOnHead,
        onHead,
        action: onHead
          ? 'already-on-head'
          : suggestedPathOnHead
            ? 'port-to-new-path'
            : modifyDeletePaths.has(path) ? 'deleted-here' : 'move-to-new-path',
      })
    }
  }

  const content = conflictList.filter(c => c.kind === 'content')
  const modifyDelete = conflictList.filter(c => c.kind === 'modify/delete')
  const withoutMessages = withoutSettings.messages.filter(isConflictMessage)
  const withMessages = withSettings.messages.filter(isConflictMessage)

  return {
    upstreamRef: options.upstreamRef,
    upstreamCommit,
    head,
    mergeBase,
    mergeBaseGiven: base !== undefined,
    tree: withSettings.tree,
    settings: Object.fromEntries(MERGE_SETTINGS),
    strategyOptions: [...MERGE_STRATEGY_OPTIONS],
    conflicts: conflictList.length,
    atOldPaths: atOldPathList.length,
    removedPathsReAdded: removedList.length,
    conflictKinds: sortedRecord(countBy(conflictList, c => c.kind)),
    groups: {
      content: {
        sourceFolders: content.filter(c => c.area === 'source').length,
        byFolder: sortedRecord(countBy(content, c => c.folder)),
        versionAndLockFiles: content.filter(c => c.area === 'versions').length,
        otherFiles: content.filter(c => c.area === 'other').length,
      },
      modifyDelete: {
        underRemovedPath: modifyDelete.filter(c => c.location === 'removed-path').length,
        atOldPath: modifyDelete.filter(c => c.location === 'old-path').length,
        other: modifyDelete.filter(c => c.location === 'other').length,
      },
      otherKinds: sortedRecord(countBy(conflictList.filter(c => c.kind !== 'content' && c.kind !== 'modify/delete'), c => c.kind)),
    },
    conflictList,
    atOldPathList,
    removedList,
    withoutDirectoryRenames: {
      conflicts: withoutSettings.conflictedPaths.length,
      conflictMessages: withoutMessages.length,
      fileLocationConflicts: withoutMessages.filter(m => conflictKind(m) === 'file location').length,
      extraConflicts: withoutMessages.length - withMessages.length,
    },
    durationMs: Math.round(performance.now() - started),
  }
}

export function summaryLine(report: Pick<CheckReport, 'conflicts' | 'atOldPaths' | 'removedPathsReAdded'>): string {
  return `conflicts: ${report.conflicts}, at old paths: ${report.atOldPaths}, removed paths re-added: ${report.removedPathsReAdded}`
}

export function exitCodeFor(report: Pick<CheckReport, 'conflicts' | 'atOldPaths' | 'removedPathsReAdded'>): 0 | 1 {
  return report.conflicts === 0 && report.atOldPaths === 0 && report.removedPathsReAdded === 0 ? 0 : 1
}

function formatCounts(record: Record<string, number>): string {
  return Object.entries(record).map(([k, v]) => `${k} ${v}`).join(', ')
}

/** The human-readable report. */
export function formatReport(report: CheckReport): string {
  const short = (sha: string | null) => (sha ? sha.slice(0, 8) : 'none')
  const lines: string[] = []
  lines.push(`Upstream merge check: ${report.upstreamRef} (${short(report.upstreamCommit)}) into HEAD (${short(report.head)})`)
  lines.push(`Merge base: ${short(report.mergeBase)}${report.mergeBaseGiven ? ' (given with --base)' : ''}`)
  lines.push(`Settings: ${Object.entries(report.settings).map(([k, v]) => `${k}=${v}`).join(' ')}${report.strategyOptions.map(option => ` -X ${option}`).join('')}`)
  lines.push('')

  const kinds = formatCounts(report.conflictKinds)
  lines.push(`Conflicts: ${report.conflicts}${kinds ? ` (${kinds})` : ''}`)
  const { content, modifyDelete, otherKinds } = report.groups
  const contentTotal = content.sourceFolders + content.versionAndLockFiles + content.otherFiles
  if (contentTotal > 0) {
    lines.push(`  content: ${contentTotal}`)
    const folders = formatCounts(content.byFolder)
    lines.push(`    source folders: ${content.sourceFolders}${folders ? ` (${folders})` : ''}`)
    lines.push(`    version fields and lock files: ${content.versionAndLockFiles}`)
    lines.push(`    other files: ${content.otherFiles}`)
  }
  const mdTotal = modifyDelete.underRemovedPath + modifyDelete.atOldPath + modifyDelete.other
  if (mdTotal > 0) {
    lines.push(`  modify/delete: ${mdTotal}`)
    lines.push(`    under a removed path: ${modifyDelete.underRemovedPath}`)
    lines.push(`    at an old path: ${modifyDelete.atOldPath}`)
    lines.push(`    other: ${modifyDelete.other}`)
  }
  for (const [kind, count] of Object.entries(otherKinds)) lines.push(`  ${kind}: ${count}`)

  const group = (c: ConflictEntry) =>
    c.kind === 'content'
      ? c.area === 'source' ? `content, ${c.folder}` : c.area === 'versions' ? 'content, version or lock file' : 'content, other file'
      : c.kind === 'modify/delete'
        ? `modify/delete, ${c.location === 'removed-path' ? 'under a removed path' : c.location === 'old-path' ? 'at an old path' : 'other'}`
        : c.kind
  if (report.conflictList.length > 0) {
    lines.push('')
    lines.push('Conflicted files:')
    for (const c of report.conflictList) lines.push(`  ${c.path}  [${group(c)}]`)
  }

  lines.push('')
  lines.push(`Files at old paths: ${report.atOldPaths}`)
  for (const f of report.atOldPathList) {
    const note = {
      'already-on-head': 'already on HEAD at the old path',
      'port-to-new-path': "apply upstream's change to the new path by hand",
      'deleted-here': "deleted here: keep it deleted and port what still applies of upstream's change",
      'move-to-new-path': 'move it to the new path',
    }[f.action]
    lines.push(`  ${f.path} -> ${f.suggestedPath}  (${note})`)
  }

  lines.push('')
  lines.push(`Removed paths re-added: ${report.removedPathsReAdded}`)
  for (const f of report.removedList) lines.push(`  ${f.path}  (removed path ${f.removedPath}${f.onHead ? ', already on HEAD' : ''}; delete it)`)

  const w = report.withoutDirectoryRenames
  lines.push('')
  lines.push(
    `Without merge.directoryRenames=true: ${w.conflicts} conflicted files, ${w.conflictMessages} conflict messages (${w.fileLocationConflicts} "file location"); the setting avoids ${w.extraConflicts} conflict${w.extraConflicts === 1 ? '' : 's'}.`,
  )
  lines.push(`Checked in ${(report.durationMs / 1000).toFixed(1)} s.`)
  lines.push('')
  lines.push(summaryLine(report))
  return lines.join('\n')
}

/** CLI entry point; returns the exit code. */
export function main(argv: string[], cwd: string = process.cwd()): number {
  let options: CheckOptions | 'help'
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(`upstream:check: ${(error as Error).message}\n\n${USAGE}`)
    return 2
  }
  if (options === 'help') {
    console.log(USAGE)
    return 0
  }
  try {
    const report = runCheck(options, cwd)
    console.log(options.json ? JSON.stringify(report, null, 2) : formatReport(report))
    return exitCodeFor(report)
  } catch (error) {
    // Exit code 1 means "something to resolve", so every failure, expected or not, is 2.
    if (error instanceof CheckError) console.error(`upstream:check: ${error.message}`)
    else console.error('upstream:check: unexpected error:', error)
    return 2
  }
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
