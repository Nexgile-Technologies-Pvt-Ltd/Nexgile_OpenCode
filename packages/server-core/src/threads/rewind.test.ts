/**
 * THR-12 (#153): **Rewind to here**, against real git repositories and a session played by the test.
 *
 * - Files and conversation: the worktree's files and branch go back to where they were when the
 *   message arrived, the conversation ends just before it, and the thread is idle ("Rewound").
 * - Conversation only: files, commits and branch stay; its next request is told so.
 * - The chat's own Restore and Edit on a message of the thread take the thread along.
 * - Refused, with nothing changed: while it works, for its first message, when a commit it would
 *   drop is on the remote copy of its branch, and when the conversation cannot go back.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { createProject, loadProject, loadProjectById, type LoadedProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState, withoutRewoundReports } from '@nexgile/shared/threads/state'
import { threadStateLabelKey } from '@nexgile/shared/threads/waits'
import { conversationRewoundNote, RewindRefusal, rewindOptions, threadPointRefs, type RewindMessage } from '@nexgile/shared/threads/rewind'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'

const sh = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// A test here runs git dozens of times, slow on Windows (DSK-06): four of them took 4.0 to 4.5 s there, near the 5 s default
if (process.platform === 'win32') setDefaultTimeout(30_000)

/** A session as far as threads and rewinding see it: its messages and a checkpoint per prompt. */
class FakeSessions {
  readonly messages = new Map<string, RewindMessage[]>()
  readonly texts = new Map<string, string[]>()
  /** Each message's turn note (what the model reads after it, not shown), in step with `texts` */
  readonly turnNotes = new Map<string, Array<string | undefined>>()
  readonly restored: Array<{ sessionId: string; messageId: string; files?: boolean; keepUndo?: boolean; prompt?: false; by?: string }> = []
  /** What a `keepUndo` restore kept per session: the messages it cut and how many it left. */
  readonly undo = new Map<string, { removed: RewindMessage[]; kept: number }>()
  readonly dropped: string[] = []
  failRestore = false
  failUndo = false
  private created = 0
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  private readonly turns = new Map<string, () => void>()
  readonly api = {
    createSession: async (_ws: string, _options?: CreateSessionOptions) => ({ id: `s${++this.created}` }) as never,
    sendMessage: (sessionId: string, message: string, _a?: unknown, _b?: unknown, options?: { turnNote?: string }) => {
      const list = this.messages.get(sessionId) ?? []
      list.push({ id: `m${list.length + 1}`, role: 'user', timestamp: Date.now() })
      this.messages.set(sessionId, list)
      this.texts.set(sessionId, [...(this.texts.get(sessionId) ?? []), message])
      this.turnNotes.set(sessionId, [...(this.turnNotes.get(sessionId) ?? []), options?.turnNote])
      return new Promise<void>(resolve => { this.turns.set(sessionId, resolve) })
    },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async (sessionId: string) => { this.end(sessionId, 'interrupted') },
    isWaitingForPerson: () => false,
    listSessionCheckpoints: async (sessionId: string) => (this.messages.get(sessionId) ?? []).filter(m => m.role === 'user').map(m => ({ messageId: m.id, createdAt: m.timestamp, files: [], isLatest: false })),
    restoreCheckpoint: async (sessionId: string, messageId: string, options?: { files?: boolean; keepUndo?: boolean; prompt?: false; by?: string }) => {
      if (this.failRestore) throw new Error('the session is busy')
      const list = this.messages.get(sessionId) ?? []
      const index = list.findIndex(m => m.id === messageId)
      if (options?.keepUndo) this.undo.set(sessionId, { removed: list.slice(index), kept: index })
      this.messages.set(sessionId, list.slice(0, index))
      this.restored.push({ sessionId, messageId, ...options })
      return { restored: { written: [], deleted: [], skipped: [], failed: [] }, removedMessageCount: 1 } as never
    },
    canUndoCheckpointRestore: async (sessionId: string) => {
      const kept = this.undo.get(sessionId)
      return !!kept && (this.messages.get(sessionId) ?? []).length === kept.kept
    },
    undoCheckpointRestore: async (sessionId: string) => {
      if (this.failUndo) throw new Error('the session is busy')
      const kept = this.undo.get(sessionId)!
      this.messages.set(sessionId, [...(this.messages.get(sessionId) ?? []), ...kept.removed])
      this.undo.delete(sessionId)
      return { restoredMessageCount: kept.removed.length }
    },
    dropCheckpointRestoreUndo: async (sessionId: string) => {
      this.undo.delete(sessionId)
      this.dropped.push(sessionId)
    },
  } as unknown as ThreadRunnerSessions

