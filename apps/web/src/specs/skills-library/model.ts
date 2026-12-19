/**
 * The Skills Library pages' rules and words (SAG-03 step 7), without React, so the tests read them directly:
 *
 * - who may do what: every member reads the library and installs a skill for their own desktop apps; Admins and Owners
 *   review (Approve, Reject, Deprecate, For everyone) and change the settings, and only an Owner loosens them (review
 *   off, or high findings let through). The server decides every change; these only hide what a role cannot use.
 * - which cloud workspaces the person may install a skill in: more than a workspace Viewer's access (an organisation
 *   Owner or Admin may in any workspace they can see), as the install route checks.
 * - the sentence of a failed call: the library's own codes (`self_review_not_allowed`, a version already reviewed, a
 *   deprecated skill, a loosening that needs an Owner, the library turned off), else the Specs area's sentences.
 * - where a version came from and its scan report's findings, in words (sizes: SAG-02's `sizeWords`).
 */
import {
  roleAllows,
  type LibrarySkillTarget,
  type LibraryPublishedFrom,
  type LibraryReviewState,
  type LibraryScanFinding,
  type LibraryScanLevel,
  type LibrarySkill,
  type OrgRole,
  type Workspace,
} from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export { isBundleRule, RULE_KEYS } from './rule-keys'

/** The state filter of the list: the route's `state`, or every skill. */
export const LIBRARY_FILTERS = ['active', 'deprecated', 'all'] as const
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number]

export function isLibraryFilter(value: unknown): value is LibraryFilter {
  return typeof value === 'string' && (LIBRARY_FILTERS as readonly string[]).includes(value)
}

/** SSK-4: whose skills the list shows: coding agents' (desktop apps, cloud workspaces) or the Specs agent's (spec projects). */
export const LIBRARY_TARGETS = ['coding_agent', 'specs_agent'] as const satisfies readonly LibrarySkillTarget[]

export function isLibraryTarget(value: unknown): value is LibrarySkillTarget {
  return typeof value === 'string' && (LIBRARY_TARGETS as readonly string[]).includes(value)
}

export const TARGET_KEYS: Record<LibrarySkillTarget, string> = {
  coding_agent: 'specs.skillsLibrary.target.codingAgent',
  specs_agent: 'specs.skillsLibrary.target.specsAgent',
}

/** Keys named in full for the i18n lints. */
export const FILTER_KEYS: Record<LibraryFilter, string> = {
  active: 'specs.skillsLibrary.filter.active',
  deprecated: 'specs.skillsLibrary.filter.deprecated',
  all: 'specs.skillsLibrary.filter.all',
}

export const REVIEW_KEYS: Record<LibraryReviewState, string> = {
  pending: 'specs.skillsLibrary.review.pending',
  approved: 'specs.skillsLibrary.review.approved',
  rejected: 'specs.skillsLibrary.review.rejected',
}

export const SEVERITY_KEYS: Record<LibraryScanFinding['severity'], string> = {
  high: 'specs.skillsLibrary.scan.high',
  medium: 'specs.skillsLibrary.scan.medium',
  low: 'specs.skillsLibrary.scan.low',
}

export const SCAN_LEVEL_KEYS: Record<LibraryScanLevel, string> = {
  'block-high': 'specs.skillsLibrary.settings.scanLevel.blockHigh',
  warn: 'specs.skillsLibrary.settings.scanLevel.warn',
}

/** Which skill folder a version came from (a project skill is a folder's skill: NAM-05). */
export const SOURCE_KEYS: Record<LibraryPublishedFrom['source'], string> = {
  global: 'specs.skillsLibrary.source.global',
  workspace: 'specs.skillsLibrary.source.workspace',
  project: 'specs.skillsLibrary.source.project',
}

/** Approve, Reject, Deprecate, For everyone and the settings (PLT-04's `skills.review`). */
export function mayReview(role: OrgRole): boolean {
  return roleAllows(role, 'skills.review')
}

/** Turning review off or letting high findings through: Owners only (with a recent sign-in, which the server asks for). */
export function mayLoosen(role: OrgRole): boolean {
  return role === 'owner'
}

/** Publishing (`skills.publish`): every role but the view-only one. */
export function mayPublish(role: OrgRole): boolean {
  return roleAllows(role, 'skills.publish')
}

