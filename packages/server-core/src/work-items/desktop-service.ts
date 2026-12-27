/**
 * The desktop's Work items with its local runs (HND-03, issue #435, steps 8 to 10): `WorkItemsService` plus
 * **Start as a thread**, **Start as a spec task**, the outbox and what runs tell the cloud.
 *
 * - **Start as a thread** reads the item, picks where it runs (the project named, the folder the person chose, or the
 *   only local checkout of its repository), claims the item (`update_work_item_status in_progress`, SPC-10's claim
 *   rule: `assigned_to_other` offers Take over, `run_active` does not), then starts HND-02's work item thread in
 *   process with run id `desktop-<32 hex>`. The thread runs under the project's own approvals; the cloud chooses no
 *   mode. Its changes move the item (`sync.ts`).
 * - With `wholeStory` the thread does every task that is left of the item's story, with one pull request, as a run in the
 *   cloud does: each of them is claimed (none when somebody else has one, unless taken over), and has a run of its own
 *   that goes with the first one's.
 * - **Start as a spec task** runs the `tasks.md` task whose detail lines say `_Item: <KEY>_` (`spec-task-match.ts`).
 * - At most one run per item at a time on this computer: a second press answers the run that is going.
 * - The person's **Set status** that the cloud cannot take now goes to the outbox (`queued: true`).
 * - Nothing here starts by itself: only the person's press does.
 */
import { randomUUID } from 'node:crypto'
import { getWorkspaceByNameOrId, isFolderTrusted } from '@nexgile/shared/config'
import { loadProjectById } from '@nexgile/shared/projects'
import { readThreadsIndex } from '@nexgile/shared/threads'
import {
  workItemThreadChange,
  type StartWorkItemThreadRequest,
  type StartWorkItemThreadResult,
  type WorkItemThreadInput,
  type WorkItemThreadNow,
} from '@nexgile/shared/threads/work-items'
import type {
  DesktopSetStatus,
  WorkItemGetResult,
  WorkItemLocalRun,
  WorkItemLocalTarget,
  WorkItemSetStatusResult,
  WorkItemsListFilter,
  WorkItemsListResult,
  WorkItemsProblem,
  WorkItemsResult,
  WorkItemStartOptions,
  WorkItemStartRefusal,
  WorkItemStartResult,
} from '@nexgile/shared/cloud/work-items'
import { isOpenWorkItem } from '@nexgile/shared/cloud/work-items'
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import type { WorkItemThreadChanged } from '../threads/work-item-events'
import { isOutboxProblem, WorkItemsOutbox } from './outbox'
import { WorkItemRunsStore, type WorkItemRunRecord } from './runs'
import { findSpecTaskForItem, specTaskStatus, type SpecTaskMatch } from './spec-task-match'
import { SpecsMcpError, type SpecsWorkspace } from './specs-mcp-client'
import { itemRepositories, newRequestId, WorkItemsService, type WorkItemsServiceDeps } from './service'
import { WorkItemRunSync } from './sync'

type GetItemOutput = SpecsMcpToolOutput<'get_work_item'>

export interface DesktopWorkItemsDeps extends WorkItemsServiceDeps {
  outbox?: WorkItemsOutbox
  runs?: WorkItemRunsStore
  /** HND-02's start, in process (default: the threads service's). */
  startThread?: (workspaceId: string, request: StartWorkItemThreadRequest) => Promise<StartWorkItemThreadResult>
  /** Threads is on in Settings (a start is refused before the item is claimed when it is off). */
  threadsEnabled?: () => boolean
  /** The run's thread as it is now (null: gone). */
  threadNow?: (run: WorkItemRunRecord) => WorkItemThreadNow | null
  /** Runs one task of a spec (default: the specs handler's `specs:runTasks`). */
  runSpecTask?: (workspaceId: string, specName: string, input: { workingDirectory: string; taskId: string }) => Promise<void>
}

