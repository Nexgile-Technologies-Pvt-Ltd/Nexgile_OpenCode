/**
 * Remote capability IPC: owner keys, snapshots and dispatchCapability.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import type { BrowserInstanceInfo } from '@nexgile/app-ui/shared/types'
import { CodedError, type BrowserRecordingAction, type BrowserStepAction, type BrowserTakeoverAction } from '@nexgile/shared/protocol'
import type { BrowserInstanceSnapshot } from '@nexgile/server-core/handlers'
import type { BrowserCapabilityRequest, ScreenshotResultWire } from '@nexgile/server-core/transport'
import type {
  BrowserInstance,
  BrowserScreenshotOptions,
  BrowserConsoleOptions,
  BrowserScreenshotRegionTarget,
  BrowserNetworkOptions,
  BrowserWaitArgs,
  BrowserKeyArgs,
  BrowserDownloadOptions,
  BrowserScreenshotResult,
} from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { fileOfAddress } from './file-pages'

/**
 * Throws `BROWSER_INSTANCE_NOT_OWNED` unless the instance belongs to `ownerKey`.
 * Called by every dispatcher branch that accepts an instanceId — including read-only ones.
 */
export function requireOwnedInstance(this: BrowserPaneManager, instanceId: string, ownerKey: string): void {
  const instance = this.instances.get(instanceId)
  if (!instance || instance.window.isDestroyed()) {
    throw new CodedError('BROWSER_INSTANCE_NOT_OWNED', `Browser instance "${instanceId}" not found.`)
  }
  const owned = instance.boundSessionId === ownerKey || instance.ownerSessionId === ownerKey
  if (!owned) {
    throw new CodedError('BROWSER_INSTANCE_NOT_OWNED',
      `Browser instance "${instanceId}" is not owned by this session.`)
  }
}

/** Session-scoped listInstances — never returns workspace-wide windows to a remote agent. */
export function listInstancesForOwner(this: BrowserPaneManager, ownerKey: string): BrowserInstanceInfo[] {
  const infos: BrowserInstanceInfo[] = []
  for (const instance of this.instances.values()) {
    if (instance.window.isDestroyed()) {
      this.cleanupDestroyedInstance(instance, 'listInstancesForOwner')
      continue
    }
    const owned = instance.boundSessionId === ownerKey || instance.ownerSessionId === ownerKey
    if (!owned) continue
    infos.push(this.stripOwnerKeysInPlace(this.toInfo(instance)))
  }
  return infos
}

/**
 * Extract a plain {@link BrowserInstanceSnapshot} from a live `BrowserInstance`.
 *
 * `this.getInstance(id)` returns the full instance, which has non-cloneable
 * Electron native references (`window: BrowserWindow`, `pageView: BrowserView`,
 * `toolbarView`, ...). When we ship the result back over the `__browser:invoke`
 * IPC channel, Electron's structured-clone serializer throws
 * "An object could not be cloned" — see the user-reported bug on the remote
 * bridge path. Always pass the live instance through this helper before
 * returning over IPC.
 */
export function toSnapshot(this: BrowserPaneManager, instance: BrowserInstance): BrowserInstanceSnapshot {
  return {
    ownerType: instance.ownerType,
    ownerSessionId: instance.ownerSessionId,
    isVisible: instance.isVisible,
    title: instance.title,
    currentUrl: instance.currentUrl,
  }
}

export function toScreenshotWire(this: BrowserPaneManager, result: BrowserScreenshotResult): ScreenshotResultWire {
  const bytes = (buf: Buffer) => new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  return {
    imageFormat: result.imageFormat,
    imageBytes: bytes(result.imageBuffer),
    metadata: result.metadata,
    ...(result.parts ? { parts: result.parts.map(part => ({ imageFormat: part.imageFormat, imageBytes: bytes(part.imageBuffer), area: part.area })) } : {}),
    ...(result.pageSize ? { pageSize: result.pageSize } : {}),
    ...(result.totalParts !== undefined ? { totalParts: result.totalParts } : {}),
    ...(result.savedPaths ? { savedPaths: result.savedPaths } : {}),
  }
}

/** A file of this computer never goes to a page because an agent on another computer names it: here nobody was asked about it. */
function refuseUpload(paths: unknown): void {
  if (Array.isArray(paths) && paths.length === 0) return
  if (paths === undefined || paths === null) return
  throw new CodedError('BROWSER_REMOTE_UPLOAD_NOT_SUPPORTED',
    'File upload from a remote agent is not supported yet. Ask the user to attach the file to the session.')
}

