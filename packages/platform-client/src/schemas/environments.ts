/**
 * Environments that are built ahead (MCH-3, docs/cloud/environments.md): what the code of a repository needs, built on a machine without people, so
 * that a new workspace starts with it. Behind `cloud.environments`.
 *
 * GET    /api/v1/orgs/:orgId/environments                                        environments.list         environment.read
 * POST   /api/v1/orgs/:orgId/environments                                        environments.create       environment.manage
 * GET    /api/v1/orgs/:orgId/environments/:environmentId                         environments.get          environment.read
 * PATCH  /api/v1/orgs/:orgId/environments/:environmentId                         environments.update       environment.manage
 * DELETE /api/v1/orgs/:orgId/environments/:environmentId                         environments.delete       environment.manage
 * POST   /api/v1/orgs/:orgId/environments/:environmentId/builds                  environments.build        environment.manage
 * GET    /api/v1/orgs/:orgId/environments/:environmentId/builds                  environments.builds.list  environment.read
 * GET    /api/v1/orgs/:orgId/environments/:environmentId/builds/:number          environments.builds.get   environment.read
 * POST   /api/v1/orgs/:orgId/environments/:environmentId/builds/:number/stop     environments.builds.stop  environment.manage
 * GET    /api/v1/orgs/:orgId/environments/:environmentId/builds/:number/log      environments.builds.log   environment.manage
 * PUT    /api/v1/orgs/:orgId/environments/:environmentId/pin                     environments.pin          environment.manage
 * DELETE /api/v1/orgs/:orgId/environments/:environmentId/pin                     environments.unpin        environment.manage
 * GET    /api/v1/orgs/:orgId/environments/:environmentId/compare                 environments.compare      environment.manage
 *
 * Every member sees which environments there are, how old their builds are and what they cost in time and space. What a build printed, what stands
 * in the descriptions and why a step failed is code of the repository: only who looks after environments reads it (`details` is null for the others).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Page, PageQuery, Timestamp } from './common.ts'
import { PLAIN_RESOURCE_CLASS_NAMES, TimeZone } from './workspaces.ts'

export const ENVIRONMENTS_LIMITS = Object.freeze({
  perOrg: 100,
  repositories: 5,
  nameChars: 100,
  folderChars: 500,
  descriptionBytes: 64 * 1024,
  /** Lines of one answer of the log. */
  logLines: 2_000,
  /** Good builds whose copy stays, so that somebody can go back. */
  keptBuilds: 5,
  /** Days for which the record and the log of a build stay that is none of those. */
  recordDays: 30,
  /** Packages that a comparison names of each kind; it counts all of them. */
  comparedPackages: 500,
})

/**
 * `waiting`: asked for, and there is no free place for its machine yet. `starting`: its machine starts. `building`: it works, `phase` says at what.
 * `copying`: it went well, and its disk is being copied. Then its end.
 */
export const ENVIRONMENT_BUILD_STATES = ['waiting', 'starting', 'building', 'copying', 'good', 'failed', 'stopped'] as const
export type EnvironmentBuildState = (typeof ENVIRONMENT_BUILD_STATES)[number]
export const isActiveBuild = (state: EnvironmentBuildState): boolean => state === 'waiting' || state === 'starting' || state === 'building' || state === 'copying'

/** The last part of `owner/name`, which is what people call it. */
const shortRepository = (fullName: string): string => fullName.split('/').at(-1) || fullName

/** What an environment is called, on the page and in messages: its own name, or its repositories ("shop-demo + warehouse"), with the folder when one is described. */
export function environmentName(e: { name: string | null; repositories: ReadonlyArray<{ fullName: string }>; folder: string }): string {
  if (e.name) return e.name
  const names = e.repositories.map((r) => shortRepository(r.fullName))
  // two of the same name, from two owners: then the whole names say which is which
  const shown = new Set(names).size === names.length ? names : e.repositories.map((r) => r.fullName)
  return shown.join(' + ') + (e.folder ? `/${e.folder}` : '')
}

/**
 * What started a build. `description`, `lock_file`, `watched`: a push to the default branch changed such a file. `pushed`: which files a push changed
 * could not be learned. `retry`: the one before failed because an address did not answer.
 */
