/**
 * The organisation Skills Library (SAG-03): skills people publish from the desktop app or a cloud workspace, reviewed
 * by Admins, versioned and scanned, and loaded by desktop apps and cloud runners as organisation skills.
 *
 * POST   /api/v1/orgs/:orgId/skills?source=…                                    skills.library.publish            the tar (desktop)
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/skills/publish             skills.library.publishFromWorkspace
 * GET    /api/v1/orgs/:orgId/skills?state&query&target                          skills.library.list
 * GET    /api/v1/orgs/:orgId/skills/:skillId                                    skills.library.get
 * PATCH  /api/v1/orgs/:orgId/skills/:skillId                                    skills.library.update             { forEveryone }
 * GET    /api/v1/orgs/:orgId/skills/:skillId/versions/:version/bundle           skills.library.bundle             302
 * POST   /api/v1/orgs/:orgId/skills/:skillId/versions/:version/approve          skills.library.approve
 * POST   /api/v1/orgs/:orgId/skills/:skillId/versions/:version/reject           skills.library.reject
 * POST   /api/v1/orgs/:orgId/skills/:skillId/deprecate                          skills.library.deprecate
 * GET    /api/v1/orgs/:orgId/skills-library/settings                            skills.library.settings.get
 * PATCH  /api/v1/orgs/:orgId/skills-library/settings                            skills.library.settings.update
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/skills/:skillId/install    skills.library.workspaceInstall
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/skills/:skillId/install    skills.library.workspaceUninstall
 * POST   /api/v1/orgs/:orgId/me/skills/:skillId/install                         skills.library.meInstall
 * DELETE /api/v1/orgs/:orgId/me/skills/:skillId/install                         skills.library.meUninstall
 * GET    /api/v1/orgs/:orgId/me/library-skills                                  skills.library.mine               what a desktop app loads
 *
 * SSK-4: a library skill is for coding agents (`coding_agent`, what desktop apps and cloud workspaces load) or for the
 * Specs agent (`specs_agent`, published from a spec project's skill and added to other projects as a copy: never
 * loaded by a desktop app or a workspace, never installed, never For everyone). The list answers one kind
 * (`target`, coding agents when absent, as desktop apps ask); a name is the organisation's once, whatever the kind
 * (409 `name_taken` with `details.target` for a publish under a name the other kind holds).
 *
 * Publishing from the desktop, installing for yourself and the reads take a `/api` token with `skills:write` or
 * `skills:read` (PLT-14 API tokens, or the desktop's HND-06 grant); review and the settings are sessions only.
 *
 * Browser-safe: zod only.
 */
import { z } from 'zod'
import { defineRoute } from './define.ts'
import { Id, Timestamp } from './schemas/common.ts'

/** A skill's name: its folder's name, as SKILL.md's front matter gives it. */
export const LIBRARY_SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
/** Most files one version holds. */
export const LIBRARY_BUNDLE_MAX_FILES = 200
/** Most bytes one version holds unpacked; also the largest tar a publish sends. */
export const LIBRARY_BUNDLE_MAX_BYTES = 10 * 1024 * 1024
/** The content type of a bundle (a tar of the skill folder; a gzip-compressed one is read too). */
export const LIBRARY_BUNDLE_CONTENT_TYPE = 'application/x-tar'
/** Seconds a desktop publish may take to send its tar. */
export const LIBRARY_PUBLISH_TIMEOUT_SECONDS = 60

export const LIBRARY_SKILL_STATES = ['active', 'deprecated'] as const
export const LIBRARY_REVIEW_STATES = ['pending', 'approved', 'rejected'] as const
/** What a high scan finding does: `block-high` refuses the version, `warn` keeps it with the report shown. */
export const LIBRARY_SCAN_LEVELS = ['block-high', 'warn'] as const
/** Which skill folder of the desktop app a publish comes from. */
export const LIBRARY_PUBLISH_SOURCES = ['global', 'workspace', 'project'] as const
/** Which skill folder of a cloud workspace a publish comes from; `global` holds what a person saved with **Save for me**. */
export const LIBRARY_WORKSPACE_SOURCES = ['global', 'workspace', 'project'] as const
/**
 * Where a version came from: a person's desktop app or cloud workspace, or `nexgile` for a skill Nexgile ships, which
 * platform-api publishes into each new organisation's library (CAG-2's `nexgile-work-item`, source `global`, with no
 * person: `publishedBy` and `reviewedBy` are null).
 */