/**
 * Whether the person may install a skill in this cloud workspace or take it out: more than a Viewer's access to it,
 * or an organisation Owner or Admin with any access (PLT-07's `operate`).
 */
export function mayInstallIn(workspace: Pick<Workspace, 'myAccess'>, role: OrgRole): boolean {
  if (role === 'owner' || role === 'admin') return true
  return workspace.myAccess === 'owner' || workspace.myAccess === 'editor' || workspace.myAccess === 'manage'
}

/** The skill can be installed and changed: it is not deprecated. */
export function isActive(skill: Pick<LibrarySkill, 'state'>): boolean {
  return skill.state === 'active'
}

/** The settings change loosens them (review off, or `warn`). */
export function loosens(from: { reviewRequired: boolean; scanLevel: LibraryScanLevel }, to: { reviewRequired: boolean; scanLevel: LibraryScanLevel }): boolean {
  return (from.reviewRequired && !to.reviewRequired) || (from.scanLevel === 'block-high' && to.scanLevel === 'warn')
}

/** The library's own refusals, then the Specs area's sentences. */
export function libraryProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'self_review_not_allowed') return { key: 'specs.skillsLibrary.errors.selfReviewNotAllowed', notAllowed: true }
  if (code === 'conflict' && reason === 'not_pending') return { key: 'specs.skillsLibrary.errors.notPending' }
  if (code === 'conflict' && reason === 'skill_deprecated') return { key: 'specs.skillsLibrary.errors.deprecated' }
  if (code === 'forbidden' && reason === 'owner_required') return { key: 'specs.skillsLibrary.errors.ownerRequired', notAllowed: true }
  if (code === 'feature_disabled') return { key: 'specs.skillsLibrary.errors.disabled' }
  return specsProblem(error)
}

/** Where a version came from, in words. */
export function publishedFromWords(
  from: LibraryPublishedFrom,
  workspaceName: (id: string) => string | null,
): { key: string; values: Record<string, string> } {
  if (from.kind === 'desktop') return { key: 'specs.skillsLibrary.from.desktop', values: {} }
  if (from.kind === 'nexgile') return { key: 'specs.skillsLibrary.from.nexgile', values: {} }
  if (from.kind === 'specs_project') return { key: 'specs.skillsLibrary.from.specsProject', values: {} }
  const workspace = from.workspaceId ? workspaceName(from.workspaceId) : null
  if (from.project) {
    return workspace
      ? { key: 'specs.skillsLibrary.from.cloudFolder', values: { workspace, folder: from.project } }
      : { key: 'specs.skillsLibrary.from.cloudFolderUnknown', values: { folder: from.project } }
  }
  return workspace ? { key: 'specs.skillsLibrary.from.cloudWorkspace', values: { workspace } } : { key: 'specs.skillsLibrary.from.cloudWorkspaceUnknown', values: {} }
}

/** The first 12 characters of a SHA-256 (the whole one is shown on hover and copied from the page). */
export function shortSha(sha256: string): string {
  return sha256.slice(0, 12)
}

/** `file:line`, or the file alone for a finding about the whole file. */
export function findingPlace(finding: Pick<LibraryScanFinding, 'file' | 'line'>): string {
  return finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file
}

/** Findings with the most severe first, in file order within a severity. */
export function sortedFindings(findings: readonly LibraryScanFinding[]): LibraryScanFinding[] {
  const rank = { high: 0, medium: 1, low: 2 } as const
  return [...findings].sort((a, b) => rank[a.severity] - rank[b.severity] || a.file.localeCompare(b.file) || a.line - b.line)
}

/**
 * The library list's request: the filter as the route's `state` (none for every skill), the words searched, and SSK-4's
 * `target` (sent only for the Specs agent's: the route's default is coding agents').
 */
export function listQuery(filter: LibraryFilter, words: string, target: LibrarySkillTarget = 'coding_agent'): { state?: 'active' | 'deprecated'; query?: string; target?: LibrarySkillTarget } {
  const query = words.trim().slice(0, 100)
  return { ...(filter === 'all' ? {} : { state: filter }), ...(query ? { query } : {}), ...(target === 'specs_agent' ? { target } : {}) }
}

/** The address of a version's tar (`skills.library.bundle`: a redirect to a short-lived signed download). */
export function bundleHref(orgId: string, skillId: string, version: number): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/skills/${encodeURIComponent(skillId)}/versions/${version}/bundle`
}