/** A thread record's state now, read from its project's threads file. */
export function readThreadNow(run: Pick<WorkItemRunRecord, 'workspaceId' | 'projectId' | 'threadId'>): WorkItemThreadNow | null {
  if (!run.threadId) return null
  const workspace = getWorkspaceByNameOrId(run.workspaceId)
  const project = workspace ? loadProjectById(workspace.rootPath, run.projectId) : null
  if (!workspace || !project) return null
  const thread = readThreadsIndex(workspace.rootPath, project.config.slug).threads.find(th => th.id === run.threadId)
  const change = thread ? workItemThreadChange(thread, new Date()) : null
  if (!change) return null
  return {
    state: change.state,
    ...(change.pr ? { pr: { url: change.pr.url, state: change.pr.state } } : {}),
    ...(change.summary ? { summary: change.summary } : {}),
    ...(change.stopReason ? { stopReason: change.stopReason } : {}),
  }
}

/** A refusal of the start (no cloud problem). */
function refused(code: string, message: string, more: Pick<WorkItemStartRefusal, 'folder' | 'key'> = {}): WorkItemStartResult {
  return { ok: false, refused: { code, message, ...more } }
}

/** What a start does: one item, or the tasks `keys` of its story, of which `item` is the first. */
interface Work {
  item: GetItemOutput
  title: string
  /** Every item to claim, `item` first. */
  keys: string[]
  story?: { title: string; keys: string[] }
}

export class DesktopWorkItemsService extends WorkItemsService {
  readonly outbox: WorkItemsOutbox
  readonly runs: WorkItemRunsStore
  readonly sync: WorkItemRunSync
  private readonly desktop: DesktopWorkItemsDeps

  constructor(deps: DesktopWorkItemsDeps = {}) {
    super(deps)
    this.desktop = deps
    this.outbox = deps.outbox ?? new WorkItemsOutbox({
      ...(deps.log ? { log: deps.log } : {}),
      changed: (workspaceId, key) => this.changed(workspaceId, key),
    })
    this.runs = deps.runs ?? new WorkItemRunsStore({ ...(deps.log ? { log: deps.log } : {}) })
    this.sync = new WorkItemRunSync({
      client: this.client,
      runs: this.runs,
      outbox: this.outbox,
      workspace: workspaceId => this.workspaceOrNull(workspaceId),
      threadNow: run => this.threadNow(run),
      changed: (workspaceId, key) => this.changed(workspaceId, key),
      ...(deps.log ? { log: deps.log } : {}),
    })
    this.outbox.setSender(entry => this.sync.sendOutboxEntry(entry))
  }

  private workspaceOrNull(workspaceId: string): SpecsWorkspace | null {
    try {
      return this.workspace(workspaceId)
    } catch {
      return null
    }
  }

  private threadNow(run: WorkItemRunRecord): WorkItemThreadNow | null {
    try {
      return this.desktop.threadNow ? this.desktop.threadNow(run) : readThreadNow(run)
    } catch (error) {
      this.log('warn', `${run.key}: thread not read (${error instanceof Error ? error.message : String(error)})`)
      return null
    }
  }

  /** The cloud answered this workspace again: what waits for it is sent now. */
  private cloudAnswered(workspaceId: string): void {
    if (this.outbox.list(workspaceId).length === 0) return
    void this.outbox.flush({ workspaceId, now: true }).catch(error => this.log('warn', `outbox flush failed: ${error instanceof Error ? error.message : String(error)}`))
  }

  override async list(workspaceId: string, filter: WorkItemsListFilter = {}): Promise<WorkItemsListResult> {
    const result = await super.list(workspaceId, filter)
    if (result.ok) this.cloudAnswered(workspaceId)
    return result
  }

  override async get(workspaceId: string, key: string, organisation?: string): Promise<WorkItemGetResult> {
    const result = await super.get(workspaceId, key, organisation)
    if (result.ok) this.cloudAnswered(workspaceId)
    return result
  }

  /** A workspace signed in (again): what waits is sent now. */
  signedIn(workspaceId: string): void {
    this.cloudAnswered(workspaceId)
  }

  /** A workspace was signed out: its waiting changes go with its sign-in (the file too once empty). */
  override async signedOut(workspaceId: string): Promise<void> {
    this.outbox.clear(workspaceId)
    await super.signedOut(workspaceId)
  }

  override async close(): Promise<void> {
    this.outbox.dispose()
    await super.close()
  }

