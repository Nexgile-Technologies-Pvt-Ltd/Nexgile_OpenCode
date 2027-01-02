#!/usr/bin/env bun
/**
 * The engine of the program for the terminal: a process of its own, started by the first `nexgile` on a computer where the desktop app does
 * not run (`start.ts`). It is the same engine as the app's, with the same files (docs/terminal/README.md, "How it works").
 *
 * It ends by itself when no program is connected and no chat works, and it makes room when the desktop app opens. The tasks that start by
 * a schedule belong to the app: they do not run here, so that a chat in a terminal never starts them by the way.
 */
import { randomBytes } from 'node:crypto'
import { bootstrapServer, publishEndpoint, ServerRunningError, withdrawEndpoint } from '@nexgile/server-core/bootstrap'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { cleanupRpcClientResources, registerCoreRpcHandlers } from '@nexgile/server-core/handlers/rpc'
import { registerSandboxSettingsHandlers } from '@nexgile/server-core/handlers/rpc/sandbox-settings'
import { initModelRefreshService, setFetcherPlatform } from '@nexgile/server-core/model-fetchers'
import { createHeadlessPlatform } from '@nexgile/server-core/runtime'
import { setImageProcessor, setSearchPlatform } from '@nexgile/server-core/services'
import { startLocalCodeGraphs } from '@nexgile/server-core/services/code-graph'
import { SessionManager, setSessionPlatform, setSessionRuntimeHooks, watchRestingAgents } from '@nexgile/server-core/sessions'
import { setSchedulerPaused } from '@nexgile/shared/automations'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { EXIT_ALREADY_RUNS } from './exit'
import { endWhenIdle } from './idle'
import { useKeyStore } from './key-store'
import { offerShippedFiles } from './shipped'
import { ensureWorkspace } from './workspace'
import { VERSION } from '../version'

const IDLE_MS = Number(process.env.NEXGILE_ENGINE_IDLE_MS) || 30_000
const LOOK_EVERY_MS = Math.min(1_000, IDLE_MS)
const LAST_LOOK_MS = 1_000

process.on('unhandledRejection', (reason) => {
  console.error(`[engine] Unhandled rejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`)
})

/** Whether a chat needs this engine: it works, and not only waits for a person who is not there. */
function worksOn(sm: SessionManager, id: string): boolean {
  const chat = sm.sessions.get(id)
  if (!chat) return false
  const inBackground = [...chat.backgroundTaskRegistry.values()].some((task) => task.status === 'running')
  if (!chat.isProcessing && chat.messageQueue.length === 0 && !inBackground) return false
  const asks = sm.pendingSessionInputs(id)
  return !asks.pendingPermissions?.length && !asks.pendingUserQuestions?.length && !asks.pendingElicitations?.length
}

async function main(): Promise<void> {
  setSchedulerPaused(true)
  offerShippedFiles()
  const platform = createHeadlessPlatform({ appVersion: VERSION })
  const token = randomBytes(32).toString('base64url')
  let codeGraphs: ReturnType<typeof startLocalCodeGraphs> = null
  let isEnding = false

  const instance = await bootstrapServer<SessionManager, HandlerDeps>({
    serverToken: token,
    rpcHost: '127.0.0.1',
    rpcPort: 0,
    serverId: 'local',
    serverVersion: VERSION,
    ...(process.env.NEXGILE_BUNDLED_ASSETS_ROOT ? { bundledAssetsRoot: process.env.NEXGILE_BUNDLED_ASSETS_ROOT } : {}),
    platformFactory: () => platform,
    applyPlatformToSubsystems: (p) => {
      setFetcherPlatform(p)
      setSessionPlatform(p)
      setSessionRuntimeHooks({
        updateBadgeCount: () => {},
        captureException: (error) => p.captureError?.(error instanceof Error ? error : new Error(String(error))),
      })
      setSearchPlatform(p)
      setImageProcessor(p.imageProcessor)
    },
    initModelRefreshService: () => initModelRefreshService(async (slug: string) => {
      const manager = getCredentialManager()
      const [apiKey, oauth] = await Promise.all([manager.getLlmApiKey(slug).catch(() => null), manager.getLlmOAuth(slug).catch(() => null)])
      return { apiKey: apiKey ?? undefined, oauthAccessToken: oauth?.accessToken, oauthRefreshToken: oauth?.refreshToken, oauthIdToken: oauth?.idToken }
    }),
    createSessionManager: () => new SessionManager(),
    bindRpcServer: (sm, server) => sm.setRpcServer(server),
    createHandlerDeps: ({ sessionManager, platform: p, oauthFlowStore }) => ({
      sessionManager,
      platform: p,
      oauthFlowStore,
      coworkSpecs: 'account',
      chatsToCloud: 'account',
      handOver: async (isStopping) => {
        const working = [...sessionManager.sessions.values()].filter((chat) => chat.isProcessing || chat.messageQueue.length > 0)
        if (working.length > 0 && !isStopping) return { working: working.map((chat) => ({ id: chat.id, name: chat.name || 'Chat' })) }
        await Promise.all(working.map((chat) => sessionManager.cancelProcessing(chat.id)))
        // The one who asked has its answer first
        setTimeout(() => void end('the desktop app opens'), 20)
        return { working: [] }
      },
    }),
    registerAllRpcHandlers: (server, deps, context) => {
      registerCoreRpcHandlers(server, deps, context)
      registerSandboxSettingsHandlers(server)
      server.handle(RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE, () => getCredentialManager().getProtectionStatus())
    },
    setSessionEventSink: (sm, sink) => sm.setEventSink(sink),
    initializeSessionManager: async (sm) => {
      codeGraphs = startLocalCodeGraphs({ log: (message, fields, level) => console[level](`[code-graph] ${message}`, fields) })
      // Before the first saved key is read, and only by the one engine that runs
      const store = await useKeyStore({ configDir: CONFIG_DIR, say: (message) => platform.logger.warn(`[keys] ${message}`) })
      platform.logger.info(`[keys] ${store ? `Protected by the key store of the system: ${store}` : 'In a file that only this person can read'}`)
      ensureWorkspace()
      await sm.initialize()
      watchRestingAgents(sm)
    },
    cleanupSessionManager: async (sm) => {
      try {
        await sm.endSessionsForQuit()
        await sm.flushAllSessions()
      } finally {
        sm.cleanup()
        await codeGraphs?.dispose()
      }
    },
    cleanupClientResources: cleanupRpcClientResources,
  })

  async function end(why: string): Promise<void> {
    if (isEnding) return
    isEnding = true
    platform.logger.info(`[engine] Ends: ${why}`)
    withdrawEndpoint()
    await instance.stop()
    process.exit(0)
  }

  const publish = () => publishEndpoint({ kind: 'terminal', url: `ws://127.0.0.1:${instance.port}`, token, version: VERSION })
  publish()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void end(signal))

  endWhenIdle({
    isNeeded: () => instance.serverHandlerContext.getConnectedClientCount() > 0
      || [...instance.sessionManager.sessions.keys()].some((id) => worksOn(instance.sessionManager, id)),
    publish: () => { if (!isEnding) publish() },
    withdraw: withdrawEndpoint,
    end: () => void end('nobody needs it'),
    idleMs: IDLE_MS,
    lookEveryMs: LOOK_EVERY_MS,
    lastLookMs: LAST_LOOK_MS,
  })
}

main().catch((error: unknown) => {
  if (error instanceof ServerRunningError) process.exit(EXIT_ALREADY_RUNS)
  console.error(`[engine] ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(1)
})
