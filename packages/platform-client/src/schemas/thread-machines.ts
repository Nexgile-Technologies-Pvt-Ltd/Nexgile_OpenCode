/**
 * The machines of the threads of a workspace (MCH-1; apps/platform-api/src/modules/runners/threads/handlers.ts,
 * docs/cloud/workspaces-and-runners.md, "A machine for a thread"), behind `cloud.thread_machines`:
 *
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines                    threadMachines.list    whoever may open the workspace
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines                    threadMachines.start   its owner and editors, and admins
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines/:machineId         threadMachines.get     whoever may open the workspace
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines/:machineId         threadMachines.update  its owner and editors, and admins
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines/:machineId/stop    threadMachines.stop    its owner and editors, and admins
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines/:machineId         threadMachines.end     its owner and editors, and admins
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines/:machineId/load    threadMachines.load    whoever may open the workspace
 *
 * A start for a thread that has a machine starts that one again, with its disk: one machine for one thread, however often it is asked for.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { PLAIN_RESOURCE_CLASS_NAMES, WorkspacePlace } from './workspaces.ts'

/** Machines that the threads of one workspace may have at once, those whose disk still waits to be deleted included. */
export const THREAD_MACHINES_MAX = 20
/** How long the machine and the disk of a thread stay after it is over, and how long when somebody keeps them. */
export const THREAD_MACHINE_HOURS_AFTER = 6
export const THREAD_MACHINE_KEPT_DAYS = 30

/**
 * - `waiting`: all machines of the organisation are busy; it starts by itself (`line` has its place).
 * - `copying`: the disk of the workspace is copied for it.
 * - `starting`, `running`, `stopping`, `stopped`: as a workspace's. A stopped one has its disk, and starts with it.
 * - `failed`: it could not start; `problem` says why. A start tries again.
 * - `deleting`: it goes, with its disk.
 */
export const THREAD_MACHINE_STATES = ['waiting', 'copying', 'starting', 'running', 'stopping', 'stopped', 'failed', 'deleting'] as const
export type ThreadMachineState = (typeof THREAD_MACHINE_STATES)[number]

/**
 * - `no_room`: whatever runs the machines has none now; it is tried again at `retryAt`.
 * - `copy_failed`: the disk of the workspace could not be copied.
 * - `no_disk`: the workspace was never started, so there is nothing to copy.
 * - `runner_outdated`: the workspace, or the image of the machine, is from before threads had machines. A restart of the workspace helps.
 * - `start_timeout`, `crash_loop`, `provider_error`: as a workspace's.
 */
export const THREAD_MACHINE_PROBLEMS = ['no_room', 'copy_failed', 'no_disk', 'runner_outdated', 'start_timeout', 'crash_loop', 'provider_error'] as const
export type ThreadMachineProblem = (typeof THREAD_MACHINE_PROBLEMS)[number]

/** The runner's name of a thread. It holds nothing of what the thread is about. */
export const ThreadId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/, 'must be the id of a thread')

export const ThreadMachine = z.strictObject({
  id: Id,
  threadId: ThreadId,
  state: z.enum(THREAD_MACHINE_STATES),
  problem: z.enum(THREAD_MACHINE_PROBLEMS).nullable(),
  /** When it is tried again by itself. */
  retryAt: Timestamp.nullable(),
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES),
  cpus: z.number().positive(),
  memoryMiB: z.number().int().positive(),
  diskGiB: z.number().int().positive(),
  /** While it waits for a free machine. */
  line: WorkspacePlace.extend({
    /** Machines that work now, and how many the plan lets work at once; null: no limit. */
    running: z.number().int().min(0),
    max: z.number().int().min(0).nullable(),
  }).nullable(),
  /** How long its first start took, from the moment that a machine was free for it. */
  readySeconds: z.number().int().min(0).nullable(),
  /** All the time that a machine worked for the thread. */
  ranSeconds: z.number().int().min(0),
  /** What that time costs, in millionths of a US dollar; null where the operator gave no price. */
  costMicroUsd: z.number().int().min(0).nullable(),
  startedBy: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable(),
  createdAt: Timestamp,
  /** The thread is over since then. */
  overAt: Timestamp.nullable(),
  /** When the machine and its disk go; null while the thread goes on. */
  deleteAt: Timestamp.nullable(),
  /** Somebody asked to keep it longer. */
  isKept: z.boolean(),
  /** Whether the caller may stop, keep or delete it. */
  canChange: z.boolean(),
})
export type ThreadMachine = z.infer<typeof ThreadMachine>

