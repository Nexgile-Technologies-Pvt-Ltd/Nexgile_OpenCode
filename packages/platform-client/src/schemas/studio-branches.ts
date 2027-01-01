/**
 * The branches of a project of Studio (BLD-8, docs/agents/branches.md). A branch is a draft of its own: its versions, tests, tries, chats, notes,
 * locks and its place in Git belong to it alone, and each has an id of its own that stands wherever a route asks for a `projectId`. A project
 * has one branch, the main one, until somebody makes a second. It works without Git too.
 *
 * What people may do in a project holds for all its branches. A protected branch is changed only by those who may release the project, and a
 * release for the real work comes only from a branch that may be released: the main one alone, until whoever manages the project says more.
 *
 * Behind the switch `studio.gaps.lib`. `:projectId` is any branch of the project, and `:branchId` the one that it is about. Under
 * /api/v1/orgs/:orgId/studio/projects/:projectId/branches:
 *
 * GET    /                         studio.branches.list        studio.project.view
 * POST   /                         studio.branches.make        studio.package.edit
 * PATCH  /:branchId                studio.branches.rename      studio.package.edit
 * PUT    /:branchId/rules          studio.branches.rules       studio.project.share
 * DELETE /:branchId                studio.branches.delete      studio.package.edit
 * POST   /:branchId/bring-back     studio.branches.bringBack   studio.package.edit
 * POST   /take-in                  studio.branches.takeIn      studio.package.edit
 *
 * Of a project that is connected to a repository, each branch follows the one of its name there. One that somebody made there, and in which the
 * project's folder changed, comes in by itself (`takeIn` takes in the others).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, noBidiControls, Timestamp } from './common.ts'
import { StudioGitBranch } from './studio-git.ts'
import { STUDIO_MADE_BY, STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_BRANCH_LIMITS = {
  /** Branches of one project that are not deleted, with the main one. */
  branches: 200,
  /** Characters of a name, and bytes of it: a host keeps no longer reference than 255 bytes with `refs/heads/` before it. */
  name: 200,
  nameBytes: 244,
} as const
const L = STUDIO_BRANCH_LIMITS

/** The name of the main branch of a project that has no other name for it, for example from Git. */
export const STUDIO_MAIN_BRANCH = 'main'

/**
 * Why Git, or one of its hosts, would not take this as the name of a branch (git-check-ref-format). `like_a_commit`: 40 or 64 digits of a
 * commit, which hosts refuse; `reserved`: a name that Git keeps for itself.
 */
