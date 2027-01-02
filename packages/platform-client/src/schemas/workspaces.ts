/**
 * Workspaces of an organisation and their runners (PLT-07 step 9). docs/cloud/workspaces-and-runners.md has the states,
 * who may connect and the limits.
 *
 * POST   /api/v1/orgs/:orgId/workspaces                         workspaces.create       workspace.create
 * GET    /api/v1/orgs/:orgId/workspaces                         workspaces.list         workspace.list
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.get          workspace.connect or workspace.manage
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.update       the owner or workspace.manage
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/start      workspaces.start        workspace.connect or workspace.manage
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/stop       workspaces.stop         the owner, editors or workspace.manage
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId            workspaces.delete       the owner or workspace.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/events     workspaces.events.list  workspace.connect or workspace.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/access     workspaces.access.list  workspace.connect or workspace.manage
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId  workspaces.access.set     the owner
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId  workspaces.access.remove  the owner
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/transfer   workspaces.transfer     workspace.manage, once the owner left
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc        workspaces.rpc          workspace.connect (a WebSocket: the runner gateway, PLT-08)
 *
 * The API only says what a workspace should be (`desiredState`); the platform moves `state` towards it in the
 * background, so a create, start, stop or delete answers at once and a client reads the workspace again (or connects
 * through the gateway, which waits for `running`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { ALLOWED_REPOSITORIES_MAX, ClosedPlace, RepositoryInTheWay } from './repository-rights.ts'
import { COWORK_RIGHTS } from './rights.ts'

export const WORKSPACE_STATES = ['pending', 'provisioning', 'starting', 'running', 'stopping', 'stopped', 'failed', 'deleting', 'deleted'] as const
export type WorkspaceState = (typeof WORKSPACE_STATES)[number]

export const WORKSPACE_DESIRED_STATES = ['running', 'stopped', 'deleted'] as const
export type WorkspaceDesiredState = (typeof WORKSPACE_DESIRED_STATES)[number]

/**
 * `interactive`: people connect to it. Nobody connects to the others: `specs_agent` is the project agent's workspace (SAG-01),
 * `studio_agent` the one in which Studio's assistant works for the whole organisation (STU-3), `review_agent` the one in which the
 * automatic review reads the pull requests of one repository (PRQ-1), and `search_agent` the one in which one repository is searched (SCN-2).
 */
export const WORKSPACE_KINDS = ['interactive', 'specs_agent', 'studio_agent', 'review_agent', 'search_agent'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]
/**
 * Machines that are no workspace for anybody, so no page shows them as one: `environment_build` builds an environment (MCH-3), `code_index` reads the connected
 * repositories for the code index of the platform (WIS-1), and `thread` is the machine of a thread (`thread-machines.ts`, MCH-1), which belongs to its workspace.
 */
export const HIDDEN_WORKSPACE_KINDS = ['environment_build', 'thread', 'code_index'] as const
/** Every kind that a row of `workspaces` has. */
export type MachineKind = WorkspaceKind | (typeof HIDDEN_WORKSPACE_KINDS)[number]
export const isHiddenWorkspace = (kind: MachineKind): kind is (typeof HIDDEN_WORKSPACE_KINDS)[number] => (HIDDEN_WORKSPACE_KINDS as readonly string[]).includes(kind)
/** A workspace that an agent of the platform works in. No person opens it. */
export const isAgentWorkspace = (kind: MachineKind): boolean => kind !== 'interactive' && !isHiddenWorkspace(kind)

/** The sizes without a graphics card: those of an environment, and of the machine of a thread. */
export const PLAIN_RESOURCE_CLASS_NAMES = ['small', 'medium', 'large'] as const
export type PlainResourceClassName = (typeof PLAIN_RESOURCE_CLASS_NAMES)[number]
/**
 * CPU, memory, disk and process limits of a runner (docs/cloud/workspaces-and-runners.md has the sizes). `gpu` (MCH-10) has one graphics card for itself: on a
 * machine of the organisation that has one, and in our cloud where the plan names this size.
 */
export const RESOURCE_CLASS_NAMES = [...PLAIN_RESOURCE_CLASS_NAMES, 'gpu'] as const
export type ResourceClassName = (typeof RESOURCE_CLASS_NAMES)[number]
/** What stands for a size where one without a graphics card is needed. */
export const plainSizeOf = (size: ResourceClassName): PlainResourceClassName => (size === 'gpu' ? 'large' : size)

