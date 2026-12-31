/**
 * The line for a free workspace (TIM-4, docs/cloud/workspaces-and-runners.md "The line"): who works in the workspaces of an organisation, and what of the
 * person waits. Behind `specs.full_depth`.
 *
 * GET  /api/v1/orgs/:orgId/workspace-line                                   workspaces.line               workspace.list
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/workspace-line          specs.projects.workspaceLine  specs.project.view (guests of the project too)
 * POST /api/v1/orgs/:orgId/workspace-line/workspaces/:workspaceId/ask       workspaces.line.ask           workspace.list, while something of them waits
 *
 * Both GET routes answer the same; the second is for a page of a project, which a guest or somebody with a part of the project may have open.
 *
 * - Everybody learns how many run and how many wait. The name of a project is there only for somebody who may open it, the name of a workspace in Cowork
 *   only for somebody who may open that, and an answer in a chat never says whose it is: a chat is its person's own.
 * - A guest gets no list of what runs (`busy` null), only their own requests.
 * - There is no route here that stops something: `work` names what the person's own request is, and its own route takes it out of the line or stops it
 *   (`specs.agentChats.cancel`, `specs.agentJobs.cancel`, `workspaces.stop`, …), with the rights of that route.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const WORKSPACE_LINE_LIMITS = {
  /** Entries of an answer; `busyMore` and `mineMore` say how many there are beside them. */
  busy: 50,
  mine: 50,
  /** The work of one workspace that an answer names. */
  work: 10,
  /** Somebody may ask the people of one workspace so often in an hour. */
  asksPerHour: 1,
} as const

/** What asks for a workspace, in the words of the line. */
export const WORKSPACE_WORK_KINDS = ['chat', 'draft', 'review', 'run', 'test', 'automation', 'session', 'studio', 'cloud', 'cowork', 'reading', 'pull_request', 'search'] as const
export type WorkspaceWorkKind = (typeof WORKSPACE_WORK_KINDS)[number]

/**
 * `plan`: as many workspaces run as the plan of the organisation allows. `capacity`: Nexgile's own machines are all in use. `turn`: somebody else is next.
 * `machine`: no machine of the pool that it belongs to has room (MCH-10).
 */
export const WORKSPACE_WAIT_REASONS = ['plan', 'capacity', 'turn', 'machine'] as const

const Count = z.int().min(0)
const Short = z.string().max(300)

/** The person's own request, by what stops it. */
export const WorkspaceWorkRef = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('chat'), projectId: Id, chatId: Id, messageId: Id }),
  z.strictObject({ type: z.literal('recovery'), projectId: Id, runId: Id, messageId: Id }),
  z.strictObject({ type: z.literal('job'), projectId: Id, jobId: Id }),
  z.strictObject({ type: z.literal('test_run'), projectId: Id, testRunId: Id, agentRunId: Id }),
  z.strictObject({ type: z.literal('program'), projectId: Id, programId: Id, sessionId: Id }),
  z.strictObject({ type: z.literal('studio'), studioProjectId: Id, chatId: Id, messageId: Id }),
  z.strictObject({ type: z.literal('cloud_run'), projectId: Id, runId: Id }),
  z.strictObject({ type: z.literal('workspace'), workspaceId: Id }),
  /** The machine of a thread (MCH-1) of the workspace; `threadMachines.stop` stops it, or takes it out of the line. */
  z.strictObject({ type: z.literal('thread_machine'), workspaceId: Id, machineId: Id }),
])

const Person = z.strictObject({ userId: Id, displayName: z.string().nullable() })
const Project = z.strictObject({ id: Id, key: z.string().max(20), name: Short })

/** `title`: of the chat, the document, the run or the workspace; null when the person may not see it, or it has none. */
const What = { id: Id, kind: z.enum(WORKSPACE_WORK_KINDS), project: Project.nullable(), title: Short.nullable() }

