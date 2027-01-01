/**
 * A project of Studio and a folder of the customer's own repository (STU-11, docs/agents/git.md): each version is one commit, and a push
 * that changes the folder is a new version. Both happen in the background: a route only says what is wanted, and `GET` says how far it is.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/git:
 *
 * GET    /           studio.git.get         studio.project.view
 * PUT    /           studio.git.connect     studio.git.manage
 * DELETE /           studio.git.disconnect  studio.git.manage
 * POST   /look       studio.git.look        studio.package.edit
 * POST   /decide     studio.git.decide      studio.package.edit
 * GET    /owners     studio.git.owners      studio.git.manage
 * POST   /repository studio.git.make        studio.git.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PROJECT_LIMITS, StudioConflict, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_GIT_LIMITS = {
  /** Characters of a folder and of the name of a branch. */
  folder: 200,
  branch: 200,
  /** Versions whose commits one answer names. */
  commits: 30,
  /** Names in one answer: files that Git has beside the package, files that cannot be read, places that two people changed. */
  names: 20,
  /** Minutes between two looks at a repository whose host does not tell of a push. */
  lookMinutes: 15,
  /** Branches of a repository that are looked through for some with the folder of the project. */
  outside: 1000,
  /** Characters of the name of a new repository, and places in one answer where one can be made. */
  repository: 100,
  owners: 500,
} as const
const L = STUDIO_GIT_LIMITS

const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Commit = z.string().regex(/^[0-9a-f]{40,64}$/)

/** Whether `folder` can be the folder of a package: `''` is the whole repository. */
export function studioGitFolderProblem(folder: string): 'too_long' | 'form' | null {
  if (folder.length > L.folder) return 'too_long'
  if (folder === '') return null
  const names = folder.split('/')
  if (names.some((name) => name === '' || name === '.' || name === '..' || name.toLowerCase() === '.git' || name !== name.trim() || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(name))) return 'form'
  return noBidiControls(folder) ? null : 'form'
}
export const StudioGitFolder = z.string().refine((folder) => studioGitFolderProblem(folder) === null, 'must be a folder of the repository, such as agents/refunds')

