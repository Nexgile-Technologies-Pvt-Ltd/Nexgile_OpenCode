/**
 * The `threads` service (THR-01, issue #142): a project's chat and threads, read from and
 * written to the project's own folder (`projects/{slug}/threads/`, see @nexgile/shared/threads).
 *
 * Lazy start: nothing of Threads is read or run when the app starts. The service is made the
 * first time something asks for it (the project page's Chat, Threads or Overview tab, a thread
 * RPC), so app start-up is the same with or without projects that run threads.
 *
 * Threads run only in a trusted folder (#15): `folderRefusal` says why a project's folder may
 * not take a thread, and every start goes through it (THR-04).
 */

import { isFolderTrusted } from '@nexgile/shared/config'
import { loadProject, loadProjectById } from '@nexgile/shared/projects'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { readProjectChat, readThreadsIndex } from '@nexgile/shared/threads'
import type { ProjectThreadsChangedEvent, ProjectThreadsState } from '@nexgile/shared/threads/types'

export interface ThreadsServiceHost {
  /** The workspace's folder, or null when there is no such workspace. */
  resolveWorkspaceRoot(workspaceId: string): string | null
  /** A project's chat or threads changed: the page reloads them. */
  onChanged(event: ProjectThreadsChangedEvent): void
  log?: { info(message: string): void; warn(message: string): void }
}

/** Why a thread may not work in `folder`, or null when it may. */
export type ThreadFolderRefusal = { reason: 'no_folder' } | { reason: 'untrusted'; folder: string }

export class ThreadsService {
  constructor(readonly host: ThreadsServiceHost) {}

  /** The project, by id or slug, with its workspace folder. Throws when either is not found. */
  project(workspaceId: string, projectIdOrSlug: string): LoadedProject {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const project = loadProject(root, projectIdOrSlug) ?? loadProjectById(root, projectIdOrSlug)
    if (!project) throw new Error(`Project not found: ${projectIdOrSlug}`)
    return project
  }

  /** What the project page's Chat, Threads and Overview tabs show. */
  getProjectState(workspaceId: string, projectIdOrSlug: string): ProjectThreadsState {
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const folder = config.workingDirectory?.trim() || null
    return {
      projectId: config.id,
      projectSlug: config.slug,
      chat: readProjectChat(root, config.slug),
      threads: readThreadsIndex(root, config.slug).threads,
      folder,
      folderTrusted: folder ? isFolderTrusted(folder) : null,
    }
  }

  /** Why a thread may not work in the project's folder, or null when it may. */
  folderRefusal(project: LoadedProject): ThreadFolderRefusal | null {
    const folder = project.config.workingDirectory?.trim()
    if (!folder) return { reason: 'no_folder' }
    if (!isFolderTrusted(folder)) return { reason: 'untrusted', folder }
    return null
  }

  changed(workspaceId: string, projectId: string): void {
    this.host.onChanged({ workspaceId, projectId })
  }
}

/**
 * The one service of this process, made on first use. `threadsServiceStarted()` says whether
 * anything has asked for it yet (the start-up test checks that nothing does).
 */
let instance: ThreadsService | null = null
let hostFactory: (() => ThreadsServiceHost) | null = null

/** Says how to make the service; makes nothing. */
export function configureThreadsService(factory: () => ThreadsServiceHost): void {
  hostFactory = factory
}

export function getThreadsService(): ThreadsService {
  if (!instance) {
    if (!hostFactory) throw new Error('Threads service is not configured')
    instance = new ThreadsService(hostFactory())
    instance.host.log?.info('[threads] service started')
  }
  return instance
}

export function threadsServiceStarted(): boolean {
  return instance !== null
}

/** Tests only: forget the service. */
export function resetThreadsServiceForTests(): void {
  instance = null
  hostFactory = null
}
