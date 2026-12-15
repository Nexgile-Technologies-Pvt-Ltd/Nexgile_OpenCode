/**
 * Pre/Post Task Execution hooks (E7-4, KR-87): hook files fire before and after each task of a
 * spec run. A failing Pre Task command stops the task; output and agent prompts reach the task's
 * prompt; Post Task hooks run once the task is done or failed.
 */
import { afterEach, beforeEach, describe, expect, it, beforeAll, afterAll } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import { readRunLog } from '@nexgile/shared/tasks'
import { getHooksHistoryPath } from '@nexgile/shared/hooks'
import { approveAllProjectHooks } from '@nexgile/shared/hooks'
import type { HookRunRecord } from '@nexgile/shared/hooks/types'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { TaskRunner, type ConductorSessionHost } from '../tasks/TaskRunner'
import { SpecTaskRunController } from './spec-task-runner'
import { addPreTaskHookContext, specTaskHookEnv } from './spec-task-hooks'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()) })
afterAll(() => { removeTrustedFolder(tmpdir()) })

const IS_WINDOWS = process.platform === 'win32'
/** Every run in the workspace's hook history, oldest first. */
function readHookRunRecords(workspaceRoot: string): HookRunRecord[] {
  const path = getHooksHistoryPath(workspaceRoot)
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf-8').split('\n').filter(Boolean).map(line => JSON.parse(line) as HookRunRecord)
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setTimeout(r, 10))
}
async function until(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise<void>((r) => setTimeout(r, 20))
  }
}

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
  sessionOf(taskId: string): string | undefined {
    return this.created.find(c => c.options.name?.startsWith(`${taskId} `))?.id
  }
  promptOf(taskId: string): string | undefined {
    const id = this.sessionOf(taskId)
    return this.sent.find(s => s.sessionId === id)?.message
  }
  complete(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText = 'done'): void {
    const evt: SessionCompletionEvent = { sessionId, workspaceId: 'ws', reason, finalText }
    for (const l of [...this.listeners]) l(evt)
  }
}

const TASKS = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Add the data model',
  '- [ ] 2. Build the API',
  '  - _Depends: 1_',
  '',
].join('\n')

