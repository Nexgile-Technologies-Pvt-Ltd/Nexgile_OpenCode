/**
 * The desktop's Work items (HND-03, issue #435, steps 5 to 7): the `workItems:*` channels' service. It reads and
 * changes the signed-in person's work items through the workspace's `nexgile-specs` source (`SpecsMcpClient`) and
 * finds where an item can run on this computer (`local-targets.ts`).
 *
 * Every answer is `{ ok: true, … }` or `{ ok: false, problem }` (`WorkItemsProblem`, worded by the view): the cloud
 * being off, unreachable or refusing never throws to the renderer. Nothing here starts work by itself: only the
 * person's **Start** does (`desktop-service.ts`).
 */
import { randomUUID } from 'node:crypto'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import type {
  CloudWorkItemDetail,
  CloudWorkItemSummary,
  DesktopSetStatus,
  WorkItemGetResult,
  WorkItemLocalTarget,
  WorkItemsListFilter,
  WorkItemsListResult,
  WorkItemsProblem,
  WorkItemsResult,
  WorkItemSetStatusResult,
} from '@nexgile/shared/cloud/work-items'
import { DESKTOP_SET_STATUSES } from '@nexgile/shared/cloud/work-items'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { findLocalTargets, workspaceProjectFolders, type LocalProjectFolder } from './local-targets'
import { SpecsMcpClient, SpecsMcpError, type SpecsWorkspace } from './specs-mcp-client'

export interface WorkItemsServiceDeps {
  client?: SpecsMcpClient
  /** The workspace by id (default: the app's workspaces). */
  workspace?: (workspaceId: string) => SpecsWorkspace | null
  /** The workspace's projects with a folder (default: its projects). */
  projects?: (workspace: SpecsWorkspace) => LocalProjectFolder[]
  originOf?: (folder: string) => Promise<string | null>
  trusted?: (folder: string) => boolean
  /** An item changed (or, with null, the list): the view reloads (`workItems:changed`). */
  changed?: (workspaceId: string, key: string | null) => void
  log?: { info(message: string): void; warn(message: string): void }
}

type GetItemOutput = SpecsMcpToolOutput<'get_work_item'>

/** A `requestId` for a write: the same change retried is not written twice (HND-01, 24 hours). */
export function newRequestId(): string {
  return `desktop-${randomUUID().replace(/-/g, '')}`.slice(0, 64)
}

/** HND-01's `get_work_item` answer as the view's item. */
export function workItemDetailOf(item: GetItemOutput): CloudWorkItemDetail {
  return {
    organisation: item.organisation,
    id: item.id,
    key: item.key,
    title: item.title,
    status: item.status,
    priority: item.priority,
    type: item.type,
    assignee: item.assignee,
    project: item.project,
    blockedReason: item.blockedReason,
    labels: item.labels,
    brief: item.brief,
    acceptance: item.acceptance,
    dependencies: item.dependencies,
    links: item.links,
    spec: item.spec ? { slug: item.spec.slug, title: item.spec.title, repository: item.spec.repository } : null,
    ...(item.story ? { story: item.story } : {}),
    ...(item.cloudRun ? { cloudRun: item.cloudRun } : {}),
    ...(item.startInCloud ? { startInCloud: item.startInCloud } : {}),
    repositories: item.repositories,
    url: item.url,
    version: item.version,
  }
}

/** The repositories an item names: its own, then its spec's when not among them. */
export function itemRepositories(item: Pick<GetItemOutput, 'repositories' | 'spec'>): string[] {
  const names = item.repositories.map(repo => repo.fullName)
  const spec = item.spec?.repository
  if (spec && !names.some(name => name.toLowerCase() === spec.toLowerCase())) names.push(spec)
  return names
}

export class WorkItemsService {
  readonly client: SpecsMcpClient

  constructor(protected readonly deps: WorkItemsServiceDeps = {}) {
    this.client = deps.client ?? new SpecsMcpClient({ ...(deps.log ? { log: deps.log } : {}) })
  }

  protected log(level: 'info' | 'warn', message: string): void {
    this.deps.log?.[level](`[work-items] ${message}`)
  }

