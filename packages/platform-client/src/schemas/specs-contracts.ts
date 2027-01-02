/**
 * API contracts of a spec (DSI-1): OpenAPI and AsyncAPI files (YAML or JSON) kept beside the spec's Markdown
 * documents. A contract is a document of kind `contract` with a file name; its text is edited, versioned, commented
 * and read through the documents' own routes (`specs.document.get`, `specs.document.markdown`, `specs.versions.*`,
 * `specs.comments.*`, `specs.suggestions.*`, the document socket), byte for byte.
 *
 * GET    /api/v1/orgs/:orgId/specs/:specId/contracts                 specs.contracts.list        specs.document.read
 * POST   /api/v1/orgs/:orgId/specs/:specId/contracts                 specs.contracts.create      specs.document.edit (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/contracts      specs.contracts.ofProject   specs.document.read
 * PATCH  /api/v1/orgs/:orgId/contracts/:documentId                   specs.contracts.update      editor of the project
 * PUT    /api/v1/orgs/:orgId/contracts/:documentId/text              specs.contracts.replace     editor of the project
 * DELETE /api/v1/orgs/:orgId/contracts/:documentId                   specs.contracts.delete      editor of the project
 * GET    /api/v1/orgs/:orgId/contracts/:documentId/compare           specs.contracts.compare     specs.document.read (60 a minute)
 *
 * A spec holds at most 10 contracts of at most 2 MB each (422 `limit_reached`, `contracts_per_spec`,
 * `document_bytes`). While the Design phase is approved its contracts are locked with it: a change answers 409
 * `document_locked`. The kill switch `specs.contracts` stops new contracts and their changes; those that exist can
 * still be read, exported and approved.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ApiChangeCallers, ApiPlanAnswer } from './specs-api-callers.ts'
import { SPEC_CONTRACT_MAX_BYTES, SPEC_DOCUMENT_NAME_CHARS, SpecDocumentLockSchema } from './specs.ts'
import { NO_DEVICE_NAME, PROJECT_DOC_DEVICE_NAME } from './specs-project-docs.ts'
import { DOCUMENT_VERSION_KINDS } from './specs-versions.ts'

/** Limits of a contract (`@nexgile/spec-model/contracts/files`; a test keeps them equal). */
export const CONTRACT_LIMITS = {
  perSpec: 10,
  bytes: SPEC_CONTRACT_MAX_BYTES,
  nameChars: SPEC_DOCUMENT_NAME_CHARS,
  /** A file of a connected repository. */
  pathChars: 400,
  /** The breaking changes, and the notes, one comparison lists (`omitted` counts the rest). */
  changes: 500,
  routesPerChange: 20,
  /** The newest frozen releases a contract names. */
  releases: 50,
} as const

export const CONTRACT_FORMATS = ['openapi', 'asyncapi'] as const
export const ContractFormatSchema = z.enum(CONTRACT_FORMATS)

export const ContractName = z
  .string()
  .max(CONTRACT_LIMITS.nameChars)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,93}\.(?:yaml|yml|json)$/, { message: 'must be a file name of letters, digits, dots, dashes and underscores that ends in .yaml, .yml or .json' })
  .refine((name) => !name.includes('..'), { message: 'must not hold two dots in a row' })
  .refine((name) => !PROJECT_DOC_DEVICE_NAME.test(name.split('.')[0]!.toLowerCase()), { message: NO_DEVICE_NAME })

/** An API file of a connected repository: a relative POSIX path that ends in `.yaml`, `.yml` or `.json`. */
export const ContractRepositoryPath = z
  .string()
  .min(1)
  .max(CONTRACT_LIMITS.pathChars)
  .regex(/^(?!\/)(?!.*\/\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*(?:^|\/)\.git(?:\/|$))[^\\]+\.(?:yaml|yml|json)$/i, { message: 'must be a relative path to a .yaml, .yml or .json file' })
  // a refinement, not a pattern: it stays out of the JSON Schema an MCP client reads (mcp-tools.ts)
  .refine((path) => !/\p{Cc}/u.test(path), { message: 'must not hold control characters' })

export const ContractRepositoryFile = z.strictObject({
  /** The project's connection (`SpecProjectRepository.id`). */
  repositoryId: Id,
  path: ContractRepositoryPath,
})
export type ContractRepositoryFile = z.infer<typeof ContractRepositoryFile>

