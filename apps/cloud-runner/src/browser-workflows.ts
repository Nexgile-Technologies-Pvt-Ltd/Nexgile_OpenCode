/**
 * Recorded workflows on the runner (RUN-18 step 6): the desktop's five `browserWorkflow` handlers
 * (server-core `handlers/rpc/browser-workflows.ts`) with the runner's own parts:
 *
 * - one `WorkflowRecorder` per member (a desktop has one for its person), so members record at the
 *   same time and Stop ends only the caller's recording;
 * - the page of a runner browser through the browser host (`workflowContents`: checked as Record is,
 *   so a viewer and a member another member's browser is held by are refused);
 * - a chat's folder from the session manager, where Record test saves its journey.
 *
 * Saving as a skill writes into the runner's workspace (`ctx.workspaceId`), as on desktop. The table
 * gives the roles: `status` a viewer (only their own, empty, recorder), the others an editor.
 */
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { browserPanelCallerOf } from '@nexgile/server-core/handlers/rpc/browser-pane'
import { registerBrowserWorkflowHandlers } from '@nexgile/server-core/handlers/rpc/browser-workflows'
import { WorkflowRecorder, type RecordableContents } from '@nexgile/server-core/browser/workflow-recorder'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import { logEvent } from './log.ts'

/** What the workflow handlers need of the runner's browser host (`HeadlessBrowserPaneManager`). */
export interface RunnerWorkflowPageHost {
  workflowContents(instanceId: string, caller?: BrowserPanelCaller): Promise<RecordableContents>
}

/** The member a call is for: a person's subject, else the connection. */
export function workflowMemberOf(ctx: RequestContext): string {
  return ctx.principal?.sub ? `member:${ctx.principal.sub}` : `client:${ctx.clientId}`
}

/**
 * A handler's log line as the runner logs it: what happened and the step count, never a workflow's
 * name, a test's file or a folder (the names are the member's words).
 */
export function workflowLogFields(message: string): { action: string; steps?: number; browser?: string } {
  const line = message.replace(/^\[browser-workflow\] /, '')
  const steps = /\((\d+) steps\)|with (\d+) steps/.exec(line)
  const count = steps ? Number(steps[1] ?? steps[2]) : undefined
  const started = /^recording (?:a test for the agent in )?(browser-[\w-]+|[\w-]{1,64})$/.exec(line)
  if (started) return { action: 'started', browser: started[1]! }
  if (line.startsWith('stopped')) return { action: 'stopped', ...(count !== undefined ? { steps: count } : {}) }
  if (line.startsWith('saved test ')) return { action: 'saved_test', ...(count !== undefined ? { steps: count } : {}) }
  if (line.startsWith('saved ')) return { action: 'saved_skill', ...(count !== undefined ? { steps: count } : {}) }
  return { action: 'other' }
}

export function registerRunnerBrowserWorkflowHandlers(
  server: RpcServer,
  browser: RunnerWorkflowPageHost,
  deps: Pick<HandlerDeps, 'sessionManager'>,
  now: () => number = Date.now,
): { recorders: Map<string, WorkflowRecorder> } {
  const recorders = new Map<string, WorkflowRecorder>()
  registerBrowserWorkflowHandlers(server, {
    recorderFor: (ctx) => {
      const member = workflowMemberOf(ctx)
      let recorder = recorders.get(member)
      if (!recorder) {
        recorder = new WorkflowRecorder(now)
        recorders.set(member, recorder)
      }
      return recorder
    },
    contents: (instanceId, ctx) => browser.workflowContents(instanceId, browserPanelCallerOf(ctx)),
    sessionFolder: sessionId => deps.sessionManager?.getSessionWorkingDirectory(sessionId) ?? null,
    log: { info: (message: string) => logEvent('browser.workflow', workflowLogFields(message)) },
  })
  return { recorders }
}