  /** The thread's turn ends; its reply joins the conversation. */
  end(sessionId: string, reason: SessionCompletionEvent['reason'] = 'complete', finalText = 'Done.') {
    const list = this.messages.get(sessionId) ?? []
    list.push({ id: `m${list.length + 1}`, role: 'assistant', timestamp: Date.now() })
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason, finalText })
    this.turns.get(sessionId)?.()
  }
}

let dir: string
let repo: string
let root: string
let sessions: FakeSessions
let runner: ThreadRunner
let project: LoadedProject['config']

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr12-')))
  const origin = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(repo, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n')
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  sh(repo, ['remote', 'add', 'origin', origin])
  sh(repo, ['push', '-q', '-u', 'origin', 'main'])
  sh(repo, ['remote', 'set-head', 'origin', 'main'])

  root = join(dir, 'workspace')
  sessions = new FakeSessions()
  runner = new ThreadRunner(
    {
      sessions: sessions.api,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      changed: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
      retries: false,
    },
    (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
  )
  project = createProject(root, { name: 'Shop', workingDirectory: repo })
})

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  // On Windows a git the runner started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

const get = (id: string) => readThreadsIndex(root, project.slug).threads.find(t => t.id === id)!
const settle = () => Bun.sleep(150)

function add(isolation: ThreadRecord['isolation'] = 'worktree'): ThreadRecord {
  const th: ThreadRecord = { id: newThreadsId('thr'), title: 'Edit app', task: 'Edit the app', createdAt: new Date().toISOString(), folder: repo, isolation, waitsFor: [], doneWhen: [], labels: [] }
  updateThreads(root, project.slug, threads => { threads.push(th) })
  appendProjectChatEntry(root, project.slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title: th.title })
  return th
}

/**
 * A thread that worked on its task (commit "one"), then got the person's second message and
 * committed "two" plus an uncommitted change and a new file.
 */
async function twoTurns(isolation: ThreadRecord['isolation'] = 'worktree'): Promise<{ th: ThreadRecord; place: string; second: string }> {
  const { id } = add(isolation)
  await runner.schedule('ws', project.id)
  const started = get(id)
  const place = started.worktree ?? repo
  writeFileSync(join(place, 'app.ts'), 'export const a = 2\n')
  sh(place, ['commit', '-qam', 'one'])
  writeFileSync(join(place, 'draft.ts'), 'first draft\n')
  await getThreadReportCallbacks(started.sessionId!)!.report({ outcome: 'finished', summary: 'Made it two.', did: '' })
  sessions.end(started.sessionId!)
  await runner.settled()
  await Bun.sleep(5)

  expect(await runner.sendFromPerson('ws', project.id, id, 'Now make it three')).toBe('resumed')
  await settle()
  writeFileSync(join(place, 'app.ts'), 'export const a = 3\n')
  sh(place, ['commit', '-qam', 'two'])
  writeFileSync(join(place, 'app.ts'), 'export const a = 33\n')
  writeFileSync(join(place, 'later.ts'), 'from the second turn\n')
  rmSync(join(place, 'draft.ts'))
  await getThreadReportCallbacks(started.sessionId!)!.report({ outcome: 'finished', summary: 'Made it three.', did: '' })
  sessions.end(started.sessionId!, 'complete', 'Made it three.')
  await runner.settled()
  const second = sessions.messages.get(started.sessionId!)!.filter(m => m.role === 'user')[1]!.id
  return { th: get(id), place, second }
}

