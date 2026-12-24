/**
 * THR-12: **Rewind to here** (issue #153), after the Coding Agent's "Rewinding a thread". The pure,
 * browser-safe part: which of a thread's messages offer it, and how.
 *
 * In the pane's Steps, a message to the thread (the person's, the app's, GitHub's news; never its
 * task, the first message) offers **Rewind to here** when the thread kept a checkpoint as the
 * message arrived, while the thread is not working, does not wait on an answer and is not resolved.
 *
 * - **Files and conversation**: the worktree's files and branch go back to where they were when
 *   the message arrived (`ThreadRecord.rewindPoints`, a commit taken as the app handed it the
 *   message), and the conversation ends just before it (the session's checkpoint, KR-107). For a
 *   thread with a worktree of its own, in one repository; never a force push, so it is refused
 *   when a commit it would drop is on a remote copy of the branch.
 * - **Conversation only**: the conversation ends just before the message; files, commits and branch
 *   stay, and its next request is told so. The only choice for a thread in the person's folder (its
 *   files are theirs), one across several repositories, one whose worktree was removed, or a
 *   message with no worktree checkpoint.
 *
 * Afterwards the thread is idle (Stopped, reason `rewound`, "Rewound"); the report written after the
 * message leaves its card; the project chat and the coordinator are told. The worktree as the rewind
 * found it is kept under `refs/nexgile/rewind/<thread8>`.
 */

import { threadIdKey } from './worktrees.ts'
import type { ThreadRecord, ThreadRewindMode } from './types.ts'

/** The most worktree checkpoints a thread keeps (the oldest go first). */
export const REWIND_MAX_POINTS = 30

/** New files a rewind keeps for the worktree as it stood, at most (as a turn's snapshot). */
export const REWIND_MAX_UNTRACKED_BYTES = 100 * 1024 * 1024

export const THREAD_POINT_REF_PREFIX = 'refs/nexgile/points/'
export const THREAD_REWIND_REF_PREFIX = 'refs/nexgile/rewind/'

/** `refs/nexgile/points/<thread8>/<commit>`: one of a thread's worktree checkpoints. */
export function threadPointRef(threadId: string, commit: string): string {
  return `${THREAD_POINT_REF_PREFIX}${threadIdKey(threadId)}/${commit}`
}

/** `refs/nexgile/points/<thread8>/`: all of them. */
export function threadPointRefs(threadId: string): string {
  return `${THREAD_POINT_REF_PREFIX}${threadIdKey(threadId)}/`
}

/** `refs/nexgile/rewind/<thread8>`: the worktree as the last rewind found it. */
export function threadRewindRef(threadId: string): string {
  return `${THREAD_REWIND_REF_PREFIX}${threadIdKey(threadId)}`
}

/** Why a rewind was refused; nothing changed. */
export const REWIND_REFUSALS = [
  'working', 'waiting', 'resolved', 'no_session', 'first_message', 'no_checkpoint', 'no_files', 'pushed', 'published', 'too_large', 'failed',
  'nothing_to_undo',
] as const
export type RewindRefusalCode = (typeof REWIND_REFUSALS)[number]

/** What **Rewind to here** came to: the thread as it is now, or why nothing changed. */
export type RewindResult =
  | { ok: true; thread: ThreadRecord }
  | { ok: false; code: RewindRefusalCode; message: string }

export class RewindRefusal extends Error {
  constructor(readonly code: RewindRefusalCode, message: string, readonly detail?: string) {
    super(message)
  }
}

/** Whether a thread may be rewound now: not working, not waiting on the person, not resolved. */
export function rewindRefusalNow(thread: Pick<ThreadRecord, 'running' | 'needsYou' | 'resolvedAt' | 'sessionId' | 'budget' | 'asks'>): RewindRefusalCode | undefined {
  if (thread.resolvedAt) return 'resolved'
  if (!thread.sessionId) return 'no_session'
  if (thread.running) return 'working'
  if (thread.needsYou || thread.asks?.length || thread.budget?.ask) return 'waiting'
  return undefined
}

type AskedOfThread = Pick<ThreadRecord, 'doneWhen' | 'doneWhenProgress' | 'doneWhenTurns' | 'personSaid'>
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => item === b[i])

/** A turn of the thread begins: where its "Done when" lines stand, for a rewind to before it. */
export function noteDoneWhenTurn(thread: AskedOfThread, at: string): void {
  const turn = { at, lines: [...thread.doneWhen], met: [...(thread.doneWhenProgress?.met ?? [])] }
  const last = thread.doneWhenTurns?.at(-1)
  if (last && sameList(last.lines, turn.lines) && sameList(last.met, turn.met)) return
  thread.doneWhenTurns = [...(thread.doneWhenTurns ?? []), turn].slice(-REWIND_MAX_POINTS)
}

