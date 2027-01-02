#!/usr/bin/env bun
/**
 * @nexgile/server — headless server, kept as an INTERNAL test tool only.
 *
 * Nexgile Code is a desktop app; this server is not shipped in any release
 * (issue #7). It exists so the internal test client (`apps/test-client --validate-server`) can
 * exercise the RPC handlers without launching Electron.
 *
 * Usage:
 *   NEXGILE_SERVER_TOKEN=<secret> bun run packages/server/src/index.ts
 *
 * Environment:
 *   NEXGILE_SERVER_TOKEN         — required bearer token for client auth
 *   NEXGILE_RPC_HOST             — bind address (default: 127.0.0.1)
 *   NEXGILE_RPC_PORT             — bind port (default: 9100)
 *   NEXGILE_RPC_TLS_CERT         — path to PEM certificate file (enables TLS/wss)
 *   NEXGILE_RPC_TLS_KEY          — path to PEM private key file (required with cert)
 *   NEXGILE_RPC_TLS_CA           — path to PEM CA chain file (optional)
 *   NEXGILE_APP_ROOT             — app root path (default: cwd)
 *   NEXGILE_RESOURCES_PATH       — resources path (default: cwd/resources)
 *   NEXGILE_BUNDLED_ASSETS_ROOT  — folder whose resources/ holds the agent files (default: packages/agent-resources)
 *   NEXGILE_IS_PACKAGED          — 'true' for production (default: false)
 *   NEXGILE_VERSION              — app version (default: 0.0.0-dev)
 *   NEXGILE_DEBUG                — 'true' for debug logging
 */

import { readFileSync } from 'node:fs'
import { version as packageVersion } from '../package.json'
import { enableDebug } from '@nexgile/shared/utils/debug'
import { bootstrapServer, startHealthHttpServer, generateServerToken } from '@nexgile/server-core/bootstrap'
import { getCredentialManager } from '@nexgile/shared/credentials'

// --generate-token: print a crypto-random token and exit
if (process.argv.includes('--generate-token')) {
  console.log(generateServerToken())
  process.exit(0)
}
import type { WsRpcTlsOptions } from '@nexgile/server-core/transport'
import { registerCoreRpcHandlers, cleanupRpcClientResources } from '@nexgile/server-core/handlers/rpc'
import { SessionManager, setSessionPlatform, setSessionRuntimeHooks, watchRestingAgents } from '@nexgile/server-core/sessions'
import { startLocalCodeGraphs } from '@nexgile/server-core/services/code-graph'
import { initModelRefreshService, setFetcherPlatform } from '@nexgile/server-core/model-fetchers'
import { setSearchPlatform, setImageProcessor } from '@nexgile/server-core/services'
import type { HandlerDeps } from '@nexgile/server-core/handlers'

process.env.NEXGILE_IS_PACKAGED ??= 'false'

// Prevent unhandled rejections from crashing the server.
// SDK subprocess abort can reject promises that propagate up unhandled;
// Bun (unlike Node) terminates the process on unhandled rejections by default.
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason)
  console.error(`[server] Unhandled rejection (caught, not crashing): ${msg}`)
})

if (process.env.NEXGILE_DEBUG === 'true' || process.env.NEXGILE_DEBUG === '1') {
  enableDebug()
}

// The folder whose resources/ holds the agent-facing files. Unset, bootstrapServer uses
// packages/agent-resources (FND-05).
const bundledAssetsRoot = process.env.NEXGILE_BUNDLED_ASSETS_ROOT || undefined

// TLS configuration — when cert + key paths are provided, server listens on wss://
let tls: WsRpcTlsOptions | undefined
const tlsCertPath = process.env.NEXGILE_RPC_TLS_CERT
const tlsKeyPath = process.env.NEXGILE_RPC_TLS_KEY
if (tlsCertPath || tlsKeyPath) {
  if (!tlsCertPath || !tlsKeyPath) {
    console.error('TLS requires both NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY.')
    process.exit(1)
  }
  tls = {
    cert: readFileSync(tlsCertPath),
    key: readFileSync(tlsKeyPath),
    ...(process.env.NEXGILE_RPC_TLS_CA ? { ca: readFileSync(process.env.NEXGILE_RPC_TLS_CA) } : {}),
  }
}