  protected workspace(workspaceId: string): SpecsWorkspace {
    const found = this.deps.workspace ? this.deps.workspace(workspaceId) : (() => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      return workspace ? { id: workspace.id, rootPath: workspace.rootPath } : null
    })()
    if (!found) throw new Error(`Workspace not found: ${workspaceId}`)
    return found
  }

  protected changed(workspaceId: string, key: string | null): void {
    this.deps.changed?.(workspaceId, key)
  }

  /** Runs `fn`, giving a cloud problem as `{ ok: false, problem }`. */
  protected async answer<T extends object>(fn: () => Promise<T>): Promise<WorkItemsResult<T>> {
    try {
      return { ok: true, ...(await fn()) } as WorkItemsResult<T>
    } catch (error) {
      if (error instanceof SpecsMcpError) return { ok: false, problem: error.problem }
      throw error
    }
  }

  /** The person's items (assigned to them by default) and the projects for the filter. */
  async list(workspaceId: string, filter: WorkItemsListFilter = {}): Promise<WorkItemsListResult> {
    const workspace = this.workspace(workspaceId)
    return this.answer(async () => {
      const [page, projects] = await Promise.all([
        this.client.call(workspace, 'list_work_items', {
          assignee: filter.assignee ?? 'me',
          ...(filter.status && filter.status.length > 0 ? { status: filter.status } : {}),
          ...(filter.project ? { project: filter.project } : {}),
          ...(filter.organisation ? { organisation: filter.organisation } : {}),
          ...(filter.cursor ? { cursor: filter.cursor } : {}),
          limit: 100,
        }),
        this.client.call(workspace, 'list_projects', filter.organisation ? { organisation: filter.organisation } : {}),
      ])
      const items: CloudWorkItemSummary[] = page.items
      return {
        items,
        nextCursor: page.nextCursor,
        projects: projects.projects.map(project => ({ organisation: project.organisation, id: project.id, key: project.key, name: project.name })),
      }
    })
  }

  /** `get_work_item`, as it is now; with `wholeStory` its brief and criteria are those of its story. */
  protected async readItem(workspace: SpecsWorkspace, key: string, organisation?: string, wholeStory = false): Promise<GetItemOutput> {
    return this.client.call(workspace, 'get_work_item', { item: key, ...(organisation ? { organisation } : {}), ...(wholeStory ? { wholeStory } : {}) })
  }

  /** The local projects an item can run in. */
  protected async targetsFor(workspace: SpecsWorkspace, item: Pick<GetItemOutput, 'repositories' | 'spec'>): Promise<WorkItemLocalTarget[]> {
    const projects = this.deps.projects ? this.deps.projects(workspace) : workspaceProjectFolders(workspace.rootPath)
    return findLocalTargets(projects, itemRepositories(item), {
      ...(this.deps.originOf ? { originOf: this.deps.originOf } : {}),
      ...(this.deps.trusted ? { trusted: this.deps.trusted } : {}),
    })
  }

  /** An item's page: the item, and where it can run here. */
  async get(workspaceId: string, key: string, organisation?: string): Promise<WorkItemGetResult> {
    const workspace = this.workspace(workspaceId)
    return this.answer(async () => {
      const item = await this.readItem(workspace, key, organisation)
      const targets = await this.targetsFor(workspace, item)
      return { item: workItemDetailOf(item), targets, ...(await this.localState(workspace, item, targets)) }
    })
  }

  /** What this computer adds to an item's page (`desktop-service.ts`: a run started here, a spec task, a queued change). */
  protected async localState(_workspace: SpecsWorkspace, _item: GetItemOutput, _targets: WorkItemLocalTarget[]): Promise<Omit<Extract<WorkItemGetResult, { ok: true }>, 'ok' | 'item' | 'targets'>> {
    return {}
  }

  /** The local projects whose folder is a checkout of the item's repository. */
  async localTargets(workspaceId: string, key: string, organisation?: string): Promise<WorkItemsResult<{ targets: WorkItemLocalTarget[] }>> {
    const workspace = this.workspace(workspaceId)
    return this.answer(async () => ({ targets: await this.targetsFor(workspace, await this.readItem(workspace, key, organisation)) }))
  }

  /**
   * **Set status** (In progress or In review). `takeOver` claims an item assigned to someone else (SPC-10's rule); an
   * item someone else has answers the problem `tool` with `assigned_to_other` or `run_active`.
   */
  async setStatus(
    workspaceId: string,
    key: string,
    status: DesktopSetStatus,
    options: { organisation?: string; takeOver?: boolean } = {},
  ): Promise<WorkItemSetStatusResult> {
    if (!(DESKTOP_SET_STATUSES as readonly string[]).includes(status)) throw new Error(`The desktop sets only ${DESKTOP_SET_STATUSES.join(' and ')}`)
    const workspace = this.workspace(workspaceId)
    const requestId = newRequestId()
    const result = await this.answer(async () => {
      const answer = await this.client.call(workspace, 'update_work_item_status', {
        item: key,
        status,
        ...(options.organisation ? { organisation: options.organisation } : {}),
        ...(options.takeOver ? { takeOver: true } : {}),
        requestId,
      })
      this.log('info', `${workspace.id} ${key}: status ${answer.status}`)
      return { status: answer.status }
    })
    if (result.ok) this.changed(workspace.id, key)
    return this.afterSetStatus(workspace, key, status, { ...options, requestId }, result)
  }

  /** The desktop's service (`desktop-service.ts`): a change the cloud could not take now goes to the outbox. */
  protected async afterSetStatus(
    _workspace: SpecsWorkspace,
    _key: string,
    _status: DesktopSetStatus,
    _options: { organisation?: string; takeOver?: boolean; requestId: string },
    result: WorkItemSetStatusResult,
  ): Promise<WorkItemSetStatusResult> {
    return result
  }

  /** A workspace was signed out of the cloud: its connection closes. */
  async signedOut(workspaceId: string): Promise<void> {
    await this.client.drop(workspaceId)
    this.changed(workspaceId, null)
  }

  async close(): Promise<void> {
    await this.client.close()
  }
}

/** A problem as one log-safe line (no text from the cloud). */
export function problemLine(problem: WorkItemsProblem): string {
  return problem.code === 'tool' ? `tool ${problem.toolCode}` : problem.code
}
