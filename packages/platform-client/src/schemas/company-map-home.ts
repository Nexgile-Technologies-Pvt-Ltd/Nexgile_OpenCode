/**
 * A repository of the organisation as the home of the company map (USE-9, docs/cloud/company-map-as-code.md). The files of the map stand in a folder of it. A change of a file there waits in the map as
 * a draft, as with every program, and what people approve on the page becomes a pull request. Nobody overwrites the other: an entry that waits for somebody is in no pull request.
 *
 * Whoever may read the repository reads the whole map. So only somebody who may ask every source and may approve chooses it, and a person in front of the page does it, never a token.
 *
 * Under /api/v1/orgs/:orgId/company-map/home:
 *
 * GET    /        companyMapHome.get      company_map.write      where it is, and how the two stand
 * PUT    /        companyMapHome.choose   company_map.approve    chooses it. Another one takes the place of the one before, and begins anew
 * POST   /look    companyMapHome.look     company_map.write      looks at it now, and not in its turn
 * DELETE /        companyMapHome.leave    company_map.approve    the map has no home any more. The repository and the entries stay as they are
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CompanyMapFileMistake } from './company-map-files.ts'
import { StudioGitBranch, StudioGitFolder } from './studio-git.ts'
import { StudioPerson } from './studio-projects.ts'

export const COMPANY_MAP_HOME_LIMITS = {
  /** Files that one look reads. A folder in which more are new to the map comes in with the archive first. */
  files: 2_000,
  /** Mistakes that are kept and shown. */
  mistakes: 50,
  /** Every so many minutes the branch is looked at, whatever its host tells. */
  lookMinutes: 15,
} as const
const L = COMPANY_MAP_HOME_LIMITS

/**
 * Why nothing goes on. `mistakes`: nothing of this commit came in. `folder_gone`: every file of the map is gone at once, which is taken for a mistake. `too_many`: more files are new to the map than one
 * look reads. `no_branch`, `repository_removed`, `repository_gone`, `no_access`, `no_right`, `branch_protected`, `repository_too_large`, `refused`: the host, in its words with `said`. `not_answering`, `rate_limited`: it goes on by itself.
 */
export const COMPANY_MAP_HOME_PROBLEMS = ['mistakes', 'folder_gone', 'too_many', 'map_full', 'no_branch', 'repository_removed', 'repository_gone', 'repository_too_large', 'no_access', 'no_right', 'branch_protected', 'refused', 'not_answering', 'rate_limited', 'turned_off'] as const
export type CompanyMapHomeProblem = (typeof COMPANY_MAP_HOME_PROBLEMS)[number]

const Count = z.number().int().min(0)
const Commit = z.strictObject({ id: z.string(), url: z.string().nullable() })

export const CompanyMapHome = z.strictObject({
  repository: z.strictObject({ id: Id, name: z.string(), url: z.string(), provider: z.string() }),
  branch: z.string(),
  folder: z.string(),
  chosenBy: StudioPerson.nullable(),
  chosenAt: Timestamp,
  /** Somebody looks at it now, or will in a moment. */
  isLooking: z.boolean(),
  lookedAt: Timestamp.nullable(),
  /** The commit up to which the files have come in. */
  commit: Commit.nullable(),
  /** Entries whose file says something that waits for a person. */
  waits: Count,
  /** The last pull request of the platform. `closed`: somebody closed it without merging it, and there is no other one until the map says something else. `isTakenOver`: somebody else pushed to its branch, so it is theirs. */
  request: z.strictObject({ number: z.number().int().min(1), url: z.string(), state: z.enum(['open', 'merged', 'closed']), entries: Count, isTakenOver: z.boolean() }).nullable(),
  problem: z.strictObject({
    code: z.enum(COMPANY_MAP_HOME_PROBLEMS),
    since: Timestamp,
    /** What the host said, in its words. */
    said: z.string().nullable(),
    commit: Commit.nullable(),
    /** All of them, also those that are not in the answer. */
    total: Count,
    mistakes: z.array(CompanyMapFileMistake).max(L.mistakes),
  }).nullable(),
})
export type CompanyMapHome = z.infer<typeof CompanyMapHome>

export const CompanyMapHomeAnswer = z.strictObject({
  /** Null: it has none, or `isHidden`. */
  home: CompanyMapHome.nullable(),
  /** There is one, and the caller may not ask every source of the map, or may not read the repository at its host. So nothing is told about it. */
  isHidden: z.boolean(),
  /** Whether the caller may choose one, and leave it. */
  mayChoose: z.boolean(),
})
export type CompanyMapHomeAnswer = z.infer<typeof CompanyMapHomeAnswer>

/** The folder in which `company-map.yaml` stands. Empty: the repository itself. Without a branch, the default branch. */
export const CompanyMapHomeChoose = z.strictObject({ repositoryId: Id, branch: StudioGitBranch.optional(), folder: StudioGitFolder.default('') })
export type CompanyMapHomeChoose = z.input<typeof CompanyMapHomeChoose>

const at = '/api/v1/orgs/:orgId/company-map/home' as const
const people = { auth: 'session', scope: 'org', params: z.strictObject({ orgId: Id }), response: CompanyMapHomeAnswer } as const

export const COMPANY_MAP_HOME_ROUTES = {
  'companyMapHome.get': defineRoute({ ...people, id: 'companyMapHome.get', method: 'GET', path: at }),
  'companyMapHome.choose': defineRoute({ ...people, id: 'companyMapHome.choose', method: 'PUT', path: at, answerSeconds: 30, body: CompanyMapHomeChoose }),
  'companyMapHome.look': defineRoute({ ...people, id: 'companyMapHome.look', method: 'POST', path: `${at}/look` }),
  'companyMapHome.leave': defineRoute({ ...people, id: 'companyMapHome.leave', method: 'DELETE', path: at }),
} as const