/** A request of the person that waits. `place`: 1 is next. */
export const WaitingWork = z.strictObject({
  ...What,
  place: z.int().min(1),
  /** An estimate; null: nobody can say how long a machine of the organisation is busy or away. */
  aboutSeconds: Count.nullable(),
  askedAt: Timestamp,
  reason: z.enum(WORKSPACE_WAIT_REASONS),
  work: WorkspaceWorkRef.nullable(),
})

/** Work that goes on in a workspace. `person`: null in somebody else's chat, and when nobody asked for it. `work`: only of the person's own. */
export const WorkspaceWork = z.strictObject({
  ...What,
  since: Timestamp,
  mine: z.boolean(),
  person: Person.nullable(),
  work: WorkspaceWorkRef.nullable(),
})

/** One workspace with a machine. `rests`: no work goes on in it, and it goes to sleep by itself, sooner while somebody waits. `stops`: it is on its way to sleep. */
export const BusyWorkspace = z.strictObject({
  /** Says nothing about the workspace: to ask its people. */
  workspaceId: Id,
  /**
   * `build`: a machine that builds an environment (MCH-3), `code_index`: the one that reads the repositories for the code index (WIS-1); nobody works in them. `thread`: the machine of a thread (MCH-1); its name and owner are those of the
   * workspace that the thread belongs to.
   */
  of: z.enum(['agent', 'studio', 'person', 'build', 'code_index', 'thread']),
  state: z.enum(['works', 'rests', 'stops']),
  since: Timestamp,
  /** Of a workspace in Cowork that the person may open: its name, and whose it is. */
  name: Short.nullable(),
  owner: Person.nullable(),
  /** The workspace of a thread's machine, for a person who may open it. */
  threadOf: Id.optional(),
  project: Project.nullable(),
  mine: z.boolean(),
  work: z.array(WorkspaceWork).max(WORKSPACE_LINE_LIMITS.work),
  /** The person waits, and work of somebody else goes on in it: they may be asked. */
  canAsk: z.boolean(),
})

export const WorkspaceLine = z.strictObject({
  /** Workspaces that have a machine now, and how many may at once; null: the plan has no limit. More than `max` when the plan was lowered. */
  running: Count,
  max: Count.nullable(),
  waiting: Count,
  mine: z.array(WaitingWork).max(WORKSPACE_LINE_LIMITS.mine),
  mineMore: Count,
  busy: z.array(BusyWorkspace).max(WORKSPACE_LINE_LIMITS.busy).nullable(),
  busyMore: Count,
})
export type WorkspaceLine = z.infer<typeof WorkspaceLine>
export type WaitingWork = z.infer<typeof WaitingWork>
export type WorkspaceWork = z.infer<typeof WorkspaceWork>
export type BusyWorkspace = z.infer<typeof BusyWorkspace>
export type WorkspaceWorkRef = z.infer<typeof WorkspaceWorkRef>

const OrgParams = z.strictObject({ orgId: Id })

export const WORKSPACE_LINE_ROUTES = {
  'workspaces.line': defineRoute({
    id: 'workspaces.line',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspace-line',
    params: OrgParams,
    response: WorkspaceLine,
    auth: 'session_or_token',
    scopes: ['workspaces:read'],
    scope: 'org',
  }),
  'specs.projects.workspaceLine': defineRoute({
    id: 'specs.projects.workspaceLine',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/workspace-line',
    params: OrgParams.extend({ projectId: Id }),
    response: WorkspaceLine,
    auth: 'session',
    scope: 'org',
  }),
  /** Tells the people whose work goes on in this workspace that the person waits for one. 409 `not_in_line` when nothing of theirs waits, `nobody_to_ask` when only their own work or none goes on in it. */
  'workspaces.line.ask': defineRoute({
    id: 'workspaces.line.ask',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspace-line/workspaces/:workspaceId/ask',
    params: OrgParams.extend({ workspaceId: Id }),
    body: z.strictObject({}),
    /** How many people were told. */
    response: z.strictObject({ people: z.int().min(1) }),
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
