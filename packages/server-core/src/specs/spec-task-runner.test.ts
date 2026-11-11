/**
 * Spec task runs on the Tasks Conductor (E5-7): tasks.md becomes a dependency graph that runs in
 * parallel waves, and its checkboxes follow the run live.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { readRunLog } from '@nexgile/shared/tasks'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { TaskRunner, type ConductorSessionHost } from '../tasks/TaskRunner'
import { SpecTaskRunController, statusUpdateFor } from './spec-task-runner'

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

class Host implements ConductorSessionHost {
  private readonly listeners = new Set<(evt: SessionCompletionEvent) => void>()
  readonly created: { id: string; options: CreateSessionOptions }[] = []
  readonly sent: { sessionId: string; message: string }[] = []
  async createSession(_ws: string, options: CreateSessionOptions): Promise<{ id: string }> {
    const id = `sess-${this.created.length}`
    this.created.push({ id, options })
    return { id }
  }
  async sendMessage(sessionId: string, message: string): Promise<void> { this.sent.push({ sessionId, message }) }
  async setSessionStatus(): Promise<void> {}
  async setKanbanColumn(): Promise<void> {}
  async setTaskNodeCount(): Promise<void> {}
  async cancelProcessing(): Promise<void> {}
  onSessionComplete(listener: (evt: SessionCompletionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getSessionWorkingDirectory(): string | undefined { return undefined }
  getSessionParentId(): string | undefined { return undefined }
  /** Child session of the task whose label starts with `taskId` (e.g. "2" or "2.1"). */
  sessionOf(taskId: string): string {
    const found = this.created.find(c => c.options.name?.startsWith(`${taskId} `))
    if (!found) throw new Error(`no session for task ${taskId}: ${this.created.map(c => c.options.name).join(', ')}`)
    return found.id
  }
  dispatched(): string[] {
    return this.created.map(c => c.options.name ?? '').filter(n => /^\d/.test(n)).map(n => n.split(' ')[0]!)
  }
  complete(sessionId: string, finalText = 'done'): void {
    const evt: SessionCompletionEvent = { sessionId, workspaceId: 'ws', reason: 'complete', finalText }
    for (const l of [...this.listeners]) l(evt)
  }
}

const TASKS = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Add the data model',
  '  - _Requirements: 1.1_',
  '- [ ] 2. Build the API',
  '  - _Depends: 1_',
  '- [ ] 3. Build the UI',
  '  - _Depends: 1_',
  '- [ ] 4. End-to-end tests',
  '  - _Depends: 2, 3_',
  '- [ ]* 5. Write docs',
  '',
].join('\n')