/**
 * What was asked of the thread from its message of `messageAt` on goes with that message: the lines it added to its "Done
 * when" for it, the lines it met since, and the person's words themselves. Kept, they would send the thread back for work
 * that the person took back. `keptAt`: when the last message arrived that stays. Returns what an undo puts back.
 */
export function takeBackAsked(thread: AskedOfThread, messageAt: string, keptAt?: string): Partial<AskedOfThread> {
  const before: Partial<AskedOfThread> = {
    doneWhen: thread.doneWhen,
    ...(thread.doneWhenProgress ? { doneWhenProgress: thread.doneWhenProgress } : {}),
    ...(thread.doneWhenTurns ? { doneWhenTurns: thread.doneWhenTurns } : {}),
    ...(thread.personSaid ? { personSaid: thread.personSaid } : {}),
  }
  const turn = thread.doneWhenTurns?.findLast(t => t.at <= messageAt)
  if (turn) {
    thread.doneWhen = turn.lines
    thread.doneWhenProgress = turn.met.length ? { met: turn.met, at: turn.at } : undefined
    thread.doneWhenTurns = thread.doneWhenTurns!.filter(t => t.at <= turn.at)
  } else if (thread.doneWhenProgress && thread.doneWhenProgress.at >= messageAt) {
    thread.doneWhenProgress = undefined
  }
  // The person's words are noted a moment before their message is in the chat
  const said = keptAt ? thread.personSaid?.filter(words => words.at <= keptAt) : undefined
  thread.personSaid = said?.length ? said : undefined
  return before
}

/** A message of the thread's session, as far as rewinding needs it. */
export interface RewindMessage {
  id: string
  role: string
  timestamp: number
  hidden?: boolean
  content?: string
  sender?: string
}

/**
 * Each worktree checkpoint's message. The app takes a checkpoint just before it hands the thread a
 * message, so a user message's checkpoint is the latest one taken after the user message before it
 * and at or before it arrived. A message that arrived mid-turn has none (no checkpoint since the
 * one before it), nor does a hidden one; a checkpoint whose message never went is passed over.
 */
export function rewindPointsByMessage(
  messages: readonly RewindMessage[],
  points: readonly { at: string; commit: string }[] | undefined,
): Map<string, { at: string; commit: string }> {
  const out = new Map<string, { at: string; commit: string }>()
  if (!points?.length) return out
  const sorted = points.map(point => ({ point, at: Date.parse(point.at) })).filter(p => !Number.isNaN(p.at)).sort((a, b) => a.at - b.at)
  let previous = -Infinity
  for (const message of messages) {
    if (message.role !== 'user') continue
    let found: { at: string; commit: string } | undefined
    for (const p of sorted) {
      if (p.at > message.timestamp) break
      if (p.at > previous) found = p.point
    }
    if (found && !message.hidden) out.set(message.id, found)
    previous = message.timestamp
  }
  return out
}

/**
 * Whether a thread's files can go back at all: it works in a worktree of its own that is still
 * there, in one repository (a thread across several, THR-13, rewinds its conversation only).
 */
export function rewindsFiles(thread: Pick<ThreadRecord, 'worktree' | 'worktreeRemovedAt' | 'repos'>): boolean {
  return !!thread.worktree && !thread.worktreeRemovedAt && !thread.repos?.length
}

/**
 * The ways each message may be rewound to: none for the first (its task), `conversation` for one
 * with a session checkpoint, and `files` too when it has a worktree checkpoint and the thread still
 * has its worktree.
 */
export function rewindOptions(input: {
  thread: Pick<ThreadRecord, 'running' | 'needsYou' | 'resolvedAt' | 'sessionId' | 'budget' | 'asks' | 'worktree' | 'worktreeRemovedAt' | 'rewindPoints' | 'repos'>
  messages: readonly RewindMessage[]
  /** Messages the session kept a checkpoint for. */
  checkpoints: ReadonlySet<string>
}): Record<string, ThreadRewindMode[]> {
  const { thread, messages, checkpoints } = input
  if (rewindRefusalNow(thread)) return {}
  const first = messages.find(m => m.role === 'user')
  const points = rewindsFiles(thread) ? rewindPointsByMessage(messages, thread.rewindPoints) : new Map()
  const out: Record<string, ThreadRewindMode[]> = {}
  for (const message of messages) {
    if (message.role !== 'user' || message.hidden || message.id === first?.id || !checkpoints.has(message.id)) continue
    out[message.id] = points.has(message.id) ? ['files', 'conversation'] : ['conversation']
  }
  return out
}

/** What the thread's next request is told after a Conversation only rewind (data from the app). */
export function conversationRewoundNote(): string {
  return 'The person rewound this conversation to before one of their messages. The files, commits and branch were left as they were, so they may hold work from the part of the conversation that is gone: check them before you rely on them.'
}
