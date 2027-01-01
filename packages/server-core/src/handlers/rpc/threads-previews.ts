/**
 * SHW-2: what the cloud runner asks of Threads for the apps behind preview addresses: whether a thread is still open, its app and how it stands, a visitor's
 * comment for its chat, and the address for its report and the text of its pull request. A thread is found by its id among every project of the workspace,
 * because an app is known by its owner alone (`thread-app-<id>`).
 */
import { getCredentialManager } from '@nexgile/shared/credentials'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import { loadProjectById, loadProjectEnv } from '@nexgile/shared/projects'
import { getSessionPath } from '@nexgile/shared/sessions'
import { getProjectThreadsPath, onOwnMachine, readThreadsIndex } from '@nexgile/shared/threads'
import type { ThreadAppStatus } from '@nexgile/shared/threads/apps'
import { outsideMessageText, withOutsideFiles } from '@nexgile/shared/threads/outside'
import { PREVIEW_DOOR, type ThreadPreview } from '@nexgile/shared/threads/previews'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { startProjectRun } from '../../services/project-run'
import { savePastedFile } from '../../threads/attached-files'
import { ThreadTakesNoWords } from '../../threads/runner'
import { getThreadsService, threadsServiceStarted } from '../../threads/service'
export { setThreadPreviewHost, type ThreadAppToShare } from '../../threads/preview-host'
import { threadsProjects, type BackgroundProject } from './threads-background'

/** The machine of a thread looks which app answers on a port. */
const APP_MS = 8_000

const find = (threadId: string): { project: BackgroundProject; thread: ThreadRecord } | undefined => {
  for (const project of threadsProjects()) {
    const thread = readThreadsIndex(project.workspaceRootPath, project.slug).threads.find(t => t.id === threadId && !t.movedToFolderAt)
    if (thread) return { project, thread }
  }
  return undefined
}

/** `isOver`: it was resolved, so it runs nothing and its folder may be gone. `isElsewhere`: its app runs on a machine of its own (MCH-2), and never here. */
export function previewThread(threadId: string): { isOver: boolean; isElsewhere: boolean } | undefined {
  const found = find(threadId)
  return found && { isOver: !!found.thread.resolvedAt, isElsewhere: onOwnMachine(found.thread) }
}

/** MCH-2: the apps that run on the machines of threads, as those said last. */
export function appsElsewhere(): Array<{ threadId: string; port: number; command: string }> {
  const far = threadsServiceStarted() ? getThreadsService().farThreads : null
  if (!far?.hasAny()) return []
  return threadsProjects().flatMap(({ projectId }) => far.apps(projectId)).filter(({ threadId, running }) => running && far.runs(threadId)).map(({ threadId, port, command }) => ({ threadId, port, command }))
}

/** What the machine of a thread says of the app on a port of it; undefined: the thread works here. Null: its machine does not run. */
export async function appElsewhere(threadId: string, port: number): Promise<unknown> {
  const far = threadsServiceStarted() ? getThreadsService().farThreads : null
  const place = far?.placeOf(threadId)
  if (!far || !place) return undefined
  if (!far.runs(threadId)) return null
  return far.doThere<unknown>(place.workspaceId, place.project, threadId, { kind: 'app', port }, { person: null, timeoutMs: APP_MS, wake: false })
}

/** Starts it as **Run app** on the thread's card does: the workstream's run command, where the thread works, with the workstream's variables. */
export async function runPreviewThreadApp(threadId: string): Promise<ThreadAppStatus> {
  const found = find(threadId)
  if (!found) throw new Error('The thread of this app is gone.')
  return getThreadsService().runner.runApp(found.project.workspaceId, found.project.projectId, threadId, 'person')
}

/** **Run** of a workstream's own page (`project-<id>`), as its button does it; undefined when there is no such workstream. */
export function previewProjectRun(projectId: string): { start(host: DevServerHost): Promise<void> } | undefined {
  const project = threadsProjects().find(one => one.projectId === projectId)
  const loaded = project && loadProjectById(project.workspaceRootPath, projectId)
  if (!loaded) return undefined
  return {
    async start(host) {
      if (loaded.config.archivedAt) throw new Error('The workstream is archived: somebody of the workspace has to unarchive it first.')
      await startProjectRun(host, loaded.config, 'run', await loadProjectEnv(getCredentialManager(), project!.workspaceId, loaded.config))
    },
  }
}

/** What the commands of a chat of its own get: the variables and secrets of its workstream. */
export async function previewChatEnv(chat: { projectId?: string; projectEnv?: Record<string, string>; workspace: { id: string; rootPath: string } }): Promise<Record<string, string>> {
  if (chat.projectEnv) return chat.projectEnv
  const project = chat.projectId ? loadProjectById(chat.workspace.rootPath, chat.projectId) : null
  return project ? loadProjectEnv(getCredentialManager(), chat.workspace.id, project.config) : {}
}

const withPicture = (text: string, picture: string | null, folder: string): string => withOutsideFiles(text, picture === null ? [] : [savePastedFile(folder, 'preview-comment.png', picture)])

/** The words of a comment for a chat of its own, with the picture that came along, which lies in the chat's folder. */
export const commentForChat = (chat: { id: string; workspace: { rootPath: string } }, text: string, picture: string | null): string =>
  withPicture(outsideMessageText(text), picture, getSessionPath(chat.workspace.rootPath, chat.id))

export interface PreviewComment {
  id: string
  by: { id: string; name: string }
  text: string
  /** Base64 of a PNG. */
  picture: string | null
}

/**
 * A comment as a message of the thread: through the same way as every message from outside, so its budget, a pause and its own rules hold, and the thread
 * reads it as words of somebody who approves nothing.
 */
export async function commentToThread(threadId: string, comment: PreviewComment): Promise<'sent' | 'again' | 'queued' | 'closed' | 'gone' | 'not_now'> {
  const found = find(threadId)
  if (!found) return 'gone'
  const { project, thread } = found
  if (thread.previewComments?.includes(comment.id)) return 'again'
  // Its work is over: a visitor does not open it again
  if (thread.resolvedAt) return 'closed'
  const { runner } = getThreadsService()
  try {
    const words = withPicture(comment.text, comment.picture, getProjectThreadsPath(project.workspaceRootPath, project.slug))
    const how = await runner.sendFromPerson(project.workspaceId, project.projectId, threadId, words, {
      author: comment.by,
      outside: { door: PREVIEW_DOOR, id: comment.id },
    })
    runner.previewCommentTaken(project.workspaceId, project.projectId, threadId, comment.id)
    return how === 'budget' || how === 'added' ? 'queued' : 'sent'
  } catch (error) {
    if (error instanceof ThreadTakesNoWords) return error.code === 'paused' || error.code === 'disk_full' ? 'not_now' : 'gone'
    throw error
  }
}

/** False when there is no such thread. `sharedUntil`: how long others may open its app at all; undefined: nobody said. */
export async function keepThreadPreview(threadId: string, preview: ThreadPreview | null, sharedUntil?: string | null): Promise<boolean> {
  const found = find(threadId)
  if (!found) return false
  const service = getThreadsService()
  if (sharedUntil !== undefined && onOwnMachine(found.thread)) service.farThreads?.shared(found.project.workspaceId, service.project(found.project.workspaceId, found.project.projectId), threadId, sharedUntil)
  // Shared by hand, and no text ever said it
  if (sharedUntil !== undefined && !preview && !found.thread.preview) return true
  await service.runner.keepPreview(found.project.workspaceId, found.project.projectId, threadId, preview)
  return true
}