export const ENVIRONMENT_BUILD_CAUSES = ['added', 'person', 'nightly', 'description', 'lock_file', 'watched', 'pushed', 'retry'] as const
export type EnvironmentBuildCause = (typeof ENVIRONMENT_BUILD_CAUSES)[number]

export const ENVIRONMENT_BUILD_PHASES = ['cloning', 'reading', 'steps', 'check', 'searching', 'sealing'] as const

/** Why a build failed: what the machine says (packages/protocol, environment-build.ts), and what the platform says of the machine. */
export const ENVIRONMENT_BUILD_FAILURES = [
  'description', 'repository', 'needs_admin', 'secret_missing', 'secret_too_short', 'step_failed', 'step_timeout', 'check_failed', 'check_timeout', 'build_timeout',
  'network', 'disk_full', 'secret_on_disk', 'search_failed', 'internal',
  /** No machine could be started for it, or each one was lost while it built. */
  'machine',
  /** The hours of the month are used up, or the plan does not have machines of this size. */
  'limit',
  /** A repository of it is worked on only on the organisation's own machines (MCH-10), and a build lies in our cloud. */
  'own_machines_only',
  /** The image of the machines is older than environments. */
  'old_image',
  /** The copy of the disk could not be made. */
  'copy',
] as const
export type EnvironmentBuildFailure = (typeof ENVIRONMENT_BUILD_FAILURES)[number]

export const EnvironmentPerson = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const RepositoryName = z.string().min(1).max(500)
const Path = z.string().max(1_024)

export const EnvironmentRepository = z.strictObject({
  id: Id,
  fullName: RepositoryName,
  /** It is not connected any more: nothing can be built until it is. */
  removed: z.boolean(),
})

export const EnvironmentBuildStepView = z.strictObject({
  kind: z.enum(['step', 'check']),
  label: z.string().max(4_200),
  repository: RepositoryName,
  folder: Path,
  minutes: z.number(),
  state: z.enum(['waiting', 'running', 'done', 'failed', 'timeout', 'skipped']),
  exitCode: z.number().int().optional(),
  ms: z.number().int().optional(),
})

/** What became of one field of a file; `code` says why it is not used. */
export const EnvironmentNoteView = z.strictObject({
  file: Path,
  field: z.string().max(200),
  state: z.enum(['used', 'not_used', 'not_understood']),
  code: z.string().max(40).optional(),
  detail: z.string().max(1_000).optional(),
})

export const EnvironmentReading = z.strictObject({
  name: z.string().max(200).nullable(),
  /** The files that were read, with their text as it stands in the repository (every secret masked). */
  files: z.array(z.strictObject({ repository: RepositoryName, path: Path, text: z.string().max(70_000).nullable() })).max(50),
  notes: z.array(EnvironmentNoteView).max(400),
  problems: z.array(z.strictObject({ file: Path, field: z.string().max(200).optional(), line: z.number().int().optional(), message: z.string().max(1_000) })).max(100),
  packages: z.array(z.string().max(200)).max(200),
  /** Parts of the open format that install programs. */
  features: z.array(z.string().max(200)).max(100),
  variables: z.array(z.string().max(200)).max(200),
  secrets: z.array(z.string().max(200)).max(100),
  ports: z.array(z.strictObject({ port: z.number().int(), label: z.string().max(200).optional() })).max(60),
})
export type EnvironmentReading = z.infer<typeof EnvironmentReading>

export const EnvironmentBuildView = z.strictObject({
  /** Its number, counted for each environment: what people call it by. */
  number: z.number().int(),
  state: z.enum(ENVIRONMENT_BUILD_STATES),
  /** Somebody asked for its end, and it is not there yet. */
  stopping: z.boolean(),
  phase: z.enum(ENVIRONMENT_BUILD_PHASES).nullable(),
  /** How far the steps are; the check counts as one. */
  progress: z.strictObject({ step: z.number().int(), of: z.number().int() }).nullable(),
  cause: z.enum(ENVIRONMENT_BUILD_CAUSES),
  /** The file whose change started it. */
  causePath: Path.nullable(),
  /** Who started it by hand. */
  askedBy: EnvironmentPerson.nullable(),
  askedAt: Timestamp,
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  /** From the start of its machine to its end. */
  seconds: z.number().int().nullable(),
  /** What it takes on a disk. */
  bytes: z.number().int().nullable(),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES),
  commits: z.array(z.strictObject({ repositoryId: Id, branch: z.string().max(255), commit: z.string().max(64) })).max(5),
  /** Its copy is still there, so a workspace can start from it. */
  usable: z.boolean(),
  /** Why it waits: every place is taken, or the host of the machines did not answer. */
  waitsFor: z.enum(['place', 'host']).nullable(),
  failure: z.enum(ENVIRONMENT_BUILD_FAILURES).nullable(),
})
export type EnvironmentBuildView = z.infer<typeof EnvironmentBuildView>