let codeGraphs: ReturnType<typeof startLocalCodeGraphs> = null

const instance = await (async () => {
  try {
    return await bootstrapServer<SessionManager, HandlerDeps>({
      bundledAssetsRoot,
      serverVersion: process.env.NEXGILE_VERSION ?? packageVersion,
      tls,
      applyPlatformToSubsystems: (platform) => {
        setFetcherPlatform(platform)
        setSessionPlatform(platform)
        setSessionRuntimeHooks({
          updateBadgeCount: () => {},
          captureException: (error) => {
            const err = error instanceof Error ? error : new Error(String(error))
            platform.captureError?.(err)
          },
        })
        setSearchPlatform(platform)
        setImageProcessor(platform.imageProcessor)
      },
      initModelRefreshService: () => initModelRefreshService(async (slug: string) => {
        const manager = getCredentialManager()
        const [apiKey, oauth] = await Promise.all([
          manager.getLlmApiKey(slug).catch(() => null),
          manager.getLlmOAuth(slug).catch(() => null),
        ])
        return {
          apiKey: apiKey ?? undefined,
          oauthAccessToken: oauth?.accessToken,
          oauthRefreshToken: oauth?.refreshToken,
          oauthIdToken: oauth?.idToken,
        }
      }),
      createSessionManager: () => new SessionManager(),
      bindRpcServer: (sm, server) => sm.setRpcServer(server),
      createHandlerDeps: ({ sessionManager, platform, oauthFlowStore }) => ({
        sessionManager,
        platform,
        oauthFlowStore,
      }),
      registerAllRpcHandlers: registerCoreRpcHandlers,
      setSessionEventSink: (sessionManager, sink) => {
        sessionManager.setEventSink(sink)
      },
      initializeSessionManager: async (sessionManager) => {
        // The agent's code graph tools, where this machine has a Node.js that runs the engine
        codeGraphs = startLocalCodeGraphs({ log: (message, fields, level) => console[level](`[code-graph] ${message}`, fields) })
        await sessionManager.initialize()
        watchRestingAgents(sessionManager)
      },
      cleanupSessionManager: async (sessionManager) => {
        try {
          // SessionEnd hooks of the chats still open (reason app_quit), time-capped
          await sessionManager.endSessionsForQuit()
          await sessionManager.flushAllSessions()
        } finally {
          sessionManager.cleanup()
          await codeGraphs?.dispose()
        }
      },
      cleanupClientResources: cleanupRpcClientResources,
    })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
})()

// Start HTTP health endpoint if NEXGILE_HEALTH_PORT is set
const healthPort = parseInt(process.env.NEXGILE_HEALTH_PORT ?? '0', 10)
const healthServer = await startHealthHttpServer({
  port: healthPort,
  deps: { sessionManager: instance.sessionManager },
  wsServer: instance.wsServer,
  platform: instance.platform,
})

console.log(`NEXGILE_SERVER_URL=${instance.protocol}://${instance.host}:${instance.port}`)
console.log(`NEXGILE_SERVER_TOKEN=${instance.token}`)

// Block binding to a non-localhost address without TLS — tokens would be sent in cleartext.
// Override with --allow-insecure-bind for explicitly trusted networks.
const isLocalBind = instance.host === '127.0.0.1' || instance.host === 'localhost' || instance.host === '::1'
if (!isLocalBind && instance.protocol === 'ws') {
  if (process.argv.includes('--allow-insecure-bind')) {
    console.warn(
      '\n⚠️  WARNING: Server is listening on a network address without TLS.\n' +
      '   Authentication tokens will be sent in cleartext.\n' +
      '   Set NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY to enable wss://.\n'
    )
  } else {
    console.error(
      '\n❌  Refusing to bind to a network address without TLS.\n' +
      '   Authentication tokens would be sent in cleartext.\n\n' +
      '   Options:\n' +
      '     1. Set NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY to enable wss://\n' +
      '     2. Pass --allow-insecure-bind to override (NOT recommended for production)\n'
    )
    await instance.stop()
    process.exit(1)
  }
}

const shutdown = async () => {
  healthServer?.stop()
  await instance.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
