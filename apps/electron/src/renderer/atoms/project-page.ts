/**
 * Which tab of a project's page to show when it opens, asked for from elsewhere: the Threads
 * commands (THR-01) open a project on its Chat, Threads or Overview tab.
 */

import { atom } from 'jotai'

/** The tabs of a project's page. Chat, Threads and Overview show while Threads is on (THR-01). */
export type ProjectPageTab =
  | 'chat'
  | 'threads'
  | 'overview'
  | 'sessions'
  | 'instructions'
  | 'context'
  | 'schedules'
  | 'memory'
  | 'settings'

/** The tabs that belong to Threads: hidden while `threads.enabled` is off. */
export const THREADS_PROJECT_TABS: readonly ProjectPageTab[] = ['chat', 'threads', 'overview']

export interface ProjectPageTabRequest {
  projectSlug: string
  tab: ProjectPageTab
}

/** Set by whoever opens the page; the page takes it (and clears it) when it shows that project. */
export const projectPageTabRequestAtom = atom<ProjectPageTabRequest | null>(null)

/**
 * The tab each project's page has open, by project slug (absent: Sessions). Kept outside the
 * page so a page mounted again (as a new project's is once it loads) stays on its tab (THR-02).
 */
export const projectPageOpenTabsAtom = atom<Record<string, ProjectPageTab>>({})

/**
 * The project the Threads commands act on: the project page on screen, else the project of the
 * focused session, else none.
 */
export function projectForThreadsCommand(input: {
  projectPageSlug: string | null
  sessionProjectId: string | null | undefined
  projects: ReadonlyArray<{ config: { id: string; slug: string } }>
}): string | null {
  if (input.projectPageSlug) return input.projectPageSlug
  if (!input.sessionProjectId) return null
  return input.projects.find(p => p.config.id === input.sessionProjectId)?.config.slug ?? null
}

/** THR-07: the thread a project's chat shows in its pane, by project slug (absent: the chat). */
export interface OpenThreadPane {
  threadId: string
  /** Opened from What went wrong? in the chat: it runs as the pane opens. */
  runInsights?: boolean
}

/** THR-07: the thread pane open on each project's Chat tab, by project slug. */
export const projectOpenThreadAtom = atom<Record<string, OpenThreadPane | undefined>>({})

/**
 * THR-17: the threads shown side by side on each project's Chat tab (in place of the chat), by
 * project slug: from an attempts card, or an Overview row's **Compare attempts side by side** /
 * **Show side by side**. At most `THREADS_MAX_ATTEMPTS` (4).
 */
export const projectSideBySideAtom = atom<Record<string, string[] | undefined>>({})

/** THR-11: **Move This Chat to a Thread** asked for this chat (its dialog is open); null: closed. */
export const moveChatToThreadRequestAtom = atom<{ sessionId: string } | null>(null)

/** THR-24: **Continue as project…** asked for from a chat's menu (the app shell opens its dialog). */
export const continueChatAsProjectRequestAtom = atom<{ sessionId: string; title?: string } | null>(null)
