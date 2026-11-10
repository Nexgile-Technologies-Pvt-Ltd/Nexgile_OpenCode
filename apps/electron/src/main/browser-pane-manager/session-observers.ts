/**
 * Per-session network, download and permission observers.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { join, parse as parsePath } from 'path'
import { existsSync, mkdirSync } from 'fs'
import { app, type Session as ElectronSession } from 'electron'
import { mainLog } from '../logger'
import { userFolderPath } from '../user-folders'
import { MAX_NETWORK_LOG_ENTRIES } from './constants'
import { originOf } from './sign-in-popups'
import type { BrowserInstance, BrowserNetworkEntry, BrowserDownloadEntry } from './types'
import { requestDiagnostic } from './diagnostics'
import type { BrowserPaneManager } from '../browser-pane-manager'

/**
 * When a page from another site commits, drop the console and network entries from before its
 * navigation started: an agent reading `console` or `network` on the new site got the previous
 * site's entries (and the app's own dev-server requests). Same-site page changes keep them.
 */
export function scopeLogsToCommittedPage(this: BrowserPaneManager, instance: BrowserInstance, url: string): void {
  const origin = originOf(url)
  const startedAt = instance.pendingNavigation?.origin === origin ? instance.pendingNavigation.startedAt : Date.now()
  instance.pendingNavigation = null
  if (instance.logOrigin !== origin) {
    // The new site's requests started with its navigation; until it committed only the old page ran scripts.
    instance.logScopeStartedAt = startedAt
    instance.networkLogs = instance.networkLogs.filter((entry) => (this.networkEntryStartedAt.get(entry) ?? entry.timestamp) >= startedAt)
    instance.consoleLogs = []
  }
  instance.logOrigin = origin
  instance.onInternalPage = this.isBrowserEmptyStateUrl(url)
}

export function pushNetworkLog(this: BrowserPaneManager, instance: BrowserInstance, requestId: number, entry: BrowserNetworkEntry): void {
  const startedAt = this.requestStartedAt.get(requestId) ?? entry.timestamp
  this.requestStartedAt.delete(requestId)
  // A request of the previous site that finished after the new one committed.
  if (startedAt < instance.logScopeStartedAt) return
  this.networkEntryStartedAt.set(entry, startedAt)
  instance.networkLogs.push(entry)
  if (instance.networkLogs.length > MAX_NETWORK_LOG_ENTRIES) {
    instance.networkLogs.splice(0, instance.networkLogs.length - MAX_NETWORK_LOG_ENTRIES)
  }
}

export function resolveDownloadsDir(this: BrowserPaneManager, instance: BrowserInstance): string {
  const sessionId = instance.boundSessionId ?? instance.ownerSessionId
  if (sessionId && this.sessionPathResolver) {
    const sessionPath = this.sessionPathResolver(sessionId)
    if (sessionPath) {
      const dir = join(sessionPath, 'downloads')
      mkdirSync(dir, { recursive: true })
      return dir
    }
  }
  // Fallback: OS downloads folder for manual/unbound windows
  return userFolderPath(app, 'downloads')
}

export function uniqueFilename(this: BrowserPaneManager, dir: string, filename: string): string {
  if (!existsSync(join(dir, filename))) return filename
  const { name, ext } = parsePath(filename)
  let counter = 1
  while (existsSync(join(dir, `${name}_${counter}${ext}`))) {
    counter++
  }
  return `${name}_${counter}${ext}`
}