/** What only who looks after environments reads. */
export const EnvironmentBuildDetails = z.strictObject({
  /** One sentence that says why it failed. */
  message: z.string().max(2_000).nullable(),
  failedStep: z.number().int().nullable(),
  steps: z.array(EnvironmentBuildStepView).max(100),
  /** Milliseconds of each phase. */
  times: z.partialRecord(z.enum(ENVIRONMENT_BUILD_PHASES), z.number().int()),
  /** Milliseconds until its machine answered. */
  machineMs: z.number().int().nullable(),
  reading: EnvironmentReading.nullable(),
  attempt: z.number().int(),
})
export type EnvironmentBuildDetails = z.infer<typeof EnvironmentBuildDetails>

export const EnvironmentView = z.strictObject({
  id: Id,
  /** What somebody called it; null: its repositories name it. */
  name: z.string().max(ENVIRONMENTS_LIMITS.nameChars).nullable(),
  repositories: z.array(EnvironmentRepository).max(ENVIRONMENTS_LIMITS.repositories),
  /** The described folder of the repository; empty is its top. */
  folder: z.string().max(ENVIRONMENTS_LIMITS.folderChars),
  /** `repository`: the files of the repository say what it needs. `organisation`: one text here says it for several repositories. */
  describedBy: z.enum(['repository', 'organisation']),
  /** That text; null for who does not look after environments. */
  description: z.string().max(ENVIRONMENTS_LIMITS.descriptionBytes).nullable(),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES),
  timeZone: z.string().max(64),
  nightly: z.boolean(),
  onChange: z.boolean(),
  nextNightAt: Timestamp.nullable(),
  /** A build that begins by itself besides the nightly one: after a change that came while one was running, or another try of one that failed. */
  next: z.strictObject({ cause: z.enum(ENVIRONMENT_BUILD_CAUSES), path: Path.nullable(), at: Timestamp }).nullable(),
  /** The newest build, whatever became of it. */
  latest: EnvironmentBuildView.nullable(),
  /** The one that new workspaces start from. */
  used: EnvironmentBuildView.nullable(),
  /** "Use this version again" (MCH-4): new workspaces start from this build until somebody takes the pin out, also when a newer one is good. */
  pin: z.strictObject({ number: z.number().int(), by: EnvironmentPerson.nullable(), at: Timestamp }).nullable(),
  /** Workspaces that began with one of its builds and are still there. */
  workspaces: z.number().int(),
  createdAt: Timestamp,
  version: z.number().int(),
})
export type EnvironmentView = z.infer<typeof EnvironmentView>

export const EnvironmentsAnswer = z.strictObject({
  items: z.array(EnvironmentView).max(ENVIRONMENTS_LIMITS.perOrg),
  /** The person may add, change and build them. */
  mayManage: z.boolean(),
  /** Whether the machines of this installation can be copied: without it nothing can be built ahead. */
  supported: z.boolean(),
})

export const EnvironmentAnswer = z.strictObject({ environment: EnvironmentView, mayManage: z.boolean() })
export const EnvironmentBuildAnswer = z.strictObject({ build: EnvironmentBuildView, details: EnvironmentBuildDetails.nullable() })