/** What a machine uses at this moment. */
export const ThreadMachineLoad = z.strictObject({
  /** Of all its processors, 0 to 100. Like the two below null while it is not known. */
  cpuPercent: z.number().min(0).max(100).nullable(),
  memoryBytes: z.number().int().min(0).nullable(),
  memoryMaxBytes: z.number().int().min(0),
  diskBytes: z.number().int().min(0).nullable(),
  diskMaxBytes: z.number().int().min(0),
})
export type ThreadMachineLoad = z.infer<typeof ThreadMachineLoad>

export const StartThreadMachineBody = z.strictObject({
  threadId: ThreadId,
  /** The size, within what the plan of the organisation allows. Without it a thread gets the size of the workspace; a machine that is there keeps its own. */
  resourceClass: z.enum(PLAIN_RESOURCE_CLASS_NAMES).optional(),
})

export const UpdateThreadMachineBody = z.strictObject({
  /** Keep the machine and its disk for 30 days after the thread is over instead of some hours. */
  keep: z.boolean(),
})

export const EndThreadMachineBody = z.strictObject({
  /** Delete it at once with everything on its disk. Else the thread is over, and it goes some hours later. */
  now: z.boolean().default(false),
})

export const ThreadMachineAnswer = z.strictObject({ machine: ThreadMachine })
export const ThreadMachineList = z.strictObject({ items: z.array(ThreadMachine).max(100) })
export const ThreadMachineLoadAnswer = z.strictObject({
  /** Null while it does not run. */
  load: ThreadMachineLoad.nullable(),
})

const Params = z.strictObject({ orgId: Id, workspaceId: Id })
const MachineParams = Params.extend({ machineId: Id })
const PATH = '/api/v1/orgs/:orgId/workspaces/:workspaceId/thread-machines'

export const THREAD_MACHINE_ROUTES = {
  'threadMachines.list': defineRoute({
    id: 'threadMachines.list',
    method: 'GET',
    path: PATH,
    params: Params,
    response: ThreadMachineList,
    auth: 'session_or_token',
    scopes: ['workspaces:read'],
    scope: 'org',
  }),
  'threadMachines.start': defineRoute({
    id: 'threadMachines.start',
    method: 'POST',
    path: PATH,
    params: Params,
    body: StartThreadMachineBody,
    response: ThreadMachineAnswer,
    status: 202,
    idempotency: { refuse: 'a thread has one machine: the same request again answers with that machine as it is now, which a stored answer would not' },
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'threadMachines.get': defineRoute({
    id: 'threadMachines.get',
    method: 'GET',
    path: `${PATH}/:machineId`,
    params: MachineParams,
    response: ThreadMachineAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:read'],
    scope: 'org',
  }),
  'threadMachines.update': defineRoute({
    id: 'threadMachines.update',
    method: 'PATCH',
    path: `${PATH}/:machineId`,
    params: MachineParams,
    body: UpdateThreadMachineBody,
    response: ThreadMachineAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'threadMachines.stop': defineRoute({
    id: 'threadMachines.stop',
    method: 'POST',
    path: `${PATH}/:machineId/stop`,
    params: MachineParams,
    response: ThreadMachineAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
  }),
  'threadMachines.end': defineRoute({
    id: 'threadMachines.end',
    method: 'DELETE',
    path: `${PATH}/:machineId`,
    params: MachineParams,
    body: EndThreadMachineBody,
    response: ThreadMachineAnswer,
    status: 202,
    auth: 'session_or_token',
    scopes: ['workspaces:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'threadMachines.load': defineRoute({
    id: 'threadMachines.load',
    method: 'GET',
    path: `${PATH}/:machineId/load`,
    params: MachineParams,
    response: ThreadMachineLoadAnswer,
    auth: 'session_or_token',
    scopes: ['workspaces:read'],
    scope: 'org',
  }),
} as const
