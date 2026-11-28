/**
 * Recording a workflow in the built-in browser (issue #76): start and stop recording a tab, and
 * save the steps as a skill in the workspace the user is in.
 */

import { RPC_CHANNELS, type RecordingMode, type SaveJourneyTestRequest, type SaveWorkflowRequest } from '@nexgile/app-ui/shared/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getWorkspaceSkillsPath } from '@nexgile/shared/workspaces'
import { invalidateSkillsCache } from '@nexgile/shared/skills'
import { readFileSync } from 'fs'
import { join } from 'path'
import { defaultJourneyName } from '@nexgile/app-ui/shared/browser-journey-test'
import { fileURLToPath } from 'url'
import { WorkflowRecorder, saveJourneyTest, saveWorkflowSkill } from '../browser-workflow-recorder'
import type { HandlerDeps } from './handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserWorkflow.START,
  RPC_CHANNELS.browserWorkflow.STOP,
  RPC_CHANNELS.browserWorkflow.STATUS,
  RPC_CHANNELS.browserWorkflow.SAVE,
  RPC_CHANNELS.browserWorkflow.SAVE_TEST,
] as const

export function registerBrowserWorkflowHandlers(server: RpcServer, deps: HandlerDeps): void {
  // The app's own pages load from its renderer folder (next to the main bundle), wherever it is installed
  const rendererDir = join(__dirname, 'renderer')
  const recorder = new WorkflowRecorder(Date.now, url => isUnderFolder(url, rendererDir))

  // The agent asks the user to record a test (BRW-09, browser_request_takeover with record): the
  // same recorder as Record test, so the Browser panel shows it recording, and the same save
  if (deps.browserPaneManager) {
    deps.browserPaneManager.journeyRecorder = {
      start: (instance) => {
        const contents = instance.pageView.webContents
        if (contents.isDestroyed()) throw new Error('That browser tab is closed')
        deps.platform.logger.info(`[browser-workflow] recording a test for the agent in ${instance.id}`)
        recorder.start(instance.id, contents, 'test')
      },
      stop: (instance) => {
        const status = recorder.status()
        if (!status.recording || status.instanceId !== instance.id || status.mode !== 'test') return null
        return recorder.stop()
      },
      save: (sessionId, name, steps) => {
        const folder = deps.sessionManager?.getSessionWorkingDirectory(sessionId)
        if (!folder) throw new Error('the chat has no folder to save the test in')
        const start = steps.find(step => step.type === 'navigate')
        const result = saveJourneyTest(folder, { name: name ?? defaultJourneyName(start?.type === 'navigate' ? start.url : undefined), steps })
        deps.platform.logger.info(`[browser-workflow] saved the agent's test ${result.relative} (${result.stepCount} steps)`)
        let code = ''
        try { code = readFileSync(result.path, 'utf8') } catch { /* the path is named */ }
        return { ...result, code }
      },
    }
  }

  server.handle(RPC_CHANNELS.browserWorkflow.START, (_ctx, instanceId: string, mode?: RecordingMode) => {
    const contents = deps.browserPaneManager?.instances.get(instanceId)?.pageView.webContents
    if (!contents || contents.isDestroyed()) throw new Error('That browser tab is closed')
    deps.platform.logger.info(`[browser-workflow] recording ${instanceId}`)
    return recorder.start(instanceId, contents, mode === 'test' ? 'test' : 'workflow')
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

  // Record test (BRW-09): the journey goes in the chat's own folder, where run_journeys reruns it
  server.handle(RPC_CHANNELS.browserWorkflow.SAVE_TEST, (_ctx, request: SaveJourneyTestRequest) => {
    if (!request || typeof request.name !== 'string' || !Array.isArray(request.steps) || typeof request.sessionId !== 'string') throw new Error('Nothing to save')
    const folder = deps.sessionManager?.getSessionWorkingDirectory(request.sessionId)
    if (!folder) throw new Error('This chat has no folder. Choose a folder for the chat, then record the test again.')
    const result = saveJourneyTest(folder, request)
    deps.platform.logger.info(`[browser-workflow] saved test ${result.relative} (${result.stepCount} steps)`)
    return result
  })
}

/** Whether `url` is a file: URL inside `folder`. */
export function isUnderFolder(url: string, folder: string): boolean {
  if (!/^file:/i.test(url)) return false
  try {
    const path = fileURLToPath(url)
    const prefix = folder.endsWith('/') || folder.endsWith('\\') ? folder : `${folder}${process.platform === 'win32' ? '\\' : '/'}`
    return process.platform === 'win32' ? path.toLowerCase().startsWith(prefix.toLowerCase()) : path.startsWith(prefix)
  } catch {
    return false
  }
}
