/**
 * Open in browser (`shared/artifact-web.ts`): a creation in the person's default browser, the way
 * the Nexgile Coding Agent opens an artifact (AR-17, `WebUiController.openArtifact`).
 *
 * The first Open in browser starts a second RPC server on 127.0.0.1, on a port of its own, that
 * serves the creation's browser view (`artifact-web.html` from the renderer's build) and answers
 * its WebSocket with ONLY the channels `ARTIFACT_WEB_CHANNELS` names: each one calls the app
 * server's own handler, so the browser tab reads and changes the creation exactly as the app's
 * views do, and nothing else (no chat, no command, no setting). The events it hears are only
 * those `ARTIFACT_WEB_EVENTS` names. It runs until the app quits; a new run has a new token, so a
 * tab left open from an earlier run says its link expired.
 */

import * as crypto from 'node:crypto'
import { join } from 'node:path'
import { shell } from 'electron'
import { WsRpcServer } from '@nexgile/server-core/transport'
import { bundledArtifactKitStore } from '@nexgile/shared/artifacts/kit'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import {
  ARTIFACT_WEB_CHANNELS,
  ARTIFACT_WEB_EVENTS,
  artifactWebCookieName,
  artifactWebSignInPath,
} from '@nexgile/app-ui/shared/artifact-web'
import type { ArtifactWindowTarget } from '@nexgile/app-ui/shared/artifact-window'
import { answerKitRequest } from './artifact-kit-request'
import { createArtifactWebHttpHandler, isArtifactWebUpgradeAllowed, readCookie, sameToken } from './artifact-web-http'
import { mainLog } from './logger'
import type { WindowManager } from './window-manager'

interface Running {
  server: WsRpcServer
  origin: string
  token: string
  stopMirror: () => void
}

let appServer: WsRpcServer | null = null
let windows: WindowManager | null = null
let running: Promise<Running> | null = null

/** Called once the app's own server runs: the handlers the browser view calls are its handlers. */
export function setArtifactWebHost(host: { server: WsRpcServer; windowManager: WindowManager | null }): void {
  appServer = host.server
  windows = host.windowManager
}

function start(): Promise<Running> {
  if (running) return running
  running = (async () => {
    const app = appServer
    if (!app) throw new Error('The app is still starting. Try again in a moment.')
    const token = crypto.randomBytes(32).toString('base64url')
    let cookieName = ''
    const kitLog = { warn: (message: string) => mainLog.warn(message), error: (message: string) => mainLog.error(message) }

    const server = new WsRpcServer({
      host: '127.0.0.1',
      port: 0,
      requireAuth: true,
      // No bearer token: the page has only its cookie, checked again on the WebSocket's upgrade
      validateToken: async () => false,
      validateSessionCookie: async (header) => sameToken(readCookie(header, cookieName), token),
      verifyUpgrade: (req) => isArtifactWebUpgradeAllowed(req, cookieName, token),
      serverId: 'artifact-web',
      maxClients: 20,
      httpHandler: createArtifactWebHttpHandler({
        token,
        cookieName: () => cookieName,
        rendererDir: join(__dirname, 'renderer'),
        hasWorkspace: (workspaceId) => Boolean(getWorkspaceByNameOrId(workspaceId)),
        kit: (file, method) => answerKitRequest({ url: `kit:${file}`, method }, bundledArtifactKitStore(), kitLog),
        log: (line) => mainLog.warn(line),
      }),
    })

    for (const channel of ARTIFACT_WEB_CHANNELS) {
      if (channel === RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW) continue
      const handler = app.getHandler(channel)
      if (!handler) {
        mainLog.warn(`[artifact-web] no app handler for ${channel}`)
        continue
      }
      server.handle(channel, handler)
    }
    // What leaves the creation (Open in chat, the gallery) shows in an app window of its workspace
    server.handle(RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW, async (ctx, route: unknown) => {
      if (!windows || !ctx.workspaceId || typeof route !== 'string' || !route || route.length > 2000) return
      windows.showRouteInWorkspace(ctx.workspaceId, route)
    })

    const events = new Set(ARTIFACT_WEB_EVENTS)
    const stopMirror = app.onPush((channel, target, args) => {
      if (events.has(channel)) server.push(channel, target, ...args)
    })

    await server.listen()
    cookieName = artifactWebCookieName(server.port)
    const origin = `http://127.0.0.1:${server.port}`
    mainLog.info(`[artifact-web] serving creations to the browser at ${origin}`)
    return { server, origin, token, stopMirror }
  })()
  running.catch(() => { running = null })
  return running
}

/** The link that signs a browser in and opens the creation (the server starts if it has not). */
export async function artifactWebLink(workspaceId: string, target: ArtifactWindowTarget): Promise<string> {
  const { origin, token } = await start()
  return `${origin}${artifactWebSignInPath(token, workspaceId, target)}`
}

/** Open in browser: the creation in the person's default browser. */
export async function openArtifactInDefaultBrowser(workspaceId: string, target: ArtifactWindowTarget): Promise<string> {
  if (!getWorkspaceByNameOrId(workspaceId)) throw new Error('The workspace of this creation is not open')
  const link = await artifactWebLink(workspaceId, target)
  await shell.openExternal(link)
  return link
}

/** At quit. */
export async function stopArtifactWebServer(): Promise<void> {
  const current = running
  running = null
  if (!current) return
  try {
    const { server, stopMirror } = await current
    stopMirror()
    server.close()
  } catch {
    // never started
  }
}
