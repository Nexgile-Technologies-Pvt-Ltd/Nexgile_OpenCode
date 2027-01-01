/**
 * ART-47 (issue #280): keeps each Threads project's status board (rules and the page in
 * `@nexgile/shared/threads/status-board`). After each change to a project (a moment later, so a
 * burst of changes is one look, one look at a time per project) it:
 *
 * - makes the board when the project has a thread and none was made yet: the fixed `html` page
 *   "Project status", owned by the project's coordinator (provenance `project-chat`), declaring
 *   `db`, pinned, its id kept in `threads.json` (`statusBoardId`), so a board the person deleted is
 *   not made again;
 * - brings its rows in line with the threads (`statusBoardWrites`): a row per new thread, the
 *   app's fields of a changed thread, what a waiting thread needs, a gone thread's row taken away.
 *
 * Nothing happens while the project's Status board setting is off, the project is archived, or
 * artifacts are turned off (Settings, or the organisation's policy). A row change makes no version.
 */

import { i18n } from '@nexgile/shared/i18n/instance'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { readThreadsIndex, updateThreadsIndex } from '@nexgile/shared/threads'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import {
  englishBoardWords,
  STATUS_BOARD_COLLECTION,
  STATUS_BOARD_ICON,
  statusBoardPage,
  statusBoardWrites,
  type StatusBoardWords,
} from '@nexgile/shared/threads/status-board'
import { artifactTypeRefusal } from '@nexgile/shared/artifacts/policy'
import { getArtifactsPolicyState } from '@nexgile/shared/config/storage'
import { ARTIFACT_ROW_LIMITS } from '@nexgile/shared/artifacts/rows'
import { getArtifactService, type ArtifactService } from '../artifacts/service'
import type { NotifierTimers } from './notifier'

export { hiddenStatusBoardId, isProjectStatusBoard, shownStatusBoard } from './status-board-id'

export interface StatusBoardKeeperHost {
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  /** The artifacts service (tests); default the process's one. */
  artifacts?: ArtifactService
  /** Whether artifacts may be made now (tests); default Settings and the organisation's policy. */
  artifactsAllowed?: () => boolean
  timers?: NotifierTimers
  /** How long a burst of changes is gathered before one look (default 300 ms). */
  settleMs?: number
  log?: { info(message: string): void; warn(message: string): void }
}

const realTimers: NotifierTimers = {
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    ;(handle as { unref?: () => void }).unref?.()
    return handle
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The board's words in the app's language (English where no translations are loaded). */
export const appBoardWords: StatusBoardWords = (key, values) => {
  const english = englishBoardWords(key, values)
  if (!i18n.isInitialized) return english
  const text = i18n.t(key, { ...values, defaultValue: english, interpolation: { escapeValue: false } })
  return typeof text === 'string' && text ? text : english
}

function defaultArtifactsAllowed(): boolean {
  try {
    return artifactTypeRefusal(getArtifactsPolicyState(), 'html') === null
  } catch {
    return false
  }
}

export class StatusBoardKeeper {
  private readonly settling = new Map<string, unknown>()
  private readonly running = new Map<string, Promise<unknown>>()

  constructor(private readonly host: StatusBoardKeeperHost) {}

  private get timers(): NotifierTimers {
    return this.host.timers ?? realTimers
  }

  private get artifacts(): ArtifactService {
    return this.host.artifacts ?? getArtifactService()
  }

  /** The project changed: its board is kept once the burst settles. */
  changed(workspaceId: string, projectId: string): void {
    const key = `${workspaceId}/${projectId}`
    if (this.settling.has(key)) return
    this.settling.set(key, this.timers.setTimeout(() => {
      this.settling.delete(key)
      void this.keep(workspaceId, projectId)
    }, this.host.settleMs ?? 300))
  }

  /** Keeps the project's board now, after any look already running; the board's id, or null. */
  keep(workspaceId: string, projectId: string): Promise<string | null> {
    const key = `${workspaceId}/${projectId}`
    const next = (this.running.get(key) ?? Promise.resolve())
      .then(() => this.look(workspaceId, projectId))
      .catch((error: unknown) => {
        this.host.log?.warn(`[threads] the status board of ${projectId} was not kept: ${error instanceof Error ? error.message : String(error)}`)
        return null
      })
    this.running.set(key, next)
    void next.finally(() => {
      if (this.running.get(key) === next) this.running.delete(key)
    })
    return next
  }

  private async look(workspaceId: string, projectId: string): Promise<string | null> {
    let project: LoadedProject
    try {
      project = this.host.resolve(workspaceId, projectId)
    } catch {
      return null
    }
    const { workspaceRootPath: root, config } = project
    if (!projectThreadSettings(config).statusBoard || config.archivedAt) return null
    if (!(this.host.artifactsAllowed ?? defaultArtifactsAllowed)()) return null
    const workspace = { id: workspaceId, rootPath: root }
    const index = readThreadsIndex(root, config.slug)
    let id = index.statusBoardId
    if (!id) {
      if (index.threads.length === 0) return null
      const written = await this.artifacts.create(workspace, {
        type: 'html',
        name: appBoardWords('threads.statusBoard.name'),
        description: appBoardWords('threads.statusBoard.description'),
        icon: STATUS_BOARD_ICON,
        content: statusBoardPage(appBoardWords),
      }, { kind: 'agent', facts: { sessionId: index.coordinatorSessionId ?? '', coordinatorOf: config.id } })
      id = written.config.id
      updateThreadsIndex(root, config.slug, (draft) => { draft.statusBoardId = written.config.id })
      try {
        await this.artifacts.pin(workspace, id, true)
      } catch (error) {
        this.host.log?.warn(`[threads] could not pin the status board ${id}: ${error instanceof Error ? error.message : String(error)}`)
      }
      this.host.log?.info(`[threads] made the status board ${id} of ${config.slug}`)
    }
    // Deleted by the person: not made again.
    if (!(await this.artifacts.get(workspace, id))) return null

    const read = await this.artifacts.readRows(workspace, id, STATUS_BOARD_COLLECTION)
    const rows = read.collections[0]?.rows ?? []
    const threads = readThreadsIndex(root, config.slug).threads
    const writes = statusBoardWrites(threads, rows, appBoardWords)
    for (let at = 0; at < writes.length; at += ARTIFACT_ROW_LIMITS.writes) {
      await this.artifacts.writeRows(workspace, id, writes.slice(at, at + ARTIFACT_ROW_LIMITS.writes), 'agent')
    }
    return id
  }
}
