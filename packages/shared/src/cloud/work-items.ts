/**
 * The desktop's Work items view (HND-03, issue #435, steps 5 to 9): what the `workItems:*` channels answer. Browser-safe
 * types the renderer and server-core share; the shapes are HND-01's `list_work_items` and `get_work_item` answers
 * (`@nexgile/platform-client/mcp-tools`, which server-core parses them with), plus what this computer knows (the local
 * projects an item's repository is checked out in, a run started here).
 */

/** SPC-10's statuses, in the order the web app shows them. */
export const CLOUD_WORK_ITEM_STATUSES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const
export type CloudWorkItemStatus = (typeof CLOUD_WORK_ITEM_STATUSES)[number]
export type CloudWorkItemPriority = 'urgent' | 'high' | 'medium' | 'low' | 'none'
export type CloudWorkItemType = 'feature' | 'bug' | 'chore' | 'test' | 'docs'

/** The statuses the desktop's **Set status** offers (SPC-10's agent rules allow more; people set the rest on the web). */
export const DESKTOP_SET_STATUSES = ['in_progress', 'in_review'] as const
export type DesktopSetStatus = (typeof DESKTOP_SET_STATUSES)[number]

/** Who the list shows: the signed-in person's items (the default), unassigned ones, or everyone's. */
export type CloudWorkItemAssigneeFilter = 'me' | 'unassigned' | 'anyone'

export interface CloudWorkItemPerson {
  id: string
  name: string | null
}

/** A row of the list (`list_work_items`). */
export interface CloudWorkItemSummary {
  /** The organisation's slug: a key is unique within it. */
  organisation: string
  key: string
  title: string
  status: CloudWorkItemStatus
  priority: CloudWorkItemPriority
  type: CloudWorkItemType
  assignee: CloudWorkItemPerson | null
  /** The epic: the spec it is made from. */
  spec: { slug: string; title: string } | null
  /** The story of that spec it is a task of (a cloud from before the levels names none). */
  story?: { id: string; title: string }
  url: string
  updatedAt: string
}

/** A task of a story, as the item's page lists them. */
export interface CloudStoryTask {
  key: string
  title: string
  status: CloudWorkItemStatus
  assignee: CloudWorkItemPerson | null
}

/** Whether something of a task is left to do. */
export const isOpenWorkItem = (item: { status: CloudWorkItemStatus }): boolean => item.status !== 'done' && item.status !== 'canceled'

/** A project the person can see (`list_projects`), for the list's project filter. */
export interface CloudSpecProject {
  organisation: string
  id: string
  key: string
  name: string
}

/** An item's page (`get_work_item`). The brief and the criteria are other people's text: shown as untrusted. */
export interface CloudWorkItemDetail extends Omit<CloudWorkItemSummary, 'spec' | 'story' | 'updatedAt'> {
  id: string
  project: { id: string; key: string; name: string }
  blockedReason: string | null
  labels: string[]
  brief: string
  acceptance: string[]
  dependencies: Array<{ key: string; title: string; status: CloudWorkItemStatus }>
  /** `external` (WI-7): an https address outside Nexgile with the title a person gave it. */
  links: Array<{ kind: 'pull_request' | 'thread' | 'external'; url: string | null; state: 'open' | 'draft' | 'merged' | 'closed' | null; title: string | null }>
  spec: { slug: string; title: string; repository: string | null } | null
  /** Its story, with all the story's tasks in their order (the item among them). */
  story?: { id: string; title: string; tasks: CloudStoryTask[] }
  /**
   * An agent in the cloud works on it, or waits: for the items `waitsFor`, or until a limit of the organisation leaves room
   * (`heldBy`: its runs at once, or the budget of the day).
   */
  cloudRun?: { status: 'queued' | 'starting' | 'running' | 'needs_you'; requestedBy: string | null; createdAt: string; waitsFor: string[]; heldBy?: 'active_runs' | 'daily_budget' }
  /** The web pages where the person hands the item, or its whole story, to an agent in the cloud; absent when they cannot. */
  startInCloud?: { item: string; story: string | null }
  repositories: Array<{ fullName: string; defaultBranch: string | null }>
  version: number
}

/** A local project whose folder is a checkout of one of the item's repositories (`origin` names it). */
export interface WorkItemLocalTarget {
  projectId: string
  projectName: string
  folder: string
  /** `owner/name` as the item names it. */
  repository: string
  /** The folder is trusted (a thread can start there). */
  trusted: boolean
}