export const LIBRARY_PUBLISHED_FROM_KINDS = ['cloud_workspace', 'desktop', 'nexgile', 'specs_project'] as const
/** SSK-4: who a skill is for: coding agents (desktop apps and cloud workspaces load it) or the Specs agent of spec projects. */
export const LIBRARY_SKILL_TARGETS = ['coding_agent', 'specs_agent'] as const
/** The rules of a 422 `bundle_invalid` (`details.rule`). */
export const LIBRARY_BUNDLE_RULES = ['tar', 'symlink', 'file_type', 'path', 'skill_md', 'name_mismatch', 'too_many_files', 'too_large', 'secret'] as const
/** Most findings a stored scan report keeps (the counts cover all of them). */
export const LIBRARY_SCAN_FINDINGS_MAX = 100

export type LibrarySkillState = (typeof LIBRARY_SKILL_STATES)[number]
export type LibraryReviewState = (typeof LIBRARY_REVIEW_STATES)[number]
export type LibraryScanLevel = (typeof LIBRARY_SCAN_LEVELS)[number]
export type LibraryPublishSource = (typeof LIBRARY_PUBLISH_SOURCES)[number]
export type LibraryBundleRuleName = (typeof LIBRARY_BUNDLE_RULES)[number]
export type LibrarySkillTarget = (typeof LIBRARY_SKILL_TARGETS)[number]

const SkillName = z.string().min(1).max(64).regex(LIBRARY_SKILL_NAME)
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const Count = z.number().int().min(0).max(1_000_000_000)

export const LibraryScanFinding = z.strictObject({
  severity: z.enum(['high', 'medium', 'low']),
  ruleId: z.string().max(100),
  /** Relative to the skill folder. */
  file: z.string().max(500),
  /** 1-based; 0 for the whole file. */
  line: z.number().int().min(0).max(10_000_000),
  /** One line on why it matters. */
  reason: z.string().max(300),
  /** The matched text, shortened (empty for a credential rule: never a secret's value). */
  match: z.string().max(200),
})
export type LibraryScanFinding = z.infer<typeof LibraryScanFinding>

/** The security scan of one version (the desktop's install scan, `scanPackage`), as stored with it. */
export const LibraryScanReport = z.strictObject({
  files: Count,
  bytes: Count,
  counts: z.strictObject({ high: Count, medium: Count, low: Count }),
  findings: z.array(LibraryScanFinding).max(LIBRARY_SCAN_FINDINGS_MAX),
  truncated: z.boolean(),
  /** The organisation's level when it ran. */
  level: z.enum(LIBRARY_SCAN_LEVELS),
})
export type LibraryScanReport = z.infer<typeof LibraryScanReport>

export const LibraryPublishedFrom = z.strictObject({
  kind: z.enum(LIBRARY_PUBLISHED_FROM_KINDS),
  workspaceId: Id.optional(),
  /** The base name of the project folder a cloud workspace's project skill came from (never a whole path). */
  project: z.string().max(200).optional(),
  /** SSK-4: the spec project a Specs-agent skill was published from (kind `specs_project`). */
  specsProjectId: Id.optional(),
  source: z.enum(LIBRARY_PUBLISH_SOURCES),
})
export type LibraryPublishedFrom = z.infer<typeof LibraryPublishedFrom>