/** The names that Git takes for a branch (git-check-ref-format), without the rare ones. */
export const StudioGitBranch = z
  .string()
  .min(1)
  .max(L.branch)
  .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
  .refine((name) => !/[\s~^:?*[\\\p{Cc}]|\.\.|@\{|\/\/|\/\.|\.lock(?:\/|$)/u.test(name) && !/^[-./]|[./]$/.test(name) && name !== '@', 'must be the name of a branch')

/** Whose files the folder and the project shall have from now on. */
export type StudioGitTake = 'studio' | 'git'

/** How a version gets on the branch: at once, or with a pull request that a person merges. */
export const STUDIO_GIT_MODES = ['branch', 'pull_request'] as const
export type StudioGitMode = (typeof STUDIO_GIT_MODES)[number]

/**
 * Why the project and the folder are not in step.
 *
 * - A person decides here: `both_have_package` (when they were connected, both had a package), `both_changed` (the same place in Studio
 *   and in Git), `history_rewritten` (a forced push took commits away, and the folder says something else now), `folder_gone`,
 *   `request_closed` (somebody closed the pull request without merging it).
 * - Repaired by a commit in Git, or by the decision for Studio's files: `not_readable`, `limit`.
 * - Repaired by a new version: `secret` (the newest version holds something that looks like a key or a password).
 * - `locked`: the commit would change what somebody locked in Studio (ORG-4). It waits, and is taken over when that is unlocked or ends.
 * - `protected_here`: the branch is protected in Studio (BLD-8), and nobody who may release the project made the commit. One of them decides, or
 *   takes the protection away.
 * - At the host: `repository_gone`, `branch_gone`, `no_access`, `no_right`, `branch_protected`, `refused`, `repository_too_large`,
 *   and by itself after a while: `not_answering`, `rate_limited`.
 * - `branch_gone`: somebody deleted the branch over there. A person decides whether it is made again, or goes here too (BLD-8).
 * - `main_first`: a branch that was made here comes after the one that it was made from. It passes by itself.
 */
export const STUDIO_GIT_PROBLEMS = [
  'both_have_package', 'both_changed', 'history_rewritten', 'folder_gone', 'not_readable', 'limit', 'secret', 'locked', 'protected_here',
  'repository_gone', 'branch_gone', 'no_access', 'no_right', 'branch_protected', 'refused', 'repository_too_large', 'request_closed', 'not_answering', 'rate_limited', 'main_first',
] as const
export type StudioGitProblemCode = (typeof STUDIO_GIT_PROBLEMS)[number]
/**
 * Those that end with a decision between what Studio has and what Git has, and what can be chosen. For `request_closed`, `studio` opens a
 * new pull request, and `git` takes the project back to what the branch has. For `branch_gone`, `studio` makes the branch again, and `git`
 * deletes it here too, which the main one of a project refuses.
 */
export const STUDIO_GIT_DECISIONS: Readonly<Partial<Record<StudioGitProblemCode, readonly StudioGitTake[]>>> = {
  both_have_package: ['studio', 'git'],
  both_changed: ['studio', 'git'],
  history_rewritten: ['studio', 'git'],
  request_closed: ['studio', 'git'],
  folder_gone: ['studio'],
  not_readable: ['studio'],
  limit: ['studio'],
  protected_here: ['studio', 'git'],
  branch_gone: ['studio', 'git'],
}

export const StudioGitProblem = z.strictObject({
  code: z.enum(STUDIO_GIT_PROBLEMS),
  since: Timestamp,
  /** The commit and the version that it is about: a decision names both, so that nobody decides about something they have not seen. */
  commit: Commit.nullable(),
  /** The page of that commit at the host. */
  url: z.string().nullable(),
  version: Version,
  /** Files that cannot be read, that hold what looks like a secret, or that are locked. */
  files: z.array(z.strictObject({ path: z.string().max(1000), line: z.number().int().min(1).optional(), message: z.string().max(1000).optional() })).max(L.names).optional(),
  /** Places that both changed: `theirs` is Studio's value, `mine` is Git's. */
  conflicts: z.array(StudioConflict).max(L.names).optional(),
  total: z.number().int().min(0).optional(),
  /** What the host said, in its own words, or which limit it is. */
  said: z.string().max(300).optional(),
  /** When it is tried again by itself. */
  retryAt: Timestamp.optional(),
})
export type StudioGitProblem = z.infer<typeof StudioGitProblem>

const CommitLink = z.strictObject({ commit: Commit, url: z.string().nullable(), author: z.string().max(200).nullable() })
/** A version and its commits. */
export const StudioGitCommit = z.strictObject({
  version: Version,
  /** The commit it was read from; `author` is the name that Git has, which nobody checked. */
  read: CommitLink.nullable(),
  written: CommitLink.nullable(),
  /** It has no commit of its own: this later version's holds it, because Git changed too in between, or because it held a secret. */
  within: Version.nullable(),
})
export type StudioGitCommit = z.infer<typeof StudioGitCommit>

export const StudioGitConnection = z.strictObject({
  repository: z.strictObject({ id: Id, fullName: z.string(), provider: z.string(), url: z.string().nullable(), removed: z.boolean() }),
  folder: z.string(),
  branch: z.string(),
  mode: z.enum(STUDIO_GIT_MODES),
  connectedAt: Timestamp,
  connectedBy: StudioPerson.nullable(),
  /** `working`: something is being written or read. `in_step`: the folder holds the newest version. `waiting`: its pull request is open. */
  state: z.enum(['working', 'in_step', 'waiting', 'stopped']),
  /** The newest version that stands in the folder on the branch; null before the first one. */
  version: Version.nullable(),
  /** When the repository was last looked at. */
  lookedAt: Timestamp.nullable(),
  /** Whether the host tells of each push. Otherwise the repository is looked at every `lookMinutes` minutes. */
  toldOfPushes: z.boolean(),
  request: z.strictObject({ number: z.number().int().min(1), url: z.string(), version: Version, open: z.boolean() }).nullable(),
  problem: StudioGitProblem.nullable(),
  /** Files in the folder that no package has. They stay as they are. */
  others: z.strictObject({ total: z.number().int().min(0), names: z.array(z.string()).max(L.names) }),
  /** Of the newest versions, the newest first. */
  commits: z.array(StudioGitCommit).max(L.commits),
})
export type StudioGitConnection = z.infer<typeof StudioGitConnection>
export const StudioGit = z.strictObject({ connection: StudioGitConnection.nullable() })
export type StudioGit = z.infer<typeof StudioGit>

export const StudioGitConnect = z.strictObject({
  repositoryId: Id,
  folder: StudioGitFolder,
  /** The repository's default branch unless another one is named. */
  branch: StudioGitBranch.optional(),
  mode: z.enum(STUDIO_GIT_MODES).default('branch'),
  /** Writes a commit for each earlier version too, and not only for the newest one. */
  history: z.boolean().default(false),
})
export type StudioGitConnect = z.input<typeof StudioGitConnect>

const Take = z.enum(['studio', 'git'])
export const StudioGitDecide = z.strictObject({
  /** The commit and the version of the problem that the person saw: 409 when it is another one by now. */
  commit: Commit.nullable(),
  version: Version,
  take: Take,
  /** For `both_changed`: files for which it is the other way round. */
  files: z
    .array(z.strictObject({ path: z.string().min(1).max(STUDIO_PROJECT_LIMITS.path), take: Take }))
    .max(STUDIO_PROJECT_LIMITS.files)
    .refine((files) => new Set(files.map(({ path }) => path)).size === files.length, 'must name each file once')
    .default([]),
})
export type StudioGitDecide = z.input<typeof StudioGitDecide>

// ── a new repository ─────────────────────────────────────────────────────────

/** The Git hosts where Studio makes a repository, with a connection that the organisation has. */
export const STUDIO_GIT_MAKERS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
/**
 * The right that making one needs, by the name that it has at the host: "Repository creation" of the GitHub App, the scope `api` of a group's
 * token at GitLab, "Create repository" in a project of Azure DevOps, "Repositories: Admin" of a token of Bitbucket Cloud, and "Project admin"
 * of one of Bitbucket Data Center.
 */
export const STUDIO_GIT_RIGHTS = ['github_repository_creation', 'gitlab_api', 'azure_create_repository', 'bitbucket_repository_admin', 'bitbucket_project_admin'] as const
export type StudioGitRight = (typeof STUDIO_GIT_RIGHTS)[number]
/**
 * Why a repository cannot be made, or was not.
 *
 * - Known before: `no_right` (the connection lacks the right), `personal_account` (GitHub makes repositories only in an organisation for the App),
 *   `one_repository` (the token is for one repository alone), `behind_relay` (the relay passes calls on only for the repositories in its file),
 *   `suspended`, `credential_invalid`.
 * - The host says so: `no_right` too, `not_allowed` (the organisation or the group forbids new ones), `owner_unknown`, `name_taken`, and `refused`
 *   with its own words. `place_decides`: who sees the repositories is the same for the whole place, and it is not what was asked for.
 */
export const STUDIO_GIT_NOT_MADE = ['no_right', 'personal_account', 'one_repository', 'behind_relay', 'suspended', 'credential_invalid', 'place_decides', 'not_allowed', 'owner_unknown', 'name_taken', 'refused'] as const
export type StudioGitNotMade = (typeof STUDIO_GIT_NOT_MADE)[number]

/** A place where a repository can be made: an organisation, a group, `organisation/project`, a workspace, or the key of a project. */
export const StudioGitOwner = z.strictObject({
  connectionId: Id,
  provider: z.enum(STUDIO_GIT_MAKERS),
  /** `github.com`, or the host of the server. */
  host: z.string(),
  owner: z.string(),
  right: z.enum(STUDIO_GIT_RIGHTS),
  /** Where the place says who sees its repositories, what it says. */
  sees: z.enum(['private', 'public']).nullable(),
  /** Why none can be made there, as far as it is known before the host is asked. */
  problem: z.enum(STUDIO_GIT_NOT_MADE).nullable(),
})
export type StudioGitOwner = z.infer<typeof StudioGitOwner>
export const StudioGitOwners = z.strictObject({ owners: z.array(StudioGitOwner).max(L.owners), more: z.boolean() })
export type StudioGitOwners = z.infer<typeof StudioGitOwners>

/** Why `name` cannot be the name of a repository, by what all hosts take: letters without accents, digits, `-`, `_` and `.`. */
export function studioRepositoryNameProblem(name: string): 'empty' | 'too_long' | 'form' | null {
  if (name === '') return 'empty'
  if (name.length > L.repository) return 'too_long'
  return /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/.test(name) && !/\.(?:git|atom|wiki)$/i.test(name) && !name.includes('..') ? null : 'form'
}

export const StudioGitMake = z.strictObject({
  connectionId: Id,
  owner: z.string().min(1).max(512),
  name: z.string().refine((name) => studioRepositoryNameProblem(name) === null, `must be letters, digits, "-", "_" and ".", at most ${L.repository}`),
  private: z.boolean().default(true),
  folder: StudioGitFolder,
  mode: z.enum(STUDIO_GIT_MODES).default('branch'),
  history: z.boolean().default(false),
})
export type StudioGitMake = z.input<typeof StudioGitMake>

const GIT = '/api/v1/orgs/:orgId/studio/projects/:projectId/git'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })

