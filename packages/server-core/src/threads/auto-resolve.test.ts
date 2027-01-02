/**
 * Threads that resolve by themselves (as Claude's do), and the coordinator's follow-up tools.
 *
 * - A thread that reports Finished and leaves the person nothing (no change in its worktree, no
 *   pull request or pushed branch, nothing delivered, nothing it waits on) is resolved at once,
 *   `resolvedBy: 'auto'`, with its worktree removed; one with a change stays for review. The
 *   project's **Resolve threads by themselves** off keeps every thread.
 * - A thread working in the folder itself is resolved only when its mode changes no file (Chat).
 * - A Finished thread idle for 7 days is resolved when the project opens.
 * - `message_thread` runs a finished thread again (or steers a working one), reopens one the app
 *   resolved, refuses one the person resolved and the same words twice; `stop_thread` stops a
 *   working thread with its reason; `resolve_thread` resolves an idle one, never a working one.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { createArtifact } from '@nexgile/shared/artifacts/store'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { COORDINATOR_MODE_SLUG } from '@nexgile/shared/modes'
import { appendProjectChatEntry, COORDINATOR_NO_REPLY, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions, SendMessageOptions } from '@nexgile/shared/protocol'
import type { ThreadsToolCallbacks } from '@nexgile/session-tools-core'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { bringBackThreadFolder } from '../sessions/session-manager/thread-folder'
import { configureThreadsService, resetThreadsServiceForTests, ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'

type Script = (tools: ThreadsToolCallbacks, wake: string) => Promise<string>

// A test here runs git dozens of times; each run takes ~60ms on Windows, a few ms on Linux. On the hosted macOS
// runner the first test of "a thread that finishes with nothing left" takes 1 to 2 s and once passed 5 s (DSK-12)
if (process.platform !== 'linux') setDefaultTimeout(30_000)

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent: Array<{ sessionId: string; text: string }> = []
  readonly cancelled: string[] = []
  script: Script = async () => COORDINATOR_NO_REPLY
  service!: ThreadsService
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()

  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const coordinator = options?.modeSlug === COORDINATOR_MODE_SLUG
      const id = coordinator ? `coord-${this.created.length + 1}` : `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    getSession: async (id: string) => ({ id, isProcessing: false }) as never,
    sendMessage: async (sessionId: string, text: string) => {
      this.sent.push({ sessionId, text })
      if (sessionId.startsWith('coord-')) {
        let finalText = ''
        let reason: SessionCompletionEvent['reason'] = 'complete'
        try {
          finalText = await this.script(this.service.coordinator.toolCallbacksFor(sessionId)!, text)
        } catch (error) {
          finalText = String(error)
          reason = 'error'
        }
        for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
        return
      }
      return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async (sessionId: string) => {
      this.cancelled.push(sessionId)
      this.end(sessionId, 'interrupted')
    },
    isWaitingForPerson: () => false,
    getSessionSnapshot: (sessionId: string) => ({ id: sessionId, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 0 } }) as never,
    setSessionThinkingLevel: () => {},
  }

  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText?: string) {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }

  sentTo(sessionId: string): string[] { return this.sent.filter(s => s.sessionId === sessionId).map(s => s.text) }
}

let dir: string
let root: string
let folder: string
let sessions: FakeSessions
let settings: ThreadsSettings
let service: ThreadsService

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'auto-resolve-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  git(folder, ['init', '-q', '-b', 'main'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  git(folder, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(folder, 'README.md'), '# Shop\n')
  git(folder, ['add', '.'])
  git(folder, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'])
  sessions = new FakeSessions()
  settings = { ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3, defaultIsolation: 'worktree' }
  service = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    workspaceRoots: () => [root],
    sessions: sessions.api as never,
    settings: () => settings,
    onChanged: () => {},
    worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
    idleSweepMs: 0,
  })
  sessions.service = service
  addTrustedFolder(folder)
})

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  removeTrustedFolder(folder)
  // On Windows a git the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await new Promise(r => setTimeout(r, 100))
    }
  }
})

const record = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(th => th.id === id)!
const byTitle = (slug: string, title: string) => readThreadsIndex(root, slug).threads.find(th => th.title === title)!
const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 5))
  }
}

function createAutoStartProject() {
  const project = createProject(root, { name: 'Shop', workingDirectory: folder })
  return updateProject(root, project.slug, { threadSettings: { startPolicy: 'start' } })
}

/** The coordinator starts the threads the script asks for, for one message of the person. */
async function startThreads(projectId: string, starts: Array<Parameters<ThreadsToolCallbacks['startThread']>[0]>): Promise<string[]> {
  const ids: string[] = []
  sessions.script = async (tools) => {
    for (const start of starts) ids.push((await tools.startThread(start)).threadId)
    return COORDINATOR_NO_REPLY
  }
  service.coordinator.postMessage('ws', projectId, 'Please do this')
  await service.coordinator.idle('ws', projectId)
  // Its later wakes (the threads' reports) need nothing from it.
  sessions.script = async () => COORDINATOR_NO_REPLY
  return ids
}

/** The thread's session reports Finished and its turn ends (once it has its brief, as a real one does). */
async function finish(sessionId: string, extra: Record<string, unknown> = {}) {
  await until(() => sessions.sentTo(sessionId).length > 0)
  await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'Done.', did: 'Did it.', ...extra })
  sessions.end(sessionId, 'complete', 'Reported.')
}