  // ─── The item's page ──────────────────────────────────────────────────────

  /** The run the page shows: what it did and what waits. */
  private runView(run: WorkItemRunRecord, ref: { workspaceId: string; organisation: string; key: string }): WorkItemLocalRun {
    const status = this.outbox.queuedStatus(ref)
    const prUrl = this.outbox.queuedLinks(ref)[0]
    const pending = {
      ...(status ? { status } : {}),
      ...(prUrl ? { prUrl } : {}),
      ...(run.commentNotSent ? { commentNotSent: true } : {}),
    }
    return {
      kind: run.kind,
      projectId: run.projectId,
      ...(run.threadId ? { threadId: run.threadId } : {}),
      ...(run.specName ? { specName: run.specName } : {}),
      ...(run.taskId ? { taskId: run.taskId } : {}),
      ...(run.story ? { story: run.story } : {}),
      startedAt: run.startedAt,
      ...(run.endedAt ? { ended: true } : {}),
      ...(run.gone ? { gone: true } : {}),
      ...(run.statusSetByPeople ? { statusSetByPeople: true } : {}),
      ...(Object.keys(pending).length ? { pending } : {}),
    }
  }

  /** The first spec task of the item's targets (or of `projectId`'s). */
  private specTaskOf(item: Pick<GetItemOutput, 'key'>, targets: WorkItemLocalTarget[], projectId?: string): { target: WorkItemLocalTarget; match: SpecTaskMatch } | null {
    for (const target of targets) {
      if (projectId && target.projectId !== projectId) continue
      const match = findSpecTaskForItem(target.folder, item.key)
      if (match) return { target, match }
    }
    return null
  }

  protected override async localState(workspace: SpecsWorkspace, item: GetItemOutput, targets: WorkItemLocalTarget[]) {
    const ref = { workspaceId: workspace.id, organisation: item.organisation, key: item.key }
    const run = this.runs.latestFor(ref)
    const queued = this.outbox.queuedStatus(ref)
    const spec = this.specTaskOf(item, targets)
    return {
      ...(run ? { run: this.runView(run, ref) } : {}),
      ...(spec ? { specTask: { projectId: spec.target.projectId, specName: spec.match.specName, taskId: spec.match.taskId, title: spec.match.title, workingDirectory: spec.match.workingDirectory } } : {}),
      ...(queued ? { queued: { status: queued } } : {}),
    }
  }

  // ─── Set status ───────────────────────────────────────────────────────────

  protected override async afterSetStatus(
    workspace: SpecsWorkspace,
    key: string,
    status: DesktopSetStatus,
    options: { organisation?: string; takeOver?: boolean; requestId: string },
    result: WorkItemSetStatusResult,
  ): Promise<WorkItemSetStatusResult> {
    const ref = { workspaceId: workspace.id, ...(options.organisation ? { organisation: options.organisation } : {}), key }
    if (result.ok) {
      // The person's newer status wins over one still waiting
      this.outbox.removeStatus(ref)
      return result
    }
    if (!isOutboxProblem(result.problem)) return result
    this.outbox.add({ kind: 'status', ...ref, status, requestId: options.requestId, ...(options.takeOver ? { takeOver: true } : {}) }, result.problem)
    this.changed(workspace.id, key)
    return { ok: true, status, queued: true }
  }

  // ─── Start ────────────────────────────────────────────────────────────────

  /** The item's run here that is still going, if any (a thread that is gone ends its run). */
  private activeRun(ref: { workspaceId: string; organisation: string; key: string }): WorkItemRunRecord | null {
    const run = this.runs.activeFor(ref)
    if (!run) return null
    if (run.kind === 'thread' && run.threadId && !this.threadNow(run)) {
      this.runs.update(run.runId, r => {
        r.endedAt = new Date().toISOString()
      })
      return null
    }
    return run
  }