/**
 * Why a call to the cloud did not give an answer, for the view to word:
 * - `not_signed_in`: the workspace has no enabled `nexgile-specs` source (the empty state with **Sign in to Nexgile
 *   Cloud**);
 * - `needs_sign_in`: the cloud refused the sign-in (401), or the account's sign-in ended;
 * - `blocked`: the organisation's MCP allow-list refuses the cloud;
 * - `disabled`: 503 `mcp_disabled`, "Turned off by Nexgile for now";
 * - `legal_not_accepted`: 403, accept the updated terms in the web app (`url`);
 * - `rate_limited`: 429, trying again in `retryAfterSeconds`;
 * - `unreachable`: the cloud could not be reached;
 * - `tool`: the tool answered an error (`toolCode` is HND-01's code, such as `assigned_to_other`);
 * - `invalid_answer`: the answer did not match HND-01's schema.
 */
export type WorkItemsProblem =
  | { code: 'not_signed_in' }
  | { code: 'needs_sign_in' }
  | { code: 'blocked'; message: string }
  | { code: 'disabled' }
  | { code: 'legal_not_accepted'; url: string }
  | { code: 'rate_limited'; retryAfterSeconds: number }
  | { code: 'unreachable'; message: string }
  | { code: 'tool'; toolCode: string; message: string; details?: Record<string, unknown> }
  | { code: 'invalid_answer'; message: string }

export type WorkItemsResult<T> = ({ ok: true } & T) | { ok: false; problem: WorkItemsProblem }

export interface WorkItemsListFilter {
  /** Default `me`. */
  assignee?: CloudWorkItemAssigneeFilter
  /** Default: every status but done and canceled (HND-01's default). */
  status?: CloudWorkItemStatus[]
  /** A project's key or id. */
  project?: string
  organisation?: string
  cursor?: string
}

export type WorkItemsListResult = WorkItemsResult<{ items: CloudWorkItemSummary[]; nextCursor: string | null; projects: CloudSpecProject[] }>

/** A run of the item started on this computer (a thread or a spec task) and what it last did to the item. */
export interface WorkItemLocalRun {
  kind: 'thread' | 'spec_task'
  projectId: string
  threadId?: string
  specName?: string
  taskId?: string
  startedAt: string
  /** The run does the whole story: the keys of its tasks, this item's among them. */
  story?: { title: string; keys: string[] }
  /** The thread was resolved or the task is done: the run tells the cloud nothing more. */
  ended?: boolean
  /** The item was not found any more (deleted, or access lost): the run stopped telling the cloud. */
  gone?: boolean
  /** A person changed the item's status since this run last set it: the run sets no status any more. */
  statusSetByPeople?: boolean
  /** What waits: a status or pull request link in the outbox, a comment shown as Not sent (with Retry). */
  pending?: { status?: DesktopSetStatus | 'blocked'; prUrl?: string; commentNotSent?: boolean }
}

export type WorkItemGetResult = WorkItemsResult<{
  item: CloudWorkItemDetail
  /** The local projects the item's repositories are checked out in. */
  targets: WorkItemLocalTarget[]
  /** A run started here, if any. */
  run?: WorkItemLocalRun
  /** A spec task whose detail lines link this item (`_Item: <KEY>_`), in a matched project. */
  specTask?: { projectId: string; specName: string; taskId: string; title: string; workingDirectory: string }
  /** A status change waiting in the outbox. */
  queued?: { status: DesktopSetStatus | 'blocked' }
}>

export type WorkItemSetStatusResult = WorkItemsResult<{ status: CloudWorkItemStatus; queued?: boolean }>

/** What **Start as a thread** and **Start as a spec task** take. */
export interface WorkItemStartOptions {
  /** The organisation's slug of the item (keys are unique within one). */
  organisation?: string
  /** The local project to run in (one of the item's targets); absent: the only target, else `folder`. */
  projectId?: string
  /** A folder the person chose when no project matched: a project is made for it. */
  folder?: string
  /** Take over an item assigned to someone else (SPC-10's claim rule). */
  takeOver?: boolean
  /** Every task that is left of the item's story, in one thread with one pull request. */
  wholeStory?: boolean
  /** The thread opens a pull request when done (default on). */
  openPullRequest?: boolean
}

/**
 * Why a start was refused here (no cloud problem): `no_target` (no local project has the repository: choose a folder),
 * `several_targets` (say which project), `not_a_target` (the project named is not a checkout of the item's
 * repository), `not_trusted` (the folder needs the trust prompt), `no_spec_task` (no `_Item: <KEY>_` task line in the
 * project's specs), `already_running` (the item runs here the other way), `task_running` (`key`, another task of the
 * story, runs here by itself), `story_done` (nothing is left of the story), `spec_run_failed`, or a refusal of the
 * threads service (`threads_off`, `paused`, `daily_cap`, `cost_limit`, …) with its message.
 */
export type WorkItemStartRefusal = { code: string; message: string; folder?: string; key?: string }

export type WorkItemStartResult =
  /** `already`: the item's run on this computer was still going, and nothing new started (at most one at a time). */
  | { ok: true; projectId: string; threadId?: string; specName?: string; taskId?: string; already?: boolean }
  | { ok: false; problem: WorkItemsProblem }
  | { ok: false; refused: WorkItemStartRefusal }
