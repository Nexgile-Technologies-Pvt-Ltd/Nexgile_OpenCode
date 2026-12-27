/**
 * HND-03 steps 8 to 10 through `DesktopWorkItemsService` against the fake Specs MCP server (`fake-specs-cloud.ts`):
 * **Start as a thread** and **Start as a spec task**, what their runs tell the cloud, the manual-override rule and the
 * outbox. The threads service and the spec task runner are stubs; the client, the outbox and the runs file are real.
 *
 * - A whole story: every task that is left is claimed and goes with one thread; the pull request is linked on each, a comment
 *   is said once, and a task that a person moved keeps its status.
 * - Start claims the item (`in_progress`), then starts HND-02's thread with a `desktop-<32 hex>` run id; refusals that
 *   need the person (no target, several, not trusted) come before the claim; another person's item offers Take over.
 * - The thread's changes: In review with the PR linked, a "desktop run" comment when it finishes without one.
 * - **The manual-override rule**: once a person changed the status, the run sets none (links and comments still go).
 * - The cloud cut: the status and link wait in the outbox (no summary text in the file) and go once it answers.
 * - A comment that fails is Not sent, and Retry sends it with the thread's words.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NEXGILE_SPECS_SOURCE_SLUG } from '@nexgile/shared/cloud/config'
import { saveSourceConfig } from '@nexgile/shared/sources'
import type { StartWorkItemThreadRequest, WorkItemThreadNow } from '@nexgile/shared/threads/work-items'
import type { WorkItemThreadChanged } from '../../threads/work-item-events'
import { DesktopWorkItemsService } from '../desktop-service'
import { WorkItemsOutbox } from '../outbox'
import { WorkItemRunsStore } from '../runs'
import { SpecsMcpClient, type SpecsWorkspace } from '../specs-mcp-client'
import { DANA, FakeSpecsCloud, ME } from './fake-specs-cloud'
import { serveFakeSpecsCloud } from './serve-fake-specs-cloud'

let cloud: FakeSpecsCloud
let address = ''
let stop: () => void
let root: string
let workspace: SpecsWorkspace
let logs: string[]
let starts: StartWorkItemThreadRequest[]
let thread: WorkItemThreadNow | null
let folders: Array<{ id: string; name: string; folder: string }>
let origins: Record<string, string>
let untrusted: Set<string>
let specRuns: Array<{ specName: string; taskId: string; workingDirectory: string }>

function writeSource(): void {
  saveSourceConfig(root, {
    id: 'nexgile-specs_test',
    name: 'Nexgile Specs',
    slug: NEXGILE_SPECS_SOURCE_SLUG,
    enabled: true,
    provider: 'nexgile',
    type: 'mcp',
    mcp: { transport: 'http', url: `${address}/mcp`, authType: 'oauth', scopes: ['specs:read', 'specs:write'], oauthClientId: 'nexgile-desktop-cloud' },
    isAuthenticated: true,
    connectionStatus: 'connected',
    createdAt: 1,
    updatedAt: 1,
  })
}

function makeService(): DesktopWorkItemsService {
  const log = { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(m) }
  return new DesktopWorkItemsService({
    client: new SpecsMcpClient({ token: async () => 'ngat_mcp_1', notAllowed: () => null, log }),
    outbox: new WorkItemsOutbox({ path: join(root, 'work-items-outbox.json'), log, firstRetryMs: 60_000 }),
    runs: new WorkItemRunsStore({ path: join(root, 'work-items-runs.json') }),
    workspace: id => (id === workspace.id ? workspace : null),
    projects: () => folders,
    originOf: async folder => origins[folder] ?? null,
    trusted: folder => !untrusted.has(folder),
    threadsEnabled: () => true,
    startThread: async (_workspaceId, request) => {
      starts.push(request)
      return { ok: true, projectId: request.projectId ?? 'project-new', threadId: `thread-${starts.length}` }
    },
    threadNow: () => thread,
    runSpecTask: async (_workspaceId, specName, input) => {
      specRuns.push({ specName, ...input })
    },
    log,
  })
}

/** HND-02's change of the started thread (as `WorkItemThreadEvents` hands it over). */
function change(service: DesktopWorkItemsService, state: WorkItemThreadChanged['state'], extra: Partial<WorkItemThreadChanged> = {}): Promise<void> {
  const run = service.runs.all().at(-1)!
  return service.threadChanged({ workspaceId: workspace.id, projectId: run.projectId, runId: run.runId, threadId: run.threadId!, state, spentUsd: 0, at: new Date().toISOString(), ...extra })
}

