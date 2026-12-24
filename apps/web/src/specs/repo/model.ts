/**
 * The logic of the repository views (SPC-13 step 6), apart from React so the unit tests check it: a spec's status line
 * for one repository, the words for an export's or import's refusal (by code and `details.reason`, never the English
 * message), the import plan grouped by result, the resolution an apply sends for a conflicting file, and a conflict
 * region's two sides as rows (`sideBySideRows`, as the History tab's compare view).
 */
import type { SpecExport, SpecImport, SpecImportChunk, SpecImportFile, SpecImportFileStatus, SpecImportRefusal, SpecImportResolution, SpecRepoStatus } from '@nexgile/platform-client'
import { hasConflictMarkers } from '@nexgile/shared/artifacts/merge3'
import { diffLines, sideBySideRows, type SideBySideRow } from '@nexgile/shared/artifacts/version-diff'
import { isAzurePullRequestUrl, isMergeRequestUrl } from '@nexgile/shared/threads/pull-requests'
import { codeOf, detailString, detailsOf, invalidFields, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const shortSha = (sha: string): string => sha.slice(0, 7)

// ── the status line ─────────────────────────────────────────────────────────

export type StatusItem =
  | { kind: 'removed'; provider: SpecRepoStatus['provider'] }
  | { kind: 'neverSynced' }
  /** Its Git server is one that Specs cannot read. */
  | { kind: 'notSupported' }
  | { kind: 'inSync'; ref: string | null; sha: string }
  | { kind: 'changedHere'; count: number; sha: string }
  | { kind: 'notThere'; count: number }
  | { kind: 'exporting' }
  | { kind: 'pullRequest'; number: number; url: string }
  | { kind: 'exportFailed'; error: string; details: Record<string, unknown> | null }
  | { kind: 'changedThere'; count: number; importId: string | null }

/**
 * What the spec page says about one repository, in order: the last sync ("In sync with main at abc1234", or how many
 * documents changed here since, and how many it does not have), the newest export (running, its open pull request, or why it failed) and what the
 * repository changed since the last sync (with Import).
 */
export function statusItems(s: SpecRepoStatus): StatusItem[] {
  if (s.removed) return [{ kind: 'removed', provider: s.provider }]
  if (!importsFrom(s.provider)) return [{ kind: 'notSupported' }]
  const items: StatusItem[] = []
  if (!s.sync) items.push({ kind: 'neverSynced' })
  else {
    // `changedHere` counts the documents that were never synced too, such as the empty design of an imported spec
    const notThere = Math.max(0, s.documents - s.synced)
    const changed = s.changedHere - notThere
    if (changed > 0) items.push({ kind: 'changedHere', count: changed, sha: shortSha(s.sync.commitSha) })
    else items.push({ kind: 'inSync', ref: s.sync.ref, sha: shortSha(s.sync.commitSha) })
    if (notThere > 0) items.push({ kind: 'notThere', count: notThere })
  }
  const e = s.lastExport
  if (e?.status === 'running') items.push({ kind: 'exporting' })
  else if ((e?.status === 'opened' || e?.status === 'updated') && e.pullRequest) items.push({ kind: 'pullRequest', number: e.pullRequest.number, url: e.pullRequest.url })
  // a refusal for changed files is said by the item below
  else if (e?.status === 'failed' && e.error && e.error !== 'repository_changed') items.push({ kind: 'exportFailed', error: e.error, details: e.errorDetails })
  if (s.changedThere.length > 0) items.push({ kind: 'changedThere', count: s.changedThere.length, importId: s.pendingImport?.id ?? null })
  return items
}

/** Whether a repository's specs can be imported: from GitHub, GitLab (RPO-2.2), Azure DevOps (RPO-3.2) and Bitbucket (RPO-4). */
export const importsFrom = (provider: SpecRepoStatus['provider'] | undefined): boolean => provider !== 'generic'

/** RUN-19: an export's request in words, by its address: a GitLab merge request ("Merge request !12"), Azure DevOps' "Pull request !12", else "Pull request #12". */
export function exportRequestKeys(url: string): { opened: string; updated: string; open: string; status: string } {
  if (isAzurePullRequestUrl(url)) {
    return { opened: 'specs.repo.export.openedAzureDevOps', updated: 'specs.repo.export.updatedAzureDevOps', open: 'specs.repo.export.openPullRequestAzureDevOps', status: 'specs.repo.status.pullRequestAzureDevOps' }
  }
  return isMergeRequestUrl(url)
    ? { opened: 'specs.repo.export.mergeRequestOpened', updated: 'specs.repo.export.mergeRequestUpdated', open: 'specs.repo.export.openMergeRequest', status: 'specs.repo.status.mergeRequest' }
    : { opened: 'specs.repo.export.opened', updated: 'specs.repo.export.updated', open: 'specs.repo.export.openPullRequest', status: 'specs.repo.status.pullRequest' }
}

// ── refusals ────────────────────────────────────────────────────────────────

export interface RepoProblem extends SpecsProblem {
  /** The files a refusal names (`repository_changed`, `unresolved_conflicts`). */
  paths?: string[]
  /** `repository_changed`: the export can import first, or go again overwriting the files. */
  changedInRepository?: boolean
  /** A document changed here since the preview: applying this one again would be refused again, a new preview is needed. */
  previewAgain?: boolean
}

const CODE_KEYS: Readonly<Record<string, string>> = {
  path_not_allowed: 'specs.repo.errors.pathNotAllowed',
  import_too_large: 'specs.repo.errors.importTooLarge',
  unresolved_conflicts: 'specs.repo.errors.unresolvedConflicts',
  stale_revision: 'specs.repo.errors.staleRevision',
  document_locked: 'specs.repo.errors.documentLocked',
  abandoned: 'specs.repo.errors.abandoned',
  feature_disabled: 'specs.repo.errors.disabled',
  limit_reached: 'specs.repo.errors.limitReached',
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  installation_suspended: 'specs.repo.errors.installationSuspended',
  installation_removed: 'specs.repo.errors.installationRemoved',
  provider_not_supported: 'specs.repo.errors.providerNotSupported',
  nothing_to_export: 'specs.repo.errors.nothingToExport',
  repository_not_there: 'specs.repo.errors.repositoryNotThere',
  github_refused: 'specs.repo.errors.githubRefused',
  github_rate_limited: 'specs.repo.errors.githubUnavailable',
  github_unavailable: 'specs.repo.errors.githubUnavailable',
  github_app_not_configured: 'specs.repo.errors.githubNotConfigured',
  api_scope_missing: 'specs.repo.errors.apiScopeMissing',
  gitlab_access_unavailable: 'specs.repo.errors.gitlabAccessUnavailable',
  gitlab_refused: 'specs.repo.errors.gitlabRefused',
  gitlab_rate_limited: 'specs.repo.errors.gitlabUnavailable',
  gitlab_unavailable: 'specs.repo.errors.gitlabUnavailable',
  azure_devops_access_unavailable: 'specs.repo.errors.azureDevOpsAccessUnavailable',
  azure_devops_refused: 'specs.repo.errors.azureDevOpsRefused',
  azure_devops_rate_limited: 'specs.repo.errors.azureDevOpsUnavailable',
  azure_devops_unavailable: 'specs.repo.errors.azureDevOpsUnavailable',
  bitbucket_access_unavailable: 'specs.repo.errors.bitbucketAccessUnavailable',
  bitbucket_refused: 'specs.repo.errors.bitbucketRefused',
  bitbucket_rate_limited: 'specs.repo.errors.bitbucketUnavailable',
  bitbucket_unavailable: 'specs.repo.errors.bitbucketUnavailable',
  relay_read_only: 'specs.repo.errors.relayReadOnly',
  relay_credential_refused: 'specs.repo.errors.relayCredentialRefused',
  relay_not_listed: 'specs.repo.errors.relayNotListed',
  relay_unavailable: 'specs.repo.errors.relayUnavailable',
  path_taken: 'specs.repo.errors.pathTaken',
  branch_taken: 'specs.repo.errors.githubRefused',
  import_applied: 'specs.repo.errors.importApplied',
  import_discarded: 'specs.repo.errors.importDiscarded',
}

/** `repository_removed`: from which connection; GitHub's installation when it is not said. */
const REMOVED_KEYS: Readonly<Record<string, string>> = {
  gitlab: 'specs.repo.errors.repositoryRemovedGitLab',
  azure_devops: 'specs.repo.errors.repositoryRemovedAzureDevOps',
  bitbucket: 'specs.repo.errors.repositoryRemovedBitbucket',
}

const pathsOf = (error: unknown): string[] => {
  const paths = (error as { details?: { paths?: unknown } } | null)?.details?.paths
  return Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
}

/** The words for a failed export, import or apply call, or for a failed export read back (`{ code, details }`). */
export function repoProblem(error: unknown): RepoProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'repository_changed') {
    const paths = pathsOf(error)
    return { key: 'specs.repo.errors.repositoryChanged', values: { count: paths.length }, paths, changedInRepository: true }
  }
  if (code === 'secret_in_export') {
    const path = detailString(error, 'path') ?? ''
    const line = (error as { details?: { line?: unknown } }).details?.line
    return typeof line === 'number' ? { key: 'specs.repo.errors.secretInExportLine', values: { path, line } } : { key: 'specs.repo.errors.secretInExport', values: { path } }
  }
  if (code === 'export_running') {
    if (reason === 'import_running') return { key: 'specs.repo.errors.importRunning', retryable: true }
    const name = (error as { details?: { startedBy?: { name?: unknown } | null } }).details?.startedBy?.name
    return typeof name === 'string' && name ? { key: 'specs.repo.errors.exportRunningBy', values: { name }, retryable: true } : { key: 'specs.repo.errors.exportRunning', retryable: true }
  }
  // told apart from a document that somebody was writing in at that moment, where applying again is enough
  if ((code === 'stale_revision' && typeof detailsOf(error).revision === 'number') || (code === 'unresolved_conflicts' && reason === 'changed')) {
    return { key: 'specs.repo.errors.changedSincePreview', paths: pathsOf(error), previewAgain: true }
  }
  if (code === 'unresolved_conflicts') return { key: CODE_KEYS[code]!, paths: pathsOf(error) }
  if (reason === 'already_in_repository') return { key: 'specs.repo.errors.alreadyInRepository', values: { branch: detailString(error, 'branch') ?? '' } }
  if (code === 'not_found' && reason === 'base_branch_not_found') return { key: detailsOf(error).isDefault === true ? 'specs.repo.errors.noDefaultBranch' : 'specs.repo.errors.baseBranchNotFound', values: { branch: detailString(error, 'branch') ?? '' } }
  if (code === 'not_found' && reason === 'ref_not_found') return { key: detailsOf(error).isDefault === true ? 'specs.repo.errors.noDefaultRef' : 'specs.repo.errors.refNotFound', values: { ref: detailString(error, 'ref') ?? '' } }
  if (invalidFields(error).some((field) => field === 'baseBranch' || field === 'ref')) return { key: 'specs.repo.errors.invalidBranch' }
  if (reason === 'repository_removed') {
    const provider = detailString(error, 'provider')
    return { key: provider && Object.hasOwn(REMOVED_KEYS, provider) ? REMOVED_KEYS[provider]! : 'specs.repo.errors.repositoryRemoved' }
  }
  // RPO-3.2: the permission by Azure DevOps' own name for it
  if (reason === 'azure_devops_permission_missing') return { key: 'specs.repo.errors.azureDevOpsPermissionMissing', values: { permission: detailString(error, 'scope') ?? '' } }
  if (reason === 'bitbucket_scope_missing') return { key: 'specs.repo.errors.bitbucketScopeMissing', values: { scope: detailString(error, 'scope') ?? '' } }
  if ((reason === 'azure_devops_access_unavailable' || reason === 'bitbucket_access_unavailable') && detailString(error, 'cause') === 'turned_off') return { key: 'specs.repo.errors.disabled' }
  if (code === 'rate_limited') return { key: 'specs.repo.errors.rateLimited', values: { minutes: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) }, retryable: true }
  if (reason && Object.hasOwn(REASON_KEYS, reason)) {
    const retryable = code === 'unavailable' || statusOf(error) === 503
    return { key: REASON_KEYS[reason]!, ...(retryable ? { retryable } : {}) }
  }
  if (code && Object.hasOwn(CODE_KEYS, code)) return { key: CODE_KEYS[code]! }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some((f) => /(^|\.)paths(\.|$)/.test(f))) return { key: 'specs.repo.errors.folders' }
  }
  return specsProblem(error)
}