/** Main dispatcher. Strongly-typed `switch` over `IBrowserPaneManager` methods. */
export async function dispatchCapability(this: BrowserPaneManager, req: BrowserCapabilityRequest): Promise<unknown> {
  if (!req || req.v !== 1) {
    throw new CodedError('HANDLER_ERROR',
      `Unsupported browser capability request shape (v=${(req as { v?: unknown })?.v}).`)
  }
  const ownerKey = this.toOwnerKey(req.workspaceId, req.sessionId)
  const args = req.args ?? []

  switch (req.method) {
    // -- Session-scoped (no instanceId arg, takes a sessionId) ----------------
    case 'createForSession': {
      const [, options] = args as [string, { show?: boolean; browserSession?: string } | undefined]
      return this.createForSession(ownerKey, {
        show: options?.show ?? false,
        allowReuseManual: false,
        workspaceId: req.workspaceId,
        browserSession: options?.browserSession,
      })
    }
    // Remote agents must NEVER reuse an existing manual / unbound window —
    // even one that was previously bound to a local session. The
    // workspaceId-aware reuse filter is best-effort (it can still match
    // legacy windows stamped with workspaceId=null), so we belt-and-brace
    // by disabling manual reuse on every remote lifecycle path. Each remote
    // session-id namespace gets a fresh window unless it already owns one.
    case 'getOrCreateForSession': {
      const [, options] = args as [string, { browserSession?: string } | undefined]
      return this.createForSession(ownerKey, {
        show: false,
        allowReuseManual: false,
        workspaceId: req.workspaceId,
        browserSession: options?.browserSession,
      })
    }
    case 'browserTakeover': {
      const [, browserSession, action] = args as [string, string | undefined, BrowserTakeoverAction]
      return this.browserTakeover(ownerKey, browserSession, action)
    }
    case 'handBackBrowserForSession':
      this.handBackBrowserForSession(ownerKey)
      return undefined
    case 'endTakeoverRequestsForSession':
      this.endTakeoverRequestsForSession(ownerKey)
      return undefined
    case 'browserPageTool': {
      const [, browserSession, request] = args as [string, string | undefined, import('@nexgile/shared/protocol').BrowserPageToolRequest]
      if (request.op === 'drop') refuseUpload(request.paths)
      return this.browserPageTool(ownerKey, browserSession, request)
    }
    case 'browserRecording': {
      const [, browserSession, action] = args as [string, string | undefined, BrowserRecordingAction]
      return this.browserRecording(ownerKey, browserSession, action)
    }
    case 'browserEmulation': {
      const [, browserSession, action] = args as [string, string | undefined, import('@nexgile/shared/protocol').BrowserEmulationAction]
      return this.browserEmulation(ownerKey, browserSession, action)
    }
    case 'browserStep': {
      const [, browserSession, action] = args as [string, string | undefined, BrowserStepAction]
      return this.browserStep(ownerKey, browserSession, action)
    }
    case 'redactSecrets': {
      const [, text] = args as [string, string]
      return this.redactBrowserSecrets(typeof text === 'string' ? text : '')
    }
    case 'pageCards': {
      const [, browserSession, action] = args as [string, string | undefined, import('@nexgile/shared/protocol').BrowserPageCardAction]
      if (action.op === 'upload') refuseUpload(action.paths)
      return this.pageCards(ownerKey, browserSession, action)
    }
    case 'takePageHealth': {
      const [, browserSession] = args as [string, string | undefined]
      return this.takePageHealth(ownerKey, browserSession)
    }
    case 'takeBrowserSessionEnd': {
      const [, browserSession, options] = args as [string, string | undefined, { consume?: boolean } | undefined]
      return this.takeBrowserSessionEnd(ownerKey, browserSession, options)
    }
    case 'focusBoundForSession': {
      const [, options] = args as [string, { browserSession?: string } | undefined]
      const id = this.createForSession(ownerKey, {
        show: true,
        allowReuseManual: false,
        workspaceId: req.workspaceId,
        browserSession: options?.browserSession,
      })
      this.focus(id)
      return id
    }
    case 'destroyForSession':
      this.destroyForSession(ownerKey)
      return undefined
    case 'clearVisualsForSession':
      await this.clearVisualsForSession(ownerKey)
      return undefined
    case 'unbindAllForSession':
      this.unbindAllForSession(ownerKey)
      return undefined
    case 'setAgentControl': {
      const [, meta, options] = args as [string, { displayName?: string; intent?: string }, { browserSession?: string } | undefined]
      this.setAgentControl(ownerKey, meta, { workspaceId: req.workspaceId, browserSession: options?.browserSession })
      return undefined
    }
    case 'clearAgentControl':
      this.clearAgentControl(ownerKey)
      return undefined

    // -- Mixed (instanceId + optional sessionId) ----------------------------
    case 'clearAgentControlForInstance': {
      const [instanceId, sessionId] = args as [string, string | undefined]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.clearAgentControlForInstance(
        instanceId,
        sessionId !== undefined ? ownerKey : undefined,
      )
    }

    // -- Instance-id only ----------------------------------------------------
    case 'getInstance': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      const live = this.getInstance(instanceId)
      if (!live) return undefined
      // `getInstance` returns the live BrowserInstance (which embeds non-
      // cloneable Electron native objects). Project to a plain snapshot
      // before crossing the IPC boundary.
      return this.stripOwnerKeysInPlace(this.toSnapshot(live))
    }
    case 'listInstances':
      return this.listInstancesForOwner(ownerKey)
    case 'bindSession': {
      const [instanceId] = args as [string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      this.bindSession(instanceId, ownerKey, { workspaceId: req.workspaceId })
      return undefined
    }
    case 'focus': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      this.focus(instanceId)
      return undefined
    }
    case 'hide': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      this.hide(instanceId)
      return undefined
    }
    case 'destroyInstance': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      this.destroyInstance(instanceId)
      return undefined
    }

    // -- Navigation ----------------------------------------------------------
    case 'navigate': {
      const [instanceId, url] = args as [string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      // The agent runs on another computer: whether it may read this file was judged there, with that computer's files
      if (fileOfAddress(url.trim()) !== undefined) {
        throw new CodedError('BROWSER_REMOTE_FILE_BLOCKED', 'An agent on another computer cannot open the files of this one.')
      }
      return this.navigate(instanceId, url)
    }
    case 'goBack': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.goBack(instanceId)
    }
    case 'goForward': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.goForward(instanceId)
    }

    // -- Interaction ---------------------------------------------------------
    case 'getAccessibilitySnapshot': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.getAccessibilitySnapshot(instanceId)
    }
    case 'clickElement': {
      const [instanceId, ref, options] = args as [
        string, string,
        { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number } | undefined,
      ]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.clickElement(instanceId, ref, options)
    }
    case 'clickAtCoordinates': {
      const [instanceId, x, y] = args as [string, number, number]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.clickAtCoordinates(instanceId, x, y)
    }
    case 'drag': {
      const [instanceId, x1, y1, x2, y2] = args as [string, number, number, number, number]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.drag(instanceId, x1, y1, x2, y2)
    }
    case 'fillElement': {
      const [instanceId, ref, value] = args as [string, string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.fillElement(instanceId, ref, value)
    }
    case 'typeText': {
      const [instanceId, text] = args as [string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.typeText(instanceId, text)
    }
    case 'selectOption': {
      const [instanceId, ref, value] = args as [string, string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.selectOption(instanceId, ref, value)
    }
    case 'sendKey': {
      const [instanceId, keyArgs] = args as [string, BrowserKeyArgs]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.sendKey(instanceId, keyArgs)
    }
    case 'scroll': {
      const [instanceId, direction, amount] = args as [
        string, 'up' | 'down' | 'left' | 'right', number | undefined,
      ]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.scroll(instanceId, direction, amount)
    }
    case 'waitFor': {
      const [instanceId, waitArgs] = args as [string, BrowserWaitArgs]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.waitFor(instanceId, waitArgs)
    }
    case 'evaluate': {
      const [instanceId, expression] = args as [string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      // Nexgile Code is desktop-only (issue #7): local agents use the in-process browser
      // manager, so nothing legitimate reaches this path. Page scripts are never run here.
      void expression
      throw new CodedError('BROWSER_REMOTE_EVALUATE_BLOCKED',
        'JavaScript evaluation from remote agents is not supported.')
    }

    // -- Clipboard -----------------------------------------------------------
    case 'setClipboard': {
      const [instanceId, text] = args as [string, string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.setClipboard(instanceId, text)
    }
    case 'getClipboard': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.getClipboard(instanceId)
    }

    // -- Capture / introspection --------------------------------------------
    case 'screenshot': {
      const [instanceId, options] = args as [string, BrowserScreenshotOptions | undefined]
      this.requireOwnedInstance(instanceId, ownerKey)
      const result = await this.screenshot(instanceId, options)
      return this.toScreenshotWire(result)
    }
    case 'screenshotRegion': {
      const [instanceId, target] = args as [string, BrowserScreenshotRegionTarget]
      this.requireOwnedInstance(instanceId, ownerKey)
      const result = await this.screenshotRegion(instanceId, target)
      return this.toScreenshotWire(result)
    }
    case 'getConsoleLogs': {
      const [instanceId, options] = args as [string, BrowserConsoleOptions | undefined]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.getConsoleLogs(instanceId, options)
    }
    case 'getNetworkLogs': {
      const [instanceId, options] = args as [string, BrowserNetworkOptions | undefined]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.getNetworkLogs(instanceId, options)
    }
    case 'windowResize': {
      const [instanceId, width, height] = args as [string, number, number]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.windowResize(instanceId, width, height)
    }
    case 'getDownloads': {
      const [instanceId, options] = args as [string, BrowserDownloadOptions | undefined]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.getDownloads(instanceId, options)
    }
    case 'uploadFile':
      return refuseUpload(args)
    case 'detectSecurityChallenge': {
      const [instanceId] = args as [string]
      this.requireOwnedInstance(instanceId, ownerKey)
      return this.detectSecurityChallenge(instanceId)
    }

    default: {
      const method = (req as { method?: unknown }).method
      throw new CodedError('HANDLER_ERROR', `Unknown browser capability method: ${String(method)}`)
    }
  }
}
