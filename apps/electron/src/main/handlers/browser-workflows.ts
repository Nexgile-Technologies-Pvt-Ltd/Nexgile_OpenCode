/**
 * Recording a workflow in the built-in browser (issue #76) on the desktop. The handlers live in
 * server-core (RUN-18 step 6, `@nexgile/server-core/handlers/rpc/browser-workflows`) so the cloud runner
 * can register the same ones; the desktop gives them its one recorder, a tab's WebContents and the
 * chat's folder, and lets the agent's "record a test" request (BRW-09) use the same recorder.
 */

import { readFileSync } from 'fs'
import { join } from 'path'
import { defaultJourneyName } from '@nexgile/shared/browser-workflow/journey-test'
import { isUnderFolder, registerBrowserWorkflowHandlers as registerCore } from '@nexgile/server-core/handlers/rpc/browser-workflows'
import type { RpcServer } from '@nexgile/server-core/transport'
import { WorkflowRecorder, saveJourneyTest } from '../browser-workflow-recorder'
import type { HandlerDeps } from './handler-deps'

export { HANDLED_CHANNELS, isUnderFolder } from '@nexgile/server-core/handlers/rpc/browser-workflows'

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

  registerCore(server, {
    recorderFor: () => recorder,
    contents: (instanceId) => {
      const contents = deps.browserPaneManager?.instances.get(instanceId)?.pageView.webContents
      if (!contents || contents.isDestroyed()) throw new Error('That browser tab is closed')
      return contents
    },
    sessionFolder: sessionId => deps.sessionManager?.getSessionWorkingDirectory(sessionId) ?? null,
    log: deps.platform.logger,
  })
}