  /** What **Start as a thread** does, read from the cloud; a refusal when nothing of the story is left. */
  private async workOf(workspace: SpecsWorkspace, item: GetItemOutput, wholeStory: boolean): Promise<Work | WorkItemStartResult> {
    if (!wholeStory || !item.story) return { item, title: item.title, keys: [item.key] }
    const keys = item.story.tasks.filter(isOpenWorkItem).map(task => task.key)
    const [first] = keys
    if (!first) return refused('story_done', 'Every task of this story is done.')
    // read again as the story: its brief and criteria are those of all its tasks, and the first that is left stands for them
    const lead = await this.readItem(workspace, first, item.organisation, true)
    return { item: lead, title: item.story.title, keys, story: { title: item.story.title, keys } }
  }

  /** The first task of the story that somebody else has, as the cloud's own refusal says it; null when none is. */
  private async heldByOther(workspace: SpecsWorkspace, { item, keys }: Work): Promise<WorkItemsProblem | null> {
    const taken = (item.story?.tasks ?? []).filter(task => keys.includes(task.key) && task.assignee)
    if (keys.length === 1 || taken.length === 0) return null
    const { user } = await this.client.call(workspace, 'whoami', {})
    const other = taken.find(task => task.assignee!.id !== user.id)
    return other ? { code: 'tool', toolCode: 'assigned_to_other', message: `${other.key} is assigned to ${other.assignee!.name ?? 'someone else'}.`, details: { assignee: other.assignee } } : null
  }

  /** Claims the item for the person (`in_progress`); a cloud problem (who has it) comes back as the answer. */
  private async claim(workspace: SpecsWorkspace, item: Pick<GetItemOutput, 'key' | 'organisation'>, takeOver: boolean): Promise<SpecsMcpToolOutput<'update_work_item_status'>> {
    const answer = await this.client.call(workspace, 'update_work_item_status', {
      item: item.key,
      organisation: item.organisation,
      status: 'in_progress',
      ...(takeOver ? { takeOver: true } : {}),
      requestId: newRequestId(),
    })
    this.log('info', `${workspace.id} ${item.key}: claimed (${answer.status})`)
    this.outbox.removeStatus({ workspaceId: workspace.id, organisation: item.organisation, key: item.key })
    return answer
  }