/** What a workspace of each class gets: its processors, its memory, and the disk it is made with (which never grows). */
export const RESOURCE_CLASS_SIZES: Readonly<Record<ResourceClassName, Readonly<{ cpus: number; memoryMiB: number; diskGiB: number }>>> = {
  small: { cpus: 1, memoryMiB: 2048, diskGiB: 10 },
  medium: { cpus: 2, memoryMiB: 4096, diskGiB: 20 },
  large: { cpus: 4, memoryMiB: 8192, diskGiB: 40 },
  // it fits on a computer with 16 GB, and the libraries and models that a card needs are large
  gpu: { cpus: 4, memoryMiB: 12_288, diskGiB: 80 },
}

/** The caller's access: a workspace role (D11), or `manage` for an organisation owner or admin who was not added. */
export const WORKSPACE_ACCESS_LEVELS = ['owner', 'editor', 'viewer', 'manage'] as const
export type WorkspaceAccessLevel = (typeof WORKSPACE_ACCESS_LEVELS)[number]

/** Why a workspace ended `failed` (WEB-04 words them). */
export const WORKSPACE_FAILURE_REASONS = ['start_timeout', 'crash_loop', 'provider_error', 'quota', 'machine_away', 'machine_removed'] as const
export type WorkspaceFailureReason = (typeof WORKSPACE_FAILURE_REASONS)[number]

export const WORKSPACE_NAME_MAX = 80
export const WORKSPACE_REPOSITORIES_MAX = 5
export const IDLE_STOP_MINUTES_MIN = 5
export const IDLE_STOP_MINUTES_MAX = 240
export const IDLE_STOP_MINUTES_DEFAULT = 30
export const TIME_ZONE_MAX = 64