const messagesOf = (th: ThreadRecord) => sessions.messages.get(th.sessionId!)!

describe('Rewind to here', () => {
  it('offers Files and conversation on the second message of a worktree thread, never on its task', async () => {
    const { th, second } = await twoTurns()
    expect(th.rewindPoints).toHaveLength(2)
    const checkpoints = new Set(messagesOf(th).filter(m => m.role === 'user').map(m => m.id))
    expect(rewindOptions({ thread: th, messages: messagesOf(th), checkpoints })).toEqual({ [second]: ['files', 'conversation'] })
  })

  it('Files and conversation: files, branch and conversation go back to before the message', async () => {
    const { th, place, second } = await twoTurns()
    const one = sh(place, ['rev-parse', 'HEAD~1'])
    expect(threadState(th)).toBe('finished')
    expect(th.lastReport).toBeDefined()

    const rewound = await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    // The branch is back on "one", with the files as they were when the message arrived.
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(one)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(readFileSync(join(place, 'draft.ts'), 'utf8')).toBe('first draft\n')
    expect(existsSync(join(place, 'later.ts'))).toBe(false)
    expect(sh(place, ['status', '--porcelain'])).toBe('?? draft.ts')
    // The conversation ends just before it; the session's own file restore is not used.
    expect(sessions.restored).toEqual([{ sessionId: th.sessionId!, messageId: second, files: false, keepUndo: true }])
    expect(messagesOf(th).map(m => m.role)).toEqual(['user', 'assistant'])

    // Idle: Stopped, "Rewound"; its report from after the message is gone.
    expect(threadState(rewound)).toBe('stopped')
    expect(threadStateLabelKey(rewound)).toBe('threads.state.rewound')
    expect(rewound.rewound?.mode).toBe('files')
    expect(rewound.rewound?.ref).toStartWith('refs/nexgile/rewind/')
    expect(rewound.lastReport).toBeUndefined()
    expect(rewound.rewindPoints).toHaveLength(1)
    expect(get(th.id).rewound?.mode).toBe('files')
    // The worktree as the rewind found it is kept.
    const kept = rewound.rewound!.ref!
    expect(sh(place, ['show', `${kept}:app.ts`])).toBe('export const a = 33')
    expect(sh(place, ['show', `${kept}:later.ts`])).toBe('from the second turn')
    expect(sh(place, ['log', '--format=%s', '-1', `${kept}^`])).toBe('two')
    // The project chat says so.
    expect(readProjectChat(root, project.slug).filter(e => e.kind === 'event' && e.event === 'rewound')).toEqual([
      expect.objectContaining({ threadId: th.id, mode: 'files', detail: rewound.rewound!.messageAt }),
    ])

    // Writing to it again ends the rewind: the kept worktree is let go of.
    await runner.sendFromPerson('ws', project.id, th.id, 'Try again')
    await settle()
    expect(get(th.id).rewound).toBeUndefined()
    expect(() => sh(place, ['rev-parse', '--verify', '-q', kept])).toThrow()
    sessions.end(th.sessionId!)
    await runner.settled()
  })

  it('Conversation only: files and commits stay, and its next request is told so', async () => {
    const { th, place, second } = await twoTurns()
    const head = sh(place, ['rev-parse', 'HEAD'])
    const rewound = await runner.rewindThread('ws', project.id, th.id, second, 'conversation', messagesOf(th))
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(head)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 33\n')
    expect(existsSync(join(place, 'later.ts'))).toBe(true)
    expect(sessions.restored).toEqual([{ sessionId: th.sessionId!, messageId: second, files: false, keepUndo: true }])
    expect(rewound.rewound?.mode).toBe('conversation')
    expect(rewound.rewound?.ref).toBeUndefined()
    expect(rewound.pendingNotes).toEqual([conversationRewoundNote()])

    // The person's next words are told it, in their turn's note: their bubble shows only their words
    await runner.sendFromPerson('ws', project.id, th.id, 'Go on')
    await settle()
    expect(sessions.texts.get(th.sessionId!)!.at(-1)).toBe('Go on')
    expect(sessions.turnNotes.get(th.sessionId!)!.at(-1)).toContain(conversationRewoundNote())
    sessions.end(th.sessionId!)
    await runner.settled()
  })

  it('gives the message back to the box of the person who rewound, never one the app wrote', async () => {
    const { th, second } = await twoTurns()
    const words = messagesOf(th).map(m => ({ ...m, content: 'Now make it three' }))
    await runner.rewindThread('ws', project.id, th.id, second, 'conversation', words, 'member-a')
    expect(sessions.restored.at(-1)).toEqual({ sessionId: th.sessionId!, messageId: second, files: false, keepUndo: true, by: 'member-a' })

    await runner.undoRewind('ws', project.id, th.id)
    const fromTheApp = messagesOf(th).map(m => ({ ...m, content: 'The person changed how your work is checked. Your "Done when" lines are now: …' }))
    await runner.rewindThread('ws', project.id, th.id, second, 'conversation', fromTheApp, 'member-a')
    expect(sessions.restored.at(-1)).toMatchObject({ messageId: second, prompt: false })

    await runner.undoRewind('ws', project.id, th.id)
    const fromTheCoordinator = messagesOf(th).map(m => ({ ...m, content: 'Look at the coupons too', sender: 'coordinator' }))
    await runner.rewindThread('ws', project.id, th.id, second, 'conversation', fromTheCoordinator)
    expect(sessions.restored.at(-1)).toMatchObject({ messageId: second, prompt: false })
  })

  it('a thread in the person\'s folder rewinds its conversation only', async () => {
    const { th, second } = await twoTurns('folder')
    expect(th.worktree).toBeUndefined()
    expect(th.rewindPoints).toBeUndefined()
    const checkpoints = new Set(messagesOf(th).filter(m => m.role === 'user').map(m => m.id))
    expect(rewindOptions({ thread: th, messages: messagesOf(th), checkpoints })).toEqual({ [second]: ['conversation'] })
    await expect(runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))).rejects.toMatchObject({ code: 'no_files' })
    expect(sh(repo, ['log', '--format=%s', '-1'])).toBe('two')
    const rewound = await runner.rewindThread('ws', project.id, th.id, second, 'conversation', messagesOf(th))
    expect(rewound.rewound?.mode).toBe('conversation')
    expect(sh(repo, ['log', '--format=%s', '-1'])).toBe('two')
  })

  it('is refused while the thread works, and for its first message', async () => {
    const { th, second } = await twoTurns()
    const first = messagesOf(th)[0]!.id
    await expect(runner.rewindThread('ws', project.id, th.id, first, 'conversation', messagesOf(th))).rejects.toMatchObject({ code: 'first_message' })
    await runner.sendFromPerson('ws', project.id, th.id, 'One more thing')
    await settle()
    await expect(runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))).rejects.toMatchObject({ code: 'working' })
    expect(sessions.restored).toEqual([])
    sessions.end(th.sessionId!)
    await runner.settled()
  })

  it('is refused, never force-pushed, when a commit it would drop is on the remote branch', async () => {
    const { th, place, second } = await twoTurns()
    sh(place, ['push', '-q', '-u', 'origin', th.branch!])
    const head = sh(place, ['rev-parse', 'HEAD'])
    const error = await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th)).catch(e => e)
    expect(error).toBeInstanceOf(RewindRefusal)
    expect(error.code).toBe('pushed')
    // Nothing changed.
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(head)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 33\n')
    expect(sessions.restored).toEqual([])
    expect(get(th.id).rewound).toBeUndefined()
    // Conversation only still may.
    expect((await runner.rewindThread('ws', project.id, th.id, second, 'conversation', messagesOf(th))).rewound?.mode).toBe('conversation')
  })

  it('puts the worktree back when the conversation cannot go back', async () => {
    const { th, place, second } = await twoTurns()
    const head = sh(place, ['rev-parse', 'HEAD'])
    sessions.failRestore = true
    await expect(runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))).rejects.toMatchObject({ code: 'failed' })
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(head)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 33\n')
    expect(readFileSync(join(place, 'later.ts'), 'utf8')).toBe('from the second turn\n')
    expect(existsSync(join(place, 'draft.ts'))).toBe(false)
    expect(sh(place, ['for-each-ref', 'refs/nexgile/rewind/'])).toBe('')
    expect(get(th.id).rewound).toBeUndefined()
    expect(threadState(get(th.id))).toBe('finished')
  })

  it('Undo rewind puts files, branch, conversation and the report back (Files and conversation)', async () => {
    const { th, place, second } = await twoTurns()
    const head = sh(place, ['rev-parse', 'HEAD'])
    const conversation = messagesOf(th).map(m => m.id)
    const report = th.lastReport
    const rewound = await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    expect(rewound.rewound?.undo?.lastReport).toEqual(report)
    // Its checkpoints from the message on stay until it runs again.
    expect(sh(place, ['for-each-ref', '--format=%(refname)', threadPointRefs(th.id)]).split('\n')).toHaveLength(2)

    const undone = await runner.undoRewind('ws', project.id, th.id)
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(head)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 33\n')
    expect(readFileSync(join(place, 'later.ts'), 'utf8')).toBe('from the second turn\n')
    expect(existsSync(join(place, 'draft.ts'))).toBe(false)
    expect(messagesOf(th).map(m => m.id)).toEqual(conversation)
    expect(undone.rewound).toBeUndefined()
    expect(undone.lastReport).toEqual(report)
    expect(undone.rewindPoints).toHaveLength(2)
    expect(threadState(undone)).toBe('finished')
    expect(sh(place, ['for-each-ref', 'refs/nexgile/rewind/'])).toBe('')
    // The chat says so, and the report is back under its card.
    const chat = readProjectChat(root, project.slug)
    expect(chat.filter(e => e.kind === 'event' && e.event === 'rewind_undone')).toEqual([
      expect.objectContaining({ threadId: th.id, mode: 'files', detail: rewound.rewound!.at }),
    ])
    expect(withoutRewoundReports(chat).filter(e => e.kind === 'thread_report' && e.threadId === th.id)).toHaveLength(2)
    // Nothing more to undo.
    await expect(runner.undoRewind('ws', project.id, th.id)).rejects.toMatchObject({ code: 'nothing_to_undo' })
  })

  it('Undo rewind of Conversation only puts the conversation back and takes back its note', async () => {
    const { th, second } = await twoTurns()
    const conversation = messagesOf(th).map(m => m.id)
    await runner.rewindThread('ws', project.id, th.id, second, 'conversation', messagesOf(th))
    const undone = await runner.undoRewind('ws', project.id, th.id)
    expect(messagesOf(th).map(m => m.id)).toEqual(conversation)
    expect(undone.pendingNotes).toBeUndefined()
    expect(undone.rewound).toBeUndefined()
  })

  it('Undo rewind survives a restart: what it needs is on the record and in git', async () => {
    const { th, place, second } = await twoTurns()
    const head = sh(place, ['rev-parse', 'HEAD'])
    await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    const again = new ThreadRunner(
      {
        sessions: sessions.api,
        settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
        changed: () => {},
        isFolderTrusted: () => true,
        worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
        retries: false,
      },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
    await again.undoRewind('ws', project.id, th.id)
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(head)
  })

  it('once it runs again there is no rewind to undo, and what the rewind kept goes', async () => {
    const { th, place, second } = await twoTurns()
    await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    await runner.sendFromPerson('ws', project.id, th.id, 'Do it another way')
    // Its turn's start (letting go of the rewind, keeping the new checkpoint) runs in the background.
    await runner.settled()
    expect(sessions.dropped).toContain(th.sessionId!)
    // The checkpoints from the message on are let go of; the new turn's is kept.
    expect(sh(place, ['for-each-ref', '--format=%(refname)', threadPointRefs(th.id)]).split('\n')).toHaveLength(2)
    sessions.end(th.sessionId!)
    await runner.settled()
    await expect(runner.undoRewind('ws', project.id, th.id)).rejects.toMatchObject({ code: 'nothing_to_undo' })
  })

  it('a failed undo puts the files back where the rewind left them', async () => {
    const { th, place, second } = await twoTurns()
    await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    const rewoundHead = sh(place, ['rev-parse', 'HEAD'])
    sessions.failUndo = true
    await expect(runner.undoRewind('ws', project.id, th.id)).rejects.toMatchObject({ code: 'failed' })
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(rewoundHead)
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(existsSync(join(place, 'later.ts'))).toBe(false)
    expect(get(th.id).rewound).toBeDefined()
  })

  // A thread rewound to before "and add a second sentence" kept the line it had made of it, and the person's words: the
  // check before review would have sent it back for work that was taken back (#1112)
  it('what the message had asked for goes with it: the lines it added, those it met, and the person\'s words', async () => {
    const { id } = add()
    updateThreads(root, project.slug, threads => { threads.find(t => t.id === id)!.doneWhen = ['It is two'] })
    await runner.schedule('ws', project.id)
    const session = get(id).sessionId!
    const callbacks = () => getThreadReportCallbacks(session)!
    await callbacks().progress!({ met: [1] })
    await callbacks().report({ outcome: 'finished', summary: 'Made it two.', did: '', done_when: [{ line: 'It is two', met: true, how: 'read it' }] })
    sessions.end(session)
    await runner.settled()
    await Bun.sleep(5)
    const ask = async (words: string) => {
      await runner.sendFromPerson('ws', project.id, id, words)
      await settle()
      const message = messagesOf(get(id)).filter(m => m.role === 'user').at(-1)!.id
      await callbacks().progress!({ lines: ['It is two', words], working_on: 2 })
      sessions.end(session)
      await runner.settled()
      await Bun.sleep(5)
      return message
    }
    const second = await ask('It names the rope')
    const asked = get(id)
    expect(asked.doneWhen).toEqual(['It is two', 'It names the rope'])
    expect(asked.personSaid?.map(said => said.text)).toEqual(['It names the rope'])

    const rewound = await runner.rewindThread('ws', project.id, id, second, 'conversation', messagesOf(asked))
    expect(rewound.doneWhen).toEqual(['It is two'])
    expect(rewound.doneWhenProgress?.met).toEqual(['It is two'])
    expect(rewound.personSaid).toBeUndefined()

    const undone = await runner.undoRewind('ws', project.id, id)
    expect(undone.doneWhen).toEqual(['It is two', 'It names the rope'])
    expect(undone.personSaid?.map(said => said.text)).toEqual(['It names the rope'])

    // The chat's own restore, and an earlier message of the person's that stays
    const third = messagesOf(get(id)).length
    await ask('It names the knot')
    const [kept, gone] = messagesOf(get(id)).filter((m, index) => m.role === 'user' && index >= third - 2).map(m => new Date(m.timestamp).toISOString())
    await runner.chatCutBack('ws', project.id, id, gone!, kept)
    expect(get(id).doneWhen).toEqual(['It is two', 'It names the rope'])
    expect(get(id).personSaid?.map(said => said.text)).toEqual(['It names the rope'])
  })

  it('resolving the thread lets go of its checkpoints', async () => {
    const { th, place } = await twoTurns()
    expect(sh(place, ['for-each-ref', '--format=%(refname)', threadPointRefs(th.id)]).split('\n')).toHaveLength(2)
    await runner.resolveThread('ws', project.id, th.id)
    expect(sh(repo, ['for-each-ref', '--format=%(refname)', threadPointRefs(th.id)])).toBe('')
    expect(get(th.id).rewindPoints).toBeUndefined()
  })
})