export const STUDIO_BRANCH_NAME_PROBLEMS = ['empty', 'too_long', 'space', 'sign', 'slash', 'dot', 'dash', 'lock', 'reserved', 'like_a_commit'] as const
export type StudioBranchNameProblem = (typeof STUDIO_BRANCH_NAME_PROBLEMS)[number]
export function studioBranchNameProblem(typed: string): StudioBranchNameProblem | null {
  const name = typed.normalize('NFC')
  if (name === '') return 'empty'
  if ([...name].length > L.name || new TextEncoder().encode(name).length > L.nameBytes) return 'too_long'
  if (/\s/u.test(name)) return 'space'
  // `@{` begins a reference to an older state, and a half pair of a sign cannot be written at all
  if (/[~^:?*[\]\\"<>|\p{Cc}\p{Cf}]|@\{/u.test(name) || !noBidiControls(name) || !name.isWellFormed()) return 'sign'
  if (/^\/|\/\/|\/$/.test(name)) return 'slash'
  if (/^\.|\/\.|\.\.|\.$|\.\//.test(name)) return 'dot'
  if (/^-|\/-/.test(name)) return 'dash'
  if (/\.lock(?:\/|$)/i.test(name)) return 'lock'
  if (/^(?:@|head|fetch_head|orig_head|merge_head)$/i.test(name) || /^refs(?:\/|$)/i.test(name)) return 'reserved'
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(name) ? 'like_a_commit' : null
}
const SAYS: Readonly<Record<StudioBranchNameProblem, string>> = {
  empty: 'must not be empty',
  too_long: `must have at most ${L.name} characters and ${L.nameBytes} bytes`,
  space: 'must not have a space in it. Write a dash instead',
  sign: 'has a sign that Git, or a place that keeps repositories, does not take in the name of a branch',
  slash: 'must not begin or end with a slash, or have two of them side by side',
  dot: 'must not have two dots side by side, or a dot at the beginning or the end of a part',
  dash: 'must not have a dash at the beginning of a part',
  lock: 'must not end with .lock',
  reserved: 'is a name that Git keeps for itself',
  like_a_commit: 'looks like the number of a commit',
}
/** The name of a branch as it is kept: one way to write each letter, so that two that look the same are the same. */
export const StudioBranchName = z
  .string()
  .superRefine((name, ctx) => {
    const problem = studioBranchNameProblem(name)
    if (problem) ctx.addIssue({ code: 'custom', message: SAYS[problem] })
  })
  .overwrite((name) => name.normalize('NFC'))

/** What two names have in common when a host or a system of files cannot tell them apart: capital letters do not count. */
export const studioBranchKey = (name: string): string => name.normalize('NFC').toLowerCase().normalize('NFC')
/** Whether Git can keep both: `new` and `new/form` cannot be there at the same time, because one is the folder of the other. */
export const studioBranchesMeet = (a: string, b: string): boolean => {
  const [x, y] = [studioBranchKey(a), studioBranchKey(b)]
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
}

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

export const StudioBranch = z.strictObject({
  /** What stands for a `projectId` in every route that is about this branch alone. */
  id: Id,
  name: z.string(),
  /** The one from which the project began. It goes only with the whole project. */
  isMain: z.boolean(),
  /** The newest version. */
  version: Version,
  /** Null for the main one. `id` is null when that branch is gone. */
  madeFrom: z.strictObject({ id: Id.nullable(), name: z.string(), version: Version }).nullable(),
  madeBy: StudioPerson.nullable(),
  madeAt: Timestamp,
  /** The newest version: when, by whom, and what they wrote about it. */
  lastChange: z.strictObject({ at: Timestamp, by: StudioPerson.nullable(), madeBy: z.enum(STUDIO_MADE_BY), message: z.string(), changedFiles: Count }),
  /** Versions that the main one does not have, and versions of the main one that this one does not have. Both 0 for the main one. */
  ahead: Count,
  behind: Count,
  /** Which step of the organisation's way it is (docs/agents/ways.md). `protects`, `releases`: that it is protected, or may be released, comes from there. Null: the project goes no way. */
  step: z.strictObject({ id: Id, name: z.string(), protects: z.boolean(), releases: z.boolean() }).nullable(),
  /** Only who may release the project changes it. */
  protected: z.boolean(),
  /** A release for the real work can come from it. */
  mayRelease: z.boolean(),
  /** Whether the person who asks may change it, protected or not. */
  mayChange: z.boolean(),
  /** Its place in the repository; null when it has none. `gone`: somebody deleted it over there, and what happens here is still to be decided. */
  git: z.strictObject({ branch: z.string(), state: z.enum(['working', 'in_step', 'waiting', 'stopped', 'gone']) }).nullable(),
  /** Null unless it was deleted. It can be brought back until `goneAt`. */
  deleted: z.strictObject({ at: Timestamp, by: StudioPerson.nullable(), goneAt: Timestamp }).nullable(),
})
export type StudioBranch = z.infer<typeof StudioBranch>

/**
 * Why a branch of the repository with the project's folder has not come in by itself. `same`: nobody changed the folder there; `left`: it was
 * deleted here; `name`: its name cannot be one here; `name_taken`: another one has the name, in other letters; `full`: the project has as many as it can; `step`: by its
 * name it is a later step of the organisation's way, and only somebody who may release the project takes it in.
 */
export const STUDIO_BRANCH_OUTSIDE_WHY = ['same', 'left', 'name', 'name_taken', 'full', 'step'] as const
export const StudioBranchOutside = z.strictObject({
  name: z.string(),
  commit: z.string(),
  /** The page of that commit at the host. */
  url: z.string().nullable(),
  why: z.enum(STUDIO_BRANCH_OUTSIDE_WHY),
})
export type StudioBranchOutside = z.infer<typeof StudioBranchOutside>

export const StudioBranches = z.strictObject({
  /** The main one first, then the one that changed last. */
  branches: z.array(StudioBranch),
  /** Those that can be brought back, the last deleted first. */
  deleted: z.array(StudioBranch),
  /** Whether the person who asks may make, rename and delete branches, and whether they may say which are protected and may be released. */
  may: z.strictObject({ change: z.boolean(), rule: z.boolean() }),
  limit: Count,
  /** Into which branch the one of the address goes next, by the way of the organisation (docs/agents/ways.md). Null: it goes no way, is the last step, or the next one has no branch yet. */
  next: Id.nullable(),
  /**
   * Branches that are in the repository alone, by their names. Null for a project that is not connected to one. `lookedAt`: null before the
   * first look; `more`: the repository has more branches than are looked through, or the look goes on.
   */
  outside: z.strictObject({ repository: z.string(), lookedAt: Timestamp.nullable(), more: z.boolean(), branches: z.array(StudioBranchOutside) }).nullable(),
})
export type StudioBranches = z.infer<typeof StudioBranches>

export const StudioBranchMake = z.strictObject({
  name: StudioBranchName,
  /** The branch from which it is made, and its version. Left out: the one of the path, and its newest version. */
  from: Id.optional(),
  version: Version.optional(),
})
export type StudioBranchMake = z.input<typeof StudioBranchMake>

/** `was`: the name that the person saw. 409 `changed_meanwhile` when it has another one by now. */
export const StudioBranchRename = z.strictObject({ name: StudioBranchName, was: z.string().max(L.name) })
export type StudioBranchRename = z.input<typeof StudioBranchRename>

const Rules = z.strictObject({ protected: z.boolean(), mayRelease: z.boolean() })
export const StudioBranchRules = Rules.extend({ was: Rules })
export type StudioBranchRules = z.input<typeof StudioBranchRules>

/**
 * The newest version that the person saw. 409 `newer_version` when somebody has changed the branch since then. `git`: the branch of the
 * repository goes too, unless somebody changed it there since.
 */
export const StudioBranchDeleteQuery = z.strictObject({ version: z.coerce.number().pipe(Version), git: z.stringbool().default(false) })
export type StudioBranchDeleteQuery = z.input<typeof StudioBranchDeleteQuery>

/** `details` of 409 `conflict` when a branch cannot have a name. `name_taken`: it is there; `name_meets`: one is the folder of the other. */
export const StudioBranchConflict = z.strictObject({ reason: z.enum(['name_taken', 'name_meets']), branch: z.strictObject({ id: Id, name: z.string() }) })
export type StudioBranchConflict = z.infer<typeof StudioBranchConflict>

/** `details` of 409 `conflict` when somebody without the right to release would change a protected branch. */
export const StudioBranchProtected = z.strictObject({ reason: z.literal('protected'), branch: z.string() })
export type StudioBranchProtected = z.infer<typeof StudioBranchProtected>
/** `details` of 409 `conflict` about a step of the way (docs/agents/ways.md). `step_name`: only somebody who may release the project makes a branch with this name; `step`: the way says what these rules would take away. */
export const StudioBranchOfStep = z.strictObject({ reason: z.enum(['step_name', 'step']), step: z.strictObject({ id: Id, name: z.string() }) })
export type StudioBranchOfStep = z.infer<typeof StudioBranchOfStep>

/** `name`: as it is in the repository. `as`: the name that it gets here, when it cannot have that one. */
export const StudioBranchTakeIn = z.strictObject({ name: StudioGitBranch, as: StudioBranchName.optional() })
export type StudioBranchTakeIn = z.input<typeof StudioBranchTakeIn>

const BRANCHES = '/api/v1/orgs/:orgId/studio/projects/:projectId/branches'
const BRANCH = `${BRANCHES}/:branchId` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofBranch = z.strictObject({ orgId: Id, projectId: Id, branchId: Id })

export const STUDIO_BRANCH_ROUTES = {
  'studio.branches.list': defineRoute({ ...studioRead, id: 'studio.branches.list', method: 'GET', path: BRANCHES, params: ofProject, response: StudioBranches }),
  'studio.branches.make': defineRoute({ ...studioWrite, ...STUDIO_PACKAGE_WORK, id: 'studio.branches.make', method: 'POST', path: BRANCHES, params: ofProject, body: StudioBranchMake, response: StudioBranch, status: 201, idempotency: 'supported' }),
  'studio.branches.rename': defineRoute({ ...studioWrite, id: 'studio.branches.rename', method: 'PATCH', repeatable: true, path: BRANCH, params: ofBranch, body: StudioBranchRename, response: StudioBranch }),
  'studio.branches.rules': defineRoute({ ...studioPeople('members'), id: 'studio.branches.rules', method: 'PUT', repeatable: true, path: `${BRANCH}/rules`, params: ofBranch, body: StudioBranchRules, response: StudioBranch }),
  'studio.branches.delete': defineRoute({ ...studioWrite, id: 'studio.branches.delete', method: 'DELETE', repeatable: true, path: BRANCH, params: ofBranch, query: StudioBranchDeleteQuery, response: z.undefined(), status: 204 }),
  'studio.branches.takeIn': defineRoute({ ...studioWrite, ...STUDIO_PACKAGE_WORK, id: 'studio.branches.takeIn', method: 'POST', path: `${BRANCHES}/take-in`, params: ofProject, body: StudioBranchTakeIn, response: StudioBranch, status: 201, idempotency: 'supported' }),
  'studio.branches.bringBack': defineRoute({ ...studioWrite, id: 'studio.branches.bringBack', method: 'POST', path: `${BRANCH}/bring-back`, params: ofBranch, response: StudioBranch, idempotency: 'supported' }),
} as const