/** True when `name` is a time zone `Intl.DateTimeFormat` accepts (an IANA name such as `Europe/Berlin` or `UTC`). */
export function isTimeZone(name: string): boolean {
  if (name.length === 0 || name.length > TIME_ZONE_MAX || !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(name)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/**
 * `name` in the spelling of the time zone database: `Intl` takes `europe/berlin`, but a workspace's commands do not (they
 * look for a file of that name and fall back to UTC without a word), and a list of zones does not find it.
 */
function timeZoneSpelling(name: string): string {
  const wanted = name.toLowerCase()
  const known = new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone
  if (known.toLowerCase() === wanted) return known
  return Intl.supportedValuesOf('timeZone').find((zone) => zone.toLowerCase() === wanted) ?? name
}

/** An IANA time zone name (at most 64 characters); offsets such as `+05:00` are refused (the runner's TZ needs a name). */
export const TimeZone = z
  .string()
  .max(TIME_ZONE_MAX)
  .refine(isTimeZone, { message: 'must be an IANA time zone name such as Europe/Berlin or UTC' })
  .transform((name) => (isTimeZone(name) ? timeZoneSpelling(name) : name))

/** A workspace name as people type it: 1 to 80 characters after trimming, no control characters (bidirectional ones included). */
export const WorkspaceName = z
  .string()
  .max(400)
  .transform((v) => v.trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(WORKSPACE_NAME_MAX)
      .regex(/^[^\p{Cc}]*$/u, 'must not contain control characters')
      .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  )

export const IdleStopMinutes = z.number().int().min(IDLE_STOP_MINUTES_MIN).max(IDLE_STOP_MINUTES_MAX)

export const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
export const WorkspaceAccessParams = z.strictObject({ orgId: Id, workspaceId: Id, userId: Id })
export const WorkspacesParams = z.strictObject({ orgId: Id })

export const WorkspaceRepository = z.strictObject({
  id: Id,
  /** `owner/name`. */
  fullName: z.string().max(512),
  /** The repository is no longer reachable (detached, uninstalled or deleted on GitHub). */
  removed: z.boolean(),
})

/** TIM-4: all workspaces are busy, and this one starts by itself when its turn has come. */
export const WorkspacePlace = z.strictObject({
  /** The entry of the line, to take it out. */
  id: Id,
  /** 1 is next. */
  place: z.number().int().min(1),
  /** How many wait in the organisation. */
  waiting: z.number().int().min(1),
  /** An estimate, never a promise. Null (MCH-10): it waits for a machine of its organisation, and nobody can say how long that takes. */
  aboutSeconds: z.number().int().min(0).nullable(),
})
export type WorkspacePlace = z.infer<typeof WorkspacePlace>

/**
 * `away`: the machine has no connection now; the workspace goes on there, and nobody reaches it. `removed`: the organisation took it away for good.
 * `waits` (MCH-10): no machine of its pool has room for it yet; it has none, and nothing of it is in our cloud. `no_pool`: the pool that it waited for is gone.
 */
export const WORKSPACE_MACHINE_STATES = ['works', 'away', 'removed', 'waits', 'no_pool'] as const
/** MCH-9 (docs/cloud/own-machines.md). */
/** MCH-11 (#2336): what a workspace, or a machine that an organisation connected itself, runs on. Our cloud has Linux alone. */
export const MACHINE_SYSTEMS = ['linux', 'windows', 'macos'] as const
export type MachineSystem = (typeof MACHINE_SYSTEMS)[number]

export const WorkspaceMachine = z.strictObject({
  kind: z.literal('own_machines'),
  state: z.enum(WORKSPACE_MACHINE_STATES),
  /** Since when it is away or removed; null while it works. */
  since: Timestamp.nullable(),
  /** An administrator empties the machine then: what runs there stops, and what was not pushed waits on its disk. Absent: nobody planned it. */
  endsAt: Timestamp.optional(),
  /** Which one: only for the owners and admins of the organisation. */
  machine: z.strictObject({ id: Id, name: z.string().max(100) }).optional(),
  /** MCH-10: the name of the pool that it was made for, which everybody may know. */
  pool: z.string().max(100).optional(),
})
export type WorkspaceMachine = z.infer<typeof WorkspaceMachine>

export const Workspace = z.strictObject({
  id: Id,
  /** Only a user's private Cowork default has this field. The API may run without a runner provider. */
  cowork: z.strictObject({ canRun: z.boolean() }).optional(),
  name: z.string().max(WORKSPACE_NAME_MAX),
  kind: z.enum(WORKSPACE_KINDS),
  state: z.enum(WORKSPACE_STATES),
  /** Why it is in this state: a code such as `idle`, `crash_restart` or one of `WORKSPACE_FAILURE_REASONS`. */
  stateReason: z.string().max(64).nullable(),
  desiredState: z.enum(WORKSPACE_DESIRED_STATES),
  stateChangedAt: Timestamp,
  resourceClass: z.enum(RESOURCE_CLASS_NAMES),
  idleStopMinutes: z.number().int(),
  timeZone: z.string().max(TIME_ZONE_MAX),
  owner: z.strictObject({
    userId: Id,
    displayName: z.string().max(200).nullable(),
    /** The owner left the organisation: the workspace is stopped until an admin transfers it (`workspaces.transfer`). */
    left: z.boolean(),
  }),
  repositories: z.array(WorkspaceRepository).max(WORKSPACE_REPOSITORIES_MAX),
  lastActiveAt: Timestamp.nullable(),
  createdAt: Timestamp,
  myAccess: z.enum(WORKSPACE_ACCESS_LEVELS),
  /**
   * CTL-3: what the caller may do in it (`COWORK_RIGHTS`), only where the organisation's own roles let them do less than `myAccess` does.
   * Absent: everything that `myAccess` allows.
   */
  myRights: z.array(z.enum(COWORK_RIGHTS)).max(50).optional(),
  /** `specs_agent` only: the spec project whose agent works in it. All of them have the same name. */
  project: z.strictObject({ id: Id, key: z.string(), name: z.string() }).nullable().optional(),
  line: WorkspacePlace.optional(),
  /** MCH-9: only one on a machine that the organisation connected itself; absent: our cloud. */
  runsOn: WorkspaceMachine.optional(),
  /** MCH-11: absent: Linux. */
  system: z.enum(MACHINE_SYSTEMS).optional(),
  /** It runs with an older version, which does not hold all rules of the organisation: it does after its next start. */
  isOlder: z.literal(true).optional(),
})

/** Workspaces that run with an older version and so do not hold everything that the organisation says: how many, and the first ones by name. */
export const OlderWorkspaces = z.strictObject({ count: z.number().int().min(0), first: z.array(z.strictObject({ id: Id, name: z.string().max(WORKSPACE_NAME_MAX) })).max(5) })
export type OlderWorkspaces = z.infer<typeof OlderWorkspaces>

export const WorkspaceAnswer = z.strictObject({ workspace: Workspace })

export const CreateWorkspaceBody = z.strictObject({
  name: WorkspaceName,
  /** Idempotently reserve the signed-in person's private, initially stopped workspace. */
  personal: z.literal(true).optional(),
  /** Repository workspaces have 1 to 5 checkouts. A personal workspace has none. */
  repositoryIds: z
    .array(Id)
    .max(WORKSPACE_REPOSITORIES_MAX)
    .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, { message: 'must not repeat a repository' }),
  resourceClass: z.enum(RESOURCE_CLASS_NAMES).default('small'),
  /** The creator's time zone (WEB-04 sends the browser's); the runner's TZ. */
  timeZone: TimeZone.prefault('UTC'),
  idleStopMinutes: IdleStopMinutes.default(IDLE_STOP_MINUTES_DEFAULT),
  /**
   * MCH-9: where it runs, for good: its disk is there. `workspaces.places` says which there are. Without it the rules of the organisation's pools, else our
   * cloud, or the organisation's machines where the installation has no cloud. A personal workspace has no choice.
   */
  runsOn: z.enum(['cloud', 'own_machines']).optional(),
  /** MCH-10: a pool of the organisation's machines, in place of `runsOn`. Without either, the rules of the pools decide. */
  poolId: Id.optional(),
  /** MCH-11: the system that it is for, for good. Another one than Linux runs only on a machine that the organisation connected itself. */
  system: z.enum(MACHINE_SYSTEMS).optional(),
}).refine(body => !(body.personal && body.system && body.system !== 'linux'), {
  path: ['system'], message: 'A personal workspace runs on Linux',
}).refine(body => !(body.runsOn === 'cloud' && body.system && body.system !== 'linux'), {
  path: ['system'], message: 'Our cloud runs Linux only',
}).refine(body => !(body.personal && (body.runsOn || body.poolId)), {
  path: ['runsOn'], message: 'A personal workspace has no choice of its place',
}).refine(body => !(body.runsOn && body.poolId), {
  path: ['poolId'], message: 'cannot stand beside runsOn',
}).refine(body => body.personal ? body.repositoryIds.length === 0 : body.repositoryIds.length > 0, {
  path: ['repositoryIds'], message: 'Only the personal workspace must have no repositories',
})

export const UpdateWorkspaceBody = z
  .strictObject({
    name: WorkspaceName.optional(),
    /** Applies at the next start. */
    resourceClass: z.enum(RESOURCE_CLASS_NAMES).optional(),
    idleStopMinutes: IdleStopMinutes.optional(),
    /** Applies at the next start. */
    timeZone: TimeZone.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'give name, resourceClass, idleStopMinutes or timeZone' })

export const StopWorkspaceBody = z.strictObject({
  /** Not while an agent works there: 409 `workspace_at_work`. Without it the work breaks off. */
  unlessAtWork: z.boolean().optional(),
})

export const DeleteWorkspaceBody = z.strictObject({
  /** The workspace's name, typed again (400 `confirm_mismatch` otherwise). */
  confirmName: z.string().min(1).max(400),
})

export const WorkspacesQuery = PageQuery.extend({
  /** The workspaces of agents are answered only for organisation owners and admins. */
  kind: z.enum(WORKSPACE_KINDS).default('interactive'),
})

export const WorkspacesPage = Page(Workspace)

export const WorkspaceEvent = z.strictObject({
  id: Id,
  at: Timestamp,
  fromState: z.enum(WORKSPACE_STATES).nullable(),
  toState: z.enum(WORKSPACE_STATES).nullable(),
  reason: z.string().max(64).nullable(),
  /** `user`, `system`, … */
  actorType: z.string().max(32).nullable(),
  /** A user id for `user`, else the job or component. */
  actorId: z.string().max(200).nullable(),
})

export const WorkspaceEventsPage = Page(WorkspaceEvent)

/** The roles the owner gives (D11): `editor` works in the sessions with the owner's AI connections; `viewer` reads. */
export const WORKSPACE_MEMBER_ROLES = ['editor', 'viewer'] as const
export type WorkspaceMemberRole = (typeof WORKSPACE_MEMBER_ROLES)[number]
export const WORKSPACE_ROLES = ['owner', ...WORKSPACE_MEMBER_ROLES] as const
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

/** People on a workspace's access list at most (the owner included). */
export const WORKSPACE_ACCESS_MAX = 1000

export const WorkspaceAccessEntry = z.strictObject({
  userId: Id,
  displayName: z.string().max(200).nullable(),
  /**
   * The role that applies: an `editor` whose organisation role is `viewer` is shown (and connects) as `viewer`.
   */
  role: z.enum(WORKSPACE_ROLES),
  /** Who added them (the owner, or the creator for the owner's own row); null when unknown. */
  addedBy: Id.nullable(),
  createdAt: Timestamp,
  /** CTL-5: the workspace is closed for this person, because of repositories that they may not read at the Git host. */
  closed: ClosedPlace.optional(),
  repositories: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX).optional(),
  /** The repositories that an owner of the organisation allowed them here by name. */
  allowed: z.array(RepositoryInTheWay).max(ALLOWED_REPOSITORIES_MAX).optional(),
})