const writes = () => cloud.calls.filter(c => c.name === 'update_work_item_status').map(c => c.args.status)

beforeAll(() => {
  const served = serveFakeSpecsCloud()
  cloud = served.cloud
  address = served.address
  stop = served.stop
})

afterAll(() => stop())

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hnd03-sync-'))
  workspace = { id: 'ws-sync', rootPath: root }
  writeSource()
  const fresh = new FakeSpecsCloud()
  cloud.items = fresh.items
  cloud.validTokens.clear()
  cloud.validTokens.add('ngat_mcp_1')
  cloud.httpQueue.length = 0
  cloud.calls.length = 0
  cloud.comments.length = 0
  cloud.pullRequests.length = 0
  cloud.activeRuns.clear()
  logs = []
  starts = []
  thread = null
  specRuns = []
  const web = join(root, 'web')
  mkdirSync(web)
  folders = [{ id: 'project-web', name: 'web', folder: web }]
  origins = { [web]: 'https://github.com/acme/web.git' }
  untrusted = new Set()
  return () => rmSync(root, { recursive: true, force: true })
})

describe('Start as a thread', () => {
  it("claims the item, starts HND-02's thread with a desktop run id, and a second press shows that thread", async () => {
    const service = makeService()
    try {
      const started = await service.startThread(workspace.id, 'NEX-2')
      expect(started).toEqual({ ok: true, projectId: 'project-web', threadId: 'thread-1' })
      expect(cloud.item('NEX-2')).toMatchObject({ status: 'in_progress', assignee: ME })
      expect(writes()).toEqual(['in_progress'])
      const request = starts[0]!
      expect(request.projectId).toBe('project-web')
      expect(request.input).toMatchObject({
        item: { key: 'NEX-2', url: expect.stringContaining('/specs/items/NEX-2') },
        title: 'Add a health check',
        repository: 'acme/web',
        baseBranch: 'main',
        requestedBy: ME.name,
      })
      expect(request.input!.item.runId).toMatch(/^desktop-[0-9a-f]{32}$/)
      expect(request.input!.noPullRequest).toBeUndefined()

      thread = { state: 'queued' }
      expect(await service.startThread(workspace.id, 'NEX-2')).toEqual({ ok: true, projectId: 'project-web', threadId: 'thread-1', already: true })
      expect(starts.length).toBe(1)
      const page = await service.get(workspace.id, 'NEX-2')
      if (!page.ok) throw new Error('not ok')
      expect(page.run).toMatchObject({ kind: 'thread', projectId: 'project-web', threadId: 'thread-1' })
    } finally {
      await service.close()
    }
  })

  it('asks the person before claiming: no target, several, an untrusted folder; Threads off', async () => {
    const service = makeService()
    try {
      folders = []
      expect(await service.startThread(workspace.id, 'NEX-2')).toMatchObject({ ok: false, refused: { code: 'no_target' } })
      const a = join(root, 'a')
      const b = join(root, 'b')
      folders = [{ id: 'pa', name: 'a', folder: a }, { id: 'pb', name: 'b', folder: b }]
      origins = { [a]: 'git@github.com:acme/web.git', [b]: 'https://github.com/ACME/Web' }
      expect(await service.startThread(workspace.id, 'NEX-2')).toMatchObject({ ok: false, refused: { code: 'several_targets' } })
      untrusted.add(b)
      expect(await service.startThread(workspace.id, 'NEX-2', { projectId: 'pb' })).toEqual({ ok: false, refused: { code: 'not_trusted', message: expect.any(String), folder: b } })
      expect(await service.startThread(workspace.id, 'NEX-2', { folder: join(root, 'chosen') })).toMatchObject({ ok: true, projectId: 'project-new' })
      expect(starts[0]).toMatchObject({ folder: join(root, 'chosen') })
      // Only the start that went ahead claimed the item
      expect(writes()).toEqual(['in_progress'])
    } finally {
      await service.close()
    }
  })

  it("says who has another person's item and starts nothing; Take over reassigns it, then starts", async () => {
    const service = makeService()
    try {
      origins[folders[0]!.folder] = 'https://github.com/acme/specs-demo.git'
      const refused = await service.startThread(workspace.id, 'NEX-3')
      expect(refused).toMatchObject({ ok: false, problem: { code: 'tool', toolCode: 'assigned_to_other', details: { assignee: DANA } } })
      expect(starts).toEqual([])
      expect(service.runs.all()).toEqual([])

      expect(await service.startThread(workspace.id, 'NEX-3', { takeOver: true })).toMatchObject({ ok: true })
      expect(cloud.item('NEX-3').assignee).toEqual(ME)
      expect(cloud.callsOf('update_work_item_status').at(-1)).toMatchObject({ item: 'NEX-3', status: 'in_progress', takeOver: true })
    } finally {
      await service.close()
    }
  })
})

