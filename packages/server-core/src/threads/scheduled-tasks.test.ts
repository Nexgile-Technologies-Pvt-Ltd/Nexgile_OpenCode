/**
 * THR-20 (#161): scheduled tasks in a project that runs threads.
 *
 * - "Every weekday at 9, check the dependency audit" in the project chat: the coordinator makes the
 *   task with `schedule_task`, the same automations.json entry the Scheduled tasks tab makes, and
 *   says it in words with its next run.
 * - A run (its time, Run now, a wake link) starts a thread titled with the task's name and the
 *   run's date; Run now leaves the task's next run where it was.
 * - A wake link carries a token kept in the project's records; with it a script starts a run, and
 *   the task's history says a script's wake link started it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { readProjectChat, readThreadsIndex, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { parseWakeLink } from '@nexgile/shared/threads/scheduled-tasks'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import type { ScheduleTaskToolResult } from '@nexgile/session-tools-core'
import { SessionManager, type SessionCompletionEvent } from '../sessions/SessionManager'
import { setSessionRuntimeHooks, sessionRuntimeHooks } from '../sessions/session-manager/runtime'
import { nobodySince } from '../sessions/session-manager/turn-persons'
import { ProjectCoordinator, type CoordinatorSessions } from './coordinator'
import { localTimeZone, nextRunOf, runScheduleTool, scheduleTaskRow } from './schedule-tool'
import { OWNER_SETTINGS_REFUSAL } from '@nexgile/shared/agent/owner-settings-guard'
import { authorOf } from '../handlers/message-author'
import { ThreadsService } from './service'
import { reportFromTool } from './runner'

let dir: string
let root: string
let folder: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thr20-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
})
afterEach(() => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Adds a workspace for `root` and points `root` at where the workspace keeps its data: a new
 * workspace's data lives in `<folder>/.nexgile` (resolveWorkspaceRoot), and the project, its
 * threads and automations.json must be written there for the app to find them.
 */
function workspaceAtRoot(name: string): ReturnType<typeof addWorkspace> {
  const workspace = addWorkspace({ name, rootPath: root })
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  return workspace
}

function automations(): { automations?: Record<string, Array<Record<string, unknown>>> } {
  const path = resolveAutomationsConfigPath(root)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : {}
}

function history(): Array<Record<string, unknown>> {
  const path = join(root, 'automations-history.jsonl')
  return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
}

/** A project task as the Scheduled tasks tab makes it. */
function writeTask(projectId: string, over: Record<string, unknown> = {}): string {
  const id = `task${Math.random().toString(36).slice(2, 8)}`
  const config = automations()
  const scheduled = ((config.automations ??= {}).SchedulerTick ??= [])
  scheduled.push({ id, name: 'Dependency audit', cron: '0 9 * * 1-5', projectId, actions: [{ type: 'prompt', prompt: 'Check the dependency audit.' }], ...over })
  mkdirSync(root, { recursive: true })
  writeFileSync(resolveAutomationsConfigPath(root), JSON.stringify(config, null, 2))
  return id
}