describe('SpecTaskRunController (E5-7)', () => {
  let root: string
  let specDir: string
  let host: Host
  let runner: TaskRunner
  let orchestrators: Array<Record<string, unknown>>
  let changed: number
  let controller: SpecTaskRunController

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'spec-run-'))
    specDir = join(root, '.nexgile', 'specs', 'checkout')
    mkdirSync(specDir, { recursive: true })
    writeFileSync(join(specDir, 'tasks.md'), TASKS)
    host = new Host()
    runner = new TaskRunner({ host, workspaceId: 'ws', workspaceRoot: root })
    orchestrators = []
    changed = 0
    controller = new SpecTaskRunController({
      runner,
      workspaceId: 'ws',
      workspaceRoot: root,
      sessions: {
        getSessions: () => orchestrators as never,
        createSession: async (_ws, options) => {
          const s = { id: `orch-${orchestrators.length}`, ...options }
          orchestrators.push(s)
          return { id: s.id }
        },
      },
      onTasksChanged: () => { changed++ },
      genRunId: () => 'r1',
    })
  })
  afterEach(() => {
    controller.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  const tasksMd = () => readFileSync(join(specDir, 'tasks.md'), 'utf-8')
  const marker = (id: string) => new RegExp(`- \\[(.)\\]\\*? ${id.replace('.', '\\.')}\\.? `).exec(tasksMd())?.[1]

  it('runs all tasks in parallel waves and mirrors their status into tasks.md', async () => {
    const started = await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    expect(started.waves).toEqual([['1'], ['2', '3'], ['4']])
    expect(started.taskIds).toEqual(['1', '2', '3', '4']) // optional task 5 is skipped
    expect(orchestrators[0]).toMatchObject({ taskSlug: 'spec-checkout', permissionMode: 'allow-all', workingDirectory: root })
    await tick()

    // Wave 1 runs, the rest is queued
    expect(host.dispatched()).toEqual(['1'])
    expect([marker('1'), marker('2'), marker('3'), marker('4'), marker('5')]).toEqual(['-', '~', '~', '~', ' '])
    expect(host.sent.find(s => s.sessionId === host.sessionOf('1'))?.message).toContain('Implement task 1 Add the data model of the spec "checkout"')

    // Wave 2: tasks 2 and 3 run in parallel
    host.complete(host.sessionOf('1'))
    await tick()
    expect(host.dispatched()).toEqual(['1', '2', '3'])
    expect([marker('1'), marker('2'), marker('3'), marker('4')]).toEqual(['x', '-', '-', '~'])

    host.complete(host.sessionOf('2'))
    host.complete(host.sessionOf('3'))
    await tick()
    expect(marker('4')).toBe('-')
    host.complete(host.sessionOf('4'))
    await tick()
    expect([marker('1'), marker('2'), marker('3'), marker('4'), marker('5')]).toEqual(['x', 'x', 'x', 'x', ' '])
    expect(changed).toBeGreaterThan(4)

    // The run ends with its last task, so the next one can start right away
    expect(controller.activeRunId('checkout')).toBeUndefined()
    expect(readRunLog(root, 'spec-checkout', 'r1').some(e => e.kind === 'run-completed')).toBe(true)
    writeFileSync(join(specDir, 'tasks.md'), `${tasksMd()}- [ ] 6. Add a receipt email\n`)
    ;(controller as unknown as { deps: { genRunId: () => string } }).deps.genRunId = () => 'r2'
    const second = await controller.run({ specName: 'checkout', specDir, projectRoot: root, taskId: '6' })
    expect(second.taskIds).toEqual(['6'])
    await tick()
    expect(marker('6')).toBe('-')
    expect(marker('1')).toBe('x')
    host.complete(host.sessionOf('6'))
    await tick()
    expect(marker('6')).toBe('x')
    expect(readRunLog(root, 'spec-checkout', 'r1').some(e => e.kind === 'node-scheduled')).toBe(true)
  })

  it('runs one task, and stopping puts unfinished tasks back to to-do', async () => {
    const started = await controller.run({ specName: 'checkout', specDir, projectRoot: root, taskId: '3' })
    expect(started.taskIds).toEqual(['3'])
    await tick()
    expect(marker('3')).toBe('-')
    expect(marker('1')).toBe(' ')
    await expect(controller.run({ specName: 'checkout', specDir, projectRoot: root })).rejects.toThrow('already has tasks running')

    expect(await controller.stop('checkout')).toBe(true)
    await tick()
    expect(marker('3')).toBe(' ')
    expect(controller.activeRunId('checkout')).toBeUndefined()
  })

  it('names the spec documents relative to the project in the task prompt', async () => {
    await controller.run({ specName: 'checkout', specDir, projectRoot: root, taskId: '1' })
    await tick()
    const prompt = host.sent.find(s => s.sessionId === host.sessionOf('1'))!.message
    expect(prompt).toContain('`.nexgile/specs/checkout/requirements.md`, `.nexgile/specs/checkout/design.md` and `.nexgile/specs/checkout/tasks.md`')
    expect(prompt).not.toContain(root)
  })

  // QA 2026-11-10 item 12: a stalled step stayed "Running" for an hour without a word
  it('a task that stalls goes back to to-do and the UI is told why', async () => {
    controller.dispose()
    const activity = new Map<string, () => void>()
    const stallHost = Object.assign(host, {
      onSessionActivity: (sessionId: string, listener: () => void) => {
        activity.set(sessionId, listener)
        return () => { activity.delete(sessionId) }
      },
    })
    const stopped: Array<Record<string, unknown>> = []
    const stallRunner = new TaskRunner({ host: stallHost, workspaceId: 'ws', workspaceRoot: root, stallTimeoutMs: 50 })
    controller = new SpecTaskRunController({
      runner: stallRunner,
      workspaceId: 'ws',
      workspaceRoot: root,
      sessions: {
        getSessions: () => orchestrators as never,
        createSession: async (_ws, options) => {
          const s = { id: `orch-${orchestrators.length}`, ...options }
          orchestrators.push(s)
          return { id: s.id }
        },
      },
      onTaskStopped: (event) => { stopped.push(event as never) },
      genRunId: () => 'r1',
    })
    await controller.run({ specName: 'checkout', specDir, projectRoot: root, taskId: '1' })
    await tick()
    expect(marker('1')).toBe('-')
    expect(activity.has(host.sessionOf('1'))).toBe(true)
    await new Promise((r) => setTimeout(r, 120))
    expect(marker('1')).toBe(' ')
    expect(controller.activeRunId('checkout')).toBeUndefined()
    expect(stopped).toHaveLength(1)
    expect(stopped[0]).toMatchObject({ specName: 'checkout', taskId: '1', taskTitle: 'Add the data model', kind: 'failed' })
    expect(String(stopped[0]!.reason)).toContain('stalled: no progress')
  })

  it('refuses a run when nothing is left to do', async () => {
    writeFileSync(join(specDir, 'tasks.md'), '- [x] 1. Done\n')
    await expect(controller.run({ specName: 'checkout', specDir, projectRoot: root })).rejects.toThrow('already done')
  })

  it('maps run-log entries to statuses', () => {
    const binding = { specName: 's', tasksMdPath: '', nodeToTask: { 'task-1': '1' } }
    expect(statusUpdateFor({ kind: 'node-scheduled', nodeId: 'task-1' } as never, binding)).toEqual({ '1': 'in_progress' })
    expect(statusUpdateFor({ kind: 'node-finished', nodeId: 'task-1', state: 'done' } as never, binding)).toEqual({ '1': 'done' })
    expect(statusUpdateFor({ kind: 'node-finished', nodeId: 'task-1', state: 'failed' } as never, binding)).toEqual({ '1': 'not_started' })
    expect(statusUpdateFor({ kind: 'node-scheduled', nodeId: 'other' } as never, binding)).toBeNull()
  })
})
