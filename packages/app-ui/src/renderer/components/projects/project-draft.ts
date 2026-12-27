/**
 * New project form state (PRJ-01): the three ways to start, the one form they end on,
 * and the draft a half-filled form leaves behind.
 *
 * Pure (no React, no window), so the rules for "can Create", "is this worth keeping as a
 * draft" and "what goes to the server" are tested on their own.
 */

import { searchItems } from '@nexgile/shared/search'
import type { CreateProjectInput, ProjectFolderCheck } from '@nexgile/shared/projects/types'
import { instructionsOverBy, normalizeProjectGoal } from '@nexgile/shared/projects/instructions'
import type { GitHubCliCheck } from '@nexgile/shared/threads/types'

/** Cowork's three choices behind New project. */
export type NewProjectMode = 'scratch' | 'folder' | 'import'

export const NEW_PROJECT_MODES: readonly NewProjectMode[] = ['scratch', 'folder', 'import']

/** Everything the form holds. Also the shape a draft is saved in. */
export interface ProjectDraft {
  mode: NewProjectMode
  name: string
  /** The project's folder; required for "Use an existing folder", optional otherwise. */
  workingDirectory: string
  /** Instructions (stored as the project's `details`), at most 16,000 characters. */
  details: string
  /** The one-line Goal (PRJ-02); optional. Absent in drafts saved before it existed. */
  goal?: string
  /** Files picked with Add files…, by absolute path; copied into the project on Create. */
  files: string[]
  /** "Import from project": the project whose instructions, files and links are copied. */
  sourceProjectId?: string
  /**
   * "Threads open pull requests on GitHub" (THR-02), shown while Threads is on. Absent = ticked,
   * as the form starts; only an unticked switch is kept in a draft.
   */
  threadsOpenPullRequests?: boolean
  /** When the draft was last saved (ms). */
  savedAt: number
}

export function emptyProjectDraft(mode: NewProjectMode): ProjectDraft {
  return { mode, name: '', workingDirectory: '', details: '', files: [], savedAt: 0 }
}

/** A form the user typed in (or picked something in) is kept as a draft when closed. */
export function isDraftWorthKeeping(draft: ProjectDraft | null | undefined): draft is ProjectDraft {
  if (!draft) return false
  return (
    draft.name.trim().length > 0 ||
    draft.workingDirectory.trim().length > 0 ||
    draft.details.trim().length > 0 ||
    (draft.goal ?? '').trim().length > 0 ||
    draft.files.length > 0 ||
    !!draft.sourceProjectId
  )
}