  /**
   * **Start as a thread**: the item's thread in a local project (`projectId`, else the folder chosen, else the only
   * checkout of its repository). Refused before the claim when it cannot start here.
   */
  async startThread(workspaceId: string, key: string, options: WorkItemStartOptions = {}): Promise<WorkItemStartResult> {
    const workspace = this.workspace(workspaceId)
    let work: Work
    try {
      const asked = await this.readItem(workspace, key, options.organisation)
      const active = this.activeRun({ workspaceId: workspace.id, organisation: asked.organisation, key: asked.key })
      if (active?.kind === 'thread' && active.threadId) return { ok: true, projectId: active.projectId, threadId: active.threadId, already: true }
      if (active) return refused('already_running', active.kind === 'spec_task' ? `${asked.key} already runs here as a spec task.` : `${asked.key} is already starting here.`)
      const found = await this.workOf(workspace, asked, options.wholeStory === true)
      if ('ok' in found) return found
      work = found
    } catch (error) {
      if (error instanceof SpecsMcpError) return { ok: false, problem: error.problem }
      throw error
    }
    const { item, story } = work
    const refOf = (itemKey: string) => ({ workspaceId: workspace.id, organisation: item.organisation, key: itemKey })
    const running = work.keys.find(itemKey => this.activeRun(refOf(itemKey)))
    if (running) return refused('task_running', `${running} of this story already runs here.`, { key: running })
    if (this.desktop.threadsEnabled && !this.desktop.threadsEnabled()) return refused('threads_off', 'Threads is off in Settings → Workstreams.')

    const targets = await this.targetsFor(workspace, item)
    let target: WorkItemLocalTarget | undefined
    let folder: string | undefined
    if (options.projectId) {
      target = targets.find(t => t.projectId === options.projectId)
      if (!target) return refused('not_a_target', 'That project is not a checkout of the item\'s repository.')
    } else if (options.folder) {
      folder = options.folder
    } else if (targets.length === 1) {
      target = targets[0]
    } else if (targets.length === 0) {
      return refused('no_target', 'No project on this computer has the item\'s repository. Choose its folder.')
    } else {
      return refused('several_targets', 'Several projects have the item\'s repository. Choose one.')
    }
    const place = target?.folder ?? folder!
    const trusted = target ? target.trusted : (this.deps.trusted ?? isFolderTrusted)(place)
    if (!trusted) return refused('not_trusted', 'Trust the folder before a thread works in it.', { folder: place })

    const claims: Array<SpecsMcpToolOutput<'update_work_item_status'>> = []
    try {
      const held = options.takeOver ? null : await this.heldByOther(workspace, work)
      if (held) return { ok: false, problem: held }
      for (const itemKey of work.keys) claims.push(await this.claim(workspace, { key: itemKey, organisation: item.organisation }, options.takeOver === true))
    } catch (error) {
      if (error instanceof SpecsMcpError) return { ok: false, problem: error.problem }
      throw error
    }

    const runId = `desktop-${randomUUID().replace(/-/g, '')}`
    const repositories = itemRepositories(item)
    const repository = target?.repository ?? repositories[0] ?? ''
    const baseBranch = item.repositories.find(r => r.fullName.toLowerCase() === repository.toLowerCase())?.defaultBranch ?? undefined
    const waits = item.dependencies.filter(d => d.status !== 'done' && d.status !== 'canceled').map(d => d.key)
    const input: WorkItemThreadInput = {
      item: { id: item.id, key: item.key, url: item.url, runId },
      title: work.title,
      brief: item.brief,
      acceptance: item.acceptance,
      repository,
      ...(baseBranch ? { baseBranch } : {}),
      requestedBy: claims[0]?.assignee?.name?.trim() || 'The person at this computer',
      ...(waits.length ? { forcedWaits: waits } : {}),
      ...(options.openPullRequest === false ? { noPullRequest: true } : {}),
    }
    this.runs.add(...claims.map((claim, index): WorkItemRunRecord => ({
      runId: index === 0 ? runId : `desktop-${randomUUID().replace(/-/g, '')}`,
      ...refOf(claim.key),
      ...(index === 0 ? { itemId: item.id } : {}),
      kind: 'thread',
      projectId: target?.projectId ?? '',
      startedAt: new Date().toISOString(),
      lastStatus: claim.status,
      ...(story ? { story } : {}),
      ...(index > 0 ? { leadRunId: runId } : {}),
    })))
    const start = this.desktop.startThread ?? (async (id: string, request: StartWorkItemThreadRequest) => {
      const { getThreadsService } = await import('../threads/service')
      return getThreadsService().startWorkItemThread(id, request)
    })
    let result: StartWorkItemThreadResult
    try {
      result = await start(workspace.id, {
        ...(target ? { projectId: target.projectId } : { folder: place }),
        input,
        ...(options.openPullRequest === false ? { openPullRequest: false } : {}),
      })
    } catch (error) {
      this.runs.remove(runId)
      throw error
    }
    if (!result.ok) {
      this.runs.remove(runId)
      this.log('info', `${workspace.id} ${item.key}: thread refused (${result.code})`)
      return refused(result.code, result.message, result.code === 'folder_not_trusted' || result.code === 'folder_missing' ? { folder: place } : {})
    }
    for (const run of this.runs.ofThread(runId)) {
      this.runs.update(run.runId, r => {
        r.projectId = result.projectId
        r.threadId = result.threadId
      })
    }
    this.log('info', `${workspace.id} ${work.keys.join(', ')}: started as a thread (${runId})`)
    for (const itemKey of work.keys) this.changed(workspace.id, itemKey)
    return { ok: true, projectId: result.projectId, threadId: result.threadId }
  }