describe('schedule_task from the project chat (THR-20)', () => {
  /** A coordinator whose fake model answers each wake with `script`. */
  function coordinatorWith(script: (sessionId: string) => Promise<string>) {
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    let n = 0
    const sessions = {
      createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `coord-${++n}` }) as never,
      getSession: async () => null,
      sendMessage: async (sessionId: string) => {
        const text = await script(sessionId)
        for (const l of [...complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText: text })
      },
      onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { complete.add(l); return () => { complete.delete(l) } },
      onSessionActivity: () => () => {},
    } as unknown as CoordinatorSessions
    const coordinator: ProjectCoordinator = new ProjectCoordinator(
      { sessions, settings: () => DEFAULT_THREADS_SETTINGS, changed: () => {}, isFolderTrusted: () => true },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
    return coordinator
  }

  it('"Every weekday at 9, check the dependency audit" makes a task, shown in words with its next run', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    let result: ScheduleTaskToolResult | undefined
    const coordinator = coordinatorWith(async (sessionId) => {
      // The model reads the person's words and calls schedule_task with the reference's fields.
      result = await coordinator.toolCallbacksFor(sessionId)!.scheduleTask!({
        action: 'create', name: 'Dependency audit', instructions: 'Check the dependency audit and list what to update first.', schedule: 'weekdays', time: '09:00',
      })
      return `Done: ${result.message}`
    })
    coordinator.postMessage('ws', project.slug, 'Every weekday at 9, check the dependency audit')
    await coordinator.idle('ws', project.id)

    const [task] = automations().automations!.SchedulerTick!
    // The same entry the Scheduled tasks tab makes: it lists it in words with its next run.
    expect(task).toMatchObject({ name: 'Dependency audit', cron: '0 9 * * 1-5', projectId: project.id, actions: [{ type: 'prompt', prompt: 'Check the dependency audit and list what to update first.' }] })
    expect(task!.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(task!.enabled).toBeUndefined()
    const zone = String(task!.timezone)
    expect(result!.task).toMatchObject({ id: task!.id, schedule: `Every weekday at 09:00 (${zone})`, state: 'on' })
    const next = nextRunOf(task!)!
    expect([1, 2, 3, 4, 5]).toContain(new Date(next).getDay())
    expect(new Date(next).getHours()).toBe(9)
    expect(result!.message).toContain(`Every weekday at 09:00 (${zone}). Next run: `)
    expect(result!.task!.nextRun).toEndWith(`, 09:00 (${zone})`)
    // The coordinator tells the person.
    expect(readProjectChat(root, project.slug).at(-1)).toMatchObject({ kind: 'coordinator_message', text: expect.stringContaining('Every weekday at 09:00') })
  })

  it('in a cloud workspace, makes one only when its owner alone asked (#1116)', async () => {
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      const project = createProject(root, { name: 'Shop', workingDirectory: folder })
      const answers: string[] = []
      const coordinator = coordinatorWith(async (sessionId) => {
        const tools = coordinator.toolCallbacksFor(sessionId)!
        const made = await tools.scheduleTask!({ action: 'create', name: 'Audit', instructions: 'Check it.', schedule: 'daily', time: '09:00' }).then(() => 'made', (error: Error) => error.message)
        const listed = await tools.scheduleTask!({ action: 'list' }).then(r => r.tasks!.length)
        answers.push(`${made} ${listed}`)
        return 'Done.'
      })
      const person = (id: string, role: 'owner' | 'editor') => authorOf({ sub: id, orgId: 'org', workspaceId: 'ws', role, name: id, kind: 'person', tokenId: 't' })
      for (const author of [person('sched-ben', 'editor'), undefined, person('sched-ana', 'owner')]) {
        coordinator.postMessage('ws', project.slug, 'Every day at 9, check the audit', [], undefined, author)
        await coordinator.idle('ws', project.id)
      }
      expect(answers).toEqual([`${OWNER_SETTINGS_REFUSAL} 0`, `${OWNER_SETTINGS_REFUSAL} 0`, 'made 1'])
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
    }
  })

  it('numbers a name the project has, lists only its own tasks, and updates, pauses, resumes and deletes them', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const other = createProject(root, { name: 'Blog' })
    writeTask(other.id)
    const create = () => runScheduleTool(root, project.id, { action: 'create', name: 'Nightly test run', instructions: 'Run the tests.', schedule: 'daily', time: '02:00' })
    const first = await create()
    const second = await create()
    const zone = localTimeZone()!
    expect(first.task!.name).toBe('Nightly test run')
    expect(second.task!.name).toBe('Nightly test run (2)')

    const listed = await runScheduleTool(root, project.id, { action: 'list' })
    expect(listed.tasks!.map(t => t.name)).toEqual(['Nightly test run', 'Nightly test run (2)'])

    // update changes only what it is given; the id, project and the rest stay.
    const updated = await runScheduleTool(root, project.id, { action: 'update', task_id: first.task!.id, schedule: 'weekly', day: 'friday', time: '17:30' })
    expect(updated.task).toMatchObject({ id: first.task!.id, name: 'Nightly test run', schedule: `Every Friday at 17:30 (${zone})`, instructions: 'Run the tests.' })
    const renamed = await runScheduleTool(root, project.id, { action: 'update', task_id: first.task!.id, instructions: 'Run every test.' })
    expect(renamed.task).toMatchObject({ schedule: `Every Friday at 17:30 (${zone})`, instructions: 'Run every test.' })

    expect((await runScheduleTool(root, project.id, { action: 'pause', task_id: first.task!.id })).task).toMatchObject({ state: 'off', nextRun: 'none (it is off)' })
    expect(automations().automations!.SchedulerTick!.find(m => m.id === first.task!.id)!.enabled).toBe(false)
    expect((await runScheduleTool(root, project.id, { action: 'resume', task_id: first.task!.id })).task!.state).toBe('on')
    expect(automations().automations!.SchedulerTick!.find(m => m.id === first.task!.id)!.enabled).toBeUndefined()

    expect((await runScheduleTool(root, project.id, { action: 'delete', task_id: second.task!.id })).message).toContain('The threads it started stay')
    expect(automations().automations!.SchedulerTick!.map(m => m.projectId)).toEqual([other.id, project.id])
  })

  it('AUT-2: a task without times of its own says so, and keeps it when its instructions change', async () => {
    const project = createProject(root, { name: 'Shop' })
    const path = resolveAutomationsConfigPath(root)
    const matcher = { id: 'only-starts', projectId: project.id, name: 'Look at the alarm', timezone: 'Europe/Berlin', actions: [{ type: 'prompt', prompt: 'Look.' }] }
    writeFileSync(path, JSON.stringify({ version: 2, automations: { SchedulerTick: [matcher] } }))
    const said = { schedule: 'Only when something starts it', state: 'on', nextRun: 'none (it has no times of its own)' }
    expect((await runScheduleTool(root, project.id, { action: 'list' })).tasks).toEqual([expect.objectContaining(said)])
    expect((await runScheduleTool(root, project.id, { action: 'update', task_id: 'only-starts', instructions: 'Look again.' })).task).toMatchObject({ ...said, instructions: 'Look again.' })
    expect((await runScheduleTool(root, project.id, { action: 'update', task_id: 'only-starts', schedule: 'daily', time: '09:00' })).task!.schedule).toStartWith('Every day at 09:00')
  })

  it('a time is by the clock of the person who asks, or of the zone that they name, and a task keeps its zone when it changes', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const answers: string[] = []
    let ask: (tools: NonNullable<ReturnType<ProjectCoordinator['toolCallbacksFor']>>) => Promise<ScheduleTaskToolResult>
    const coordinator = coordinatorWith(async (sessionId) => {
      answers.push((await ask(coordinator.toolCallbacksFor(sessionId)!)).message)
      return 'Done.'
    })
    const says = async (id: string, timeZone: string | undefined, what: typeof ask) => {
      ask = what
      const author = authorOf({ sub: id, orgId: 'org', workspaceId: 'ws', role: 'owner', name: id, kind: 'person', tokenId: 't', ...(timeZone ? { timeZone } : {}) })
      coordinator.postMessage('ws', project.slug, 'Every day at 9, check the audit', [], undefined, author)
      await coordinator.idle('ws', project.id)
      return automations().automations!.SchedulerTick!
    }
    const daily = { action: 'create', instructions: 'Check it.', schedule: 'daily', time: '09:00' } as const
    await says('clock-aroha', 'Pacific/Auckland', tools => tools.scheduleTask!({ ...daily, name: 'Auckland' }))
    await says('clock-lee', 'America/Los_Angeles', tools => tools.scheduleTask!({ ...daily, name: 'For the team in India', time_zone: 'Asia/Calcutta' }))
    const made = await says('clock-old-app', undefined, tools => tools.scheduleTask!({ ...daily, name: 'Here' }))
    expect(made.map(({ cron, timezone }) => `${cron} ${timezone}`)).toEqual(['0 9 * * * Pacific/Auckland', '0 9 * * * Asia/Kolkata', `0 9 * * * ${localTimeZone()}`])
    expect(answers[0]).toContain('Every day at 09:00 (Pacific/Auckland). Next run: ')
    expect(answers[0]).toContain(', 09:00 (Pacific/Auckland).')

    // Lee, in Los Angeles, moves the task of Auckland by an hour: it stays Auckland's
    const id = String(made[0]!.id)
    const moved = await says('clock-lee', 'America/Los_Angeles', tools => tools.scheduleTask!({ action: 'update', task_id: id, schedule: 'daily', time: '10:00' }))
    expect(moved[0]).toMatchObject({ cron: '0 10 * * *', timezone: 'Pacific/Auckland' })
    const named = await says('clock-lee', 'America/Los_Angeles', tools => tools.scheduleTask!({ action: 'update', task_id: id, schedule: 'once', at: '2099-07-01T10:00', time_zone: 'Europe/London' }))
    expect(named[0]).toMatchObject({ runAt: '2099-07-01T09:00:00.000Z', timezone: 'Europe/London' })
    // Its words alone: everything else as it was
    const reworded = await says('clock-aroha', 'Pacific/Auckland', tools => tools.scheduleTask!({ action: 'update', task_id: id, instructions: 'Check it twice.' }))
    expect(reworded[0]).toMatchObject({ runAt: '2099-07-01T09:00:00.000Z', timezone: 'Europe/London' })

    await expect(runScheduleTool(root, project.id, { ...daily, name: 'x', time_zone: 'Mars/Olympus' })).rejects.toThrow('There is no time zone "Mars/Olympus"')
    await expect(runScheduleTool(root, project.id, { action: 'update', task_id: id, time_zone: 'Asia/Kolkata' })).rejects.toThrow('give schedule and its fields too')
  })

  it('tells the times of a task of another zone in that zone', () => {
    const now = Date.parse('2026-12-24T09:00:00Z')
    const task = { id: 't', name: 'Audit', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }
    expect(scheduleTaskRow(task, now)).toMatchObject({ schedule: 'Every weekday at 09:00 (Asia/Kolkata)', nextRun: 'Fri 25 Dec 2026, 09:00 (Asia/Kolkata)' })
  })

  it('refuses what it cannot do, with the reason', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const other = createProject(root, { name: 'Blog' })
    const foreign = writeTask(other.id)
    await expect(runScheduleTool(root, project.id, { action: 'create', instructions: 'x', schedule: 'daily', time: '09:00' })).rejects.toThrow('create needs a name')
    await expect(runScheduleTool(root, project.id, { action: 'create', name: 'x', schedule: 'daily', time: '09:00' })).rejects.toThrow('create needs instructions')
    await expect(runScheduleTool(root, project.id, { action: 'create', name: 'x', instructions: 'x' })).rejects.toThrow('create needs a schedule')
    await expect(runScheduleTool(root, project.id, { action: 'create', name: 'x', instructions: 'x', schedule: 'daily', time: '9am' })).rejects.toThrow('HH:MM')
    // Another project's task is not this project's to change.
    await expect(runScheduleTool(root, project.id, { action: 'delete', task_id: foreign })).rejects.toThrow('has no scheduled task')
    await expect(runScheduleTool(root, project.id, { action: 'pause' })).rejects.toThrow('needs task_id')
  })
})