const Name = z.string().trim().min(1).max(ENVIRONMENTS_LIMITS.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine(isOneLine, { message: ONE_LINE_MESSAGE })
export const EnvironmentFolder = z
  .string()
  .max(ENVIRONMENTS_LIMITS.folderChars)
  .transform((folder) => folder.trim().replace(/^(?:\.?\/)+|\/+$/g, ''))
  .refine((folder) => folder === '' || (isOneLine(folder) && !folder.includes('\\') && folder.split('/').every((part) => part !== '' && part !== '.' && part !== '..')), { message: 'must be a folder inside the repository, for example apps/shop' })
const Description = z
  .string()
  .min(1)
  .max(ENVIRONMENTS_LIMITS.descriptionBytes)
  .refine((text) => new TextEncoder().encode(text).length <= ENVIRONMENTS_LIMITS.descriptionBytes, { message: 'must be at most 64 KB' })
  .refine((text) => !text.includes('\0'), { message: 'must not contain a NUL character' })

export const CreateEnvironmentBody = z
  .strictObject({
    name: Name.optional(),
    /** One repository, which describes itself. */
    repositoryId: Id.optional(),
    folder: EnvironmentFolder.optional(),
    /** Or a description of the organisation, whose `repositories` names what is built together. */
    description: Description.optional(),
    resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).default('medium'),
    /** Whose night the nightly build runs in. */
    timeZone: TimeZone.prefault('UTC'),
  })
  .refine((body) => (body.repositoryId === undefined) !== (body.description === undefined), { path: ['repositoryId'], message: 'Name a repository, or write a description that names several' })
  .refine((body) => body.description === undefined || !body.folder, { path: ['folder'], message: 'A description of the organisation says the folder of each step itself' })
export type CreateEnvironmentBody = z.input<typeof CreateEnvironmentBody>

export const UpdateEnvironmentBody = z
  .strictObject({
    /** Null: its repositories name it again. */
    name: Name.nullable().optional(),
    /** Only of one that the organisation describes. */
    description: Description.optional(),
    resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).optional(),
    timeZone: TimeZone.optional(),
    /** The `version` that the form was opened with; another one meanwhile: 409. */
    version: z.number().int().min(1).optional(),
  })
  .refine((body) => body.name !== undefined || body.description !== undefined || body.resourceClass !== undefined || body.timeZone !== undefined, { message: 'Name what is to be changed' })
export type UpdateEnvironmentBody = z.input<typeof UpdateEnvironmentBody>

export const EnvironmentLogLineView = z.strictObject({
  seq: z.number().int(),
  /** Which of the steps printed it; null: the build itself says it. */
  step: z.number().int().nullable(),
  at: Timestamp,
  text: z.string().max(4_200),
})

export const EnvironmentLogAnswer = z.strictObject({
  lines: z.array(EnvironmentLogLineView).max(ENVIRONMENTS_LIMITS.logLines),
  /** Ask for the lines after this one next. */
  after: z.number().int(),
  /** More of them are there already. */
  more: z.boolean(),
  /** The build is over: nothing comes after the last line. */
  ended: z.boolean(),
})

/** The build that new workspaces are to start from. */
export const PinEnvironmentBody = z.strictObject({ number: z.number().int().min(1).max(2_147_483_647) })
export type PinEnvironmentBody = z.input<typeof PinEnvironmentBody>

const ComparedPackage = z.strictObject({
  /** The registry that it is from, as OSV calls it: npm, PyPI, Debian … */
  ecosystem: z.string().max(40),
  name: z.string().max(300),
  /** The versions that only the older build has, and those that only the newer one has: several where one lock file holds several. */
  from: z.array(z.string().max(200)).max(50),
  to: z.array(z.string().max(200)).max(50),
  /** The project itself asks for it, rather than one of its packages. */
  isDirect: z.boolean(),
})
const ComparedPackages = z.array(ComparedPackage).max(ENVIRONMENTS_LIMITS.comparedPackages)

/** What changed from one build to another (MCH-4). Only builds that ended well say which packages they hold. */
export const EnvironmentComparison = z.strictObject({
  from: EnvironmentBuildView,
  to: EnvironmentBuildView,
  /** The descriptions that differ, with both texts; null where there was no such file. */
  files: z.array(z.strictObject({ repository: RepositoryName, path: Path, from: z.string().max(70_000).nullable(), to: z.string().max(70_000).nullable() })).max(100),
  /** Null: one of the two did not say what it holds. What the project itself asks for stands first. */
  packages: z
    .strictObject({
      changed: ComparedPackages,
      added: ComparedPackages,
      removed: ComparedPackages,
      counts: z.strictObject({ changed: z.number().int(), added: z.number().int(), removed: z.number().int() }),
    })
    .nullable(),
  /** Each repository of the two, with its commits; `url`: the comparison on its Git host, where that is known. */
  commits: z.array(z.strictObject({ repositoryId: Id, fullName: RepositoryName.nullable(), from: z.string().max(64).nullable(), to: z.string().max(64).nullable(), url: z.url().max(4_096).nullable() })).max(10),
})
export type EnvironmentComparison = z.infer<typeof EnvironmentComparison>

