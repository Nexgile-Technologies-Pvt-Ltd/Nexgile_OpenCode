/**
 * Recording a workflow in the built-in browser (issue #76): start and stop recording a tab, and
 * save the steps as a skill in the workspace the user is in, or as a journey test in the chat's folder.
 *
 * Host-neutral (RUN-18 step 6): the desktop and the cloud runner register the same handlers. The host
 * gives the recorder (the desktop's one for the app; the runner's one per member), the page of a
 * browser as `RecordableContents` (a tab's WebContents; a Playwright page in the runner, after its
 * checks that the caller may use that browser) and a chat's folder.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RecordingMode, SaveJourneyTestRequest, SaveWorkflowRequest } from '@nexgile/shared/browser-workflow/types'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getWorkspaceSkillsPath } from '@nexgile/shared/workspaces'
import { loadProjectById } from '@nexgile/shared/projects'
import { projectOfBrowserDock } from '@nexgile/shared/projects/browser-dock'
import { expandPath } from '@nexgile/shared/utils'
import { fileURLToPath } from 'node:url'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { saveJourneyTest, saveWorkflowSkill, type RecordableContents, type WorkflowRecorder } from '@nexgile/server-core/browser/workflow-recorder'
import { pushSkillsChanged } from './skills'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserWorkflow.START,
  RPC_CHANNELS.browserWorkflow.STOP,
  RPC_CHANNELS.browserWorkflow.STATUS,
  RPC_CHANNELS.browserWorkflow.SAVE,
  RPC_CHANNELS.browserWorkflow.SAVE_TEST,
] as const

export interface BrowserWorkflowHost {
  /** The recorder a call uses (one recording at a time per recorder). */
  recorderFor(ctx: RequestContext): WorkflowRecorder
  /** The page of browser `instanceId` to record; throws when it is closed or the caller may not use it. */
  contents(instanceId: string, ctx: RequestContext): RecordableContents | Promise<RecordableContents>
  /** The chat's folder, where Record test saves its journey (`e2e/<name>.spec.ts`); null without one. */
  sessionFolder(sessionId: string): string | null
  log: { info(message: string): void }
}

export function registerBrowserWorkflowHandlers(server: RpcServer, host: BrowserWorkflowHost): void {
  server.handle(RPC_CHANNELS.browserWorkflow.START, async (ctx, instanceId: string, mode?: RecordingMode) => {
    if (typeof instanceId !== 'string' || !instanceId) throw new Error('That browser tab is closed')
    const contents = await host.contents(instanceId, ctx)
    if (contents.isDestroyed()) throw new Error('That browser tab is closed')
    host.log.info(`[browser-workflow] recording ${instanceId}`)
    return host.recorderFor(ctx).start(instanceId, contents, mode === 'test' ? 'test' : 'workflow')
  })

  server.handle(RPC_CHANNELS.browserWorkflow.STOP, (ctx) => {
    const steps = host.recorderFor(ctx).stop()
    host.log.info(`[browser-workflow] stopped with ${steps.length} steps`)
    return steps
  })

  server.handle(RPC_CHANNELS.browserWorkflow.STATUS, (ctx) => host.recorderFor(ctx).status())

  server.handle(RPC_CHANNELS.browserWorkflow.SAVE, async (ctx, request: SaveWorkflowRequest) => {
    const workspace = ctx.workspaceId ? getWorkspaceByNameOrId(ctx.workspaceId) : null
    if (!workspace) throw new Error('Open a workspace to save the workflow in')
    if (!request || typeof request.name !== 'string' || !Array.isArray(request.steps)) throw new Error('Nothing to save')
    const result = saveWorkflowSkill(getWorkspaceSkillsPath(workspace.rootPath), request)
    // The windows know the new skill before "Use in chat" can name it: the message box shows its name, not `[skill:…]`
    await pushSkillsChanged(server, workspace.id, workspace.rootPath)
    host.log.info(`[browser-workflow] saved ${result.slug} (${request.steps.length} steps) in ${workspace.rootPath}`)
    return result
  })

  // Record test (BRW-09): the journey goes in the chat's own folder, where run_journeys reruns it
  server.handle(RPC_CHANNELS.browserWorkflow.SAVE_TEST, (ctx, request: SaveJourneyTestRequest) => {
    if (!request || typeof request.name !== 'string' || !Array.isArray(request.steps) || typeof request.sessionId !== 'string') throw new Error('Nothing to save')
    const folder = projectFolder(ctx, request.sessionId) ?? host.sessionFolder(request.sessionId)
    if (!folder) throw new Error('This chat has no folder. Choose a folder for the chat, then record the test again.')
    const result = saveJourneyTest(folder, request)
    host.log.info(`[browser-workflow] saved test ${result.relative} (${result.stepCount} steps)`)
    return result
  })
}

/** The folder of the project whose own Browser panel asks (`projectBrowserDockId`): its coordinator may have no chat yet. */
function projectFolder(ctx: RequestContext, dockId: string): string | null {
  const projectId = projectOfBrowserDock(dockId)
  const workspace = projectId && ctx.workspaceId ? getWorkspaceByNameOrId(ctx.workspaceId) : null
  const folder = workspace && loadProjectById(workspace.rootPath, projectId!)?.config.workingDirectory?.trim()
  return folder ? expandPath(folder) : null
}

/** Whether `url` is a file: URL inside `folder`. */
export function isUnderFolder(url: string, folder: string): boolean {
  if (!/^file:/i.test(url)) return false
  try {
    const path = fileURLToPath(url)
    // Windows takes / as a separator too, and the file URL's path uses \ (a folder given as C:\x/ took nothing)
    const base = process.platform === 'win32' ? folder.replace(/\//g, '\\') : folder
    const prefix = base.endsWith('/') || base.endsWith('\\') ? base : `${base}${process.platform === 'win32' ? '\\' : '/'}`
    return process.platform === 'win32' ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix)
  } catch {
    return false
  }
}