describe('a scheduled run starts a thread (THR-20)', () => {
  function serviceWith(settings: Partial<ThreadsSettings>) {
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    return new ThreadsService({
      resolveWorkspaceRoot: () => root,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, ...settings }),
      onChanged: () => {},
      sessions: {
        createSession: async () => ({ id: 's1' }) as never,
        getSession: async () => null,
        sendMessage: async () => {},
        onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { complete.add(l); return () => { complete.delete(l) } },
        onSessionActivity: () => () => {},
      } as never,
    })
  }

  it("is a new thread titled with the task's name and the run's date, with its card in the chat", () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    const started = serviceWith({ enabled: true }).startScheduledRun('ws', project.id, {
      taskId, name: 'Dependency audit', prompt: 'Check the dependency audit.', trigger: 'run_now', at: new Date(2026, 10, 16, 9, 0),
    }) as { threadId: string }
    const thread = readThreadsIndex(root, project.slug).threads.find(th => th.id === started.threadId)!
    expect(thread).toMatchObject({
      title: 'Dependency audit · 2026-11-16',
      scheduled: { taskId, name: 'Dependency audit', trigger: 'run_now' },
      folder,
    })
    expect(thread.task).toContain('Check the dependency audit.')
    expect(thread.task).toContain("started by the person's Run now")
    expect(readProjectChat(root, project.slug)).toEqual([expect.objectContaining({ kind: 'thread_card', threadId: thread.id, title: thread.title })])
  })

  it('is a session, as before, while Threads is off or the project has no folder; an archived project starts none', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    expect(serviceWith({ enabled: false }).startScheduledRun('ws', project.id, { taskId: 't', name: 'A', prompt: 'x', trigger: 'schedule' })).toBeNull()
    const noFolder = createProject(root, { name: 'Notes' })
    expect(serviceWith({ enabled: true }).startScheduledRun('ws', noFolder.id, { taskId: 't', name: 'A', prompt: 'x', trigger: 'schedule' })).toBeNull()
    expect(readThreadsIndex(root, noFolder.slug).threads).toEqual([])
    updateProject(root, project.slug, { archivedAt: Date.now() })
    expect(() => serviceWith({ enabled: true }).startScheduledRun('ws', project.id, { taskId: 't', name: 'A', prompt: 'x', trigger: 'schedule' })).toThrow('is archived')
  })
})