/** A failed export read back (`specs.exports.get`) as the refusal its route would have answered. */
export const exportProblem = (e: Pick<SpecExport, 'error' | 'errorDetails'>): RepoProblem => repoProblem({ code: e.error ?? 'internal', details: e.errorDetails ?? {} })

/** The folders and files that a person typed, one on a line, as the import reads them: from the root of the repository. */
export const typedPaths = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim().replace(/^(\.?\/)+/, '').replace(/\/+$/, '')).filter(Boolean))]

/** The export's result: still running, a pull request, or a refusal. */
export function exportOutcome(e: SpecExport): { kind: 'running' } | { kind: 'pullRequest'; number: number; url: string; updated: boolean } | { kind: 'failed'; problem: RepoProblem } {
  if (e.status === 'running') return { kind: 'running' }
  if (e.pullRequest && e.status !== 'failed') return { kind: 'pullRequest', number: e.pullRequest.number, url: e.pullRequest.url, updated: e.status === 'updated' }
  return { kind: 'failed', problem: exportProblem(e) }
}

// ── the import plan ─────────────────────────────────────────────────────────

export const IMPORT_STATUS_KEYS: Readonly<Record<SpecImportFileStatus, string>> = {
  new: 'specs.repo.import.status.new',
  unchanged: 'specs.repo.import.status.unchanged',
  fast_forward: 'specs.repo.import.status.fastForward',
  tasks_status_only: 'specs.repo.import.status.tasksStatusOnly',
  merged: 'specs.repo.import.status.merged',
  conflict: 'specs.repo.import.status.conflict',
  refused: 'specs.repo.import.status.refused',
}