export const WorkspaceAccessList = z.strictObject({ items: z.array(WorkspaceAccessEntry).max(WORKSPACE_ACCESS_MAX) })

export const SetWorkspaceAccessBody = z.strictObject({
  /** An organisation member whose role is `viewer` can only be a workspace `viewer` (403 otherwise), unless one of their own roles works in workspaces (CTL-3). */
  role: z.enum(WORKSPACE_MEMBER_ROLES),
})

export const WorkspaceAccessAnswer = z.strictObject({ access: WorkspaceAccessEntry })

export const TransferWorkspaceBody = z.strictObject({
  /** A member whose organisation role is owner, admin or editor. */
  toUserId: Id,
})

export type Workspace = z.infer<typeof Workspace>
export type WorkspaceEvent = z.infer<typeof WorkspaceEvent>
export type WorkspaceAccessEntry = z.infer<typeof WorkspaceAccessEntry>

export const WORKSPACE_ROUTES = {
  'workspaces.create': defineRoute({
    id: 'workspaces.create',
    // A remote database can take more than the default 15s for membership,
    // quota, capacity and audit checks. Provisioning is still asynchronous.
    answerSeconds: 45,
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces',
    params: WorkspacesParams,
    body: CreateWorkspaceBody,
    response: WorkspaceAnswer,
    status: 201,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'workspaces.list': defineRoute({
    id: 'workspaces.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces',
    params: WorkspacesParams,
    query: WorkspacesQuery,
    response: WorkspacesPage,
    auth: 'session_or_token',
    // HND-05: the desktop's OAuth /api token lists the workspaces it may open with workspaces:connect
    scopes: ['workspaces:read', 'workspaces:connect'],
    scope: 'org',
  }),
  'workspaces.get': defineRoute({
    id: 'workspaces.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId',
    params: WorkspaceParams,
    response: WorkspaceAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.update': defineRoute({
    id: 'workspaces.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId',
    params: WorkspaceParams,
    body: UpdateWorkspaceBody,
    response: WorkspaceAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.start': defineRoute({
    id: 'workspaces.start',
    answerSeconds: 45,
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/start',
    params: WorkspaceParams,
    response: WorkspaceAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'workspaces.stop': defineRoute({
    id: 'workspaces.stop',
    answerSeconds: 45,
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/stop',
    params: WorkspaceParams,
    body: StopWorkspaceBody.optional(),
    response: WorkspaceAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'workspaces.delete': defineRoute({
    id: 'workspaces.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId',
    params: WorkspaceParams,
    body: DeleteWorkspaceBody,
    response: WorkspaceAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /**
   * The runner gateway (PLT-08): a WebSocket upgrade, answered by apps/platform-api/src/modules/gateway, not the route
   * binder. `workspaceRpcUrl` builds its URL and `GATEWAY_CLOSE_CODES` lists its close codes (gateway.ts);
   * docs/cloud/runner-gateway.md has the protocol.
   */
  'workspaces.rpc': defineRoute({
    id: 'workspaces.rpc',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/rpc',
    params: WorkspaceParams,
    response: { kind: 'websocket' },
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.events.list': defineRoute({
    id: 'workspaces.events.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/events',
    params: WorkspaceParams,
    query: PageQuery,
    response: WorkspaceEventsPage,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.access.list': defineRoute({
    id: 'workspaces.access.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/access',
    params: WorkspaceParams,
    response: WorkspaceAccessList,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.access.set': defineRoute({
    id: 'workspaces.access.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId',
    params: WorkspaceAccessParams,
    body: SetWorkspaceAccessBody,
    response: WorkspaceAccessAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.access.remove': defineRoute({
    id: 'workspaces.access.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId',
    params: WorkspaceAccessParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'workspaces.transfer': defineRoute({
    id: 'workspaces.transfer',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/transfer',
    params: WorkspaceParams,
    body: TransferWorkspaceBody,
    response: WorkspaceAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