describe('the disk of the workspace runs short', () => {
  const DAY = 24 * 60 * 60_000
  const workspaces = () => [{ id: 'ws', rootPath: root }]
  const never = () => false
  const standsIn = (slug: string, id: string) => record(slug, id).workDir ?? record(slug, id).worktree!
  const untouchedFor = (slug: string, id: string, ms: number) => updateThreads(root, slug, threads => {
    threads.find(t => t.id === id)!.lastActivityAt = new Date(Date.now() - ms).toISOString()
  })

  /** Finished threads, each with a commit that is pushed nowhere and a file that is not committed. */
  async function finishedThreads(titles: string[]) {
    settings.maxAtOnce = titles.length
    const project = createAutoStartProject()
    const ids = await startThreads(project.id, titles.map(title => ({ title, task: `${title}.` })))
    for (const id of ids) {
      await until(() => !!record(project.slug, id).sessionId)
      const at = standsIn(project.slug, id)
      writeFileSync(join(at, 'work.html'), `<p>${record(project.slug, id).title}</p>\n`)
      git(at, ['add', '.'])
      git(at, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'work'])
      writeFileSync(join(at, 'notes.txt'), 'not committed\n')
      await finish(record(project.slug, id).sessionId!)
      await until(() => !record(project.slug, id).running)
    }
    return { project, ids }
  }
  const gone = (slug: string, ids: string[]) => ids.map(id => !!record(slug, id).worktreeRemovedAt)

  it('resolved threads give their worktrees back first, then the ones nobody touched for a day; the others keep theirs', async () => {
    const { project, ids } = await finishedThreads(['Long ago', 'Resolved', 'Yesterday', 'Just now', 'Pinned', 'Runs its app'])
    const [longAgo, resolved, yesterday, justNow, pinned, runsApp] = ids as [string, string, string, string, string, string]
    await service.runner.resolveThread('ws', project.id, resolved, 'person')
    // its commit is pushed nowhere, so resolving alone left the folder
    expect(record(project.slug, resolved)).toMatchObject({ worktreeKept: { reason: 'unpushed' } })
    for (const [id, days] of [[longAgo, 30], [yesterday, 1.5], [pinned, 40], [runsApp, 50]] as const) untouchedFor(project.slug, id, days * DAY)
    updateThreads(root, project.slug, threads => { Object.assign(threads.find(t => t.id === pinned)!, { pinned: true }) })
    service.runner.apps.status = (async (id: string) => (id === runsApp ? { running: true } : undefined)) as never

    // as much as is needed, and no more
    expect(await service.makeDiskRoom(workspaces(), () => gone(project.slug, ids).filter(Boolean).length === 2)).toBe(2)
    expect(gone(project.slug, [resolved, longAgo, yesterday, justNow, pinned, runsApp])).toEqual([true, true, false, false, false, false])
    expect(record(project.slug, resolved).worktreeKept).toBeUndefined()

    expect(await service.makeDiskRoom(workspaces(), never)).toBe(1)
    expect(gone(project.slug, [yesterday, justNow, pinned, runsApp])).toEqual([true, false, false, false])
    expect(existsSync(standsIn(project.slug, yesterday))).toBe(false)
    expect(await service.makeDiskRoom(workspaces(), never)).toBe(0)
  }, 30_000)

  it('nothing is lost: the next words bring the folder back, with the commit and the file that was not committed', async () => {
    const { project, ids: [id] } = await finishedThreads(['Add a footer'])
    untouchedFor(project.slug, id!, 2 * DAY)
    const at = standsIn(project.slug, id!)
    const released: string[] = []
    ;(sessions.api as { releaseSessionAgent?: unknown }).releaseSessionAgent = async (sessionId: string) => { released.push(`${sessionId} ${existsSync(at)}`); return true }
    expect(await service.makeDiskRoom(workspaces(), never)).toBe(1)
    expect(existsSync(at)).toBe(false)
    // its agent was let go of while the folder was still there
    expect(released).toEqual([`${record(project.slug, id!).sessionId} true`])

    expect(await service.sendToThread('ws', project.id, id!, 'Make it dark.')).toBe('resumed')
    await until(() => sessions.sentTo(record(project.slug, id!).sessionId!).some(text => text.includes('Make it dark.')))
    expect(readFileSync(join(at, 'work.html'), 'utf8')).toBe('<p>Add a footer</p>\n')
    expect(readFileSync(join(at, 'notes.txt'), 'utf8')).toBe('not committed\n')
    expect(git(at, ['status', '--porcelain'])).toBe('?? notes.txt')
  })

  it('words that come while the folder goes wait, and then have it; the coordinator\'s too', async () => {
    const { project, ids } = await finishedThreads(['Add a footer', 'Add a header'])
    const remove = service.runner.worktrees.remove.bind(service.runner.worktrees)
    for (const [id, how] of [[ids[0]!, 'person'], [ids[1]!, 'coordinator']] as const) {
      untouchedFor(project.slug, id, 2 * DAY)
      const { sessionId } = record(project.slug, id)
      let goes!: () => void
      const isGoing = new Promise<void>(resolve => { goes = resolve })
      // as on a large repository, where it takes seconds
      service.runner.worktrees.remove = async (request) => { goes(); await new Promise(r => setTimeout(r, 150)); return remove(request) }
      const room = service.makeDiskRoom(workspaces(), never)
      await isGoing
      if (how === 'person') await service.sendToThread('ws', project.id, id, 'One more thing.')
      else {
        sessions.script = async (tools) => { await tools.messageThread!({ thread_id: id, message: 'One more thing.' }); return COORDINATOR_NO_REPLY }
        service.coordinator.postMessage('ws', project.id, 'Tell it')
        await service.coordinator.idle('ws', project.id)
      }
      await room
      await until(() => sessions.sentTo(sessionId!).some(text => text.includes('One more thing.')))
      expect(record(project.slug, id).worktreeRemovedAt).toBeUndefined()
      expect(readFileSync(join(standsIn(project.slug, id), 'notes.txt'), 'utf8')).toBe('not committed\n')
      service.runner.worktrees.remove = remove
    }
  }, 15_000)

  it('a thread that has begun to work since the list was made keeps its folder, and one that cannot go does not hold the others up', async () => {
    const { project, ids } = await finishedThreads(['First', 'Second', 'Third'])
    ids.forEach((id, i) => untouchedFor(project.slug, id, (10 - i) * DAY))
    const remove = service.runner.worktrees.remove.bind(service.runner.worktrees)
    service.runner.worktrees.remove = async (request) => {
      if (request.thread.id !== ids[0]) return remove(request)
      updateThreads(root, project.slug, threads => { threads.find(t => t.id === ids[1])!.running = true })
      throw new Error('the disk cannot be read')
    }
    expect(await service.makeDiskRoom(workspaces(), never)).toBe(1)
    expect(gone(project.slug, ids)).toEqual([false, false, true])
    // and what held the first one up is not remembered as somebody who works in it
    service.runner.worktrees.remove = remove
    expect(await service.makeDiskRoom(workspaces(), never)).toBe(1)
    expect(gone(project.slug, ids)).toEqual([true, false, true])
  })
})