describe('Pre/Post Task Execution hooks (E7-4)', () => {
  let root: string
  let specDir: string
  let host: Host
  let runner: TaskRunner
  let controller: SpecTaskRunController
  let followUps: { sessionId: string; text: string }[]
  let newChats: string[]
  let stopped: Array<{ taskId: string; taskTitle?: string; reason: string }>

  const writeHook = (id: string, hook: Record<string, unknown>) => {
    const dir = join(root, '.nexgile', 'hooks')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ version: 1, ...hook }))
    approveAllProjectHooks(root) // MSH-15: project hooks run once approved
  }
  const tasksMd = () => readFileSync(join(specDir, 'tasks.md'), 'utf-8')
  const marker = (id: string) => new RegExp(`- \\[(.)\\]\\*? ${id}\\.? `).exec(tasksMd())?.[1]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'spec-hooks-'))
    specDir = join(root, '.nexgile', 'specs', 'checkout')
    mkdirSync(specDir, { recursive: true })
    writeFileSync(join(specDir, 'tasks.md'), TASKS)
    host = new Host()
    runner = new TaskRunner({ host, workspaceId: 'ws', workspaceRoot: root })
    followUps = []
    newChats = []
    stopped = []
    let orchestrators = 0
    controller = new SpecTaskRunController({
      runner,
      workspaceId: 'ws',
      workspaceRoot: root,
      sessions: {
        getSessions: () => [],
        createSession: async () => ({ id: `orch-${orchestrators++}` }),
      },
      genRunId: () => 'r1',
      onTaskStopped: (event) => { stopped.push(event) },
      hooks: {
        sendFollowUp: async (sessionId, text) => { followUps.push({ sessionId, text }) },
        startAgentSession: async ({ prompt }) => {
          newChats.push(prompt)
          return { sessionId: `chat-${newChats.length}` }
        },
      },
    })
  })
  afterEach(() => {
    controller.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('adds Pre Task command output and agent prompts to the task prompt, with the task in the env', async () => {
    writeHook('context', {
      name: 'Task context',
      trigger: 'preTaskExecution',
      action: {
        type: 'shell',
        command: IS_WINDOWS
          ? 'echo spec=%NEXGILE_SPEC_NAME% task=%NEXGILE_TASK_ID% title=%NEXGILE_TASK_TITLE% attempt=%NEXGILE_TASK_ATTEMPT%'
          : 'echo "spec=$NEXGILE_SPEC_NAME task=$NEXGILE_TASK_ID title=$NEXGILE_TASK_TITLE attempt=$NEXGILE_TASK_ATTEMPT"',
      },
    })
    writeHook('rules', { name: 'House rules', trigger: 'preTaskExecution', action: { type: 'agent', prompt: 'Use the repository pattern.' } })
    // A hook for other specs only does not fire
    writeHook('other', { name: 'Other spec', trigger: 'preTaskExecution', matcher: ['billing-*'], action: { type: 'agent', prompt: 'Not for checkout.' } })

    await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    await until(() => !!host.promptOf('1'))
    const prompt = host.promptOf('1')!
    expect(prompt).toContain('Implement task 1 Add the data model of the spec "checkout"')
    expect(prompt).toContain('<hook_output hook="Task context" trigger="preTaskExecution" spec="checkout" task="1">')
    expect(prompt).toContain('spec=checkout task=1 title=Add the data model attempt=1')
    expect(prompt).toContain('<hook_output hook="House rules" trigger="preTaskExecution" spec="checkout" task="1">\nUse the repository pattern.')
    expect(prompt).not.toContain('Not for checkout.')
    expect(marker('1')).toBe('-')

    // The runs are in the hook history, with the task they were for
    const history = readHookRunRecords(root)
    expect(history.map(r => r.hookId).sort()).toEqual(['context', 'rules'])
    expect(history.every(r => r.trigger === 'preTaskExecution' && r.specName === 'checkout' && r.taskId === '1' && r.ok)).toBe(true)
  })

  it('a spec task hook gets the clean environment, the event name and the task as JSON on stdin', async () => {
    process.env.NEXGILE_TEST_FAKE_SECRET = 'sk-should-not-leak'
    try {
      // A Bun script in a file, so the same command runs through cmd.exe on Windows and sh elsewhere
      const script = join(root, '.nexgile', 'payload-hook.js')
      mkdirSync(join(root, '.nexgile'), { recursive: true })
      writeFileSync(script, [
        'let input = ""',
        'process.stdin.on("data", chunk => { input += chunk }).on("end", () => {',
        '  const env = process.env',
        '  process.stdout.write(`${input}\nsecret=[${env.NEXGILE_TEST_FAKE_SECRET ?? ""}] event=${env.NEXGILE_HOOK_EVENT} spec=${env.NEXGILE_SPEC_NAME}\n`)',
        '})',
      ].join('\n'))
      writeHook('payload', {
        name: 'Payload',
        trigger: 'preTaskExecution',
        action: { type: 'shell', command: `"${process.execPath}" "${script}"` },
      })
      await controller.run({ specName: 'checkout', specDir, projectRoot: root })
      await until(() => !!host.promptOf('1'))
      const prompt = host.promptOf('1')!
      expect(prompt).toContain('secret=[] event=preTaskExecution spec=checkout')
      const json = prompt.split('\n').find(line => line.startsWith('{"version":1'))!
      expect(JSON.parse(json)).toMatchObject({
        event: 'preTaskExecution',
        hook_event_name: 'preTaskExecution',
        specTask: { specName: 'checkout', taskId: '1', taskTitle: 'Add the data model', attempt: 1 },
      })
    } finally {
      delete process.env.NEXGILE_TEST_FAKE_SECRET
    }
  })

  it('a failing Pre Task command stops the task before its session starts', async () => {
    writeHook('gate', { name: 'Clean tree', trigger: 'preTaskExecution', action: { type: 'shell', command: 'echo uncommitted changes 1>&2 && exit 4' } })
    writeHook('after', { name: 'After', trigger: 'postTaskExecution', action: { type: 'agent', prompt: 'Should not run.' } })

    await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    await until(() => controller.activeRunId('checkout') === undefined)
    await controller.whenHooksIdle()

    expect(host.sessionOf('1')).toBeUndefined()
    expect(host.created).toHaveLength(0)
    const finished = readRunLog(root, 'spec-checkout', 'r1').find(e => e.kind === 'node-finished')
    expect(finished).toMatchObject({ state: 'failed' })
    expect((finished as { reason?: string }).reason).toContain('Stopped by the "Clean tree" hook (Pre Task Execution, exit code 4): uncommitted changes')
    expect(readRunLog(root, 'spec-checkout', 'r1').some(e => e.kind === 'node-retry')).toBe(false)
    // The task goes back to to-do, and the stopped task gets no Post Task hooks
    expect(marker('1')).toBe(' ')
    // The UI is told which task stopped and why
    expect(stopped).toHaveLength(1)
    expect(stopped[0]).toMatchObject({ specName: 'checkout', taskId: '1', taskTitle: 'Add the data model' })
    expect(stopped[0]!.reason).toContain('uncommitted changes')
    expect(followUps).toEqual([])
    expect(newChats).toEqual([])
    const [record] = readHookRunRecords(root)
    expect(record).toMatchObject({ hookId: 'gate', trigger: 'preTaskExecution', ok: false, exitCode: 4, taskId: '1' })
  })

  it('runs Post Task hooks after a task is done: commands with the status, agent prompts in the task session', async () => {
    // Each older hook file moves into hooks.json as it is written (MSH-20), so they run in this order
    writeHook('lint', { name: 'Lint', trigger: 'postTaskExecution', action: { type: 'shell', command: 'echo 2 lint errors && exit 1' } })
    writeHook('record', {
      name: 'Record task',
      trigger: 'postTaskExecution',
      action: {
        type: 'shell',
        command: IS_WINDOWS
          ? 'echo %NEXGILE_TASK_ID%:%NEXGILE_TASK_STATUS%>> done.txt'
          : 'echo "$NEXGILE_TASK_ID:$NEXGILE_TASK_STATUS" >> done.txt',
      },
    })
    writeHook('verify', { name: 'Verify', trigger: 'postTaskExecution', action: { type: 'agent', prompt: 'Run the tests for what you changed.' } })

    await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    await until(() => !!host.sessionOf('1'))
    const session1 = host.sessionOf('1')!
    host.complete(session1)
    await until(() => followUps.length >= 2)
    await controller.whenHooksIdle()

    expect(readFileSync(join(root, 'done.txt'), 'utf-8').trim()).toBe('1:done')
    // Hooks run in hooks.json order: lint, record, verify
    expect(followUps.map(f => f.sessionId)).toEqual([session1, session1])
    expect(followUps[0]!.text).toContain('<hook_follow_up hook="Lint" trigger="postTaskExecution" spec="checkout" task="1">')
    expect(followUps[0]!.text).toContain('The "Lint" hook failed (exit code 1) after this task. Fix the problem it reports:\n2 lint errors')
    expect(followUps[1]!.text).toBe('<hook_follow_up hook="Verify" trigger="postTaskExecution" spec="checkout" task="1">\nRun the tests for what you changed.\n</hook_follow_up>')
    // The next task runs meanwhile; the Post Task hooks do not hold it back
    await until(() => !!host.sessionOf('2'))

    const history = readHookRunRecords(root).filter(r => r.taskId === '1')
    expect(history.map(r => `${r.hookId}:${r.ok}`).sort()).toEqual(['lint:false', 'record:true', 'verify:true'])
    expect(history.find(r => r.hookId === 'verify')?.sessionId).toBe(session1)
  })

  it('runs Post Task hooks for a failed task, with the status', async () => {
    writeHook('status', {
      name: 'Status',
      trigger: 'postTaskExecution',
      action: { type: 'shell', command: IS_WINDOWS ? 'echo %NEXGILE_TASK_STATUS%> status.txt' : 'echo "$NEXGILE_TASK_STATUS" > status.txt' },
    })
    await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    await until(() => !!host.sessionOf('1'))
    host.complete(host.sessionOf('1')!, 'error')
    await until(() => existsSync(join(root, 'status.txt')))
    await controller.whenHooksIdle()
    expect(readFileSync(join(root, 'status.txt'), 'utf-8').trim()).toBe('failed')
  })

  it('stopping the run while a Pre Task hook runs starts no session', async () => {
    writeHook('slow', { name: 'Slow', trigger: 'preTaskExecution', action: { type: 'shell', command: IS_WINDOWS ? 'ping -n 3 127.0.0.1 > nul' : 'sleep 1' } })
    await controller.run({ specName: 'checkout', specDir, projectRoot: root })
    await settle()
    await controller.stop('checkout')
    await new Promise<void>((r) => setTimeout(r, 1_500))
    expect(host.created).toHaveLength(0)
    expect(marker('1')).toBe(' ')
  })
})

