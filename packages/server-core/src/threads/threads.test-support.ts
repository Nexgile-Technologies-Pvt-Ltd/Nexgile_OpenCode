/** What several tests of threads need: chats that the test writes, a GitHub that it keeps, and programs that really run. */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import type { DevServerHost, DevServerInfo } from '@nexgile/shared/dev-servers'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionActivityEvent, SessionModelUsed, SessionSubtask, TryOutChildInput, TryOutChildResult } from '../handlers/session-manager-interface'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import type { RunModel } from '@nexgile/shared/threads/run-models'
import type { CommandRunner } from './github'

/** What the app itself asks the model of a chat (CWK-3: the second agent). */
export type Asked = { prompt: string; systemPrompt: string; model?: string | RunModel; purpose?: string; signal?: AbortSignal }

/** The chats: what is sent to them, and what the test lets them do. */
export class Chats {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Array<{ sessionId: string; text: string; note?: string }> = []
  readonly subtasks = new Map<string, SessionSubtask[]>()
  spent = 0
  /** CWK-3: the second agent: what it answers when it is asked, and what each request costs. */
  checker: (request: Asked) => string | Promise<string> = () => 'no model'
  readonly asked: Asked[] = []
  checkUsd = 0
  /** CWK-7: which model of the chats used what, and the chats that were moved to another one. */
  used: SessionModelUsed[] = []
  readonly moved: Array<{ sessionId: string; model: string | null; connection?: string }> = []
  refuseMove?: Error
  waiting = false
  refuse?: Error
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly activity = new Map<string, (event?: SessionActivityEvent) => void>()
  private readonly turns = new Map<string, () => void>()
  /** CWK-4: the agent that tries a change out, as a test plays it. */
  tester?: (input: TryOutChildInput) => Promise<TryOutChildResult>
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: { turnNote?: string }) => {
      if (this.refuse) throw this.refuse
      this.sent.push({ sessionId, text, ...(options?.turnNote ? { note: options.turnNote } : {}) })
      await new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: (sessionId: string, listener: (event?: SessionActivityEvent) => void) => {
      this.activity.set(sessionId, listener)
      return () => { this.activity.delete(sessionId) }
    },
    cancelProcessing: async (sessionId: string) => { this.end(sessionId, 'interrupted') },
    isWaitingForPerson: () => this.waiting,
    getSession: async () => null,
    getSessionSnapshot: () => null,
    getProjectUsage: async () => null,
    setSessionThinkingLevel: () => {},
    subtasksOf: (sessionId: string) => this.subtasks.get(sessionId) ?? [],
    costWithSubtasks: () => this.used.length ? this.used.reduce((sum, use) => sum + use.usd, 0) : this.spent,
    modelsUsedBy: () => this.used,
    updateSessionModel: async (sessionId: string, _ws: string, model: string | null, connection?: string) => {
      if (this.refuseMove) throw this.refuseMove
      this.moved.push({ sessionId, model, ...(connection ? { connection } : {}) })
    },
    askSessionModel: async (_sessionId: string, request: Asked & { onCost?: (usd: number, model?: string) => void }) => {
      this.asked.push(request)
      request.onCost?.(this.checkUsd, typeof request.model === 'object' ? request.model.model : undefined)
      return this.checker(request)
    },
    tryOutInChild: (_parentId: string, input: TryOutChildInput) => this.tester!(input),
  }
  say(sessionId: string, event: SessionActivityEvent) { this.activity.get(sessionId)?.(event) }
  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText = 'Done.', over: Partial<SessionCompletionEvent> = {}) {
    for (const listener of [...this.complete]) listener({ sessionId, workspaceId: 'ws', reason, finalText, ...over })
    this.turns.get(sessionId)?.()
  }
}

/** GitHub as `gh` answers for acme/shop; `git` runs for real. */
export class GitHub {
  readonly prs: Array<{ number: number; headRefName: string; state: string }> = []
  down = false
  /** The text of its pull requests. */
  body = 'Keeps the basket for a week.'
  readonly run: CommandRunner = async (command, args, { cwd, input }) => {
    if (command === 'git') {
      const result = spawnSync('git', [...args], { cwd, encoding: 'utf8' })
      return { code: result.status, stdout: result.stdout, stderr: result.stderr }
    }
    if (this.down) return { code: 1, stdout: '', stderr: 'HTTP 502' }
    const head = args[args.indexOf('--head') + 1]
    if (args[0] === 'pr' && args[1] === 'list') {
      return { code: 0, stdout: JSON.stringify(this.prs.filter(pr => pr.headRefName === head).map(pr => ({ ...pr, baseRefName: 'main', title: 't', body: '', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', statusCheckRollup: [], url: `https://github.com/acme/shop/pull/${pr.number}` }))), stderr: '' }
    }
    if (args[0] === 'pr' && args[1] === 'view' && args.at(-1) === 'body') return { code: 0, stdout: JSON.stringify({ body: this.body }), stderr: '' }
    if (args[0] === 'pr' && args[1] === 'edit') {
      this.body = input ?? ''
      return { code: 0, stdout: '', stderr: '' }
    }
    return { code: 1, stdout: '', stderr: `unknown command: gh ${args.join(' ')}` }
  }
}

/** The dev-server host of a computer, as plain child processes. */
export class ProcessHost implements DevServerHost {
  private next = 0
  readonly servers = new Map<string, { info: DevServerInfo; child: ChildProcess; output: string; owner: string }>()

  async start(owner: string, request: { command: string; cwd?: string; env?: Record<string, string> }) {
    const id = `t${++this.next}`
    const child = spawn('sh', ['-c', request.command], { cwd: request.cwd, env: { ...process.env, ...request.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    const info: DevServerInfo = { id, sessionId: owner, name: request.command, command: request.command, cwd: request.cwd ?? '', running: true, exitCode: null, pid: child.pid ?? null, startedAt: Date.now() + this.next, sandboxed: false }
    const entry = { info, child, output: '', owner }
    child.stdout!.on('data', d => { entry.output += String(d) })
    child.stderr!.on('data', d => { entry.output += String(d) })
    child.on('exit', code => {
      info.running = false
      info.exitCode = code
    })
    this.servers.set(id, entry)
    return { server: info, reused: false, output: null }
  }

  async list(owner: string) {
    return [...this.servers.values()].filter(s => s.owner === owner).map(s => ({ ...s.info }))
  }

  async output(owner: string, id: string) {
    const s = this.servers.get(id)
    if (!s || s.owner !== owner) return null
    return { server: { ...s.info }, text: s.output, lineCount: s.output.split('\n').length, truncated: false }
  }

  async stop(owner: string, id: string) {
    const s = this.servers.get(id)
    if (!s || s.owner !== owner) return null
    if (s.info.running) {
      await new Promise<void>(resolve => {
        s.child.once('exit', () => resolve())
        // On Windows sh runs the app as its own child (no real exec), and killing sh alone leaves
        // the app running: end the whole tree
        if (process.platform === 'win32') {
          try { execFileSync('taskkill', ['/pid', String(s.child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* already gone */ }
        } else s.child.kill('SIGTERM')
      })
    }
    return { ...s.info }
  }

  async stopAll() {
    for (const s of this.servers.values()) if (s.info.running) await this.stop(s.owner, s.info.id)
  }
}
