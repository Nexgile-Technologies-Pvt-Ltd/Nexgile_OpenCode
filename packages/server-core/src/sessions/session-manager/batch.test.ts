import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { batchFolderProblem, batchPublishFor, freeBatchBranch, pendingBatchWorkersOf, startBatchWorkers } from './batch'
import type { SessionCompletionEvent } from './turn-helpers'

describe('batchFolderProblem (/batch needs a trusted git repository, MSH-09-11)', () => {
  it('refuses a chat without a project folder', () => {
    expect(batchFolderProblem(undefined)).toContain('no project folder')
  })

  it('refuses a folder outside git, naming it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'batch-plain-'))
    try {
      expect(batchFolderProblem(dir, () => true)).toContain(`${dir} is not in one`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('accepts a trusted repository and a folder inside one', () => {
    const repo = mkdtempSync(join(tmpdir(), 'batch-repo-'))
    try {
      mkdirSync(join(repo, '.git'))
      mkdirSync(join(repo, 'src'))
      expect(batchFolderProblem(repo, () => true)).toBeNull()
      expect(batchFolderProblem(join(repo, 'src'), () => true)).toBeNull()
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('refuses a repository that is not trusted: its workers would stop at prompts no one sees', () => {
    const repo = mkdtempSync(join(tmpdir(), 'batch-untrusted-'))
    try {
      mkdirSync(join(repo, '.git'))
      const problem = batchFolderProblem(repo, () => false)
      expect(problem).toContain('must be trusted first')
      expect(problem).toContain(repo)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('freeBatchBranch (/batch run again picks the same branch names)', () => {
  it('keeps a free name and numbers one that is taken', async () => {
    const existing = new Set(['batch/add-gitignore', 'batch/add-gitignore-2'])
    const taken = async (name: string) => existing.has(name)
    expect(await freeBatchBranch('repo', 'batch/new-thing', taken)).toBe('batch/new-thing')
    expect(await freeBatchBranch('repo', 'batch/add-gitignore', taken)).toBe('batch/add-gitignore-3')
  })

  it('asks git which branches the repository has', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'batch-branch-'))
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
      git('init', '-q')
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
      git('branch', 'batch/one')
      expect(await freeBatchBranch(repo, 'batch/one')).toBe('batch/one-2')
      expect(await freeBatchBranch(repo, 'batch/two')).toBe('batch/two')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

describe('batchPublishFor (what a worker may do with its work in this repository)', () => {
  const gh = (result: { ok: boolean; problem?: string }) => async () => result

  it('opens a draft PR only on GitHub with gh signed in', async () => {
    const github = async () => 'git@github.com:acme/app.git'
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: true }) })).toEqual({ kind: 'pull-request' })
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: false, problem: 'gh-signed-out' }) })).toEqual({ kind: 'push', reason: 'gh-signed-out' })
    expect(await batchPublishFor('repo', { originUrl: github, gh: gh({ ok: false, problem: 'gh-missing' }) })).toEqual({ kind: 'push', reason: 'gh-missing' })
  })

  it('pushes to another remote without asking gh, and only commits without a remote', async () => {
    let asked = false
    const never = async () => { asked = true; return { ok: true } }
    expect(await batchPublishFor('repo', { originUrl: async () => 'C:/Users/me/origin.git', gh: never })).toEqual({ kind: 'push', reason: 'not-github' })
    expect(await batchPublishFor('repo', { originUrl: async () => 'https://gitlab.com/acme/app.git', gh: never })).toEqual({ kind: 'push', reason: 'not-github' })
    expect(await batchPublishFor('repo', { originUrl: async () => null, gh: never })).toEqual({ kind: 'commit' })
    expect(asked).toBe(false)
  })

  it('reads origin from git', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'batch-publish-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo })
      expect(await batchPublishFor(repo)).toEqual({ kind: 'commit' })
      execFileSync('git', ['remote', 'add', 'origin', join(tmpdir(), 'somewhere.git')], { cwd: repo })
      expect(await batchPublishFor(repo)).toEqual({ kind: 'push', reason: 'not-github' })
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

/**
 * batch_start_workers, as Claude Code's /batch starts its workers: every unit at once, each in a
 * worktree of its own on its own branch, a chat under the batch's chat, and one report per worker
 * back to that chat when it finishes.
 */
describe('startBatchWorkers', () => {
  const root = mkdtempSync(join(tmpdir(), 'batch-workers-'))
  const repo = join(root, 'repo')
  const configDir = join(root, 'config')
  const savedConfigDir = process.env.NEXGILE_CONFIG_DIR

  beforeAll(() => {
    process.env.NEXGILE_CONFIG_DIR = configDir
    mkdirSync(repo)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
    git('init', '-q')
    writeFileSync(join(repo, 'math.js'), 'export const add = (a, b) => a + b\n')
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'first')
  })
  afterAll(() => {
    if (savedConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
    else process.env.NEXGILE_CONFIG_DIR = savedConfigDir
    rmSync(root, { recursive: true, force: true })
  })

  function fakeHost() {
    const created: Array<{ id: string; options: Record<string, unknown> }> = []
    const sent: Array<{ sessionId: string; text: string; options?: Record<string, unknown> }> = []
    const listeners: Array<(evt: SessionCompletionEvent) => void> = []
    const sessions = new Map<string, any>()
    sessions.set('chat-1', { id: 'chat-1', isProcessing: false, messageQueue: [] })
    const host = {
      sessions,
      async createSession(_workspaceId: string, options: Record<string, unknown>) {
        const id = `worker-${created.length + 1}`
        created.push({ id, options })
        sessions.set(id, { id, isProcessing: false, messageQueue: [] })
        return { id }
      },
      async sendMessage(sessionId: string, text: string, _a?: unknown, _b?: unknown, options?: Record<string, unknown>) {
        sent.push({ sessionId, text, options })
      },
      onSessionComplete(listener: (evt: SessionCompletionEvent) => void) {
        listeners.push(listener)
        return () => {}
      },
    }
    const complete = (evt: Partial<SessionCompletionEvent> & { sessionId: string }) =>
      listeners.forEach(listener => listener({ workspaceId: 'ws', reason: 'complete', ...evt }))
    return { host: host as any, created, sent, complete }
  }

  /** The branch a worker got: numbered when a test that ran before took the name, in any order (DSK-13). */
  const branchOf = (worker: { options: Record<string, unknown> }) =>
    execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: worker.options.workingDirectory as string, encoding: 'utf-8' }).trim()

  const parent = (): any => ({ id: 'chat-1', workspace: { id: 'ws', rootPath: root }, workingDirectory: repo, llmConnection: 'chatgpt', model: 'gpt-5.5', thinkingLevel: 'high', labels: [] })
  const units = [
    { title: 'Validate math.js', brief: 'Make add() throw a TypeError for non-numbers.' },
    { title: 'Validate strings.js', branch: 'batch/strings', brief: 'Make repeat() throw a TypeError for a bad count.' },
  ]

  it('starts every unit at once in its own worktree and branch, as a chat under this one', async () => {
    const { host, created, sent } = fakeHost()
    const result = await startBatchWorkers(host, parent(), units, { trusted: () => true })
    expect(result.ok).toBe(true)
    expect(created.map(c => c.options.name)).toEqual(['Validate math.js', 'Validate strings.js'])
    for (const c of created) {
      expect(c.options.parentSessionId).toBe('chat-1')
      expect(c.options.codingMode).toBe(true)
      expect(c.options.llmConnection).toBe('chatgpt')
      expect(c.options.model).toBe('gpt-5.5')
      const dir = c.options.workingDirectory as string
      expect(dir.startsWith(join(configDir, 'worktrees'))).toBe(true)
      expect(readFileSync(join(dir, 'math.js'), 'utf-8')).toContain('add')
    }
    const branches = execFileSync('git', ['branch', '--list', 'batch/*'], { cwd: repo, encoding: 'utf-8' })
    expect(branches).toContain('batch/validate-math.js')
    expect(branches).toContain('batch/strings')
    // Each worker's first message: its brief, then the worker steps, publishing as this repository allows
    expect(sent.map(s => s.sessionId)).toEqual(['worker-1', 'worker-2'])
    expect(sent[0]!.text).toContain('Make add() throw a TypeError for non-numbers.')
    expect(sent[0]!.text).toContain('## Worker steps')
    expect(sent[0]!.text).toContain('This repository has no remote')
    expect(sent[0]!.text).toContain('PR: none')
    if (result.ok) {
      expect(result.text).toContain('Started 2 of 2 workers')
      expect(result.text).toContain('<batch_worker_report>')
    }
  })

  it('reports each worker to the chat once, when it finishes, with its PR line', async () => {
    const { host, created, sent, complete } = fakeHost()
    await startBatchWorkers(host, parent(), units.slice(0, 1), { trusted: () => true })
    const workerId = created[0]!.id
    expect(pendingBatchWorkersOf('chat-1')).toContain(workerId)
    // Still has background agents running: not finished
    complete({ sessionId: workerId, backgroundWorkRunning: 1, finalText: 'Waiting on the test agent' })
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(sent.filter(s => s.sessionId === 'chat-1')).toHaveLength(0)

    complete({ sessionId: workerId, finalText: 'Added checks to add().\nPR: none — no git remote (branch batch/validate-math.js-2, commit abc1234)' })
    complete({ sessionId: workerId, finalText: 'A later turn' })
    await new Promise(resolve => setTimeout(resolve, 400))
    const reports = sent.filter(s => s.sessionId === 'chat-1')
    expect(reports).toHaveLength(1)
    expect(reports[0]!.options).toEqual({ sender: 'app' })
    expect(reports[0]!.text).toContain('<batch_worker_report unit="1" of="1" title="Validate math.js"')
    expect(reports[0]!.text).toContain('No pull request: no git remote (branch batch/validate-math.js-2, commit abc1234)')
    // Every row as it stands, so the chat's next table is right whichever reports it has read
    const branch = branchOf(created[0]!)
    expect(branch).toMatch(/^batch\/validate-math\.js(-\d+)?$/)
    expect(reports[0]!.text).toContain(`Every unit now:\n- 1. Validate math.js (${branch}): done — PR: none — no git remote (branch batch/validate-math.js-2, commit abc1234)`)
    expect(reports[0]!.text).toContain('go on: every worker has reported')
    expect(pendingBatchWorkersOf('chat-1')).not.toContain(workerId)
  })

  it('lists the units still running in each report', async () => {
    const { host, created, sent, complete } = fakeHost()
    await startBatchWorkers(host, parent(), units, { trusted: () => true })
    complete({ sessionId: created[1]!.id, finalText: 'Done.\nPR: https://github.com/acme/app/pull/3' })
    await new Promise(resolve => setTimeout(resolve, 400))
    const report = sent.filter(s => s.sessionId === 'chat-1').at(-1)!.text
    expect(branchOf(created[1]!)).toMatch(/^batch\/strings(-\d+)?$/)
    expect(report).toContain(`- 1. Validate math.js (${branchOf(created[0]!)}): running`)
    expect(report).toContain(`- 2. Validate strings.js (${branchOf(created[1]!)}): done — https://github.com/acme/app/pull/3`)
    expect(report).toContain('keep waiting for the others')
  })

  it('starts nothing from an untrusted folder or past 30 units', async () => {
    const { host, created } = fakeHost()
    const untrusted = await startBatchWorkers(host, parent(), units, { trusted: () => false })
    expect(untrusted.ok).toBe(false)
    const many = Array.from({ length: 31 }, (_, i) => ({ title: `Unit ${i + 1}`, brief: 'Do it' }))
    const tooMany = await startBatchWorkers(host, parent(), many, { trusted: () => true })
    expect(tooMany.ok).toBe(false)
    if (!tooMany.ok) expect(tooMany.error).toContain('at most 30')
    expect(created).toHaveLength(0)
    expect(existsSync(join(configDir, 'worktrees', 'batch-repo-unit-1'))).toBe(false)
  })
})