describe('wake links (THR-20)', () => {
  const service = () => new ThreadsService({ resolveWorkspaceRoot: () => root, onChanged: () => {} })

  it('keeps one random token per task in the project records: the link stays the same', () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    const link = service().wakeLink('ws', project.slug, taskId, 'nexgilecode')
    expect(service().wakeLink('ws', project.id, taskId, 'nexgilecode')).toBe(link)
    const parsed = parseWakeLink(link)!
    expect(parsed).toMatchObject({ workspace: 'ws', project: project.id, task: taskId })
    expect(parsed.token.length).toBeGreaterThanOrEqual(32)
    expect(readThreadsIndex(root, project.slug).wakeTokens).toEqual({ [`task:${taskId}`]: parsed.token })
    expect(service().wakeLinkRefusal(parsed)).toBeNull()
  })

  it('does nothing with a missing or wrong token, or a task of another project', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const other = createProject(root, { name: 'Blog' })
    const taskId = writeTask(project.id)
    const otherTask = writeTask(other.id)
    const parsed = parseWakeLink(service().wakeLink('ws', project.id, taskId, 'nexgilecode'))!
    // The token is random base64url, so its last character may already be any letter: change it
    // to one it is not, or the "wrong" token is sometimes the right one (1 run in 64).
    const wrong = `${parsed.token.slice(0, -1)}${parsed.token.endsWith('x') ? 'y' : 'x'}`
    expect(wrong).not.toBe(parsed.token)
    expect(service().wakeLinkRefusal({ ...parsed, token: wrong })).toBe('its token is missing or wrong')
    expect(service().wakeLinkRefusal({ ...parsed, token: '' })).toBe('its token is missing or wrong')
    expect(service().wakeLinkRefusal({ ...parsed, task: otherTask, thread: undefined })).toBe('its scheduled task was not found in the project')
    expect(service().wakeLinkRefusal({ ...parsed, project: 'proj_gone' })).toBe('its project was not found')
    expect(() => service().wakeLink('ws', project.id, otherTask, 'nexgilecode')).toThrow('Scheduled task not found')
    // Before the app registered its handlers, a link starts nothing. A copy of the module of its own: a file that ran
    // before this one in the same `bun test` may have registered them (DSK-13)
    const { acceptThreadsWakeLink } = await import(`../handlers/rpc/threads.ts?unregistered=${Date.now()}`) as typeof import('../handlers/rpc/threads')
    await expect(acceptThreadsWakeLink(service().wakeLink('ws', project.id, taskId, 'nexgilecode'))).resolves.toEqual({ ok: false, reason: 'the app is not ready to run scheduled tasks' })
  })
})