describe('Start the whole story', () => {
  const PR = { url: 'https://github.com/acme/specs-demo/pull/21', number: 21, state: 'open' as const }
  const atDemo = () => {
    origins[folders[0]!.folder] = 'https://github.com/acme/specs-demo.git'
  }
  /** A change of the thread that was started first. */
  const threadSays = (service: DesktopWorkItemsService, state: WorkItemThreadChanged['state'], extra: Partial<WorkItemThreadChanged> = {}) => {
    const lead = service.runs.all().find(run => !run.leadRunId)!
    return service.threadChanged({ workspaceId: workspace.id, projectId: lead.projectId, runId: lead.runId, threadId: lead.threadId!, state, spentUsd: 0, at: new Date().toISOString(), ...extra })
  }
  const statuses = () => ['NEX-6', 'NEX-7', 'NEX-8'].map(key => cloud.item(key).status)

  it('one thread for the tasks that are left, asked for with any of them; each task shows it, and all move together', async () => {
    const service = makeService()
    try {
      atDemo()
      expect(await service.startThread(workspace.id, 'NEX-8', { wholeStory: true })).toEqual({ ok: true, projectId: 'project-web', threadId: 'thread-1' })
      expect(cloud.callsOf('update_work_item_status').map(call => [call.item, call.status])).toEqual([['NEX-6', 'in_progress'], ['NEX-8', 'in_progress']])
      expect(starts).toHaveLength(1)
      expect(starts[0]!.input).toMatchObject({ item: { key: 'NEX-6' }, title: 'A monitor asks whether the service is up', repository: 'acme/specs-demo', acceptance: ['NEX-6: NEX-6 works', 'NEX-6: The tests pass', 'NEX-8: NEX-8 works', 'NEX-8: The tests pass'] })
      expect(starts[0]!.input!.brief).toContain('The tasks: NEX-6, NEX-8.')

      thread = { state: 'working' }
      for (const key of ['NEX-6', 'NEX-8']) {
        const page = await service.get(workspace.id, key)
        if (!page.ok) throw new Error('not ok')
        expect(page.run).toMatchObject({ threadId: 'thread-1', story: { title: 'A monitor asks whether the service is up', keys: ['NEX-6', 'NEX-8'] } })
        expect(page.item.story?.tasks.map(task => [task.key, task.status])).toEqual([['NEX-6', 'in_progress'], ['NEX-7', 'done'], ['NEX-8', 'in_progress']])
      }
      expect(await service.startThread(workspace.id, 'NEX-8')).toMatchObject({ ok: true, threadId: 'thread-1', already: true })

      await threadSays(service, 'working')
      await threadSays(service, 'blocked', { summary: 'Which port?' })
      expect(statuses()).toEqual(['blocked', 'done', 'in_progress'])
      await threadSays(service, 'working')
      await threadSays(service, 'finished', { pr: PR })
      expect(statuses()).toEqual(['in_review', 'done', 'in_review'])
      expect(cloud.pullRequests).toEqual([{ key: 'NEX-6', url: PR.url }, { key: 'NEX-8', url: PR.url }])
      await threadSays(service, 'resolved')
      expect(service.runs.active()).toEqual([])
    } finally {
      await service.close()
    }
  })

  it('what the thread says is said once; a task that a person moved keeps its status', async () => {
    const service = makeService()
    try {
      atDemo()
      await service.startThread(workspace.id, 'NEX-6', { wholeStory: true })
      await threadSays(service, 'working')
      cloud.change('NEX-8', { status: 'ready' })
      await threadSays(service, 'finished', { pr: PR })
      expect(statuses()).toEqual(['in_review', 'done', 'ready'])
      expect(service.runs.all().map(run => run.statusSetByPeople ?? false)).toEqual([false, true])
      await threadSays(service, 'failed', { summary: 'The tests do not start.' })
      expect(cloud.comments.map(comment => comment.key)).toEqual(['NEX-6'])
    } finally {
      await service.close()
    }
  })

  it("a task of somebody else: nothing is claimed until it is taken over; one that runs by itself is named", async () => {
    const service = makeService()
    try {
      atDemo()
      expect(await service.startThread(workspace.id, 'NEX-10', { wholeStory: true })).toMatchObject({ ok: false, problem: { code: 'tool', toolCode: 'assigned_to_other', details: { assignee: DANA } } })
      expect(writes()).toEqual([])
      expect(service.runs.all()).toEqual([])
      expect(await service.startThread(workspace.id, 'NEX-10', { wholeStory: true, takeOver: true })).toMatchObject({ ok: true })
      expect(cloud.item('NEX-12').assignee).toEqual(ME)

      await service.startThread(workspace.id, 'NEX-6')
      thread = { state: 'working' }
      expect(await service.startThread(workspace.id, 'NEX-8', { wholeStory: true })).toMatchObject({ ok: false, refused: { code: 'task_running', key: 'NEX-6' } })
      for (const key of ['NEX-6', 'NEX-8']) cloud.change(key, { status: 'done' })
      thread = null
      expect(await service.startThread(workspace.id, 'NEX-8', { wholeStory: true })).toMatchObject({ ok: false, refused: { code: 'story_done' } })
    } finally {
      await service.close()
    }
  })

  it('a start that the threads service refuses leaves no run of any task', async () => {
    const service = makeService()
    try {
      atDemo()
      const refusing = new DesktopWorkItemsService({ client: service.client, runs: service.runs, outbox: service.outbox, workspace: () => workspace, projects: () => folders, originOf: async folder => origins[folder] ?? null, trusted: () => true, startThread: async () => ({ ok: false, code: 'daily_cap', message: 'Enough for today.' }) })
      expect(await refusing.startThread(workspace.id, 'NEX-6', { wholeStory: true })).toMatchObject({ ok: false, refused: { code: 'daily_cap' } })
      expect(service.runs.all()).toEqual([])
    } finally {
      await service.close()
    }
  })
})