export const REFUSAL_KEYS: Readonly<Record<SpecImportRefusal, string>> = {
  too_large: 'specs.repo.import.refusal.tooLarge',
  invalid_name: 'specs.repo.import.refusal.invalidName',
  not_a_file: 'specs.repo.import.refusal.notAFile',
  unknown_file: 'specs.repo.import.refusal.unknownFile',
  invalid_text: 'specs.repo.import.refusal.invalidText',
  invalid_workflow: 'specs.repo.import.refusal.invalidWorkflow',
  invalid_sources: 'specs.repo.import.refusal.invalidSources',
  type_changed: 'specs.repo.import.refusal.typeChanged',
  document_locked: 'specs.repo.import.refusal.documentLocked',
  name_reserved: 'specs.repo.import.refusal.nameReserved',
  asset_too_large: 'specs.repo.import.refusal.assetTooLarge',
  asset_type_not_allowed: 'specs.repo.import.refusal.assetTypeNotAllowed',
  image_too_large: 'specs.repo.import.refusal.imageTooLarge',
  asset_limit_reached: 'specs.repo.import.refusal.assetLimitReached',
  quota_exceeded: 'specs.repo.import.refusal.quotaExceeded',
  // DSI-1: an API contract
  contract_limit_reached: 'specs.repo.import.refusal.contractLimitReached',
  name_taken: 'specs.repo.import.refusal.nameTaken',
  feature_off: 'specs.repo.import.refusal.featureOff',
}