/** The last segment of a folder path (either separator), for a default project name. */
export function folderBaseName(path: string): string {
  const parts = path.trim().replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

/** The last segment of a file path, shown in the Files list. */
export const fileBaseName = folderBaseName

/** Add picked files, keeping the order they were picked in and dropping repeats. */
export function addDraftFiles(existing: readonly string[], picked: readonly string[]): string[] {
  const seen = new Set(existing)
  const next = [...existing]
  for (const path of picked) {
    if (!path || seen.has(path)) continue
    seen.add(path)
    next.push(path)
  }
  return next
}

/** Why Create is disabled, or null when the form can be sent. */
export type CreateBlocker =
  | 'name-required'
  | 'folder-required'
  | 'source-required'
  | 'folder-unchecked'
  | 'folder-unreadable'
  | 'instructions-too-long'

/**
 * Create needs a name, a folder for "Use an existing folder", a source for "Import from
 * project", and, whenever a folder is set, a passed "Before you start" check of that
 * same folder (a Git warning does not block).
 */
export function createBlocker(draft: ProjectDraft, check: ProjectFolderCheck | null, checkedPath: string | null): CreateBlocker | null {
  if (!draft.name.trim()) return 'name-required'
  if (instructionsOverBy(draft.details) > 0) return 'instructions-too-long'
  const folder = draft.workingDirectory.trim()
  if (draft.mode === 'folder' && !folder) return 'folder-required'
  if (draft.mode === 'import' && !draft.sourceProjectId) return 'source-required'
  if (folder) {
    if (!check || checkedPath !== folder) return 'folder-unchecked'
    if (!check.readable) return 'folder-unreadable'
  }
  return null
}

/**
 * The folder in which the GitHub CLI is checked: none while the form's folder was found unusable. That folder says so
 * itself, and `gh` must not be blamed for the same path.
 */
export function githubCheckFolder(folder: string, check: ProjectFolderCheck | null, checkedPath: string | null): string {
  return check && checkedPath === folder && !check.readable ? '' : folder
}

/**
 * Whether "Before you start" asks who opens the threads' pull requests. In the cloud that is the workspace's
 * connection to the folder's repository, so there is nothing to ask before the folder is known to be one.
 */
export function githubCheckNeeded(inCloud: boolean, folder: string, check: ProjectFolderCheck | null, checkedPath: string | null): boolean {
  return !inCloud || (!!folder && checkedPath === folder && !!check?.readable && check.isGitRepository)
}

/** "Before you start" when threads can open pull requests in the folder's repository. */
export function githubReadyKey(check: Pick<GitHubCliCheck, 'requests'>, inCloud: boolean): string {
  if (check.requests === 'gitlab') return 'newProject.checkMergeRequestsReady'
  return check.requests || inCloud ? 'newProject.checkPullRequestsReady' : 'newProject.checkGhReady'
}

/** … and when they cannot: nobody signs in to `gh` in a cloud workspace, its connections do that. */
export function githubProblemKey(check: Pick<GitHubCliCheck, 'problem' | 'requests'>, inCloud: boolean): string {
  if (check.requests === 'none') return 'newProject.problem.read-only-copy'
  if (check.problem === 'no-remote') return 'newProject.problem.no-remote'
  return inCloud ? 'newProject.problem.no-pull-requests' : `newProject.problem.${check.problem ?? 'gh-error'}`
}

/** Whether the form's "Threads open pull requests on GitHub" is ticked (it starts ticked). */
export function wantsPullRequests(draft: Pick<ProjectDraft, 'threadsOpenPullRequests'>): boolean {
  return draft.threadsOpenPullRequests !== false
}

/**
 * What the form sends to `projects:create`. The pull request switch goes with it only while
 * Threads is on (the form shows it only then).
 */
export function buildCreateProjectInput(draft: ProjectDraft, options: { threads?: boolean } = {}): CreateProjectInput {
  const folder = draft.workingDirectory.trim()
  const details = draft.details.trim()
  const goal = normalizeProjectGoal(draft.goal)
  return {
    name: draft.name.trim(),
    ...(goal ? { goal } : {}),
    ...(folder ? { workingDirectory: folder } : {}),
    ...(details ? { details } : {}),
    ...(draft.files.length > 0
      ? { assets: draft.files.map(path => ({ filename: fileBaseName(path), sourcePath: path })) }
      : {}),
    ...(draft.mode === 'import' && draft.sourceProjectId ? { copyFromProjectId: draft.sourceProjectId } : {}),
    ...(options.threads ? { threadsOpenPullRequests: wantsPullRequests(draft) } : {}),
  }
}

/** Projects listed under "Import from project": the others of the workspace, not archived, matching the search. */
export function importCandidates<T extends { config: { id: string; name: string; archivedAt?: number; updatedAt?: number; createdAt: number } }>(
  projects: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase()
  const active = projects.filter(p => !p.config.archivedAt)
    .sort((a, b) => (b.config.updatedAt ?? b.config.createdAt) - (a.config.updatedAt ?? a.config.createdAt))
  return searchItems(active, q, p => [p.config.name])
}

/** Read a stored draft defensively: localStorage may hold an older or hand-edited shape. */
export function parseProjectDraft(value: unknown): ProjectDraft | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const mode = NEW_PROJECT_MODES.includes(v.mode as NewProjectMode) ? (v.mode as NewProjectMode) : 'scratch'
  const str = (x: unknown) => (typeof x === 'string' ? x : '')
  const draft: ProjectDraft = {
    mode,
    name: str(v.name),
    workingDirectory: str(v.workingDirectory),
    details: str(v.details),
    ...(str(v.goal) ? { goal: str(v.goal) } : {}),
    files: Array.isArray(v.files) ? v.files.filter((f): f is string => typeof f === 'string') : [],
    ...(typeof v.sourceProjectId === 'string' && v.sourceProjectId ? { sourceProjectId: v.sourceProjectId } : {}),
    ...(v.threadsOpenPullRequests === false ? { threadsOpenPullRequests: false } : {}),
    savedAt: typeof v.savedAt === 'number' ? v.savedAt : 0,
  }
  return isDraftWorthKeeping(draft) ? draft : null
}