describe("what the run's thread tells the item", () => {
  it('In review with the pull request linked; working again sends nothing twice', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'queued')
      await change(service, 'working')
      expect(writes()).toEqual(['in_progress'])
      await change(service, 'finished', { pr: { url: 'https://github.com/acme/web/pull/12', number: 12, state: 'open' }, summary: 'Added /health.' })
      expect(writes()).toEqual(['in_progress', 'in_review'])
      expect(cloud.item('NEX-2').status).toBe('in_review')
      expect(cloud.pullRequests).toEqual([{ key: 'NEX-2', url: 'https://github.com/acme/web/pull/12' }])
      expect(cloud.comments).toEqual([])
      // The same change again (a restart reads it once more): nothing new
      await change(service, 'finished', { pr: { url: 'https://github.com/acme/web/pull/12', number: 12, state: 'open' } })
      expect(cloud.pullRequests.length).toBe(1)
      expect(writes()).toEqual(['in_progress', 'in_review'])
      await change(service, 'resolved')
      expect(service.runs.all()[0]!.endedAt).toBeString()
      // Its thread resolved: a new press starts a new run
      expect(await service.startThread(workspace.id, 'NEX-2')).toMatchObject({ ok: true, threadId: 'thread-2' })
    } finally {
      await service.close()
    }
  })

  it('finished without a pull request: a comment from the desktop run, and nothing for another run id', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'working')
      await change(service, 'finished', { summary: 'Nothing to change: the check exists.' })
      expect(cloud.comments).toEqual([{ key: 'NEX-2', body: 'The desktop run finished without a pull request: Nothing to change: the check exists.' }])
      // A cloud run's thread on the same computer is not this run's
      await service.threadChanged({ workspaceId: workspace.id, projectId: 'p', runId: 'run_cloud_1', threadId: 't', state: 'failed', spentUsd: 0, at: '' })
      expect(cloud.comments.length).toBe(1)
    } finally {
      await service.close()
    }
  })

  it('the manual-override rule: once a person changed the status, the run sets none', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'working')
      // A person moves it back on the web
      cloud.change('NEX-2', { status: 'ready' })
      await change(service, 'finished', { pr: { url: 'https://github.com/acme/web/pull/13', number: 13, state: 'open' } })
      expect(cloud.item('NEX-2').status).toBe('ready')
      expect(writes()).toEqual(['in_progress'])
      // The link still goes
      expect(cloud.pullRequests).toEqual([{ key: 'NEX-2', url: 'https://github.com/acme/web/pull/13' }])
      expect(service.runs.all()[0]!.statusSetByPeople).toBe(true)
      expect(logs.some(l => l.includes('a person set it, so the run sets no status any more'))).toBe(true)
      // Blocked, then working again: still nothing
      await change(service, 'blocked', { summary: 'Needs a key.' })
      await change(service, 'working')
      expect(writes()).toEqual(['in_progress'])
      thread = { state: 'working' }
      const page = await service.get(workspace.id, 'NEX-2')
      if (!page.ok) throw new Error('not ok')
      expect(page.run?.statusSetByPeople).toBe(true)
    } finally {
      await service.close()
    }
  })

  it('blocked sends its reason; a status the run set itself is not taken for a person\'s', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'working')
      await change(service, 'blocked', { summary: 'Needs the API key from Dana.' })
      expect(cloud.item('NEX-2')).toMatchObject({ status: 'blocked', blockedReason: 'Needs the API key from Dana.' })
      await change(service, 'working')
      expect(writes()).toEqual(['in_progress', 'blocked', 'in_progress'])
      expect(service.runs.all()[0]!.statusSetByPeople).toBeUndefined()
    } finally {
      await service.close()
    }
  })

  it('an item gone from the cloud stops the run', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      cloud.items = cloud.items.filter(item => item.key !== 'NEX-2')
      await change(service, 'finished', { pr: { url: 'https://github.com/acme/web/pull/14', number: 14, state: 'open' } })
      expect(service.runs.all()[0]!.gone).toBe(true)
      await change(service, 'failed')
      expect(cloud.comments).toEqual([])
    } finally {
      await service.close()
    }
  })
})