describe('a thread that finishes with nothing left', () => {
  it('a scheduled run that only reports is not said to have failed to change a file (#1114)', async () => {
    const project = createAutoStartProject()
    const started = service.startScheduledRun('ws', project.id, { taskId: 'count', name: 'Count the files', prompt: 'Count the .sql files.', trigger: 'schedule' }) as { threadId: string }
    await until(() => !!record(project.slug, started.threadId).sessionId)
    await finish(record(project.slug, started.threadId).sessionId!, { summary: '89 .sql files.' })
    await until(() => !!record(project.slug, started.threadId).lastReport)
    const report = record(project.slug, started.threadId).lastReport!.report
    expect(report).toMatchObject({ outcome: 'finished', summary: '89 .sql files.' })
    expect(report.appChecks).toBeUndefined()
  })

  it('a scheduled run that found nothing new does not stay, and the coordinator is not asked about it', async () => {
    const project = createAutoStartProject()
    let asked = 0
    sessions.script = async () => { asked++; return COORDINATOR_NO_REPLY }
    const runs = async (taskId: string, extra: Record<string, unknown>, runMode?: 'inside_thread') => {
      const { threadId } = service.startScheduledRun('ws', project.id, { taskId, name: 'Invoices', prompt: 'Tell me about new ones.', trigger: 'schedule', ...(runMode ? { runMode } : {}) }) as { threadId: string }
      await until(() => !!record(project.slug, threadId).sessionId)
      await finish(record(project.slug, threadId).sessionId!, extra)
      await until(() => !!record(project.slug, threadId).lastReport)
      return threadId
    }
    const quiet = await runs('own', { nothing_new: true })
    await until(() => !!record(project.slug, quiet).worktreeRemovedAt)
    expect(record(project.slug, quiet)).toMatchObject({ resolvedBy: 'auto', lastReport: { report: { nothingNew: true } } })
    expect(existsSync(record(project.slug, quiet).worktree!)).toBe(false)
    // what runs continue stays for the next one, and what has something to tell stays for the person
    const continued = await runs('one', { nothing_new: true }, 'inside_thread')
    await service.coordinator.idle('ws', project.id)
    expect(asked).toBe(0)
    const told = await runs('own', { summary: 'INV-1 is open.' })
    await until(() => asked > 0)
    await new Promise(r => setTimeout(r, 300))
    for (const id of [continued, told]) expect(record(project.slug, id).resolvedAt).toBeUndefined()

    // Somebody lets the runs continue one thread from now on: the last one is that thread, and a quiet run does not end it
    const sent = sessions.sentTo(record(project.slug, told).sessionId!).length
    expect(service.startScheduledRun('ws', project.id, { taskId: 'own', name: 'Invoices', prompt: 'Tell me about new ones.', trigger: 'schedule', runMode: 'inside_thread' })).toMatchObject({ threadId: told, continued: true })
    await until(() => sessions.sentTo(record(project.slug, told).sessionId!).length > sent)
    await finish(record(project.slug, told).sessionId!, { nothing_new: true })
    await until(() => record(project.slug, told).lastReport?.report.nothingNew === true)
    await new Promise(r => setTimeout(r, 300))
    expect(record(project.slug, told).resolvedAt).toBeUndefined()
  })

  it('a thread whose work is a creation is not said to have failed to change a file, and stays for the person', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Fee calculator', task: 'Make an app creation that multiplies.' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const sessionId = record(project.slug, id!).sessionId!
    const made = await createArtifact(root, {
      type: 'doc', name: 'Fee calculator', icon: 'chart', description: 'Multiplies.', content: '# Fees',
      provenance: { sessionId, turnId: 't', place: 'thread', projectId: project.id, threadId: id!, createdBy: 'agent' },
      owner: { kind: 'thread', projectId: project.id, threadId: id!, sessionId },
    })
    await finish(sessionId, { artifacts: [made.config.id] })
    await until(() => !!record(project.slug, id!).lastReport)
    const report = record(project.slug, id!).lastReport!.report
    expect(report.artifacts).toMatchObject([{ id: made.config.id }])
    expect(report.appChecks).toBeUndefined()
    expect(record(project.slug, id!).resolvedAt).toBeUndefined()
  })

  it('is resolved by itself, its worktree removed; one with a change stays for review', async () => {
    const project = createAutoStartProject()
    const [quiet, changed, claimed] = await startThreads(project.id, [
      // A mode that changes no file: nothing to review.
      { title: 'Review checkout', task: 'Say what is wrong with checkout.', mode: 'reviewer' },
      { title: 'Add a footer', task: 'Add a footer.' },
      // #344: a Code thread that says it finished but changed nothing: flagged, and it stays.
      { title: 'Add a header', task: 'Add a header.' },
    ])
    await until(() => [quiet, changed, claimed].every(id => !!record(project.slug, id!).sessionId))
    const quietThread = record(project.slug, quiet!)
    const changedThread = record(project.slug, changed!)
    expect(quietThread.worktree).toBeDefined()
    expect(existsSync(quietThread.worktree!)).toBe(true)

    // One writes a file in its worktree; the other only reads.
    writeFileSync(join(changedThread.workDir ?? changedThread.worktree!, 'footer.html'), '<footer/>\n')
    await finish(quietThread.sessionId!)
    await finish(changedThread.sessionId!)
    await finish(record(project.slug, claimed!).sessionId!)

    await until(() => !!record(project.slug, quiet!).resolvedAt)
    expect(record(project.slug, quiet!).resolvedBy).toBe('auto')
    await until(() => !!record(project.slug, quiet!).worktreeRemovedAt)
    expect(existsSync(quietThread.worktree!)).toBe(false)
    // Its branch is kept, as for any resolved thread.
    expect(git(folder, ['branch', '--list', quietThread.branch!])).toContain(quietThread.branch!)
    // Give the other one the same time to be resolved, wrongly.
    await new Promise(r => setTimeout(r, 300))
    expect(record(project.slug, changed!).resolvedAt).toBeUndefined()
    expect(threadState(record(project.slug, changed!))).toBe('finished')
    expect(record(project.slug, changed!).lastReport?.report.appChecks).toBeUndefined()
    expect(record(project.slug, claimed!).resolvedAt).toBeUndefined()
    expect(record(project.slug, claimed!).worktreeRemovedAt).toBeUndefined()
    expect(record(project.slug, claimed!).lastReport?.report.appChecks).toEqual([{ kind: 'no_change', note: expect.stringContaining('no change since its base') }])
    expect(record(project.slug, quiet!).lastReport?.report.appChecks).toBeUndefined()

    // Reopen brings the resolved one back.
    await service.runner.reopenThread('ws', project.id, quiet!)
    expect(record(project.slug, quiet!).resolvedAt).toBeUndefined()
  })

  it('is asked back once in a turn when it says "finished" about a line that is not met, and its second word counts', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Repair the order', task: 'Repair the order.' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const thread = record(project.slug, id!)
    const sessionId = thread.sessionId!
    await until(() => sessions.sentTo(sessionId).length > 0)
    const report = (outcome: 'finished' | 'blocked') => getThreadReportCallbacks(sessionId)!.report({
      outcome, summary: 'Sends a content type.', did: 'Added it.', done_when: [{ line: 'The order is sent', met: false, how: 'SUPPLIER_KEY is not set' }],
    })
    // without a change it hears that first, and is asked about the line when there is one
    expect((await report('finished')).message).not.toContain('is not met')
    writeFileSync(join(thread.workDir ?? thread.worktree!, 'supplier.mjs'), 'export {}\n')
    const asked = (await report('finished')).message
    expect(asked).toContain('Report recorded (finished). It shows under your thread\'s card when your turn ends. But the line "The order is sent" is not met.')
    expect(asked).toContain('call report_to_project once more with the outcome "blocked"')
    expect((await report('finished')).message).toBe('Report recorded (finished). It shows under your thread\'s card when your turn ends. End your turn now.')
    expect((await report('blocked')).message).toContain('Report recorded (blocked).')
    sessions.end(sessionId, 'complete', 'Reported.')
    await until(() => !!record(project.slug, id!).lastReport)
    expect(record(project.slug, id!).lastReport!.report.outcome).toBe('blocked')
  })

  it('is not said to have changed no file when its work is in a folder the person let it change', async () => {
    const project = createAutoStartProject()
    const [notes] = await startThreads(project.id, [{ title: 'Write the notes', task: 'Write the notes.' }])
    await until(() => !!record(project.slug, notes!).sessionId)
    updateThreads(root, project.slug, threads => {
      threads.find(thread => thread.id === notes)!.folderGrants = [{ path: join(tmpdir(), 'notes'), access: 'change', at: new Date().toISOString() }]
    })
    await finish(record(project.slug, notes!).sessionId!)
    await until(() => threadState(record(project.slug, notes!)) === 'finished')
    expect(record(project.slug, notes!).lastReport?.report.appChecks).toBeUndefined()
    expect(record(project.slug, notes!).resolvedAt).toBeUndefined()
  })

  it('stays when it delivered something, waits on the person, or the project turned it off', async () => {
    const project = createAutoStartProject()
    const [delivered, waits] = await startThreads(project.id, [
      { title: 'Write a plan', task: 'Write the plan.' },
      { title: 'Check keys', task: 'Check the keys.' },
    ])
    await until(() => !!record(project.slug, delivered!).sessionId && !!record(project.slug, waits!).sessionId)
    const plan = record(project.slug, delivered!)
    // It hands the person a file (one already committed, so its worktree has no change).
    await finish(plan.sessionId!, { delivered: [join(plan.workDir ?? plan.worktree!, 'README.md')] })
    // A report naming what it waits on the person for.
    await finish(record(project.slug, waits!).sessionId!, { waits_on: 'The STRIPE_KEY secret' })
    await new Promise(r => setTimeout(r, 300))
    expect(record(project.slug, delivered!).lastReport?.report.delivered?.length).toBe(1)
    expect(record(project.slug, delivered!).resolvedAt).toBeUndefined()
    expect(record(project.slug, waits!).resolvedAt).toBeUndefined()

    // With the setting off, nothing resolves by itself.
    updateProject(root, project.slug, { threadSettings: { ...project.threadSettings, autoResolve: false } })
    const [kept] = await startThreads(project.id, [{ title: 'Explain tax', task: 'Say how tax works.' }])
    await until(() => !!record(project.slug, kept!).sessionId)
    await finish(record(project.slug, kept!).sessionId!)
    await new Promise(r => setTimeout(r, 300))
    expect(record(project.slug, kept!).resolvedAt).toBeUndefined()
    expect(threadState(record(project.slug, kept!))).toBe('finished')
  })

  it('in the folder itself: a Chat thread is resolved, a Code thread stays (its changes cannot be told apart)', async () => {
    settings = { ...settings, defaultIsolation: 'folder' }
    const project = createAutoStartProject()
    const [chat, code] = await startThreads(project.id, [
      { title: 'Answer a question', task: 'What does checkout do?', mode: 'chat' },
      { title: 'Tidy code', task: 'Tidy it.' },
    ])
    await until(() => !!record(project.slug, chat!).sessionId && !!record(project.slug, code!).sessionId)
    expect(record(project.slug, chat!).worktree).toBeUndefined()
    await finish(record(project.slug, chat!).sessionId!)
    await finish(record(project.slug, code!).sessionId!)
    await until(() => !!record(project.slug, chat!).resolvedAt)
    expect(record(project.slug, chat!).resolvedBy).toBe('auto')
    await new Promise(r => setTimeout(r, 200))
    expect(record(project.slug, code!).resolvedAt).toBeUndefined()
  })

  it('a thread that others wait for stays open until they are done, then is resolved with them', async () => {
    const project = createAutoStartProject()
    let first = ''
    sessions.script = async (tools) => {
      first = (await tools.startThread({ title: 'Read the API', task: 'Read it.', mode: 'reviewer' })).threadId
      await tools.startThread({ title: 'Use the API', task: 'Use it.', waits_for: [first], mode: 'reviewer' })
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Read then use the API')
    await service.coordinator.idle('ws', project.id)
    await until(() => !!record(project.slug, first).sessionId)
    await finish(record(project.slug, first).sessionId!)
    await until(() => !!byTitle(project.slug, 'Use the API').sessionId)
    await new Promise(r => setTimeout(r, 200))
    expect(record(project.slug, first).resolvedAt).toBeUndefined()
    // Its waiter starts from its branch, and is resolved by itself once it finishes with nothing.
    await finish(byTitle(project.slug, 'Use the API').sessionId!)
    await until(() => !!byTitle(project.slug, 'Use the API').resolvedAt)
    // With no open thread waiting for it any more, the one it waited for is resolved too.
    await until(() => !!record(project.slug, first).resolvedAt)
    expect(record(project.slug, first).resolvedBy).toBe('auto')
  })
})