describe('Run now and wake links run the task once (THR-20)', () => {
  let sm: SessionManager
  let created: Array<Record<string, unknown>>
  let threadRuns: Array<Record<string, unknown>>
  let threadsOn: boolean
  const savedHook = sessionRuntimeHooks.startScheduledThread

  beforeEach(() => {
    // addWorkspace writes config.json: only into the run's throwaway config dir (test preload)
    if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    sm = new SessionManager()
    created = []
    threadRuns = []
    threadsOn = true
    ;(sm as unknown as { createSession: unknown }).createSession = async (_ws: string, options: Record<string, unknown>) => {
      created.push(options)
      return { id: 'sess-1' }
    }
    ;(sm as unknown as { sendEvent: unknown }).sendEvent = () => {}
    // The sessions of the workspace are read: what the task's runs cost is known (AUT-5)
    sm.sessionsGate.markReady()
    ;(sm as unknown as { sendMessage: unknown }).sendMessage = async () => {}
    setSessionRuntimeHooks({
      startScheduledThread: async (input) => {
        if (!threadsOn) return null
        threadRuns.push({ ...input })
        return { threadId: `thr-${threadRuns.length}` }
      },
    })
  })
  afterEach(() => { setSessionRuntimeHooks({ startScheduledThread: savedHook }) })

  it('Run now starts a thread and leaves the next run where it was', async () => {
    const workspace = workspaceAtRoot(`thr20-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    const before = readFileSync(resolveAutomationsConfigPath(root), 'utf-8')
    const nextBefore = nextRunOf(automations().automations!.SchedulerTick![0]!)

    expect(await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'run_now' })).toEqual({ threadId: 'thr-1' })
    expect(threadRuns[0]).toMatchObject({ projectId: project.id, taskId, name: 'Dependency audit', prompt: 'Check the dependency audit.', trigger: 'run_now' })
    expect(created).toHaveLength(0)
    // Its schedule is untouched: the next run stays.
    expect(readFileSync(resolveAutomationsConfigPath(root), 'utf-8')).toBe(before)
    expect(nextRunOf(automations().automations!.SchedulerTick![0]!)).toBe(nextBefore)
    expect(history()).toEqual([expect.objectContaining({ id: taskId, ok: true, threadId: 'thr-1', trigger: 'run_now' })])
  })

  it('Run now reads the date in the prompt as the run at its time does, by the clock of the task', async () => {
    const workspace = workspaceAtRoot(`thr20d-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const dayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    for (const timezone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      const before = dayIn(timezone)
      const taskId = writeTask(project.id, { timezone, actions: [{ type: 'prompt', prompt: 'List what came in on $NEXGILE_LOCAL_DATE.' }] })
      await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'run_now' })
      // one of two days, should midnight pass in between
      expect([before, dayIn(timezone)].map(day => `List what came in on ${day}.`)).toContain(String(threadRuns.at(-1)!.prompt))
    }
    // These two clocks never show the same day
    expect(threadRuns[0]!.prompt).not.toBe(threadRuns[1]!.prompt)
  })

  it("a wake link's run carries the script's text, and history says a script's wake link started it", async () => {
    const workspace = workspaceAtRoot(`thr20w-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'wake_link', text: 'Deploy finished' })
    expect(threadRuns[0]).toMatchObject({ trigger: 'wake_link', scriptText: 'Deploy finished' })
    expect(history()).toEqual([expect.objectContaining({ threadId: 'thr-1', trigger: 'wake_link' })])

    // A task switched Off starts nothing from its link; Run now is the person's own click and still runs it.
    const off = writeTask(project.id, { enabled: false })
    await expect(sm.runScheduledTask({ workspaceId: workspace.id, taskId: off, trigger: 'wake_link' })).rejects.toThrow('switched off')
    expect(await sm.runScheduledTask({ workspaceId: workspace.id, taskId: off, trigger: 'run_now' })).toEqual({ threadId: 'thr-2' })
  })

  it('runs a session, as before, while Threads is off (the wake text as a script\'s data)', async () => {
    threadsOn = false
    const workspace = workspaceAtRoot(`thr20s-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    let sent = ''
    ;(sm as unknown as { sendMessage: unknown }).sendMessage = async (_id: string, text: string) => { sent = text }
    expect(await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'wake_link', text: 'Deploy finished' })).toEqual({ sessionId: 'sess-1' })
    expect(created[0]).toMatchObject({ projectId: project.id, name: 'Dependency audit' })
    await new Promise(r => setTimeout(r, 0))
    expect(sent).toContain('Check the dependency audit.')
    expect(sent).toContain('<script_message>\nDeploy finished\n</script_message>')
    expect(history()).toEqual([expect.objectContaining({ sessionId: 'sess-1', trigger: 'wake_link' })])
  })

  it('a run that comes due starts a thread too, and its history names the thread', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    await sm.runReadyPrompts('ws_test', root, [
      { sessionId: undefined, matcherId: 'abc123', automationName: 'Dependency audit', prompt: 'Check it.', mentions: [], projectId: project.id, event: 'SchedulerTick' },
    ])
    expect(threadRuns[0]).toMatchObject({ taskId: 'abc123', name: 'Dependency audit', prompt: 'Check it.' })
    expect(threadRuns[0]!.trigger).toBeUndefined()
    expect(created).toHaveLength(0)
    for (let i = 0; i < 50 && history().length === 0; i++) await new Promise(r => setTimeout(r, 10))
    expect(history()).toEqual([expect.objectContaining({ id: 'abc123', ok: true, threadId: 'thr-1' })])
    // Other events' prompts with a project stay sessions.
    await sm.runReadyPrompts('ws_test', root, [
      { sessionId: undefined, matcherId: 'lbl1', prompt: 'x', mentions: [], projectId: project.id, event: 'LabelAdd' },
    ])
    expect(created).toHaveLength(1)
  })
})