describe('the cloud cut off', () => {
  it('keeps the status and link in the outbox (no text), and sends them once the cloud answers', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'working')
      // Unreachable for the next calls (the link, then the read before the status)
      cloud.queueHttp({ status: 503, code: 'mcp_disabled', retryAfter: '60' }, { status: 503, code: 'mcp_disabled', retryAfter: '60' })
      const summary = 'Added the health check with the secret word swordfish.'
      await change(service, 'finished', { pr: { url: 'https://github.com/acme/web/pull/15', number: 15, state: 'open' }, summary })
      expect(cloud.item('NEX-2').status).toBe('in_progress')
      const entries = service.outbox.list()
      expect(entries.map(e => e.kind).sort()).toEqual(['link_pr', 'status'])
      const raw = readFileSync(service.outbox.path, 'utf-8')
      expect(raw).not.toContain('swordfish')
      expect(raw).not.toContain('health check')

      thread = { state: 'finished' }
      let page = await service.get(workspace.id, 'NEX-2')
      // The read worked: what waited went at once
      await service.outbox.flush()
      expect(cloud.item('NEX-2').status).toBe('in_review')
      expect(cloud.pullRequests).toEqual([{ key: 'NEX-2', url: 'https://github.com/acme/web/pull/15' }])
      expect(service.outbox.size).toBe(0)
      expect(existsSync(service.outbox.path)).toBe(false)
      page = await service.get(workspace.id, 'NEX-2')
      if (!page.ok) throw new Error('not ok')
      expect(page.queued).toBeUndefined()
    } finally {
      await service.close()
    }
  })

  it('Set status while the cloud is off waits in the outbox and reaches it later; sign-out deletes the file', async () => {
    const service = makeService()
    try {
      cloud.queueHttp({ status: 503, code: 'mcp_disabled', retryAfter: '60' })
      expect(await service.setStatus(workspace.id, 'NEX-1', 'in_review')).toEqual({ ok: true, status: 'in_review', queued: true })
      expect(service.outbox.queuedStatus({ workspaceId: workspace.id, key: 'NEX-1' })).toBe('in_review')
      const page = await service.get(workspace.id, 'NEX-1')
      if (!page.ok) throw new Error('not ok')
      expect(page.queued).toEqual({ status: 'in_review' })
      await service.outbox.flush()
      expect(cloud.item('NEX-1').status).toBe('in_review')
      expect(service.outbox.size).toBe(0)

      cloud.queueHttp({ status: 429, code: 'rate_limited', retryAfter: '30' })
      expect(await service.setStatus(workspace.id, 'NEX-1', 'in_progress')).toMatchObject({ queued: true })
      expect(existsSync(service.outbox.path)).toBe(true)
      await service.signedOut(workspace.id)
      expect(existsSync(service.outbox.path)).toBe(false)
    } finally {
      await service.close()
    }
  })

  it('a comment that fails is Not sent, and Retry sends it with the thread\'s words', async () => {
    const service = makeService()
    try {
      await service.startThread(workspace.id, 'NEX-2')
      await change(service, 'working')
      cloud.queueHttp({ status: 503, code: 'mcp_disabled', retryAfter: '60' })
      await change(service, 'failed', { summary: 'The tests do not start.' })
      expect(cloud.comments).toEqual([])
      expect(service.runs.all()[0]!.commentNotSent).toBe('failed')
      expect(service.outbox.size).toBe(0)
      thread = { state: 'failed', summary: 'The tests do not start.' }
      const page = await service.get(workspace.id, 'NEX-2')
      if (!page.ok) throw new Error('not ok')
      expect(page.run?.pending).toEqual({ commentNotSent: true })

      expect(await service.retry(workspace.id, 'NEX-2')).toEqual({ ok: true, sent: true })
      expect(cloud.comments).toEqual([{ key: 'NEX-2', body: 'The desktop run failed: The tests do not start.' }])
      expect(service.runs.all()[0]!.commentNotSent).toBeUndefined()
    } finally {
      await service.close()
    }
  })
})

