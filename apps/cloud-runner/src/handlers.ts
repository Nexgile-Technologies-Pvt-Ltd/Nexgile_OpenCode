/**
 * The runner's RPC handlers, registered in one place for the runner itself (`index.ts`) and for the
 * tests that check them against the cloud table (`channel-coverage.test.ts`, `namespace-smoke.test.ts`):
 * server-core's handlers and, in development and tests, the test handlers, all through the channel guard
 * with the runner's overrides (RUN-10).
 *
 * Load it only after the runner's config folder is set (it loads the engine).
 */
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { registerCoreRpcHandlers } from '@nexgile/server-core/handlers/rpc'
import type { RpcServer } from '@nexgile/server-core/transport'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { createChannelGuard, type ChannelGuard, type ChannelTable } from './channel-guard.ts'
import { logEvent } from './log.ts'
import { redactText } from './telemetry/redact.ts'
import { registerCloudWorkspaceHandlers } from './github/cloud-workspace.ts'
import { registerTrustHandlers } from './trust/channels.ts'
import { runnerOverrides } from './overrides.ts'
import { registerTestHandlers, TEST_CHANNEL_ENTRIES } from './test-handlers.ts'

/** The cloud table, plus the test handlers' entries when they are registered. */
export function runnerChannelTable(testHandlers: boolean): ChannelTable {
  return testHandlers ? { ...CLOUD_CHANNELS, ...TEST_CHANNEL_ENTRIES } : CLOUD_CHANNELS
}

export function createRunnerGuard(testHandlers: boolean): ChannelGuard {
  return createChannelGuard(runnerChannelTable(testHandlers))
}

type ServerHandlerContext = Parameters<typeof registerCoreRpcHandlers>[2]

export function registerRunnerHandlers(
  guard: ChannelGuard,
  server: RpcServer,
  deps: HandlerDeps,
  serverCtx: ServerHandlerContext,
  options: { testHandlers: boolean; workspaceRoot?: string },
): void {
  const guarded = guard.wrap(server, runnerOverrides(deps, options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : {}))
  registerCoreRpcHandlers(guarded, deps, serverCtx)
  registerRunnerOwnHandlers(guarded)
  if (options.testHandlers) registerTestHandlers(guarded)
  // An override whose channel core no longer registers protects nothing: say so at start.
  for (const channel of guard.unusedOverrides()) logEvent('runner.override_unused', { channel }, 'error')
}

/**
 * Channels core does not handle (the desktop answers them in its main process) that the runner answers
 * itself: `privacy:getCredentialStorage` reports the cloud secret protector (RUN-04), so Settings shows
 * "Nexgile Cloud" (`{ mode: 'os-keychain', store: 'nexgile-cloud' }`); the `cloudWorkspace` channels report and
 * sync the connected repositories' checkouts (RUN-03) and trust them (RUN-05); `output:list` and `output:clear` serve
 * the workspace's MCP and hook output, every line redacted as the runner's own (RUN-12).
 */
export function registerRunnerOwnHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE, () => getCredentialManager().getProtectionStatus())
  registerOutputHandlers(server)
  registerCloudWorkspaceHandlers(server)
  registerTrustHandlers(server)
}

/** The Output panel's MCP and hook channels (`@nexgile/shared/output-logs`), as the desktop's main process serves them. */
export function registerOutputHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.output.LIST, async (_ctx, channel: unknown, options?: { afterSeq?: number; limit?: number }) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    const entries = getOutputLogStore().list(channel, {
      ...(typeof options?.afterSeq === 'number' ? { afterSeq: options.afterSeq } : {}),
      limit: typeof options?.limit === 'number' ? Math.min(Math.max(1, options.limit), 5000) : 2000,
    })
    // An MCP server's stderr can quote a key: the same redaction as the runner's log lines
    return entries.map(entry => ({ ...entry, source: redactText(entry.source), message: redactText(entry.message) }))
  })
  server.handle(RPC_CHANNELS.output.CLEAR, async (_ctx, channel: unknown) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    getOutputLogStore().clear(channel)
  })
}
