#!/usr/bin/env bun
/**
 * The GitHub Release of a version (DSK-04 step 5): the `github-release` job of release.yml runs it after `publish`,
 * on the files `publish.ts --copy-to` kept (the artifact `release-<version>`), with `contents: write` and no other
 * secret.
 *
 *   bun scripts/release/github-release.ts --dir <release folder> --result '<publish.ts result JSON>'
 *       [--notes-file <file>] [--summary "$GITHUB_STEP_SUMMARY"] [--dry-run]
 *
 * 1. Checks the folder: every file SHA256SUMS names is there with that SHA-256.
 * 2. Creates a draft release for the tag (`gh release create v<version> --draft --verify-tag`), or reuses the
 *    release of that tag when the job is re-run.
 * 3. Uploads the files the release does not have yet with the same size (`gh release upload --clobber`), so a
 *    re-run adds no duplicate.
 * 4. Lists the assets and stops, leaving the draft, unless every file of SHA256SUMS (and of the folder) is there
 *    with the same size.
 * 5. Publishes it: a prerelease when the version went to the beta channel, marked latest only when `publish` moved
 *    `releases/latest/`.
 *
 * A TAA release creates no GitHub Release: its installers have the same names as the standard ones, and
 * `releases/taa/` is its record (docs/release.md). `--dry-run` checks the folder and prints the `gh` commands without
 * running any. The notes are the version's notes file (scripts/release/notes.ts) unless --notes-file is given.
 */
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { releaseNotesFor } from './notes'

/** The part of publish.ts's result line this job reads. */
export interface PublishOutcome {
  version: string
  edition: 'standard' | 'taa'
  channel: 'stable' | 'beta'
  movedLatest: boolean
  dryRun?: boolean
}

export function parsePublishOutcome(text: string): PublishOutcome {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('--result is not JSON: pass the `result` output of the publish job')
  }
  const v = value as Partial<PublishOutcome> | null
  if (!v || typeof v.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v.version)) throw new Error('--result has no version')
  if (v.edition !== 'standard' && v.edition !== 'taa') throw new Error('--result has no edition')
  if (v.channel !== 'stable' && v.channel !== 'beta') throw new Error('--result has no channel')
  if (typeof v.movedLatest !== 'boolean') throw new Error('--result does not say whether releases/latest/ moved')
  return { version: v.version, edition: v.edition, channel: v.channel, movedLatest: v.movedLatest, dryRun: v.dryRun === true }
}

export const releaseTag = (version: string) => `v${version}`
export const releaseTitle = (version: string) => `Nexgile Code ${version}`

/** Whether a version gets a GitHub Release: the standard edition only. */
export function createsGithubRelease(outcome: PublishOutcome): boolean {
  return outcome.edition === 'standard'
}

/** The flags that publish the draft: prerelease for the beta channel, latest only when releases/latest/ moved. */
export function publishFlags(outcome: PublishOutcome): string[] {
  return [
    '--draft=false',
    outcome.channel === 'beta' ? '--prerelease' : '--prerelease=false',
    outcome.movedLatest && outcome.channel === 'stable' ? '--latest' : '--latest=false',
  ]
}

/** The entries of a SHA256SUMS file (`<sha256>  <name>`, or `*<name>` for binary mode). */
export function parseSha256Sums(text: string): { sha256: string; name: string }[] {
  const entries: { sha256: string; name: string }[] = []
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line)
    if (!match) throw new Error(`SHA256SUMS line ${i + 1} is not "<sha256>  <file>": ${JSON.stringify(line.slice(0, 120))}`)
    entries.push({ sha256: match[1]!, name: match[2]! })
  }
  if (entries.length === 0) throw new Error('SHA256SUMS lists no file')
  return entries
}

export interface LocalFile {
  name: string
  path: string
  size: number
}