describe('spec task hook helpers', () => {
  it('names the task in NEXGILE_* variables', () => {
    expect(specTaskHookEnv({ specName: 's', taskId: '2.1', taskTitle: 'API', attempt: 2, status: 'failed', reason: 'error', projectRoot: '/p', workspaceRootPath: '/w' })).toEqual({
      NEXGILE_SPEC_NAME: 's',
      NEXGILE_TASK_ID: '2.1',
      NEXGILE_TASK_TITLE: 'API',
      NEXGILE_TASK_ATTEMPT: '2',
      NEXGILE_TASK_STATUS: 'failed',
      NEXGILE_TASK_REASON: 'error',
    })
  })

  it('leaves the prompt alone without hook output', () => {
    expect(addPreTaskHookContext('Do it', [])).toBe('Do it')
    expect(addPreTaskHookContext('Do it', ['<hook_output>x</hook_output>'])).toBe('Do it\n\nHooks that ran before this task added:\n<hook_output>x</hook_output>')
  })
})

describe('TaskRunner dispatch gates', () => {
  it('a gate can change the prompt, and a removed gate no longer runs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gate-'))
    try {
      const host = new Host()
      const runner = new TaskRunner({ host, workspaceId: 'ws', workspaceRoot: root })
      const remove = runner.addDispatchGate(async ({ prompt, nodeId, attempt }) => ({ prompt: `${prompt} [gated ${nodeId}#${attempt}]` }))
      const { saveTaskSpec } = await import('@nexgile/shared/tasks')
      saveTaskSpec(root, { id: 'g', title: 'G', goal: 'g', nodes: [{ id: 'a', prompt: 'Hello' }, { id: 'b', prompt: 'Bye', depends_on: ['a'] }] } as never)
      runner.run('g', { verifyOnComplete: false })
      await until(() => host.sent.length === 1)
      expect(host.sent[0]!.message).toBe('Hello [gated a#1]')
      remove()
      host.complete(host.sent[0]!.sessionId)
      await until(() => host.sent.length === 2)
      expect(host.sent[1]!.message).toContain('Bye')
      expect(host.sent[1]!.message).not.toContain('[gated')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