describe('Restore and Edit in the chat of a thread', () => {
  const events = () => readProjectChat(root, project.slug).filter(e => e.kind === 'event' && e.event === 'rewound')
  /** What the thread said it had met in the turn of `twoTurns`' second message. */
  const meets = (id: string) => updateThreads(root, project.slug, threads => {
    const th = threads.find(t => t.id === id)!
    th.doneWhen = ['It is three']
    th.doneWhenProgress = { met: ['It is three'], at: new Date().toISOString() }
  })

  it('Restore rewinds the thread: its commits, its report and the lines it had met go, and Undo rewind has them', async () => {
    const { th, place, second } = await twoTurns()
    meets(th.id)
    const two = sh(place, ['rev-parse', 'HEAD'])
    expect(await runner.previewRewindFromChat('ws', project.id, th.id, second, messagesOf(th))).toEqual([
      { path: 'app.ts', full: join(place, 'app.ts'), action: 'write' },
      { path: 'draft.ts', full: join(place, 'draft.ts'), action: 'write' },
      { path: 'later.ts', full: join(place, 'later.ts'), action: 'delete' },
    ])
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(two)

    expect(await runner.rewindFromChat('ws', project.id, th.id, second, messagesOf(th), { by: 'erin' })).toBe(true)
    expect(sh(place, ['log', '--format=%s', '-1'])).toBe('one')
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(get(th.id).lastReport).toBeUndefined()
    expect(get(th.id).doneWhenProgress).toBeUndefined()
    expect(events()).toEqual([expect.objectContaining({ threadId: th.id, mode: 'files' })])

    const undone = await runner.undoRewind('ws', project.id, th.id)
    expect(undone.doneWhenProgress?.met).toEqual(['It is three'])
    expect(sh(place, ['rev-parse', 'HEAD'])).toBe(two)
  })

  it('a thread at work stops first', async () => {
    const { th, place } = await twoTurns()
    await runner.sendFromPerson('ws', project.id, th.id, 'Now four')
    await settle()
    expect(threadState(get(th.id))).toBe('working')
    const third = messagesOf(th).filter(m => m.role === 'user').at(-1)!.id
    expect(await runner.rewindFromChat('ws', project.id, th.id, third, messagesOf(th))).toBe(true)
    expect(threadStateLabelKey(get(th.id))).toBe('threads.state.rewound')
    expect(readFileSync(join(place, 'app.ts'), 'utf8')).toBe('export const a = 33\n')
  })

  it('where the files cannot go back the chat restores itself, and the thread forgets what is gone', async () => {
    const { th, place, second } = await twoTurns()
    meets(th.id)
    sh(place, ['push', '-q', 'origin', `HEAD:${th.branch}`])
    sh(place, ['fetch', '-q', 'origin'])
    expect(await runner.previewRewindFromChat('ws', project.id, th.id, second, messagesOf(th))).toBeUndefined()
    expect(await runner.rewindFromChat('ws', project.id, th.id, second, messagesOf(th))).toBe(false)
    expect(get(th.id).lastReport).toBeDefined()

    const messageAt = new Date(messagesOf(th).find(m => m.id === second)!.timestamp).toISOString()
    await runner.chatCutBack('ws', project.id, th.id, messageAt)
    const cut = get(th.id)
    expect(cut.lastReport).toBeUndefined()
    expect(cut.doneWhenProgress).toBeUndefined()
    expect(threadStateLabelKey(cut)).toBe('threads.state.rewound')
    expect(sh(place, ['log', '--format=%s', '-1'])).toBe('two')
    // Without a mode: neither all its files nor its conversation alone went back
    expect(events()).toEqual([expect.objectContaining({ threadId: th.id, detail: messageAt })])
    expect(events()[0]).not.toHaveProperty('mode')
    expect(withoutRewoundReports(readProjectChat(root, project.slug)).filter(e => e.kind === 'thread_report' && e.threadId === th.id)).toHaveLength(1)
  })

  it('Edit sends the edited words to the thread, which is at work again; another chat is left to its session', async () => {
    const { th, place, second } = await twoTurns()
    const own: unknown[] = []
    const service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      sessions: {
        ...sessions.api,
        getSession: async (id: string) => ({ id, messages: sessions.messages.get(id) ?? [] }),
        editCheckpointMessage: async (...args: unknown[]) => { own.push(args); return { written: [], deleted: [], skipped: [], failed: [] } },
      } as never,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
      onChanged: () => {},
      isFolderTrusted: () => true,
      worktrees: new ThreadWorktrees({ base: join(dir, 'home', 'worktrees'), hooksBase: join(dir, 'home', 'thread-hooks') }),
    } as never)
    expect(await service.editChat('ws', 'another-chat', 'm1', 'Hello')).toBeUndefined()
    await expect(service.editChat('ws', th.sessionId!, second, '  ')).rejects.toThrow('Write the message to send')
    expect((await service.previewChatRestore('ws', th.sessionId!, second))?.changes.map(c => c.displayPath)).toEqual(['app.ts', 'draft.ts', 'later.ts'])

    // Its first message is its brief: without it the thread knows nothing of its task
    const brief = Object.assign(messagesOf(th).find(m => m.role === 'user')!, { hidden: true, shownAs: 'Make it two' })
    await expect(service.restoreChat('ws', th.sessionId!, brief.id)).rejects.toThrow('This message started the thread')
    await expect(service.editChat('ws', th.sessionId!, brief.id, 'Make it nine')).rejects.toThrow('This message started the thread')
    expect(get(th.id).rewound).toBeUndefined()

    // Paused, it would not get the edited words: nothing is taken back either
    await runner.pause('ws', project.id)
    await expect(service.editChat('ws', th.sessionId!, second, 'Now make it four')).rejects.toThrow('is paused. Resume it to send messages.')
    expect(get(th.id).rewound).toBeUndefined()
    await runner.resume('ws', project.id)

    expect(await service.editChat('ws', th.sessionId!, second, 'Now make it four')).toEqual({ written: [], deleted: [], skipped: [], failed: [] })
    // The answer comes before the words are sent, which waits for git
    for (let tries = 0; sessions.texts.get(th.sessionId!)?.at(-1) !== 'Now make it four' && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 25))
    await settle()
    expect(own).toEqual([])
    // The box stays as it is: the edited words are sent, not given back
    expect(sessions.restored.at(-1)).toMatchObject({ messageId: second, prompt: false })
    expect(sessions.texts.get(th.sessionId!)!.at(-1)).toBe('Now make it four')
    expect(threadState(get(th.id))).toBe('working')
    expect(sh(place, ['log', '--format=%s', '-1'])).toBe('one')
    sessions.end(th.sessionId!)
  })
})