/** The files of a release folder (flat; a sub-folder is not part of a release). */
export function listReleaseFolder(dir: string): LocalFile[] {
  const files: LocalFile[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(dir, entry.name)
    files.push({ name: entry.name, path, size: statSync(path).size })
  }
  return files.sort((a, b) => a.name.localeCompare(b.name))
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** Problems with the folder before anything is uploaded: SHA256SUMS present, and each file it names there with its hash. */
export function folderProblems(files: readonly LocalFile[], hash: (file: LocalFile) => string = file => sha256File(file.path)): string[] {
  const sumsFile = files.find(file => file.name === 'SHA256SUMS')
  if (!sumsFile) return ['The release folder has no SHA256SUMS']
  const problems: string[] = []
  for (const { name, sha256 } of parseSha256Sums(readFileSync(sumsFile.path, 'utf8'))) {
    const file = files.find(f => f.name === name)
    if (!file) problems.push(`${name} is in SHA256SUMS but not in the release folder`)
    else if (hash(file) !== sha256) problems.push(`${name} does not match its SHA-256 in SHA256SUMS`)
  }
  return problems
}

export interface ReleaseAsset {
  name: string
  size: number
  state?: string
}

/** The files the release does not have yet with the same size (a re-run uploads only these). */
export function assetsToUpload(files: readonly LocalFile[], assets: readonly ReleaseAsset[]): LocalFile[] {
  return files.filter(file => !assets.some(asset => asset.name === file.name && asset.size === file.size && (asset.state ?? 'uploaded') === 'uploaded'))
}

/** Problems that keep the draft from being published: every file of SHA256SUMS and of the folder is an asset of the same size. */
export function assetProblems(sums: readonly { name: string }[], files: readonly LocalFile[], assets: readonly ReleaseAsset[]): string[] {
  const problems: string[] = []
  const names = new Set([...sums.map(entry => entry.name), ...files.map(file => file.name)])
  for (const name of [...names].sort()) {
    const file = files.find(f => f.name === name)
    const asset = assets.find(a => a.name === name)
    if (!asset) problems.push(`${name} is not an asset of the release`)
    else if (file && asset.size !== file.size) problems.push(`${name} is ${asset.size} bytes on the release, ${file.size} in the folder`)
    else if ((asset.state ?? 'uploaded') !== 'uploaded') problems.push(`${name} is ${asset.state} on the release`)
  }
  return problems
}

export interface GhResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs `gh` with these arguments; the tests stub it. */
export type GhRunner = (args: string[]) => GhResult

export const runGh: GhRunner = args => {
  const result = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? (result.error ? String(result.error) : '') }
}

interface ReleaseView {
  isDraft: boolean
  isPrerelease: boolean
  url: string
  assets: ReleaseAsset[]
}