describe('runs that cannot start are Skipped with the reason; runs that continue one thread (THR-20)', () => {
  let sent: Array<{ sessionId: string; text: string; options?: SendMessageOptions }>
  function serviceWith(settings: Partial<ThreadsSettings> = {}) {
    sent = []
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    return new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true, ...settings }),
      onChanged: () => {},
      sessions: {
        createSession: async () => ({ id: 's1' }) as never,
        getSession: async () => null,
        sendMessage: async (sessionId: string, text: string, _files: unknown, _stored: unknown, options?: SendMessageOptions) => { sent.push({ sessionId, text, options }) },
        onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { complete.add(l); return () => { complete.delete(l) } },
        onSessionActivity: () => () => {},
      } as never,
    })
  }
  const run = (svc: ThreadsService, projectId: string, over: Record<string, unknown> = {}) =>
    svc.startScheduledRun('ws', projectId, { taskId: 'task1', name: 'Audit', prompt: 'Check the audit.', trigger: 'schedule', ...over })
  /** The thread ran (in the folder, session s1) and its run ended with a finished report: it is no longer going. */
  const finish = (slug: string, threadId: string) => updateThreads(root, slug, threads => {
    const th = threads.find(t => t.id === threadId)!
    th.sessionId = 's1'
    th.isolation = 'folder'
    th.running = false
    th.lastReport = { at: new Date().toISOString(), report: { outcome: 'finished', summary: 'done', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } }
  })

  it('the previous run still going, the project paused, the Daily cap', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const svc = serviceWith()
    const first = run(svc, project.id) as { threadId: string }
    expect(first.threadId).toBeTruthy()
    // Its thread is queued or working: the next run by its schedule or Run now is skipped.
    expect(run(svc, project.id)).toEqual({ skipped: 'the previous run is still going' })
    expect(run(svc, project.id, { trigger: 'run_now' })).toEqual({ skipped: 'the previous run is still going' })
    // A wake link's or a GitHub event's run is its own.
    expect(run(svc, project.id, { trigger: 'wake_link' })).toHaveProperty('threadId')
    await svc.runner.settled()

    updateThreadsIndex(root, project.slug, index => { index.paused = { at: new Date().toISOString() } as never })
    expect(run(svc, project.id, { trigger: 'wake_link' })).toEqual({ skipped: 'the project is paused' })
    updateThreadsIndex(root, project.slug, index => { delete index.paused })

    const capped = serviceWith({ dailyCap: 2 })
    expect(run(capped, project.id, { trigger: 'github' })).toEqual({ skipped: expect.stringContaining('The daily cap is reached') })
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(2)
  })

  it('tells a run what the runs before it told, and which pull requests they left', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const svc = serviceWith()
    const taskOf = (threadId: string) => readThreadsIndex(root, project.slug).threads.find(t => t.id === threadId)!.task
    const first = run(svc, project.id) as { threadId: string }
    await svc.runner.settled()
    expect(taskOf(first.threadId)).not.toContain('Earlier runs')
    finish(project.slug, first.threadId)
    updateThreads(root, project.slug, (threads) => { threads[0]!.pr = { number: 7, url: 'https://git.test/acme/shop/pull/7', repo: 'acme/shop', title: 'Raise the jug', state: 'closed', checks: 'none', review: 'none', at: new Date().toISOString() } })

    const second = run(svc, project.id) as { threadId: string }
    expect(taskOf(second.threadId)).toMatch(/Earlier runs of this task[^]*: finished\. “done” Its pull request acme\/shop#7 “Raise the jug” was closed without being merged\./)
    // what came from outside hears of the pull request alone, and another task of nothing
    const alarm = run(svc, project.id, { trigger: 'wake_link', scriptText: 'Disk full' }) as { threadId: string }
    expect(taskOf(alarm.threadId)).toContain('#7 “Raise the jug”')
    expect(taskOf(alarm.threadId)).not.toContain('“done”')
    expect(taskOf((run(svc, project.id, { taskId: 'task2' }) as { threadId: string }).threadId)).not.toContain('Earlier runs')
    await svc.runner.settled()
  })

  it("a task whose runs continue one thread sends the next run to it, until it is resolved", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const svc = serviceWith()
    const first = run(svc, project.id, { runMode: 'inside_thread' }) as { threadId: string }
    await svc.runner.settled()
    finish(project.slug, first.threadId)

    const second = run(svc, project.id, { runMode: 'inside_thread', trigger: 'run_now' })
    // What the first run found is kept with the second, whose report replaces it on the thread
    expect(second).toEqual({ threadId: first.threadId, continued: true, before: { state: 'finished', outcome: 'finished' } })
    expect(readThreadsIndex(root, project.slug).threads).toHaveLength(1)
    expect(readThreadsIndex(root, project.slug).threads[0]!.scheduled).toMatchObject({ taskId: 'task1', trigger: 'run_now', lastRunAt: expect.any(String) })
    await svc.runner.settled()
    for (let i = 0; i < 50 && !sent.some(m => m.text.includes('runs again in this thread')); i++) await new Promise(r => setTimeout(r, 10))
    const { options, ...words } = sent.find(m => m.text.includes('runs again in this thread'))!
    expect(words).toMatchObject({ sessionId: 's1', text: expect.stringContaining('Check the audit.') })
    // whoever wrote in the thread before is not in front of this run (PRQ-6)
    expect(options?.actsFor).toEqual([nobodySince('schedule')])

    // A run's thread that never started finds the next run at the end of its task.
    const queued = run(svc, project.id, { taskId: 'task2', runMode: 'inside_thread' }) as { threadId: string }
    await svc.runner.settled()
    updateThreads(root, project.slug, threads => { const th = threads.find(t => t.id === queued.threadId)!; th.running = false; th.lastReport = threads.find(t => t.id === first.threadId)!.lastReport })
    expect(run(svc, project.id, { taskId: 'task2', runMode: 'inside_thread', trigger: 'wake_link', scriptText: 'Build 42' })).toMatchObject({ threadId: queued.threadId, continued: true })
    expect(readThreadsIndex(root, project.slug).threads.find(t => t.id === queued.threadId)!.task).toContain('<script_message>\nBuild 42\n</script_message>')

    // Resolved: the next run starts the task's next thread.
    finish(project.slug, first.threadId)
    updateThreads(root, project.slug, threads => { threads[0]!.resolvedAt = new Date().toISOString() })
    const third = run(svc, project.id, { runMode: 'inside_thread' }) as { threadId: string }
    expect(third.threadId).not.toBe(first.threadId)
    await svc.runner.settled()
  })

  it("a thread's own wake link: a token per thread, its text to the thread as a script's data", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const svc = serviceWith()
    const { threadId } = run(svc, project.id) as { threadId: string }
    await svc.runner.settled()
    const link = svc.wakeLink('ws', project.slug, threadId, 'nexgilecode', 'thread')
    expect(svc.wakeLink('ws', project.id, threadId, 'nexgilecode', 'thread')).toBe(link)
    const parsed = parseWakeLink(link)!
    expect(parsed).toMatchObject({ project: project.id, thread: threadId })
    expect(readThreadsIndex(root, project.slug).wakeTokens).toEqual({ [`thread:${threadId}`]: parsed.token })
    expect(svc.wakeLinkRefusal(parsed)).toBeNull()
    expect(svc.wakeLinkRefusal({ ...parsed, token: 'nope' })).toBe('its token is missing or wrong')
    expect(svc.wakeLinkRefusal({ ...parsed, thread: 'th_gone', task: undefined })).toBe('the project has no thread with that id')
    expect(() => svc.wakeLink('ws', project.id, 'th_gone', 'nexgilecode', 'thread')).toThrow('Thread not found')

    finish(project.slug, threadId)
    svc.wakeThreadFromScript('ws', project.id, threadId, 'Deploy finished')
    for (let i = 0; i < 50 && !sent.some(m => m.text.includes('Deploy finished')); i++) await new Promise(r => setTimeout(r, 10))
    expect(sent.find(m => m.text.includes('Deploy finished'))!.text).toContain("<script_message>\nDeploy finished\n</script_message>")
    await svc.runner.settled()

    // A thread the person stopped, or a resolved one, takes none.
    updateThreads(root, project.slug, threads => { threads[0]!.running = false; threads[0]!.stopped = { reason: 'person', at: new Date().toISOString() } })
    expect(() => svc.wakeThreadFromScript('ws', project.id, threadId, 'x')).toThrow('the person stopped the thread')
    updateThreads(root, project.slug, threads => { threads[0]!.resolvedAt = new Date().toISOString() })
    expect(() => svc.wakeThreadFromScript('ws', project.id, threadId, 'x')).toThrow('the thread is resolved')
  })

  it("Nothing new: only a scheduled run's finished report says it", () => {
    const input = { outcome: 'finished' as const, summary: 'Nothing changed.', did: '', nothing_new: true }
    const scheduled = { taskId: 'task1', name: 'Audit', trigger: 'schedule' as const }
    expect(reportFromTool({ task: 'x', scheduled }, input).nothingNew).toBe(true)
    expect(reportFromTool({ task: 'x' }, input).nothingNew).toBeUndefined()
    expect(reportFromTool({ task: 'x', scheduled }, { ...input, outcome: 'blocked' }).nothingNew).toBeUndefined()
  })
})

