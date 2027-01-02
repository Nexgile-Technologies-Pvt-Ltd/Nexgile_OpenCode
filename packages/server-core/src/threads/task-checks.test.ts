/**
 * AUT-4 (#2351): the workspace's part of **Only when …**: the script of a task runs in the folder in which the task works, for each message that the platform asks
 * about, and an event of GitHub that a task with a check sees by itself starts nothing here.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTOMATIONS_CONFIG_FILE } from '@nexgile/shared/automations/constants'
import { addWorkspace, loadStoredConfig, saveConfig } from '@nexgile/shared/config'
import { createProject } from '@nexgile/shared/projects'
import { setCommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { parsePulls, pullEvents, type GitHubEvent } from '@nexgile/shared/threads/github-events'
import type { TaskCheckRun } from '@nexgile/shared/threads/task-starts'
import { SessionManager, setSessionRuntimeHooks } from '../sessions/SessionManager'
import { sessionRuntimeHooks } from '../sessions/session-manager/runtime'

let dir: string
let root: string
let workspaceId: string
let project: ReturnType<typeof createProject>
let asked: LaunchRequest[]
let manager: SessionManager
const savedHooks = { ...sessionRuntimeHooks }

beforeEach(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  // by its real path, which a script says when it is asked where it runs: the temporary folder of a Mac is behind a link
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'aut4-')))
  mkdirSync(join(dir, 'shop', 'checks'), { recursive: true })
  const workspace = addWorkspace({ name: `aut4-${dir.slice(-6)}`, rootPath: join(dir, 'workspace') })
  workspaceId = workspace.id
  root = workspace.rootPath.replace(/^~(?=$|[\\/])/, homedir())
  project = createProject(root, { name: 'Shop', workingDirectory: join(dir, 'shop') })
  writeFileSync(join(root, AUTOMATIONS_CONFIG_FILE), JSON.stringify({
    automations: { SchedulerTick: [
      { id: 'task1', name: 'Look after it', cron: '0 9 * * 1-5', projectId: project.id, actions: [{ type: 'prompt', prompt: 'Look' }] },
      { id: 'free', name: 'Of no project', cron: '0 9 * * 1-5', actions: [{ type: 'prompt', prompt: 'Look' }] },
    ] },
  }))
  asked = []
  setCommandLauncher(async (request) => {
    asked.push(request)
    return { file: request.command, args: request.args ?? [], env: { PATH: process.env.PATH ?? '', ...request.env } }
  })
  manager = new SessionManager()
  Object.assign(manager, { sendEvent: () => {}, waitForSessionsLoaded: async () => {} })
})
afterEach(() => {
  setCommandLauncher(null)
  for (const limits of manager.taskLimitsOf.values()) limits.close()
  setSessionRuntimeHooks({ ...savedHooks, startScheduledThread: savedHooks.startScheduledThread, taskEventSeen: undefined })
  rmSync(dir, { recursive: true, force: true })
})

let n = 0
const run = (over: Partial<TaskCheckRun> = {}): TaskCheckRun => ({ id: `m${++n}`, taskId: 'task1', number: n, kind: 'address', at: '2026-12-31T19:50:00.000Z', title: 'An alarm', script: 'checks/severity.sh', network: false, event: '{"severity":3}', ...over })
const inShop = (text: string, name = 'severity.sh') => writeFileSync(join(dir, 'shop', 'checks', name), text)
const check = async (...runs: unknown[]) => (await manager.checkStarts(workspaceId, runs)).results

describe('the script of a task', () => {
  it('runs in the folder of its project, once for each message, and its answers name their message', async () => {
    inShop('pwd; grep -q 3 && exit 0; exit 10')
    const [three, one] = [run(), run({ event: '{"severity":1}', network: true })]
    const said = await check(three, one)
    expect(said).toHaveLength(2)
    const folder = asked[0]!.cwd
    expect(folder.endsWith('/shop')).toBe(true)
    expect(said.find(r => r.id === three.id)).toEqual({ id: three.id, answer: 'yes', reason: folder })
    expect(said.find(r => r.id === one.id)).toEqual({ id: one.id, answer: 'no', reason: folder })
    expect(asked.map(r => r.network ?? 'allowed').sort()).toEqual(['allowed', 'blocked'])
    expect(asked.every(r => r.cwdReadOnly && r.purpose === 'script')).toBe(true)
  })

  it('of a task without a project in the folder of the workspace', async () => {
    mkdirSync(join(root, 'checks'), { recursive: true })
    writeFileSync(join(root, 'checks', 'severity.sh'), 'exit 10')
    inShop('exit 0')
    expect(await check(run({ taskId: 'free' }))).toMatchObject([{ answer: 'no' }])
  })

  it('three run at the same time at the most, and one that breaks keeps no other from its answer', async () => {
    const log = join(dir, 'log')
    inShop(`echo start >> ${log}; sleep 0.3; echo end >> ${log}`)
    inShop('exit 1', 'broken.sh')
    const runs = [run(), run({ script: 'checks/broken.sh' }), run(), run(), run({ script: 'checks/gone.sh' })]
    const said = await check(...runs)
    expect(runs.map(r => said.find(one => one.id === r.id)!.answer)).toEqual(['yes', 'failed', 'yes', 'yes', 'failed'])
    let [now, most] = [0, 0]
    for (const line of readFileSync(log, 'utf-8').trim().split('\n')) most = Math.max(most, now += line === 'start' ? 1 : -1)
    expect(most).toBeLessThanOrEqual(3)
  })

  it('what is no message is answered as one that could not be looked at, and too many or no list are refused', async () => {
    inShop('exit 0')
    expect(await check({ id: 'odd', taskId: 'task1' }, 'x', null, run())).toMatchObject([{ id: 'odd', answer: 'failed', problem: 'not_started' }, { answer: 'yes' }])
    await expect(check(...Array.from({ length: 6 }, () => run()))).rejects.toThrow('at most 5')
    await expect(manager.checkStarts(workspaceId, 'x')).rejects.toThrow('at most 5')
    await expect(manager.checkStarts('nobody', [])).rejects.toThrow('Workspace not found')
  })

  it('no way out of the folder', async () => {
    writeFileSync(join(dir, 'outside.sh'), 'exit 0')
    for (const script of ['../outside.sh', join(dir, 'outside.sh'), 'checks/../../outside.sh']) expect(await check(run({ script }))).toMatchObject([{ answer: 'failed', problem: 'no_script' }])
  })
})

describe('an event of GitHub that a task sees by itself', () => {
  const opened = (number: number): GitHubEvent => pullEvents('pr_opened', parsePulls([{
    number, html_url: `https://github.com/acme/web/pull/${number}`, title: `Change ${number}`, body: '', user: { login: 'sam' }, author_association: 'MEMBER', base: { ref: 'main' }, head: { ref: 'b', sha: 'a'.repeat(40) }, state: 'open',
    created_at: '2026-12-31T10:00:00Z', updated_at: '2026-12-31T10:00:00Z',
  }]), undefined, { urls: new Set(), branches: new Set() }, new Date('2026-12-31T10:05:00Z'))[0]!

  it('goes to the check when the task has one, and starts nothing here; every other way starts it as before', async () => {
    const [seen, began]: [string[], Array<string | undefined>] = [[], []]
    setSessionRuntimeHooks({
      taskEventSeen: async ({ workspaceId: ws, taskId, event }) => {
        seen.push(`${ws === workspaceId} ${taskId} ${event.key}`)
        return event.ref === '#1'
      },
      startScheduledThread: async input => {
        began.push(input.trigger)
        return { threadId: `th${began.length}` } as never
      },
    })
    expect(await manager.runScheduledTask({ workspaceId, taskId: 'task1', trigger: 'github', event: opened(1) })).toHaveProperty('skipped')
    expect(began).toEqual([])
    expect(await manager.runScheduledTask({ workspaceId, taskId: 'task1', trigger: 'github', event: opened(2) })).toMatchObject({ threadId: 'th1' })
    expect(seen).toEqual(['true task1 pr_opened:1', 'true task1 pr_opened:2'])
    for (const trigger of ['run_now', 'schedule', 'wake_link'] as const) await manager.runScheduledTask({ workspaceId, taskId: 'task1', trigger })
    expect(began).toEqual(['github', 'run_now', 'schedule', 'wake_link'])
    expect(seen).toHaveLength(2)
  })
})