function ghOk(gh: GhRunner, args: string[]): string {
  const result = gh(args)
  if (result.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout).trim()}`)
  return result.stdout
}

/** The release of a tag, or null when there is none. */
export function viewRelease(gh: GhRunner, tag: string): ReleaseView | null {
  const args = ['release', 'view', tag, '--json', 'isDraft,isPrerelease,url,assets']
  const result = gh(args)
  if (result.code !== 0) {
    if (/release not found|not found/i.test(result.stderr)) return null
    throw new Error(`gh release view failed: ${(result.stderr || result.stdout).trim()}`)
  }
  return JSON.parse(result.stdout) as ReleaseView
}

export interface GithubReleaseOptions {
  dir: string
  outcome: PublishOutcome
  notesFile: string
  dryRun?: boolean
  log?: (line: string) => void
}

export interface GithubReleaseResult {
  created: boolean
  /** Assets uploaded by this run (a re-run uploads only what is missing). */
  uploaded: string[]
  assets: number
  url?: string
  /** The gh commands, for a dry run's log and summary. */
  commands: string[][]
  skipped?: string
}

export function runGithubRelease(options: GithubReleaseOptions, gh: GhRunner = runGh): GithubReleaseResult {
  const log = options.log ?? (() => {})
  const { outcome } = options
  const commands: string[][] = []
  if (!createsGithubRelease(outcome)) {
    const skipped = `The ${outcome.edition} edition creates no GitHub Release: its installers have the same names as the standard ones, and releases/taa/ is its record`
    log(skipped)
    return { created: false, uploaded: [], assets: 0, commands, skipped }
  }

  const files = listReleaseFolder(options.dir)
  const problems = folderProblems(files)
  if (problems.length) throw new Error(`The release folder ${options.dir} is not the release:\n  ${problems.join('\n  ')}`)
  const sums = parseSha256Sums(readFileSync(join(options.dir, 'SHA256SUMS'), 'utf8'))
  const tag = releaseTag(outcome.version)
  const title = releaseTitle(outcome.version)
  const createArgs = ['release', 'create', tag, '--draft', '--verify-tag', '--title', title, '--notes-file', options.notesFile]
  const publishArgs = ['release', 'edit', tag, '--verify-tag', '--title', title, '--notes-file', options.notesFile, ...publishFlags(outcome)]

  if (options.dryRun) {
    commands.push(createArgs, ['release', 'upload', tag, '--clobber', ...files.map(file => file.path)], publishArgs)
    for (const command of commands) log(`would run: gh ${command.map(arg => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}`)
    return { created: false, uploaded: [], assets: files.length, commands }
  }

  let release = viewRelease(gh, tag)
  let created = false
  if (!release) {
    commands.push(createArgs)
    ghOk(gh, createArgs)
    created = true
    log(`Created the draft release ${tag}`)
    release = viewRelease(gh, tag)
    if (!release) throw new Error(`The draft release ${tag} was created but cannot be read back`)
  } else {
    log(`Reusing the ${release.isDraft ? 'draft ' : ''}release ${tag} (${release.assets.length} assets)`)
  }

  const missing = assetsToUpload(files, release.assets)
  if (missing.length) {
    const uploadArgs = ['release', 'upload', tag, '--clobber', ...missing.map(file => file.path)]
    commands.push(uploadArgs)
    ghOk(gh, uploadArgs)
    log(`Uploaded ${missing.length} files: ${missing.map(file => file.name).join(', ')}`)
  } else {
    log('Every file is already on the release')
  }

  const after = viewRelease(gh, tag)
  if (!after) throw new Error(`The release ${tag} is gone`)
  const assetIssues = assetProblems(sums, files, after.assets)
  if (assetIssues.length) {
    throw new Error(`The release ${tag} is left as it is${after.isDraft ? ' (a draft)' : ''}: its assets do not match the folder:\n  ${assetIssues.join('\n  ')}`)
  }

  commands.push(publishArgs)
  ghOk(gh, publishArgs)
  const published = viewRelease(gh, tag)
  if (!published || published.isDraft) throw new Error(`The release ${tag} is still a draft after publishing it`)
  log(`Published ${published.url}`)
  return { created, uploaded: missing.map(file => file.name), assets: after.assets.length, url: published.url, commands }
}

/** The job summary of the GitHub Release (DSK-04 step 6). */
export function githubReleaseSummary(outcome: PublishOutcome, result: GithubReleaseResult, dryRun: boolean): string {
  if (result.skipped) return `### GitHub Release\n\n${result.skipped}.\n`
  const flags = publishFlags(outcome)
  const lines = [
    `### ${dryRun ? 'Dry run: GitHub Release that would be made' : 'GitHub Release'}`,
    '',
    '| | |',
    '|---|---|',
    `| Tag | ${releaseTag(outcome.version)} |`,
    `| Release | ${result.url ? `[${releaseTitle(outcome.version)}](${result.url})` : releaseTitle(outcome.version)} |`,
    `| Prerelease | ${flags.includes('--prerelease') ? 'yes (beta channel)' : 'no'} |`,
    `| Marked latest | ${flags.includes('--latest') ? 'yes' : 'no'} |`,
    `| Assets | ${result.assets}${dryRun ? '' : ` (${result.uploaded.length} uploaded by this run)`} |`,
    '',
  ]
  if (dryRun) lines.push('```', ...result.commands.map(command => `gh ${command.join(' ')}`), '```', '')
  return lines.join('\n')
}

function optionValue(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}

export function main(argv: string[], gh: GhRunner = runGh): number {
  const dir = optionValue(argv, '--dir')
  const resultText = optionValue(argv, '--result')
  if (!dir || !resultText) {
    console.error('usage: bun scripts/release/github-release.ts --dir <release folder> --result <publish result JSON> [--notes-file <file>] [--summary <file>] [--dry-run]')
    return 2
  }
  try {
    const outcome = parsePublishOutcome(resultText)
    const dryRun = argv.includes('--dry-run')
    if (outcome.dryRun && !dryRun) throw new Error('The publish was a dry run: a GitHub Release is made only for a published version (pass --dry-run)')
    let notesFile = optionValue(argv, '--notes-file')
    if (!notesFile && createsGithubRelease(outcome)) {
      notesFile = join(mkdtempSync(join(tmpdir(), 'nexgile-release-notes-')), `${outcome.version}.md`)
      writeFileSync(notesFile, releaseNotesFor(outcome.version).markdown)
    }
    const result = runGithubRelease({ dir, outcome, notesFile: notesFile ?? '', dryRun, log: line => console.log(line) }, gh)
    const summary = optionValue(argv, '--summary')
    if (summary) appendFileSync(summary, githubReleaseSummary(outcome, result, dryRun))
    return 0
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