describe('Start as a spec task', () => {
  it("is offered only with an _Item: line; its task's statuses set In progress, then In review", async () => {
    const service = makeService()
    try {
      const folder = folders[0]!.folder
      origins[folder] = 'https://github.com/acme/specs-demo.git'
      const dir = join(folder, '.nexgile', 'specs', 'demo')
      mkdirSync(dir, { recursive: true })
      const tasksMd = join(dir, 'tasks.md')
      writeFileSync(tasksMd, '- [ ] 1. Add the greeting\n  - _Item: NEX-4_\n')

      const nex4 = await service.get(workspace.id, 'NEX-4')
      if (!nex4.ok) throw new Error('not ok')
      expect(nex4.specTask).toEqual({ projectId: 'project-web', specName: 'demo', taskId: '1', title: 'Add the greeting', workingDirectory: folder })
      const nex1 = await service.get(workspace.id, 'NEX-1')
      if (!nex1.ok) throw new Error('not ok')
      expect(nex1.specTask).toBeUndefined()
      expect(await service.startSpecTask(workspace.id, 'NEX-1')).toMatchObject({ ok: false, refused: { code: 'no_spec_task' } })

      expect(await service.startSpecTask(workspace.id, 'NEX-4')).toEqual({ ok: true, projectId: 'project-web', specName: 'demo', taskId: '1' })
      expect(specRuns).toEqual([{ specName: 'demo', taskId: '1', workingDirectory: folder }])
      expect(cloud.item('NEX-4').status).toBe('in_progress')

      // The task runner marks it running, then done
      writeFileSync(tasksMd, '- [-] 1. Add the greeting\n  - _Item: NEX-4_\n')
      await service.specTasksChanged(workspace.id, tasksMd)
      expect(writes()).toEqual(['in_progress'])
      expect(await service.startSpecTask(workspace.id, 'NEX-4')).toMatchObject({ ok: true, already: true })
      writeFileSync(tasksMd, '- [x] 1. Add the greeting\n  - _Item: NEX-4_\n')
      await service.specTasksChanged(workspace.id, tasksMd)
      expect(writes()).toEqual(['in_progress', 'in_review'])
      expect(cloud.item('NEX-4').status).toBe('in_review')
      expect(service.runs.all()[0]!.endedAt).toBeString()
    } finally {
      await service.close()
    }
  })
})