describe('idle for 7 days', () => {
  it('a Finished thread is resolved when the project opens; a Blocked one is not', async () => {
    const project = createAutoStartProject()
    const old = new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString()
    const make = (title: string, outcome: 'finished' | 'blocked'): ThreadRecord => ({
      id: newThreadsId('thr'), title, task: 'x', createdAt: old, lastActivityAt: old, folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], sessionId: `old-${title}`,
      lastReport: { at: old, report: { outcome, summary: 'ok', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [], delivered: ['/x/plan.md'] } },
    })
    const done = make('Old work', 'finished')
    const blocked = make('Old question', 'blocked')
    updateThreads(root, project.slug, threads => { threads.push(done, blocked) })
    for (const th of [done, blocked]) appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: old, kind: 'thread_card', threadId: th.id, title: th.title })
    service.watchProject('ws', project.id)
    await until(() => !!record(project.slug, done.id).resolvedAt)
    expect(record(project.slug, done.id).resolvedBy).toBe('auto')
    expect(record(project.slug, blocked.id).resolvedAt).toBeUndefined()

    // The person writes to it a week later: it is open again and carries on with the words.
    expect(await service.sendToThread('ws', project.id, done.id, 'Is this still right?')).toBe('resumed')
    expect(record(project.slug, done.id).resolvedAt).toBeUndefined()
    expect(threadState(record(project.slug, done.id))).toBe('working')
    await until(() => sessions.sentTo('old-Old work').some(text => text.includes('Is this still right?')))
  })
})