describe('Skipped runs and GitHub event runs in the history (THR-20)', () => {
  let sm: SessionManager
  const savedHook = sessionRuntimeHooks.startScheduledThread
  let answer: { threadId: string } | { skipped: string } | null
  let inputs: Array<Record<string, unknown>>

  beforeEach(() => {
    if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    sm = new SessionManager()
    inputs = []
    ;(sm as unknown as { createSession: unknown }).createSession = async () => ({ id: 'sess-1' })
    ;(sm as unknown as { sendEvent: unknown }).sendEvent = () => {}
    // The sessions of the workspace are read: what the task's runs cost is known (AUT-5)
    sm.sessionsGate.markReady()
    ;(sm as unknown as { sendMessage: unknown }).sendMessage = async () => {}
    setSessionRuntimeHooks({ startScheduledThread: async (input) => { inputs.push({ ...input }); return answer } })
  })
  afterEach(() => { setSessionRuntimeHooks({ startScheduledThread: savedHook }) })

  it('a skipped Run now says why, in its result and its history', async () => {
    answer = { skipped: 'the previous run is still going' }
    const workspace = workspaceAtRoot(`thr20k-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id, { runMode: 'inside_thread' })
    expect(await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'run_now' })).toEqual({ skipped: 'the previous run is still going' })
    expect(inputs[0]).toMatchObject({ runMode: 'inside_thread' })
    expect(history()).toEqual([expect.objectContaining({ id: taskId, ok: true, skipped: 'the previous run is still going', trigger: 'run_now' })])
  })

  it('a run that comes due and is skipped is in the history as Skipped', async () => {
    answer = { skipped: 'the project is paused' }
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    await sm.runReadyPrompts('ws_test', root, [
      { sessionId: undefined, matcherId: 'abc123', automationName: 'Audit', prompt: 'Check it.', mentions: [], projectId: project.id, event: 'SchedulerTick', runMode: 'inside_thread' },
    ])
    for (let i = 0; i < 50 && history().length === 0; i++) await new Promise(r => setTimeout(r, 10))
    expect(inputs[0]).toMatchObject({ runMode: 'inside_thread' })
    expect(history()).toEqual([expect.objectContaining({ id: 'abc123', ok: true, skipped: 'the project is paused' })])
  })

  it("a GitHub event's run carries the event, and history names it", async () => {
    answer = { threadId: 'thr-9' }
    const workspace = workspaceAtRoot(`thr20g-${Date.now()}`)
    const project = createProject(root, { name: 'Shop', workingDirectory: folder })
    const taskId = writeTask(project.id)
    const event = { key: 'pr_opened:12', kind: 'pr_opened' as const, at: 'c', ref: '#12', url: 'https://github.com/o/r/pull/12', title: 'Add login', author: 'octocat', body: '', fields: {}, writeAccess: true }
    expect(await sm.runScheduledTask({ workspaceId: workspace.id, taskId, trigger: 'github', event })).toEqual({ threadId: 'thr-9', projectId: project.id })
    expect(inputs[0]).toMatchObject({ trigger: 'github', event })
    expect(history()).toEqual([expect.objectContaining({ threadId: 'thr-9', trigger: 'github', event: { kind: 'pr_opened', ref: '#12', url: 'https://github.com/o/r/pull/12', author: 'octocat' } })])
    // Off: an event starts nothing.
    const off = writeTask(project.id, { enabled: false })
    await expect(sm.runScheduledTask({ workspaceId: workspace.id, taskId: off, trigger: 'github', event })).rejects.toThrow('switched off')
  })
})