/**
 * The words for a refused file: a skill's or a feature's own size limit (SSK-1, DOC-1.3: 256 KB, where other files are
 * refused past 512 KB), that of a `sources.json` (TRC-1: 8 MB), and whose name a deleted document still holds.
 */
export function refusalKey(file: Pick<SpecImportFile, 'reason' | 'kind' | 'path'>): string | null {
  if (file.reason === null) return null
  if (file.reason === 'too_large' && file.kind === 'skill') return 'specs.repo.import.refusal.tooLargeSkill'
  // before `sources.json`: an API contract may have that name in its spec's `api` folder (DSI-1)
  if (file.reason === 'too_large' && file.kind === 'contract') return 'specs.repo.import.refusal.tooLargeContract'
  if (file.reason === 'too_large' && file.path.endsWith('/sources.json')) return 'specs.repo.import.refusal.tooLargeSources'
  if (file.reason === 'too_large' && file.kind === 'feature') return 'specs.repo.import.refusal.tooLargeFeature'
  if (file.reason === 'name_reserved' && file.kind === 'feature') return 'specs.repo.import.refusal.nameReservedFeature'
  return REFUSAL_KEYS[file.reason]
}

/** The plan's order on screen: what needs a decision first, then what changes, then the rest. */
const STATUS_ORDER: readonly SpecImportFileStatus[] = ['conflict', 'new', 'fast_forward', 'tasks_status_only', 'merged', 'refused', 'unchanged']

