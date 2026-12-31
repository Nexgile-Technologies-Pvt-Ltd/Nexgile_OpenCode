/**
 * CWK-1, on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas:
 * `@nexgile/platform-client` internal/specs-access.ts):
 *
 * POST /internal/v1/runner/specs-access   runner.specsAccess   600 an hour per runner instance
 *
 * What the runner's workspace knows of Specs for one person in it (access.ts), and with `call: true` an access of at most 15
 * minutes for the calls of their sessions. The workspace and the organisation come from the runner's credential, never from the
 * request. A person who is not there, or can open none of the projects, gets the same answer as a workspace without one.
 *
 * Not audited here: a reading of the list changes nothing, and every call made with the access is (`mcp.tool_called`, with the
 * client `nexgile-cowork`). The log line has ids, the state and whether an access was given; never the token.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { RunnerSpecsAccess } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { issueCoworkToken } from '../modules/oauth/cowork.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { specsOfWorkspace } from './access.ts'

type Routes = typeof ROUTES

export function coworkRunnerHandlers(deps: AppDeps): { 'runner.specsAccess': HandlerDef<Routes['runner.specsAccess']> } {
  return {
    'runner.specsAccess': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: each call made with the access is audited as mcp.tool_called' },
      async handle(ctx, { body }): Promise<RunnerSpecsAccess> {
        const p = runnerPrincipal(ctx)
        const { mcpUrl } = deps.config.specsAgent
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const now = new Date(deps.now())
        const userId = body.userId.toLowerCase()
        const specs = await specsOfWorkspace(deps, { orgId: p.orgId, workspaceId: p.homeWorkspaceId, userId }, now)
        const given = specs.state === 'on' && body.call ? await issueCoworkToken(deps.db, { userId, orgId: p.orgId, workspaceId: p.homeWorkspaceId, now }) : null
        ctx.log.info('Specs of a workspace asked for', {
          event: 'cowork.specs_access',
          org_id: p.orgId,
          workspace_id: p.workspaceId,
          runner_instance_id: p.runnerInstanceId,
          user_id: userId,
          state: specs.state,
          projects: specs.projects.length,
          access: given !== null,
        })
        return { ...specs, access: given ? { url: p.ownMachineId ? (deps.runners.providerOf({ orgId: p.orgId, ownMachineId: p.ownMachineId })?.reachableFromRunner(mcpUrl) ?? mcpUrl) : mcpUrl, token: given.accessToken, expiresAt: given.expiresAt.toISOString() } : null }
      },
    },
  }
}
