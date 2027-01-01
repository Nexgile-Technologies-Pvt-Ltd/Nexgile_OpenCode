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
  | 'artifacts'
  | 'schedules'
  | 'memory'
  | 'settings'
  | 'goal'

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
  /** Its changes are shown first, as an address with `&show=changes` asks. */
  changes?: boolean
}

/** THR-07: the thread pane open on each project's Chat tab, by project slug. */
export const projectOpenThreadAtom = atom<Record<string, OpenThreadPane | undefined>>({})

/**
 * While Threads is on a project opens on its chat, with a panel at its right: the threads list, the
 * Library, the scheduled tasks or the /btw side questions, by project slug (absent: closed). A
 * thread open in `projectOpenThreadAtom` shows in the same panel, over these.
 */
export type ProjectPanel = 'threads' | 'library' | 'schedules' | 'side' | 'artifacts' | 'artifact'
export const projectPanelAtom = atom<Record<string, ProjectPanel | undefined>>({})
/** ART-25: the artifact the project's panel shows (panel `artifact`), per project slug. */
export const projectArtifactAtom = atom<Record<string, { id: string; version?: number } | undefined>>({})

const GOAL_PAGES_KEY = 'nexgile:goal-pages'
const readGoalPages = (): readonly string[] => {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(GOAL_PAGES_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
const goalPagesAtom = atom<readonly string[] | null>(null)
/** AUT-7: the projects (by id) that show their page Goal in place of the chat's messages. A reload of the tab finds them so. */
export const projectGoalPagesAtom = atom(
  get => get(goalPagesAtom) ?? readGoalPages(),
  (get, set, projectId: string, isOpen: boolean) => {
    const before = get(projectGoalPagesAtom)
    if (before.includes(projectId) === isOpen) return
    const next = isOpen ? [...before, projectId] : before.filter(id => id !== projectId)
    set(goalPagesAtom, next)
    try {
      window.sessionStorage.setItem(GOAL_PAGES_KEY, JSON.stringify(next))
    } catch { /* A browser that keeps nothing */ }
  },
)

/** The sections of a project's Settings pop-up. */
export type ProjectSettingsSection = 'general' | 'memory' | 'environment' | 'tools' | 'approvals' | 'usage' | 'notifications' | 'advanced'

/** The project whose Settings pop-up is open, and on which section; null: closed. */
export const projectSettingsOpenAtom = atom<{ projectSlug: string; section: ProjectSettingsSection } | null>(null)

/** Rename… asked for from outside the project (the sidebar's project menu): the project's slug; the project view takes it. */
export const projectRenameRequestAtom = atom<string | null>(null)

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

/**
 * The project chat's `/model` and `/effort`: open the coordinator's profile or effort choice
 * under the message box (`CoordinatorModelPicker` takes it, and clears it).
 */
export const projectChatPickerRequestAtom = atom<{ projectSlug: string; picker: 'profile' | 'effort' } | null>(null)

/** `/feedback` in a project's chat (or anywhere outside the app shell): the app shell opens Send feedback. */
export const feedbackDialogRequestAtom = atom<number>(0)
