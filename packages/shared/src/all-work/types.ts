/**
 * CLI-8 (#2377), docs/cloud/all-work.md: one list of the chats and threads of a person, on their computer and in every cloud workspace that
 * they may open. An entry is what one chat or thread is now. Whoever has it makes the entry (`packages/server-core/src/all-work`): the
 * desktop app for the computer, the runner of a workspace for the cloud, which tells each change to platform-api. So the list asks no
 * workspace anything, and wakes none.
 *
 * The same shape as `WorkEntry` in `packages/platform-client/src/schemas/all-work.ts`; a test holds them together. Browser-safe.
 */

/** The switch. */
export const ALL_WORK_FEATURE = 'cloud.handoff'

export const WORK_LIMITS = {
  /** Characters. */
  id: 200,
  title: 200,
  question: 1_000,
  choices: 4,
  choice: 200,
  doing: 200,
  result: 600,
  place: 300,
  answer: 10_000,
  /** What one workspace, and one computer, has in the list: what waits and works, then the ones that changed last. */
  entries: 2_000,
} as const

export const WORK_KINDS = ['chat', 'thread'] as const
export type WorkKind = (typeof WORK_KINDS)[number]

/** `works`: a turn runs. `queued`: it starts by itself later. `waits`: somebody has to answer. The others: its last turn is over, and how it ended. */
export const WORK_STATES = ['waits', 'works', 'queued', 'finished', 'failed', 'stopped'] as const
export type WorkState = (typeof WORK_STATES)[number]

/** Why something can not be answered in the list: the person has to see more than fits there, or do more than say a word. */
export const WORK_OPEN_REASONS = ['edit', 'long', 'careful', 'plan', 'form', 'sign_in', 'folder', 'budget', 'setup', 'other'] as const
export type WorkOpenReason = (typeof WORK_OPEN_REASONS)[number]

/** What the `id` of a question begins with when the answer goes to a thread as the person's next message, with which it works on. */
export const THREAD_WORDS = 'words:'

/** What an entry waits for. `id`: an answer to another one is not taken. */
export type WorkAsk = { id: string } & (
  /** An answer in words, with those that the agent suggests. */
  | { kind: 'question'; text: string; choices: string[] }
  /** A command (`run`) or a tool of a connected program (`use`), whole, as it will run. `reason`: which rule stopped it. */
  | { kind: 'approve'; does: 'run' | 'use'; text: string; reason: string | null }
  | { kind: 'open'; why: WorkOpenReason; text: string | null }
)

export interface WorkPullRequest {
  number: number
  url: string
  /** Null: nobody looked yet. */
  state: 'open' | 'draft' | 'merged' | 'closed' | null
}

export interface WorkEntry {
  kind: WorkKind
  id: string
  /** The workstream of a thread, or of a chat that belongs to one. */
  project: { id: string; name: string } | null
  title: string
  state: WorkState
  /** A person has to look at it: it asks something, or it failed or stopped and nobody ran it again. */
  isWaiting: boolean
  /** A turn runs, or waits in the middle: when its workspace stops, it stops with it. */
  isInTurn: boolean
  ask: WorkAsk | null
  /** What it does in this moment. */
  doing: string | null
  /** Its last words: a report, an answer, or what went wrong. */
  result: string | null
  /** `owner/name`, as the Git host has it; null for a folder that comes from no host. */
  repository: string | null
  /** The folder it works in, where a person knows folders: on the computer (`~/billing`). */
  folder: string | null
  branch: string | null
  costUsd: number
  pullRequest: WorkPullRequest | null
  /** Put away: archived, or resolved. */
  isClosed: boolean
  /** ISO 8601. */
  startedAt: string
  /** Since when it is as it is: it waits since then, or ended then. */
  changedAt: string
}

/** What a person answers in the list: a word of their own or one of the suggested answers, or whether it may. */
export type WorkAnswer = { text: string } | { isAllowed: boolean }

/** `over`: somebody was first, or it waits for something else by now. */
export type WorkAnswerResult = 'taken' | 'over'

/** Where an entry is. */
export type WorkPlace =
  | { side: 'computer'; workspaceId: string; workspaceName: string }
  | { side: 'cloud'; orgId: string; orgSlug: string; orgName: string; workspaceId: string; workspaceName: string; isAsleep: boolean; mayApprove: boolean; mayStart: boolean }

export interface WorkItem extends WorkEntry {
  /** The same in every reading of the list. */
  key: string
  at: WorkPlace
}

/** One organisation, or this computer: whether its part can be read. */
export interface WorkSource {
  /** `computer`, or the number of the organisation. */
  id: string
  name: string | null
  state: 'reading' | 'ok' | 'failed'
  /** Older ones than these are found by the search only. */
  hasMore: boolean
}

export interface WorkList {
  /** False: switched off everywhere, so that nothing names it. */
  isOffered: boolean
  /** The computer is signed in to no cloud. Always false in the web app. */
  isSignedOut: boolean
  sources: WorkSource[]
  items: WorkItem[]
}

export const NO_WORK: WorkList = { isOffered: false, isSignedOut: false, sources: [], items: [] }