describe('the person\'s message to a resolved thread (as Claude\'s project threads take it)', () => {
  it('reopens a thread the app resolved, brings its worktree back and sets it up before the thread reads the words', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Review checkout', task: 'Say what is wrong with checkout.', mode: 'reviewer' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const started = record(project.slug, id!)
    const sessionId = started.sessionId!
    const workDir = started.workDir ?? started.worktree!
    await finish(sessionId)
    await until(() => !!record(project.slug, id!).worktreeRemovedAt)
    expect(record(project.slug, id!).resolvedBy).toBe('auto')
    expect(existsSync(started.worktree!)).toBe(false)

    // A setup command that takes a moment: the words wait for it.
    const setupCommand = process.platform === 'win32' ? 'ping -n 2 127.0.0.1 > nul && echo set > .setup-ran' : 'sleep 0.3 && echo set > .setup-ran'
    updateProject(root, project.slug, { environment: { setupCommand } })
    const setUpWhenSent: boolean[] = []
    const send = sessions.api.sendMessage
    sessions.api.sendMessage = (async (to: string, text: string) => {
      if (to === sessionId) setUpWhenSent.push(existsSync(join(workDir, '.setup-ran')))
      return send(to, text)
    }) as typeof send
    const before = sessions.sentTo(sessionId).length

    expect(await service.sendToThread('ws', project.id, id!, 'Also check the cart.')).toBe('resumed')
    const reopened = record(project.slug, id!)
    expect(reopened.resolvedAt).toBeUndefined()
    expect(reopened.resolvedBy).toBeUndefined()
    expect(threadState(reopened)).toBe('working')
    await until(() => sessions.sentTo(sessionId).length > before, 10_000)
    expect(sessions.sentTo(sessionId).at(-1)).toContain('Also check the cart.')
    expect(setUpWhenSent).toEqual([true])
    expect(existsSync(started.worktree!)).toBe(true)
    expect(record(project.slug, id!).worktreeRemovedAt).toBeUndefined()
    expect(record(project.slug, id!).setup).toMatchObject({ state: 'done' })
  }, 15_000)

  it('its chat, written to from the list of chats, has its folder back before its agent starts, with what it had changed', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Add a footer', task: 'Add a footer.' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const { sessionId, worktree, workDir } = record(project.slug, id!)
    writeFileSync(join(workDir ?? worktree!, 'footer.html'), '<footer/>\n')
    await finish(sessionId!)
    await service.runner.resolveThread('ws', project.id, id!)
    await until(() => !!record(project.slug, id!).worktreeRemovedAt)
    expect(existsSync(worktree!)).toBe(false)

    configureThreadsService(() => service.host)
    try {
      const chat = { id: sessionId!, workingDirectory: workDir ?? worktree!, workspace: { id: 'ws' } }
      await bringBackThreadFolder(chat)
      expect(readFileSync(join(chat.workingDirectory, 'footer.html'), 'utf8')).toBe('<footer/>\n')
      expect(record(project.slug, id!)).toMatchObject({ worktree })
      expect(record(project.slug, id!).worktreeRemovedAt).toBeUndefined()
      expect(record(project.slug, id!).resolvedAt).toBeUndefined()

      // A chat that is no thread's: its folder stays gone, and nothing fails here
      const other = { ...chat, id: 'no-thread', workingDirectory: join(dir, 'gone') }
      await bringBackThreadFolder(other)
      expect(existsSync(other.workingDirectory)).toBe(false)
    } finally {
      resetThreadsServiceForTests()
    }
  }, 15_000)

  it('words written while it is still being resolved wait for its worktree to go, then bring it back before the thread reads them', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Review checkout', task: 'Say what is wrong with checkout.', mode: 'reviewer' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const started = record(project.slug, id!)
    const sessionId = started.sessionId!
    // Removing the worktree takes a moment, as Git does on Windows (DSK-06: the Windows e2e reopened the thread before
    // its worktree went, then the worktree went from under it and its agent could not start there)
    const worktrees = service.runner.worktrees
    const remove = worktrees.remove.bind(worktrees)
    let removing = false
    worktrees.remove = (async (request: Parameters<typeof remove>[0]) => {
      removing = true
      await new Promise(r => setTimeout(r, 300))
      return remove(request)
    }) as typeof remove
    const before = sessions.sentTo(sessionId).length
    await finish(sessionId)
    await until(() => removing)
    expect(record(project.slug, id!).resolvedBy).toBe('auto')
    expect(record(project.slug, id!).worktreeRemovedAt).toBeUndefined()

    expect(await service.sendToThread('ws', project.id, id!, 'Also check the cart.')).toBe('resumed')
    await until(() => sessions.sentTo(sessionId).length > before && sessions.sentTo(sessionId).at(-1)!.includes('Also check the cart.'), 10_000)
    // Longer than the removal takes: nothing goes from under the reopened thread
    await new Promise(r => setTimeout(r, 600))
    const reopened = record(project.slug, id!)
    expect(reopened.resolvedAt).toBeUndefined()
    expect(reopened.worktreeRemovedAt).toBeUndefined()
    expect(existsSync(started.worktree!)).toBe(true)
  }, 15_000)

  it('reopens one the person resolved, with the change it had made, and one a merged pull request resolved', async () => {
    const project = createAutoStartProject()
    const [mine, merged] = await startThreads(project.id, [
      { title: 'Add a footer', task: 'Add a footer.' },
      { title: 'Add a header', task: 'Add a header.' },
    ])
    await until(() => !!record(project.slug, mine!).sessionId && !!record(project.slug, merged!).sessionId)
    const footer = record(project.slug, mine!)
    const footerDir = footer.workDir ?? footer.worktree!
    writeFileSync(join(footerDir, 'footer.html'), '<footer/>\n')
    await finish(footer.sessionId!)
    await finish(record(project.slug, merged!).sessionId!)
    await service.runner.resolveThread('ws', project.id, mine!, 'person')
    // The PR watcher resolves a thread whose pull requests all merged as the coordinator.
    await service.runner.resolveThread('ws', project.id, merged!, 'coordinator')
    expect(record(project.slug, mine!).worktreeRemovedAt).toBeDefined()
    expect(existsSync(footerDir)).toBe(false)

    expect(await service.sendToThread('ws', project.id, mine!, 'Make it dark.')).toBe('resumed')
    expect(record(project.slug, mine!).resolvedAt).toBeUndefined()
    await until(() => sessions.sentTo(footer.sessionId!).some(text => text.includes('Make it dark.')))
    // Its worktree came back with the change saved when it was resolved.
    expect(readFileSync(join(footerDir, 'footer.html'), 'utf8')).toBe('<footer/>\n')

    const header = record(project.slug, merged!)
    expect(await service.sendToThread('ws', project.id, merged!, 'One more thing.')).toBe('resumed')
    expect(record(project.slug, merged!).resolvedAt).toBeUndefined()
    expect(threadState(record(project.slug, merged!))).toBe('working')
    await until(() => sessions.sentTo(header.sessionId!).some(text => text.includes('One more thing.')))
  })

  /** A finished reviewer thread the app resolved, its worktree removed; `log` records each message as it reaches it. */
  async function resolvedReviewer(setupCommand?: string) {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Review checkout', task: 'Say what is wrong with checkout.', mode: 'reviewer' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const started = record(project.slug, id!)
    const sessionId = started.sessionId!
    const workDir = started.workDir ?? started.worktree!
    await finish(sessionId)
    await until(() => !!record(project.slug, id!).worktreeRemovedAt)
    expect(record(project.slug, id!).resolvedBy).toBe('auto')
    if (setupCommand) updateProject(root, project.slug, { environment: { setupCommand } })
    const log: string[] = []
    const send = sessions.api.sendMessage
    sessions.api.sendMessage = (async (to: string, text: string) => {
      if (to === sessionId) log.push(`${setupCommand ? (existsSync(join(workDir, '.setup-ran')) ? 'set up: ' : 'NOT SET UP: ') : ''}${text}`)
      return send(to, text)
    }) as typeof send
    return { project, id: id!, sessionId, workDir, log }
  }
  const slowSetup = process.platform === 'win32' ? 'ping -n 2 127.0.0.1 > nul && echo set > .setup-ran' : 'sleep 0.5 && echo set > .setup-ran'

  it('two messages written while its worktree is set up again reach it in the order written, both after the setup', async () => {
    const { project, id, log } = await resolvedReviewer(slowSetup)
    expect(await service.sendToThread('ws', project.id, id, 'First words.')).toBe('resumed')
    expect(await service.sendToThread('ws', project.id, id, 'Second words.')).toBe('steered')
    await until(() => log.length === 2, 10_000)
    expect(log).toEqual(['set up: First words.', 'set up: Second words.'])
  }, 15_000)

  it('with Max Worktrees reached by working threads the send is refused and changes nothing; once one is free it goes', async () => {
    ;(service.runner.worktrees as unknown as { maxPerRepo: number }).maxPerRepo = 2
    const { project, id, sessionId, log } = await resolvedReviewer()
    const [b, c] = await startThreads(project.id, [{ title: 'Add a footer', task: 'Add a footer.' }, { title: 'Add a header', task: 'Add a header.' }])
    await until(() => !!record(project.slug, b!).sessionId && !!record(project.slug, c!).sessionId)
    const sentBefore = sessions.sentTo(sessionId).length

    await expect(service.sendToThread('ws', project.id, id, 'Words with no room.')).rejects.toThrow(/Max Worktrees is reached/)
    const kept = record(project.slug, id)
    expect(kept.resolvedBy).toBe('auto')
    expect(threadState(kept)).toBe('resolved')
    expect(kept.running).toBeUndefined()
    expect(kept.retry).toBeUndefined()
    expect(sessions.sentTo(sessionId)).toHaveLength(sentBefore)

    // The footer thread reports and is idle: its worktree can go (saved for it) to make room.
    await finish(record(project.slug, b!).sessionId!)
    await until(() => !record(project.slug, b!).running)
    expect(await service.sendToThread('ws', project.id, id, 'Words with room.')).toBe('resumed')
    expect(record(project.slug, b!).worktreeRemovedAt).toBeDefined()
    expect(record(project.slug, c!).worktreeRemovedAt).toBeUndefined()
    await until(() => log.length === 1)
    expect(log).toEqual(['Words with room.'])
    expect(record(project.slug, id).worktreeRemovedAt).toBeUndefined()
    expect(threadState(record(project.slug, id))).toBe('working')
  }, 20_000)

  it('carried on, it is resolved by itself again when it finishes with nothing left', async () => {
    const { project, id, sessionId, log } = await resolvedReviewer()
    expect(await service.sendToThread('ws', project.id, id, 'And the cart?')).toBe('resumed')
    await until(() => log.length === 1)
    await getThreadReportCallbacks(sessionId)!.report({ outcome: 'finished', summary: 'The cart is fine.', did: 'Looked at it.' })
    sessions.end(sessionId, 'complete', 'Reported.')
    await until(() => !!record(project.slug, id).resolvedAt && !!record(project.slug, id).worktreeRemovedAt)
    expect(record(project.slug, id).resolvedBy).toBe('auto')
    expect(record(project.slug, id).lastReport?.report.summary).toBe('The cart is fine.')
  })

  it('takes words from the page of its chat as those of its pane: kept for its checks, sent as that chat sends them', async () => {
    const { project, id, sessionId, log } = await resolvedReviewer()
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === id)
      if (th) th.verification = { state: 'passed', rounds: 0, at: '2026-12-26T10:00:00.000Z' }
    })
    const delivered: Array<{ text: string; options?: SendMessageOptions }> = []
    const send = {
      options: { optimisticMessageId: 'typed-1', skillSlugs: ['review'] },
      deliver: async (text: string, options?: SendMessageOptions) => { delivered.push({ text, options }) },
      notSent: (error: unknown) => { throw error },
    }
    expect(await service.sendFromChat('ws', sessionId, 'Leave the cart out.', send)).toBe(true)
    await until(() => delivered.length === 1)
    expect(delivered[0]).toMatchObject({ text: 'Leave the cart out.', options: { optimisticMessageId: 'typed-1', skillSlugs: ['review'] } })
    expect(delivered[0]!.options!.turnNote).toContain('The person wrote the message above')
    const taken = record(project.slug, id)
    expect(taken.personSaid?.map(said => said.text)).toEqual(['Leave the cart out.'])
    expect(taken.verification).toBeUndefined()
    expect(threadState(taken)).toBe('working')

    // Its turn is on: more words are steered into it, in the same way
    expect(await service.sendFromChat('ws', sessionId, 'And the taxes.', send)).toBe(true)
    await until(() => delivered.length === 2)
    expect(record(project.slug, id).personSaid).toHaveLength(2)
    expect(log).toEqual([])

    // SHW-4: words of somebody with whom the chat is shared alone stay marked as theirs, and are there once
    const outside = { door: 'shared_chat', id: 'n1' }
    const fromReader = { ...send, options: { outside, author: { id: 'user-victor', name: 'Victor' }, sentAs: 'shared:n1' } }
    expect(await service.sendFromChat('ws', sessionId, 'And the tips?', fromReader)).toBe(true)
    await until(() => delivered.length === 3)
    expect(delivered[2]!.options).toMatchObject(fromReader.options)
    delivered.pop()

    // Another chat's words, the app's own messages and /compact are not the thread's
    expect(await service.sendFromChat('ws', 'another-chat', 'Hello', send)).toBe(false)
    expect(await service.sendFromChat('ws', sessionId, 'Go on.', { ...send, options: { hidden: true } })).toBe(false)
    expect(await service.sendFromChat('ws', sessionId, '/compact', send)).toBe(false)
    expect(delivered).toHaveLength(2)
  })

  it('refuses words from the page of its chat at its budget, and says so where the turn cannot start', async () => {
    const { project, id, sessionId } = await resolvedReviewer()
    const delivered: string[] = []
    const refused: unknown[] = []
    const send = { options: {}, deliver: async (text: string) => { delivered.push(text) }, notSent: (error: unknown) => { refused.push(error) } }
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === id)
      if (th) th.budget = { usd: 1, base: 1 }
    })
    let costUsd = 1.5
    sessions.api.getSessionSnapshot = ((sid: string) => ({ id: sid, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd } })) as never
    await expect(service.sendFromChat('ws', sessionId, 'Over budget.', send)).rejects.toThrow('This thread reached its budget')
    expect(threadState(record(project.slug, id))).toBe('needs_you')
    expect(record(project.slug, id).pendingNotes).toBeUndefined()

    costUsd = 0.1
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === id)
      if (th) th.budget = { usd: 5, base: 5 }
    })
    service.runner.worktrees.reopen = async () => { throw new Error('The disk is full.') }
    await service.sendFromChat('ws', sessionId, 'Within budget.', send)
    await until(() => refused.length === 1)
    expect(String(refused[0])).toContain('The disk is full.')
    expect(record(project.slug, id).pendingNotes).toBeUndefined()
    expect(delivered).toEqual([])
  })

  it('at its budget it is reopened and the words wait for Approve; then its worktree comes back and they go', async () => {
    const { project, id, sessionId, log } = await resolvedReviewer()
    updateThreads(root, project.slug, threads => {
      const th = threads.find(t => t.id === id)
      if (th) th.budget = { usd: 1, base: 1 }
    })
    sessions.api.getSessionSnapshot = ((sid: string) => ({ id: sid, tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd: 1.5 } })) as never
    expect(await service.sendToThread('ws', project.id, id, 'Budget words.')).toBe('budget')
    const held = record(project.slug, id)
    expect(held.resolvedAt).toBeUndefined()
    expect(threadState(held)).toBe('needs_you')
    expect(held.pendingNotes).toEqual(['Budget words.'])
    expect(log).toEqual([])
    await service.runner.answerBudget('ws', project.id, id, true)
    await until(() => log.length === 1)
    expect(log[0]).toContain('Budget words.')
    expect(record(project.slug, id).worktreeRemovedAt).toBeUndefined()
    expect(threadState(record(project.slug, id))).toBe('working')
  })

  it('Reopen and then words at once: the turn waits for the setup Reopen started', async () => {
    const { project, id, log } = await resolvedReviewer(slowSetup)
    await service.runner.reopenThread('ws', project.id, id)
    expect(record(project.slug, id).setup).toMatchObject({ state: 'running' })
    expect(await service.sendToThread('ws', project.id, id, 'Right after Reopen.')).toBe('resumed')
    await until(() => log.length === 1, 10_000)
    expect(log).toEqual(['set up: Right after Reopen.'])
  }, 15_000)

  it("the coordinator's message to it waits for the setup too, and the person's words written meanwhile go after it", async () => {
    const { project, id, log } = await resolvedReviewer(slowSetup)
    sessions.script = async (tools) => {
      await tools.messageThread!({ thread_id: id, message: 'Also check the totals.' })
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Ask it about the totals')
    await service.coordinator.idle('ws', project.id)
    sessions.script = async () => COORDINATOR_NO_REPLY
    expect(threadState(record(project.slug, id))).toBe('working')
    expect(await service.sendToThread('ws', project.id, id, 'And the taxes.')).toBe('steered')
    await until(() => log.length === 2, 10_000)
    expect(log[0]).toMatch(/^set up: [\s\S]*Also check the totals\./)
    expect(log[1]).toBe('set up: And the taxes.')
  }, 15_000)
})