export function sortedPlan(files: readonly SpecImportFile[]): SpecImportFile[] {
  return [...files].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** How many files have each result. */
export function planCounts(files: readonly SpecImportFile[]): Record<SpecImportFileStatus, number> {
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<SpecImportFileStatus, number>
  for (const f of files) counts[f.status] += 1
  return counts
}

/** How many files an import changed: the plan's unchanged files are among the applied ones, and nobody imported those. */
export function importedCount(i: Pick<SpecImport, 'applied' | 'files'>): number {
  const same = new Set(i.files.filter((f) => f.status === 'unchanged').map((f) => f.path))
  return i.applied.filter((path) => !same.has(path)).length
}

/** Whether applying would change anything (every file unchanged or refused: nothing to apply). */
export function planChangesSomething(i: Pick<SpecImport, 'files'>): boolean {
  return i.files.some((f) => f.status !== 'unchanged' && f.status !== 'refused')
}

// ── resolving conflicts ─────────────────────────────────────────────────────

/** What the person chose for one conflicting file: a side for all of it, a side per region, or text typed by hand. */
export type ConflictChoice = { kind: 'take'; side: 'mine' | 'theirs' } | { kind: 'regions'; sides: Array<'mine' | 'theirs' | null> } | { kind: 'edit'; text: string }

/** The regions of a conflicting file (the `conflict` chunks), in order. */
export const conflictRegions = (f: Pick<SpecImportFile, 'chunks'>) => f.chunks.filter((c): c is Extract<SpecImportChunk, { kind: 'conflict' }> => c.kind === 'conflict')

/** The file's text with one side per region (`theirs` or `mine` everywhere when `sides` names none). */
export function textWith(f: Pick<SpecImportFile, 'chunks'>, sides: ReadonlyArray<'mine' | 'theirs' | null>, fallback: 'mine' | 'theirs' = 'mine'): string {
  let i = 0
  return f.chunks.map((c) => (c.kind === 'merged' ? c.text : (sides[i++] ?? fallback) === 'theirs' ? c.theirs : c.mine)).join('')
}

/** The resolution the apply sends for a choice, or null while the choice is not complete (a region without a side, text with conflict markers or empty). */
export function resolutionOf(f: Pick<SpecImportFile, 'chunks'>, choice: ConflictChoice | undefined): SpecImportResolution | null {
  if (!choice) return null
  if (choice.kind === 'take') return { take: choice.side }
  if (choice.kind === 'regions') {
    const n = conflictRegions(f).length
    if (choice.sides.length !== n || choice.sides.some((s) => s === null)) return null
    return { regions: choice.sides as Array<'mine' | 'theirs'> }
  }
  // the server refuses markers too (merge3's rule)
  if (hasConflictMarkers(choice.text)) return null
  return { text: choice.text }
}

/** Every conflicting file's resolution, or the paths still unresolved. */
export function resolutionsFor(files: readonly SpecImportFile[], choices: Readonly<Record<string, ConflictChoice>>): { resolutions: Record<string, SpecImportResolution>; missing: string[] } {
  const resolutions: Record<string, SpecImportResolution> = {}
  const missing: string[] = []
  for (const f of files) {
    if (f.status !== 'conflict') continue
    const r = resolutionOf(f, choices[f.path])
    if (r) resolutions[f.path] = r
    else missing.push(f.path)
  }
  return { resolutions, missing }
}

/** After another preview: the choices for files where both sides are as they were, so that nobody resolves those twice. */
export function choicesKept(before: readonly SpecImportFile[], after: readonly SpecImportFile[], choices: Readonly<Record<string, ConflictChoice>>): Record<string, ConflictChoice> {
  const same = (f: SpecImportFile) => before.some((b) => b.path === f.path && b.status === 'conflict' && f.status === 'conflict' && b.revision === f.revision && b.blobSha === f.blobSha)
  return Object.fromEntries(after.flatMap((f) => (choices[f.path] && same(f) ? [[f.path, choices[f.path]!]] : [])))
}

/** A conflict region side by side: the text here on the left, the repository's on the right. */
export function regionRows(region: { mine: string; theirs: string }): SideBySideRow[] {
  return sideBySideRows(diffLines(region.mine, region.theirs))
}

export { hasConflictMarkers }