  /** **Start as a spec task**: the `tasks.md` task that links the item, in its project. */
  async startSpecTask(workspaceId: string, key: string, options: WorkItemStartOptions = {}): Promise<WorkItemStartResult> {
    const workspace = this.workspace(workspaceId)
    let item: GetItemOutput
    try {
      item = await this.readItem(workspace, key, options.organisation)
    } catch (error) {
      if (error instanceof SpecsMcpError) return { ok: false, problem: error.problem }
      throw error
    }
    const ref = { workspaceId: workspace.id, organisation: item.organisation, key: item.key }
    const targets = await this.targetsFor(workspace, item)
    const spec = this.specTaskOf(item, targets, options.projectId)
    if (!spec) return refused('no_spec_task', `No task in this computer's specs says _Item: ${item.key}_.`)

    const active = this.activeRun(ref)
    if (active?.kind === 'thread') return refused('already_running', `${item.key} already runs here as a thread.`)
    if (active?.kind === 'spec_task' && active.taskId) {
      const now = active.tasksMdPath ? specTaskStatus(active.tasksMdPath, active.taskId) : null
      if (now === 'queued' || now === 'in_progress') return { ok: true, projectId: active.projectId, specName: active.specName!, taskId: active.taskId, already: true }
      // Its run ended without finishing the task: a new run takes over
      this.runs.update(active.runId, r => {
        r.endedAt = new Date().toISOString()
      })
    }
    if (!this.desktop.runSpecTask) return refused('spec_run_failed', 'Spec tasks do not run on this server.')

    let claim: SpecsMcpToolOutput<'update_work_item_status'>
    try {
      claim = await this.claim(workspace, item, options.takeOver === true)
    } catch (error) {
      if (error instanceof SpecsMcpError) return { ok: false, problem: error.problem }
      throw error
    }
    const runId = `desktop-${randomUUID().replace(/-/g, '')}`
    this.runs.add({
      runId,
      workspaceId: workspace.id,
      organisation: item.organisation,
      key: item.key,
      itemId: item.id,
      kind: 'spec_task',
      projectId: spec.target.projectId,
      specName: spec.match.specName,
      taskId: spec.match.taskId,
      tasksMdPath: spec.match.tasksMdPath,
      startedAt: new Date().toISOString(),
      lastState: spec.match.status,
      lastStatus: claim.status,
    })
    try {
      await this.desktop.runSpecTask(workspace.id, spec.match.specName, { workingDirectory: spec.match.workingDirectory, taskId: spec.match.taskId })
    } catch (error) {
      this.runs.remove(runId)
      const message = error instanceof Error ? error.message : String(error)
      this.log('warn', `${workspace.id} ${item.key}: spec task did not start (${message})`)
      return refused('spec_run_failed', message)
    }
    this.log('info', `${workspace.id} ${item.key}: started as spec task ${spec.match.specName}/${spec.match.taskId} (${runId})`)
    this.changed(workspace.id, item.key)
    return { ok: true, projectId: spec.target.projectId, specName: spec.match.specName, taskId: spec.match.taskId }
  }

  // ─── What runs tell the cloud ─────────────────────────────────────────────

  /** HND-02's change of a work item thread (the desktop's own runs only). */
  threadChanged(change: WorkItemThreadChanged): Promise<void> {
    return this.sync.threadChanged(change)
  }

  /** A spec's `tasks.md` was written. */
  specTasksChanged(workspaceId: string, tasksMdPath: string): Promise<void> {
    return this.sync.specTasksChanged(workspaceId, tasksMdPath)
  }

  /** **Retry** on the item's page: what waits in the outbox, and a comment shown as Not sent. */
  async retry(workspaceId: string, key: string, organisation?: string): Promise<WorkItemsResult<{ sent: boolean }>> {
    const workspace = this.workspace(workspaceId)
    await this.outbox.flush({ workspaceId: workspace.id, now: true })
    const run = this.runs.all().reverse().find(r => r.workspaceId === workspace.id && r.key.toUpperCase() === key.toUpperCase() && (!organisation || r.organisation === organisation))
    if (run?.commentNotSent) {
      const result = await this.sync.retryComment(run)
      if (!result.ok) return { ok: false, problem: result.problem }
    }
    this.changed(workspace.id, key)
    const left = this.outbox.list(workspace.id).some(e => e.key.toUpperCase() === key.toUpperCase())
    return { ok: true, sent: !left }
  }

  /** The diagnostics export's counts (no keys or text). */
  diagnostics(): { syncCalls: number; outboxSize: number; outboxSends: number; activeRuns: number } {
    return { syncCalls: this.sync.syncCalls, outboxSize: this.outbox.size, outboxSends: this.outbox.sends, activeRuns: this.runs.active().length }
  }
}