export const LibrarySkill = z.strictObject({
  id: Id,
  orgId: Id,
  name: SkillName,
  /** SKILL.md's description of the newest version. */
  description: z.string().max(1024).nullable(),
  state: z.enum(LIBRARY_SKILL_STATES),
  forEveryone: z.boolean(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  latestVersion: z.number().int().min(1).nullable(),
  /** The newest approved version: what desktop apps and runners load. */
  approvedVersion: z.number().int().min(1).nullable(),
  pendingVersions: Count,
  /** Installed for the caller's own desktop apps. */
  installedForMe: z.boolean(),
  /** Cloud workspaces it is installed in. */
  workspaceInstalls: Count,
})
export type LibrarySkill = z.infer<typeof LibrarySkill>

export const LibrarySkillVersion = z.strictObject({
  skillId: Id,
  version: z.number().int().min(1),
  sha256: Sha256,
  sizeBytes: Count,
  fileCount: Count,
  scan: LibraryScanReport,
  review: z.enum(LIBRARY_REVIEW_STATES),
  reviewedBy: Id.nullable(),
  reviewedAt: Timestamp.nullable(),
  publishedBy: Id.nullable(),
  publishedFrom: LibraryPublishedFrom,
  publishedAt: Timestamp,
})
export type LibrarySkillVersion = z.infer<typeof LibrarySkillVersion>

export const LibraryWorkspaceInstall = z.strictObject({ workspaceId: Id, installedBy: Id.nullable(), installedAt: Timestamp })
export type LibraryWorkspaceInstall = z.infer<typeof LibraryWorkspaceInstall>

export const LibrarySkillDetail = z.strictObject({
  skill: LibrarySkill,
  /** SSK-4: who the skill is for (a Specs-agent skill has no installs and is never For everyone). */
  target: z.enum(LIBRARY_SKILL_TARGETS),
  /** Newest first, at most 100. */
  versions: z.array(LibrarySkillVersion).max(100),
  installs: z.strictObject({ workspaces: z.array(LibraryWorkspaceInstall).max(1000), people: Count }),
})
export type LibrarySkillDetail = z.infer<typeof LibrarySkillDetail>

export const LibrarySkillsQuery = z.strictObject({
  state: z.enum(LIBRARY_SKILL_STATES).optional(),
  /** SSK-4: the skills of one kind; coding agents' when absent (what desktop apps list). */
  target: z.enum(LIBRARY_SKILL_TARGETS).optional(),
  /** Part of a name or description. */
  query: z.string().trim().max(100).optional(),
})

export const LibrarySkills = z.strictObject({ skills: z.array(LibrarySkill).max(1000) })
export type LibrarySkills = z.infer<typeof LibrarySkills>

export const LibraryPublishQuery = z.strictObject({ source: z.enum(LIBRARY_PUBLISH_SOURCES) })

export const LibraryWorkspacePublishBody = z.strictObject({
  slug: SkillName,
  source: z.enum(LIBRARY_WORKSPACE_SOURCES),
  /** For a project skill: the project folder in the workspace. */
  workingDirectory: z.string().min(1).max(4096).optional(),
})
export type LibraryWorkspacePublishBody = z.infer<typeof LibraryWorkspacePublishBody>

export const LibraryPublishResult = z.strictObject({ skill: LibrarySkill, version: LibrarySkillVersion })
export type LibraryPublishResult = z.infer<typeof LibraryPublishResult>

export const LibraryReviewResult = LibraryPublishResult
export const LibrarySkillResult = z.strictObject({ skill: LibrarySkill })

export const LibrarySkillUpdateBody = z.strictObject({ forEveryone: z.boolean() })

export const LibrarySettings = z.strictObject({
  /** "Admins approve new skills and versions". */
  reviewRequired: z.boolean(),
  scanLevel: z.enum(LIBRARY_SCAN_LEVELS),
  updatedBy: Id.nullable(),
  updatedAt: Timestamp.nullable(),
})
export type LibrarySettings = z.infer<typeof LibrarySettings>

export const LibrarySettingsBody = z
  .strictObject({ reviewRequired: z.boolean().optional(), scanLevel: z.enum(LIBRARY_SCAN_LEVELS).optional() })
  .refine((b) => b.reviewRequired !== undefined || b.scanLevel !== undefined, { message: 'Send reviewRequired, scanLevel or both.' })

export const LibraryInstall = z.strictObject({ skillId: Id, workspaceId: Id.nullable(), installedAt: Timestamp })
export const LibraryInstallResult = z.strictObject({ install: LibraryInstall })

/**
 * What a desktop app or a runner loads: the newest approved version of each active skill that is for everyone or
 * installed for it. `revision` is the SHA-256 of the sorted `name:sha256` pairs (`disabled` while the kill switch is
 * off), so a sync with the same revision has nothing to do.
 */
export const LibrarySkillList = z.strictObject({
  revision: z.string().regex(/^(?:[0-9a-f]{64}|disabled)$/),
  /** `skillId` names the skill in the bundle route (`skills.library.bundle`). */
  skills: z.array(z.strictObject({ skillId: Id, name: SkillName, version: z.number().int().min(1), sha256: Sha256, sizeBytes: Count })).max(1000),
})
export type LibrarySkillList = z.infer<typeof LibrarySkillList>

/** Details of a 422 `bundle_invalid`: the rule, and the file (and line, for `secret`) it is about. */
export const LibraryBundleInvalidDetails = z.object({
  rule: z.enum(LIBRARY_BUNDLE_RULES),
  file: z.string().max(500).optional(),
  line: z.number().int().optional(),
  /** For `secret`: which kind of credential (never its value). */
  secretRule: z.string().max(100).optional(),
})

/** Details of a 422 `scan_blocked`: the high findings by rule, file and line. */
export const LibraryScanBlockedDetails = z.object({
  findings: z.array(z.object({ ruleId: z.string(), file: z.string(), line: z.number().int() })).max(LIBRARY_SCAN_FINDINGS_MAX),
})

const OrgParams = z.strictObject({ orgId: Id })
const SkillParams = z.strictObject({ orgId: Id, skillId: Id })
const VersionParams = z.strictObject({ orgId: Id, skillId: Id, version: z.coerce.number().int().min(1).max(1_000_000) })
const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const WorkspaceSkillParams = z.strictObject({ orgId: Id, workspaceId: Id, skillId: Id })

export const SKILLS_LIBRARY_ROUTES = {
  'skills.library.publish': defineRoute({
    id: 'skills.library.publish',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/skills',
    params: OrgParams,
    query: LibraryPublishQuery,
    response: LibraryPublishResult,
    status: 201,
    auth: 'session_or_token',
    scopes: ['skills:write'],
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: LIBRARY_BUNDLE_MAX_BYTES,
    rawBody: { contentTypes: [LIBRARY_BUNDLE_CONTENT_TYPE], timeoutSeconds: LIBRARY_PUBLISH_TIMEOUT_SECONDS },
  }),
  'skills.library.publishFromWorkspace': defineRoute({
    id: 'skills.library.publishFromWorkspace',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/skills/publish',
    params: WorkspaceParams,
    body: LibraryWorkspacePublishBody,
    response: LibraryPublishResult,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'skills.library.list': defineRoute({
    id: 'skills.library.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/skills',
    params: OrgParams,
    query: LibrarySkillsQuery,
    response: LibrarySkills,
    auth: 'session_or_token',
    scopes: ['skills:read'],
    scope: 'org',
  }),
  'skills.library.get': defineRoute({
    id: 'skills.library.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/skills/:skillId',
    params: SkillParams,
    response: LibrarySkillDetail,
    auth: 'session_or_token',
    scopes: ['skills:read'],
    scope: 'org',
  }),
  'skills.library.update': defineRoute({
    id: 'skills.library.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/skills/:skillId',
    params: SkillParams,
    body: LibrarySkillUpdateBody,
    response: LibrarySkillResult,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.bundle': defineRoute({
    id: 'skills.library.bundle',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/skills/:skillId/versions/:version/bundle',
    params: VersionParams,
    response: { kind: 'redirect' },
    auth: 'session_or_token',
    scopes: ['skills:read'],
    scope: 'org',
  }),
  'skills.library.approve': defineRoute({
    id: 'skills.library.approve',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/skills/:skillId/versions/:version/approve',
    params: VersionParams,
    response: LibraryReviewResult,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.reject': defineRoute({
    id: 'skills.library.reject',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/skills/:skillId/versions/:version/reject',
    params: VersionParams,
    response: LibraryReviewResult,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.deprecate': defineRoute({
    id: 'skills.library.deprecate',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/skills/:skillId/deprecate',
    params: SkillParams,
    response: LibrarySkillResult,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.settings.get': defineRoute({
    id: 'skills.library.settings.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/skills-library/settings',
    params: OrgParams,
    response: LibrarySettings,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.settings.update': defineRoute({
    id: 'skills.library.settings.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/skills-library/settings',
    params: OrgParams,
    body: LibrarySettingsBody,
    response: LibrarySettings,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.workspaceInstall': defineRoute({
    id: 'skills.library.workspaceInstall',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/skills/:skillId/install',
    params: WorkspaceSkillParams,
    response: LibraryInstallResult,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.workspaceUninstall': defineRoute({
    id: 'skills.library.workspaceUninstall',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/skills/:skillId/install',
    params: WorkspaceSkillParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'skills.library.meInstall': defineRoute({
    id: 'skills.library.meInstall',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/me/skills/:skillId/install',
    params: SkillParams,
    response: LibraryInstallResult,
    auth: 'session_or_token',
    scopes: ['skills:write'],
    scope: 'org',
  }),
  'skills.library.meUninstall': defineRoute({
    id: 'skills.library.meUninstall',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/me/skills/:skillId/install',
    params: SkillParams,
    response: z.undefined(),
    status: 204,
    auth: 'session_or_token',
    scopes: ['skills:write'],
    scope: 'org',
  }),
  'skills.library.mine': defineRoute({
    id: 'skills.library.mine',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/me/library-skills',
    params: OrgParams,
    response: LibrarySkillList,
    auth: 'session_or_token',
    scopes: ['skills:read'],
    scope: 'org',
  }),
} as const