const BuildNumber = z.coerce.number().int().min(1).max(2_147_483_647)
const OrgParams = z.strictObject({ orgId: Id })
const EnvironmentParams = z.strictObject({ orgId: Id, environmentId: Id })
const BuildParams = z.strictObject({ orgId: Id, environmentId: Id, number: BuildNumber })
const LogQuery = z.strictObject({
  after: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  limit: z.coerce.number().int().min(1).max(ENVIRONMENTS_LIMITS.logLines).default(1_000),
})
const CompareQuery = z.strictObject({ from: BuildNumber, to: BuildNumber })

const base = { auth: 'session_or_token', scope: 'org' } as const
const READ = ['workspaces:read'] as const
const WRITE = ['workspaces:write'] as const
const ONE = '/api/v1/orgs/:orgId/environments/:environmentId'

export const ENVIRONMENT_ROUTES = {
  'environments.list': defineRoute({ id: 'environments.list', method: 'GET', path: '/api/v1/orgs/:orgId/environments', params: OrgParams, response: EnvironmentsAnswer, scopes: READ, ...base }),
  'environments.create': defineRoute({
    id: 'environments.create', method: 'POST', path: '/api/v1/orgs/:orgId/environments', params: OrgParams, body: CreateEnvironmentBody, response: EnvironmentAnswer, status: 201, idempotency: 'supported',
    maxBodyBytes: 256 * 1024, scopes: WRITE, ...base,
  }),
  'environments.get': defineRoute({ id: 'environments.get', method: 'GET', path: ONE, params: EnvironmentParams, response: EnvironmentAnswer, scopes: READ, ...base }),
  'environments.update': defineRoute({
    id: 'environments.update', method: 'PATCH', path: ONE, params: EnvironmentParams, body: UpdateEnvironmentBody, response: EnvironmentAnswer, maxBodyBytes: 256 * 1024, scopes: WRITE, ...base,
    idempotency: 'supported',
  }),
  'environments.delete': defineRoute({ id: 'environments.delete', method: 'DELETE', path: ONE, params: EnvironmentParams, response: z.undefined(), status: 204, scopes: WRITE, ...base }),
  'environments.build': defineRoute({
    id: 'environments.build', method: 'POST', path: `${ONE}/builds`, params: EnvironmentParams, response: EnvironmentBuildAnswer, status: 201, idempotency: 'supported', scopes: WRITE, ...base,
  }),
  'environments.builds.list': defineRoute({
    id: 'environments.builds.list', method: 'GET', path: `${ONE}/builds`, params: EnvironmentParams, query: PageQuery, response: Page(EnvironmentBuildView), scopes: READ, ...base,
  }),
  'environments.builds.get': defineRoute({ id: 'environments.builds.get', method: 'GET', path: `${ONE}/builds/:number`, params: BuildParams, response: EnvironmentBuildAnswer, scopes: READ, ...base }),
  'environments.builds.stop': defineRoute({
    id: 'environments.builds.stop', method: 'POST', path: `${ONE}/builds/:number/stop`, params: BuildParams, response: EnvironmentBuildAnswer, scopes: WRITE, ...base,
  }),
  'environments.builds.log': defineRoute({
    id: 'environments.builds.log', method: 'GET', path: `${ONE}/builds/:number/log`, params: BuildParams, query: LogQuery, response: EnvironmentLogAnswer, scopes: WRITE, ...base,
  }),
  'environments.pin': defineRoute({ id: 'environments.pin', method: 'PUT', path: `${ONE}/pin`, params: EnvironmentParams, body: PinEnvironmentBody, response: EnvironmentAnswer, scopes: WRITE, ...base }),
  'environments.unpin': defineRoute({ id: 'environments.unpin', method: 'DELETE', path: `${ONE}/pin`, params: EnvironmentParams, response: EnvironmentAnswer, scopes: WRITE, ...base, idempotency: 'supported' }),
  'environments.compare': defineRoute({
    id: 'environments.compare', method: 'GET', path: `${ONE}/compare`, params: EnvironmentParams, query: CompareQuery, response: EnvironmentComparison, scopes: WRITE, ...base,
  }),
} as const