export const STUDIO_GIT_ROUTES = {
  'studio.git.get': defineRoute({ ...studioRead, params: ofProject, id: 'studio.git.get', method: 'GET', path: GIT, response: StudioGit }),
  'studio.git.connect': defineRoute({ ...studioPeople('git'), params: ofProject, id: 'studio.git.connect', method: 'PUT', repeatable: true, path: GIT, body: StudioGitConnect, response: StudioGit }),
  'studio.git.disconnect': defineRoute({ ...studioPeople('git'), params: ofProject, id: 'studio.git.disconnect', method: 'DELETE', repeatable: true, path: GIT, response: z.undefined(), status: 204 }),
  'studio.git.look': defineRoute({ ...studioWrite, params: ofProject, id: 'studio.git.look', method: 'POST', repeatable: true, path: `${GIT}/look`, response: StudioGit }),
  'studio.git.decide': defineRoute({ ...studioPeople('git'), params: ofProject, id: 'studio.git.decide', method: 'POST', path: `${GIT}/decide`, body: StudioGitDecide, response: StudioGit, idempotency: 'supported' }),
  'studio.git.owners': defineRoute({ ...studioPeople('git'), params: ofProject, id: 'studio.git.owners', method: 'GET', path: `${GIT}/owners`, response: StudioGitOwners }),
  'studio.git.make': defineRoute({ ...studioPeople('git'), params: ofProject, id: 'studio.git.make', method: 'POST', repeatable: true, path: `${GIT}/repository`, body: StudioGitMake, response: StudioGit, status: 201, idempotency: { refuse: 'the same repository for the same project is made once: the second request answers with the connection of the first' } }),
} as const