describe('the coordinator\'s follow-up tools', () => {
  it('message_thread runs a finished thread again, reopens one the app resolved, and refuses repeats', async () => {
    settings = { ...settings, defaultIsolation: 'folder' }
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Answer', task: 'What is X?', mode: 'chat' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const sessionId = record(project.slug, id!).sessionId!
    await finish(sessionId)
    await until(() => record(project.slug, id!).resolvedBy === 'auto')

    const results: string[] = []
    sessions.script = async (tools) => {
      results.push((await tools.messageThread!({ thread_id: id!, message: 'Also say what Y is.' })).message)
      await tools.messageThread!({ thread_id: id!, message: '  also say what y is. ' }).catch((e: Error) => { results.push(e.message) })
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Also Y please')
    await service.coordinator.idle('ws', project.id)
    expect(results[0]).toContain('works again')
    expect(results[1]).toContain('You already sent')
    expect(record(project.slug, id!).resolvedAt).toBeUndefined()
    expect(threadState(record(project.slug, id!))).toBe('working')
    await until(() => sessions.sentTo(sessionId).length > 1)
    expect(sessions.sentTo(sessionId).at(-1)).toContain('A message from the project\'s coordinator about your work:\nAlso say what Y is.')
    const line = readProjectChat(root, project.slug).find(e => e.kind === 'thread_message')
    expect(line).toMatchObject({ from: 'coordinator', to: id, delivery: 'ran' })

    // Resolved by the person: theirs; the coordinator may not reopen it.
    await finish(sessionId)
    await until(() => !!record(project.slug, id!).resolvedAt)
    await service.runner.reopenThread('ws', project.id, id!)
    await service.runner.resolveThread('ws', project.id, id!, 'person')
    let refusal = ''
    sessions.script = async (tools) => {
      await tools.messageThread!({ thread_id: id!, message: 'One more.' }).catch((e: Error) => { refusal = e.message })
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'One more')
    await service.coordinator.idle('ws', project.id)
    expect(refusal).toContain('The person resolved "Answer"')
    expect(record(project.slug, id!).resolvedBy).toBe('person')
  })

  it('stop_thread stops a working thread with its reason; resolve_thread resolves only an idle one', async () => {
    const project = createAutoStartProject()
    const [id] = await startThreads(project.id, [{ title: 'Build search', task: 'Build search.' }])
    await until(() => !!record(project.slug, id!).sessionId)
    const results: string[] = []
    sessions.script = async (tools) => {
      await tools.resolveThread!({ thread_id: id! }).catch((e: Error) => { results.push(e.message) })
      results.push((await tools.stopThread!({ thread_id: id!, reason: 'Another thread already builds search.' })).message)
      await tools.stopThread!({ thread_id: id!, reason: 'Again.' }).catch((e: Error) => { results.push(e.message) })
      results.push((await tools.resolveThread!({ thread_id: id! })).message)
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Stop the search thread, it is a duplicate')
    await service.coordinator.idle('ws', project.id)
    expect(results[0]).toContain('is working')
    expect(sessions.cancelled).toContain(record(project.slug, id!).sessionId!)
    expect(results[2]).toContain('is stopped already')
    expect(results[3]).toContain('is resolved')
    const th = record(project.slug, id!)
    expect(th.stopped).toMatchObject({ reason: 'coordinator', why: 'Another thread already builds search.' })
    expect(th.lastReport?.report.summary).toContain('Stopped by the coordinator: Another thread already builds search.')
    expect(th.resolvedBy).toBe('coordinator')
  })

  it('a thread made to wait for a failed one is told it did not start; a stopped waiter goes back in the queue with message_thread', async () => {
    const project = createAutoStartProject()
    const [api] = await startThreads(project.id, [{ title: 'Backend', task: 'Build the API.' }])
    await until(() => !!record(project.slug, api!).sessionId)
    const apiSession = record(project.slug, api!).sessionId!
    await until(() => sessions.sentTo(apiSession).length > 0)
    await getThreadReportCallbacks(apiSession)!.report({ outcome: 'failed', summary: 'The build fails.', did: '' })
    sessions.end(apiSession, 'complete', 'Reported.')
    await until(() => threadState(record(project.slug, api!)) === 'failed')

    const results: string[] = []
    let waiter = ''
    sessions.script = async (tools) => {
      // Later status updates must not replay the person's stop-and-requeue request.
      sessions.script = async () => COORDINATOR_NO_REPLY
      const started = await tools.startThread({ title: 'Integrate and test', task: 'Integrate it.', waits_for: [api!] })
      waiter = started.threadId
      results.push(started.message)
      results.push((await tools.stopThread!({ thread_id: waiter, reason: 'I will start it again later.' })).message)
      results.push((await tools.messageThread!({ thread_id: waiter, message: 'Go on as your task says.' })).message)
      return COORDINATOR_NO_REPLY
    }
    service.coordinator.postMessage('ws', project.id, 'Integrate and test after the backend')
    await service.coordinator.idle('ws', project.id)
    expect(results[0]).toContain('did not start: it waits for "Backend"')
    expect(results[0]).toContain('failed: The build fails')
    expect(results[2]).toContain('was stopped before it started: it is Queued again')
    const th = record(project.slug, waiter)
    expect(th.stopped).toBeUndefined()
    expect(th.sessionId).toBeUndefined()
    // Still held on the backend that failed, as before it was stopped.
    expect(th.waitFailed).toMatchObject({ threadId: api, kind: 'failed' })
    expect(th.task).toContain('Go on as your task says.')
  })

  it('stops the dev servers a thread started when it reports, and only that thread\'s', async () => {
    const stopped: Array<{ sessionId: string; id: string }> = []
    const servers = new Map<string, Array<{ id: string; running: boolean }>>()
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      sessions: sessions.api as never,
      settings: () => settings,
      onChanged: () => {},
      worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
      idleSweepMs: 0,
      devServers: () => ({
        start: async () => { throw new Error('not here') },
        output: async () => null,
        list: async (sessionId: string) => (servers.get(sessionId) ?? []) as never,
        stop: async (sessionId: string, id: string) => { stopped.push({ sessionId, id }); return null },
      }),
    })
    sessions.service = service
    const project = createAutoStartProject()
    const [a, b] = await startThreads(project.id, [{ title: 'Backend', task: 'Build it.' }, { title: 'Frontend', task: 'Build it.' }])
    await until(() => !!record(project.slug, a!).sessionId && !!record(project.slug, b!).sessionId)
    const sa = record(project.slug, a!).sessionId!
    const sb = record(project.slug, b!).sessionId!
    servers.set(sa, [{ id: 'api', running: true }, { id: 'old', running: false }])
    servers.set(sb, [{ id: 'ui', running: true }])
    await finish(sa)
    await until(() => stopped.length > 0)
    await new Promise(r => setTimeout(r, 100))
    // Only its running one; the other thread, still at work, keeps its server.
    expect(stopped).toEqual([{ sessionId: sa, id: 'api' }])
    await finish(sb)
    await until(() => stopped.length > 1)
    expect(stopped[1]).toEqual({ sessionId: sb, id: 'ui' })
  })
})