// The context meter's "Compact context" sends /compact. In a finished thread's chat it was taken for work: the thread's
// report was replaced by "Ended without a report", it stood as Blocked and its coordinator was woken (#1112)
describe('/compact in the chat of a thread', () => {
  it('condenses the chat and leaves the thread as it was', async () => {
    const { th, second } = await twoTurns()
    const reports = () => readProjectChat(root, project.slug).filter(e => e.kind === 'thread_report').length
    const before = { thread: get(th.id), reports: reports() }
    await runner.sendFromPerson('ws', project.id, th.id, '/compact')
    expect(sessions.texts.get(th.sessionId!)!.at(-1)).toBe('/compact')
    expect(sessions.turnNotes.get(th.sessionId!)!.at(-1)).toBeUndefined()
    // Words that come meanwhile are the thread's next turn, and it is theirs that ends
    const next = runner.sendFromPerson('ws', project.id, th.id, 'Now four')
    await settle()
    expect(get(th.id)).toEqual(before.thread)
    sessions.end(th.sessionId!, 'complete', '')
    expect(await next).toBe('resumed')
    await settle()
    expect(threadState(get(th.id))).toBe('working')
    expect(reports()).toBe(before.reports)
    await expect(runner.sendFromPerson('ws', project.id, th.id, '/compact')).rejects.toThrow('It is working')
    sessions.end(th.sessionId!, 'complete', 'Four.')
    await runner.settled()
    expect(reports()).toBe(before.reports + 1)

    // A rewind can no longer be undone once the conversation is condensed
    await runner.rewindThread('ws', project.id, th.id, second, 'files', messagesOf(th))
    await runner.sendFromPerson('ws', project.id, th.id, '/compact')
    sessions.end(th.sessionId!, 'complete', '')
    await settle()
    expect(get(th.id).rewound).toBeUndefined()
    expect(threadStateLabelKey(get(th.id))).toBe('threads.state.rewound')
  })
})