export function setupSessionObservers(this: BrowserPaneManager, ses: ElectronSession): void {
  if (this.observedPartitions.has(ses)) return
  this.observedPartitions.add(ses)

  ses.webRequest.onBeforeRequest((details, callback) => {
    const wcId = details.webContentsId
    if (typeof wcId === 'number' && wcId > 0) {
      const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
      this.inFlightRequestsByWebContentsId.set(wcId, current + 1)
      this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())
      const instance = this.findInstanceByPageWebContentsId(wcId)
      if (instance?.onInternalPage) this.internalRequestIds.add(details.id)
      else if (instance) this.requestStartedAt.set(details.id, Date.now())
    }
    // Site allow-list / block-list (issue #16): refuse pages and frames of refused sites. Covers
    // every navigation path, redirects included (Chromium re-runs this for each redirect hop).
    if (this.shouldCancelForSitePolicy(details)) {
      // A page or frame the site rules refused is one of the page's issues (BRW-06)
      const instance = typeof wcId === 'number' && wcId > 0 ? this.findInstanceByPageWebContentsId(wcId) : undefined
      if (instance) {
        this.sitePolicyCancelledRequestIds.add(details.id)
        const decision = this.checkSitePolicy(details.url, instance)
        this.recordDiagnostic(instance, {
          level: 'blocked',
          kind: 'blocked',
          text: `Blocked: ${decision.allowed ? details.url : decision.message}`,
          url: details.url,
          resourceType: String(details.resourceType ?? 'unknown'),
        })
      }
      callback({ cancel: true })
      return
    }
    callback({})
  })

  ses.webRequest.onCompleted((details) => {
    const wcId = details.webContentsId
    if (typeof wcId !== 'number' || wcId <= 0) return

    const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
    this.inFlightRequestsByWebContentsId.set(wcId, Math.max(0, current - 1))
    this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())

    const instance = this.findInstanceByPageWebContentsId(wcId)
    if (!instance || this.internalRequestIds.delete(details.id)) return

    const failed = requestDiagnostic({ method: details.method, url: details.url, statusCode: details.statusCode, statusLine: details.statusLine, resourceType: details.resourceType })
    if (failed) this.recordDiagnostic(instance, failed)

    this.pushNetworkLog(instance, details.id, {
      timestamp: Date.now(),
      method: details.method ?? 'GET',
      url: details.url ?? '',
      status: details.statusCode ?? 0,
      resourceType: String(details.resourceType ?? 'unknown'),
      ok: (details.statusCode ?? 0) >= 200 && (details.statusCode ?? 0) < 400,
    })
  })

  ses.webRequest.onErrorOccurred((details) => {
    const wcId = details.webContentsId
    if (typeof wcId !== 'number' || wcId <= 0) return

    const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
    this.inFlightRequestsByWebContentsId.set(wcId, Math.max(0, current - 1))
    this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())

    const instance = this.findInstanceByPageWebContentsId(wcId)
    const refused = this.sitePolicyCancelledRequestIds.delete(details.id)
    if (!instance || this.internalRequestIds.delete(details.id)) return

    // A request that got no response; one the site rules refused is already listed as blocked
    const failed = refused ? null : requestDiagnostic({ method: details.method, url: details.url, error: details.error, resourceType: details.resourceType })
    if (failed) this.recordDiagnostic(instance, failed)

    this.pushNetworkLog(instance, details.id, {
      timestamp: Date.now(),
      method: details.method ?? 'GET',
      url: details.url ?? '',
      status: 0,
      resourceType: String(details.resourceType ?? 'unknown'),
      ok: false,
    })
  })

  ses.on('will-download', (_event, item, webContents) => {
    const wcId = webContents?.id
    if (typeof wcId !== 'number') return
    const instance = this.findInstanceByPageWebContentsId(wcId)
    if (!instance) return

    // Auto-save: set a deterministic path so Electron doesn't show a native dialog
    const downloadsDir = this.resolveDownloadsDir(instance)
    const filename = this.uniqueFilename(downloadsDir, item.getFilename())
    const savePath = join(downloadsDir, filename)
    item.setSavePath(savePath)

    const downloadId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const started: BrowserDownloadEntry = {
      id: downloadId,
      timestamp: Date.now(),
      url: item.getURL(),
      filename,
      state: 'started',
      bytesReceived: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      mimeType: item.getMimeType() || 'application/octet-stream',
      savePath,
    }
    this.pushDownloadLog(instance, started)

    const onUpdated = (_e: Electron.Event, state: string) => {
      const latest = instance.downloads.find((d) => d.id === downloadId)
      if (!latest) return
      latest.bytesReceived = item.getReceivedBytes()
      latest.totalBytes = item.getTotalBytes()
      if (state === 'interrupted') latest.state = 'interrupted'
    }

    item.on('updated', onUpdated)

    item.once('done', (_e, state) => {
      item.removeListener('updated', onUpdated)
      const latest = instance.downloads.find((d) => d.id === downloadId)
      if (!latest) return
      latest.bytesReceived = item.getReceivedBytes()
      latest.totalBytes = item.getTotalBytes()
      latest.savePath = item.getSavePath()
      latest.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted'
      // The step rail (BRW-05) links a finished download; one that did not finish says so
      if (latest.state === 'completed') {
        this.noteStep(instance, `The page downloaded ${latest.filename}`, { artifact: { kind: 'download', path: latest.savePath ?? savePath } })
      } else if (latest.state === 'interrupted') {
        this.noteStep(instance, `A download did not finish: ${latest.filename}`)
      }
    })
  })
}

export function logPermissionDecision(this: BrowserPaneManager, kind: 'check' | 'request', permission: string, origin: string): void {
  const isNonBlockingNoise = permission === 'background-sync'
  const suffix = isNonBlockingNoise ? ' (non-blocking)' : ''
  const message = `[browser-pane] permission denied (${kind}): ${permission} origin=${origin}${suffix}`
  if (isNonBlockingNoise) {
    mainLog.info(message)
    return
  }
  mainLog.warn(message)
}

export function setupSessionPermissions(this: BrowserPaneManager, ses: ElectronSession): void {
  if (this.permissionPartitions.has(ses)) return
  this.permissionPartitions.add(ses)

  const allow = new Set([
    'fullscreen',
    'pointerLock',
    'window-management',
    'notifications',
    'geolocation',
    'media',
    'clipboard-read',
    'clipboard-sanitized-write',
    'idle-detection',
  ])

  if (typeof ses.setPermissionCheckHandler === 'function') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ses.setPermissionCheckHandler((_webContents, permission: string, requestingOrigin: string, _details: any) => {
      const allowed = allow.has(permission)
      if (!allowed) {
        this.logPermissionDecision('check', permission, requestingOrigin)
      }
      return allowed
    })
  }

  if (typeof ses.setPermissionRequestHandler === 'function') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ses.setPermissionRequestHandler((_webContents, permission: string, callback: (allow: boolean) => void, details: any) => {
      const allowed = allow.has(permission)
      if (!allowed) {
        this.logPermissionDecision('request', permission, details?.requestingOrigin ?? 'unknown')
      }
      callback(allowed)
    })
  }
}
