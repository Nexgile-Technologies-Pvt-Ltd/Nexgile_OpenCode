/**
 * Recording a workflow in the built-in browser (issue #76): start and stop recording a tab, and
 * save the steps as a skill in the workspace the user is in.
 */

import { RPC_CHANNELS, type SaveWorkflowRequest } from '../../shared/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getWorkspaceSkillsPath } from '@nexgile/shared/workspaces'
import { invalidateSkillsCache } from '@nexgile/shared/skills'
import { WorkflowRecorder, saveWorkflowSkill } from '../browser-workflow-recorder'
import type { HandlerDeps } from './handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserWorkflow.START,
  RPC_CHANNELS.browserWorkflow.STOP,
  RPC_CHANNELS.browserWorkflow.STATUS,
  RPC_CHANNELS.browserWorkflow.SAVE,
] as const

export function registerBrowserWorkflowHandlers(server: RpcServer, deps: HandlerDeps): void {
  const recorder = new WorkflowRecorder()

  server.handle(RPC_CHANNELS.browserWorkflow.START, (_ctx, instanceId: string) => {
    const contents = deps.browserPaneManager?.instances.get(instanceId)?.pageView.webContents
    if (!contents || contents.isDestroyed()) throw new Error('That browser tab is closed')
    deps.platform.logger.info(`[browser-workflow] recording ${instanceId}`)
    return recorder.start(instanceId, contents)
  })

  server.handle(RPC_CHANNELS.browserWorkflow.STOP, () => {
    const steps = recorder.stop()
    deps.platform.logger.info(`[browser-workflow] stopped with ${steps.length} steps`)
    return steps
  })

  server.handle(RPC_CHANNELS.browserWorkflow.STATUS, () => recorder.status())

  server.handle(RPC_CHANNELS.browserWorkflow.SAVE, (ctx, request: SaveWorkflowRequest) => {
    const workspace = ctx.workspaceId ? getWorkspaceByNameOrId(ctx.workspaceId) : null
    if (!workspace) throw new Error('Open a workspace to save the workflow in')
    if (!request || typeof request.name !== 'string' || !Array.isArray(request.steps)) throw new Error('Nothing to save')
    const result = saveWorkflowSkill(getWorkspaceSkillsPath(workspace.rootPath), request)
    invalidateSkillsCache()
    deps.platform.logger.info(`[browser-workflow] saved ${result.slug} (${request.steps.length} steps) in ${workspace.rootPath}`)
    return result
  })
}
