/**
 * RPO-12: who owns the code, as the CODEOWNERS files of the project's repositories say, and who that is here
 * (`docs/specs/code-owners.md`; service: `apps/platform-api/src/specs/code-owners`):
 *
 * GET  /orgs/:orgId/spec-projects/:projectId/code-owners          specs.codeOwners.get        specs.document.read
 * POST /orgs/:orgId/spec-projects/:projectId/code-owners/read     specs.codeOwners.read       specs.document.edit: reads one repository's file again
 * PUT  /orgs/:orgId/spec-projects/:projectId/code-owners/people   specs.codeOwners.setPeople  specs.document.edit
 * GET  /orgs/:orgId/specs/:specId/code-owners                     specs.codeOwners.ofSpec     specs.document.read: who owns the code a spec speaks of
 *
 * The names are text that somebody wrote into a repository. Nothing here tells anybody anything or gives a right.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPECS_REPOSITORY_PROVIDERS } from './git.ts'
import { CODE_COVERAGE_ERRORS } from './specs-design-docs.ts'

export const CODE_OWNER_LIMITS = {
  /** People whom somebody names for one owner. */
  people: 20,
  /** Owners of one answer, the first of the files. */
  owners: 2_000,
  nameChars: 255,
  /** People of the project to choose from. */
  choices: 1_000,
  /** Reads of a repository's file by one person a minute. */
  readsPerMinute: 10,
} as const

/** `none`: the repository has no such file; `not_read`: nobody looked yet; `too_large`: it is not read. */
export const CODE_OWNER_FILE_STATES = ['read', 'none', 'too_large', 'not_read'] as const
export type CodeOwnerFileState = (typeof CODE_OWNER_FILE_STATES)[number]

const OwnerName = z.string().min(1).max(CODE_OWNER_LIMITS.nameChars)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })

export const CodeOwnerRepository = z.strictObject({
  /** The connection's. */
  id: Id,
  fullName: z.string(),
  provider: z.enum(SPECS_REPOSITORY_PROVIDERS).optional(),
  state: z.enum(CODE_OWNER_FILE_STATES),
  /** Where the file is, and the commit it was read at. */
  path: z.string().nullable(),
  commitSha: z.string().nullable(),
  readAt: Timestamp.nullable(),
  /** Its lines with a pattern, and those that say nothing because the pattern or an owner is none. */
  rules: z.number().int().min(0),
  notRead: z.number().int().min(0),
})
export type CodeOwnerRepository = z.infer<typeof CodeOwnerRepository>

/** Who an owner is here: `chosen` by a person, or by the `account` they linked, or their `email`; null: nobody is known. */
export const CODE_OWNER_MATCHES = ['chosen', 'account', 'email'] as const
export type CodeOwnerMatch = (typeof CODE_OWNER_MATCHES)[number]

export const CodeOwner = z.strictObject({
  /** As the file has it. */
  name: OwnerName,
  /** The repositories (`CodeOwnerRepository.id`) whose files name it. */
  repositoryIds: z.array(Id),
  match: z.enum(CODE_OWNER_MATCHES).nullable(),
  /** People of the project. */
  people: z.array(Person).max(CODE_OWNER_LIMITS.people),
})
export type CodeOwner = z.infer<typeof CodeOwner>

export const CodeOwners = z.strictObject({
  /** The kill switch `specs.code_owners`. */
  enabled: z.boolean(),
  /** The person may read a file again and choose people. */
  mayChoose: z.boolean(),
  repositories: z.array(CodeOwnerRepository),
  owners: z.array(CodeOwner).max(CODE_OWNER_LIMITS.owners),
  /** How many owners the files name in all. */
  total: z.number().int().min(0),
  /** Who can be chosen; empty for whoever may not. */
  people: z.array(Person).max(CODE_OWNER_LIMITS.choices),
})
export type CodeOwners = z.infer<typeof CodeOwners>

export const ReadCodeOwnersBody = z.strictObject({ repositoryId: Id })
export type ReadCodeOwnersBody = z.infer<typeof ReadCodeOwnersBody>
/** `error`: why the host could not be asked; what was read before stays then. */
export const ReadCodeOwnersResult = z.strictObject({ repository: CodeOwnerRepository, error: z.enum(CODE_COVERAGE_ERRORS).nullable() })
export type ReadCodeOwnersResult = z.infer<typeof ReadCodeOwnersResult>

const PeopleIds = z
  .array(Id)
  .max(CODE_OWNER_LIMITS.people)
  .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, { message: 'names one twice' })
export const SetCodeOwnerPeopleBody = z.strictObject({
  /** An owner that a file of the project names, in any case. */
  owner: OwnerName,
  /** None: who has linked that account or has that address counts again. */
  userIds: PeopleIds,
  /** The people that whoever chooses saw (`CodeOwner.people`). When others are chosen by now: 409 `conflict` `changed`. */
  previous: PeopleIds,
})
export type SetCodeOwnerPeopleBody = z.infer<typeof SetCodeOwnerPeopleBody>

/** The owners of the code that a spec's documents and its features link to, the ones with the most of it first. */
export const SpecCodeOwners = z.strictObject({
  enabled: z.boolean(),
  owners: z
    .array(z.strictObject({ name: OwnerName, /** Links to code of theirs. */ links: z.number().int().min(1), people: z.array(Person).max(CODE_OWNER_LIMITS.people) }))
    .max(50),
})
export type SpecCodeOwners = z.infer<typeof SpecCodeOwners>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const OWNERS = '/api/v1/orgs/:orgId/spec-projects/:projectId/code-owners'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_CODE_OWNER_ROUTES = {
  'specs.codeOwners.get': defineRoute({ id: 'specs.codeOwners.get', method: 'GET', path: OWNERS, params: ProjectParams, response: CodeOwners, ...session }),
  'specs.codeOwners.read': defineRoute({ id: 'specs.codeOwners.read', method: 'POST', path: `${OWNERS}/read`, params: ProjectParams, body: ReadCodeOwnersBody, response: ReadCodeOwnersResult, ...session }),
  'specs.codeOwners.setPeople': defineRoute({ id: 'specs.codeOwners.setPeople', method: 'PUT', path: `${OWNERS}/people`, params: ProjectParams, body: SetCodeOwnerPeopleBody, response: CodeOwner, ...session }),
  'specs.codeOwners.ofSpec': defineRoute({ id: 'specs.codeOwners.ofSpec', method: 'GET', path: '/api/v1/orgs/:orgId/specs/:specId/code-owners', params: z.strictObject({ orgId: Id, specId: Id }), response: SpecCodeOwners, ...session }),
} as const