export const SpecContract = z.strictObject({
  id: Id,
  specId: Id,
  projectId: Id,
  /** Its file name, unique within the spec whatever the case of its letters. */
  name: z.string().max(CONTRACT_LIMITS.nameChars),
  /** Read from the first lines of its text; null when they name neither standard. */
  format: ContractFormatSchema.nullable(),
  revision: z.number().int().min(1),
  sizeBytes: z.number().int().min(0),
  lock: SpecDocumentLockSchema,
  /** The API file of a connected repository it is compared with, when one was chosen. */
  repository: ContractRepositoryFile.nullable(),
  /** Its last approved version (with the Design phase), or null. */
  approved: z.strictObject({ versionId: Id, revision: z.number().int().min(0).nullable(), at: Timestamp }).nullable(),
  /** The frozen releases that hold it, the newest first: each can be the base of a comparison (`release:<id>`). */
  releases: z.array(z.strictObject({ id: Id, name: z.string().max(100), at: Timestamp })).max(CONTRACT_LIMITS.releases),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type SpecContract = z.infer<typeof SpecContract>

/** A spec's contracts, by name, and what the caller may do with them now. */
export const SpecContractList = z.strictObject({
  items: z.array(SpecContract).max(CONTRACT_LIMITS.perSpec),
  /** The caller may add, rename and delete contracts: an editor, the Design phase is not approved, the feature is on. */
  mayEdit: z.boolean(),
})
export type SpecContractList = z.infer<typeof SpecContractList>

/** A contract of the project as another contract refers to it: `../<spec>/api/<name>` or `./<name>`. */
export const ProjectContract = z.strictObject({
  id: Id,
  specId: Id,
  specSlug: z.string().max(64),
  specTitle: z.string().max(200),
  name: z.string().max(CONTRACT_LIMITS.nameChars),
  revision: z.number().int().min(1),
})
export type ProjectContract = z.infer<typeof ProjectContract>
export const ProjectContractList = z.strictObject({ items: z.array(ProjectContract) })
export type ProjectContractList = z.infer<typeof ProjectContractList>

/** The text of a contract: any text without NUL characters; its size in UTF-8 bytes is checked by the server (422 `limit_reached`). */
const ContractText = z.string().max(CONTRACT_LIMITS.bytes).refine((text) => !text.includes('\u0000'), { message: 'must not contain NUL characters' })

/**
 * A new contract: from its text (an uploaded or pasted file), from an API file of a connected repository (read now
 * from its default branch, and compared with from then on), or, with neither, a small file to start from.
 */
export const CreateContractBody = z
  .strictObject({
    name: ContractName,
    text: ContractText.optional(),
    repository: ContractRepositoryFile.optional(),
    /** The standard of the file to start from; default `openapi`. */
    format: ContractFormatSchema.optional(),
  })
  .refine((body) => body.text === undefined || body.repository === undefined, { message: 'takes a text or a repository file, not both', path: ['repository'] })
export type CreateContractBody = z.input<typeof CreateContractBody>

export const UpdateContractBody = z
  .strictObject({
    /** 409 `name_taken`; 409 `name_locked` once it was exported. */
    name: ContractName.optional(),
    /** The API file to compare with; null for none. */
    repository: ContractRepositoryFile.nullable().optional(),
    /** What the person saw of it. When somebody else wrote something else since, nothing changes: 409 `conflict`, reason `changed_meanwhile`, and what stands there `now`. */
    was: z.strictObject({ name: z.string().max(400).optional(), repository: z.strictObject({ repositoryId: Id, path: z.string().max(4_000) }).nullable().optional() }).optional(),
  })
  .refine((body) => body.name !== undefined || body.repository !== undefined, { message: 'name or repository is required' })
export type UpdateContractBody = z.input<typeof UpdateContractBody>

/** The whole text of a contract changed at once (an uploaded file): only the lines that differ change for everyone. */
export const ReplaceContractBody = z.strictObject({
  text: ContractText,
  /** The revision the person saw (409 `stale_revision` when the contract moved on). */
  revision: z.number().int().min(1),
})
export type ReplaceContractBody = z.input<typeof ReplaceContractBody>

export const ReplaceContractResult = z.strictObject({
  documentId: Id,
  /** The contract's revision after the change (the same when the text was the same). */
  revision: z.number().int().min(1),
  /** The version of the text before the change: restoring it takes the change back. Null when the text was the same. */
  beforeVersionId: Id.nullable(),
})
export type ReplaceContractResult = z.infer<typeof ReplaceContractResult>

/**
 * What the contract is compared with: its last approved version, its file in the repository, a frozen release that holds it
 * (`release:<id>`), or one of its versions. `last`: what clients have of this API now, which is the newest frozen release
 * that holds a contract of the project with this file name, or else the last approved one with it.
 */
export const ContractBase = z.union([z.literal('last'), z.literal('approved'), z.literal('repository'), Id, z.string().regex(/^release:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)])
export const CompareContractQuery = z.strictObject({ base: ContractBase })
export type CompareContractQuery = z.input<typeof CompareContractQuery>

/** One change between two texts of a contract (`ContractChange` of `@nexgile/spec-model/contracts/compare`). */
export const ContractChangeSchema = z.strictObject({
  /** The same for the same change of the same two texts: what a reason is given for. */
  id: z.string().min(1).max(64),
  rule: z.string().max(40),
  breaking: z.boolean(),
  routes: z.array(z.string().max(1000)).max(CONTRACT_LIMITS.routesPerChange),
  routeCount: z.number().int().min(0),
  where: z.strictObject({ part: z.string().max(20), name: z.string().max(1000).optional(), status: z.string().max(40).optional() }),
  trail: z.string().max(4000),
  /** In English: `answer 200 · items[].price`. */
  place: z.string().max(6000),
  message: z.string().max(6000),
  /** A key of the web app's words (`specs.contracts.changes.<key>`) and its values. */
  messageKey: z.string().max(40),
  values: z.record(z.string().max(40), z.union([z.string().max(4000), z.number()])),
  beforeLine: z.number().int().min(1).nullable(),
  afterLine: z.number().int().min(1).nullable(),
})
export type ContractChangeJson = z.infer<typeof ContractChangeSchema>

export const ContractComparisonResult = z.strictObject({
  documentId: Id,
  /** The contract's revision that was compared. */
  revision: z.number().int().min(1),
  /** What it was compared with; null when there is no such text (see `state`). */
  base: z
    .strictObject({
      kind: z.enum(['approved', 'version', 'repository', 'release']),
      versionId: Id.nullable(),
      versionKind: z.enum(DOCUMENT_VERSION_KINDS).nullable(),
      versionName: z.string().max(100).nullable(),
      revision: z.number().int().min(0).nullable(),
      at: Timestamp.nullable(),
      repository: z.strictObject({ repositoryId: Id, fullName: z.string().max(512), path: z.string().max(CONTRACT_LIMITS.pathChars), branch: z.string().max(255), commitSha: z.string().max(64) }).nullable(),
      /** The release, for the bases `release:<id>` and `last`; `at` is then when it was frozen. */
      release: z.strictObject({ id: Id, name: z.string().max(100) }).nullable(),
    })
    .nullable(),
  /**
   * `compared`; `never_approved`, `no_repository_file` (none was chosen), `repository_file_missing` (it is not on the
   * default branch, too large or not text): nothing to compare with; `base_unreadable`, `unreadable` (the contract
   * itself), `other_format`: the two cannot be compared.
   */
  state: z.enum(['compared', 'never_approved', 'no_repository_file', 'repository_file_missing', 'base_unreadable', 'unreadable', 'other_format']),
  /** Of all changes, also those past `changes`. */
  breaking: z.number().int().min(0),
  notes: z.number().int().min(0),
  /** The breaking changes, then the notes; at most 500 of each. */
  changes: z.array(ContractChangeSchema).max(2 * CONTRACT_LIMITS.changes),
  omitted: z.number().int().min(0),
  /** False when the comparison reached its limit: there may be more changes than it found. */
  complete: z.boolean(),
  /** The routes (or channels) of the two texts, and those only the contract has now. */
  routes: z.strictObject({ before: z.number().int().min(0), after: z.number().int().min(0), added: z.array(z.string().max(1000)).max(CONTRACT_LIMITS.changes) }),
  /** Whom each breaking change touches (IMP-4); null while nobody looked for callers, or for one who may not see them. */
  callers: ApiChangeCallers.nullable(),
  /** The plan for the breaking changes, for the base `last`; null for another, and while the kill switch `specs.api_callers` is off. */
  plan: ApiPlanAnswer.nullable(),
})
export type ContractComparisonResult = z.infer<typeof ContractComparisonResult>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

/** A body holds a text of 2 MB escaped as JSON: a line ending or a quote takes two bytes, other control characters six. */
const TEXT_BODY_BYTES = 3 * CONTRACT_LIMITS.bytes

export const SPECS_CONTRACT_ROUTES = {
  'specs.contracts.list': defineRoute({
    id: 'specs.contracts.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/contracts',
    params: SpecParams,
    response: SpecContractList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.create': defineRoute({
    id: 'specs.contracts.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/contracts',
    params: SpecParams,
    body: CreateContractBody,
    response: SpecContract,
    status: 201,
    maxBodyBytes: TEXT_BODY_BYTES,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.ofProject': defineRoute({
    id: 'specs.contracts.ofProject',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/contracts',
    params: ProjectParams,
    response: ProjectContractList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.update': defineRoute({
    id: 'specs.contracts.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/contracts/:documentId',
    params: DocumentParams,
    body: UpdateContractBody,
    response: SpecContract,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.replace': defineRoute({
    id: 'specs.contracts.replace',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/contracts/:documentId/text',
    params: DocumentParams,
    body: ReplaceContractBody,
    response: ReplaceContractResult,
    maxBodyBytes: TEXT_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.delete': defineRoute({
    id: 'specs.contracts.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/contracts/:documentId',
    params: DocumentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contracts.compare': defineRoute({
    id: 'specs.contracts.compare',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/contracts/:documentId/compare',
    params: DocumentParams,
    query: CompareContractQuery,
    response: ContractComparisonResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
