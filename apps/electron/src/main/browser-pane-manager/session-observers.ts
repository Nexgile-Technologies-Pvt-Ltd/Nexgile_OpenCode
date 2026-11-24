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
import type { BrowserInstance, BrowserNetworkEntry, BrowserDownloadEntry, BrowserNetworkDetails } from './types'
import { requestDiagnostic } from './diagnostics'
import { browserMockFor } from '@nexgile/shared/protocol'
import { BROWSER_MOCK_SCHEME, MOCK_ANSWERS_MAX, mockAnswerIdOf, mockAnswerResponse, mockAnswerUrl, mockMayAnswer } from './mock-protocol'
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

/** A request or response body kept for `network-request` (BRW-14), at most this many characters. */
export const NETWORK_BODY_MAX_CHARS = 64 * 1024

export function pushNetworkLog(this: BrowserPaneManager, instance: BrowserInstance, requestId: number, entry: BrowserNetworkEntry, finished?: Pick<BrowserNetworkDetails, 'responseHeaders' | 'statusLine' | 'error' | 'mockBody'>): void {
  const startedAt = this.requestStartedAt.get(requestId) ?? entry.timestamp
  this.requestStartedAt.delete(requestId)
  const pending = this.pendingRequestDetails.get(requestId)
  this.pendingRequestDetails.delete(requestId)
  // A request of the previous site that finished after the new one committed.
  if (startedAt < instance.logScopeStartedAt) return
  // Numbered and kept in full for `network-request` (BRW-14); what the session answered itself is marked
  entry.index = ++this.networkSeq
  entry.details = { ...pending, ...finished }
  this.networkEntryStartedAt.set(entry, startedAt)
  instance.networkLogs.push(entry)
  if (instance.networkLogs.length > MAX_NETWORK_LOG_ENTRIES) {
    instance.networkLogs.splice(0, instance.networkLogs.length - MAX_NETWORK_LOG_ENTRIES)
  }
}

/** A page's request to one address: the same page, method and URL. */
function requestKeyOf(webContentsId: number, method: string | undefined, url: string): string {
  return `${webContentsId} ${method ?? 'GET'} ${url}`
}

/**
 * A lookup Chromium makes in the cache only, before it fetches: for a font in `font-display: swap`
 * from another site it asks the cache, gets `net::ERR_CACHE_MISS`, and fetches the same address
 * right after (Google Fonts on every page). Nothing of the page failed. A page or frame that is a
 * cache miss (going back to a form's result) is the page's own failure and is listed at once.
 */
function isCacheOnlyLookup(details: { error?: string; resourceType?: string }): boolean {
  return details.error === 'net::ERR_CACHE_MISS' && details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame'
}

function forgetRequest(manager: BrowserPaneManager, requestId: number): void {
  manager.requestStartedAt.delete(requestId)
  manager.pendingRequestDetails.delete(requestId)
}

/**
 * A cache-only lookup waits: when the page fetches the same address (now, or within
 * `cacheMissFollowUpMs`), it is dropped and the fetch is listed on its own (as failed only if it
 * fails); when nothing fetches it, it is listed as before.
 */
function holdCacheMiss(manager: BrowserPaneManager, instance: BrowserInstance, key: string, requestId: number, record: () => void): void {
  if ([...manager.requestKeys.values()].includes(key)) {
    forgetRequest(manager, requestId)
    return
  }
  dropHeldCacheMiss(manager, key)
  const timer = setTimeout(() => {
    manager.heldCacheMisses.delete(key)
    if (manager.instances.get(instance.id) === instance) record()
    else forgetRequest(manager, requestId)
  }, manager.cacheMissFollowUpMs)
  timer.unref?.()
  manager.heldCacheMisses.set(key, { requestId, timer })
}

function dropHeldCacheMiss(manager: BrowserPaneManager, key: string): void {
  const held = manager.heldCacheMisses.get(key)
  if (!held) return
  clearTimeout(held.timer)
  manager.heldCacheMisses.delete(key)
  forgetRequest(manager, held.requestId)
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

  // A route's answer (BRW-14): the request filter below sends matching requests here
  if (typeof ses.protocol?.handle === 'function' && !ses.protocol.isProtocolHandled?.(BROWSER_MOCK_SCHEME)) {
    ses.protocol.handle(BROWSER_MOCK_SCHEME, (request) => {
      const id = mockAnswerIdOf(request.url)
      return mockAnswerResponse(id ? this.mockAnswers.get(id) : undefined, request.headers.get('origin'))
    })
  }

  ses.webRequest.onBeforeRequest((details, callback) => {
    const wcId = details.webContentsId
    let pageInstance: BrowserInstance | undefined
    if (typeof wcId === 'number' && wcId > 0) {
      const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
      this.inFlightRequestsByWebContentsId.set(wcId, current + 1)
      this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())
      const instance = this.findInstanceByPageWebContentsId(wcId)
      if (instance?.onInternalPage) this.internalRequestIds.add(details.id)
      else if (instance) {
        pageInstance = instance
        this.requestStartedAt.set(details.id, Date.now())
        const body = uploadText(details.uploadData)
        if (body !== undefined) this.pendingRequestDetails.set(details.id, { requestBody: body })
        // The fetch that follows a cache-only lookup of the same address: the lookup was no failure
        const key = requestKeyOf(wcId, details.method, details.url)
        this.requestKeys.set(details.id, key)
        dropHeldCacheMiss(this, key)
      }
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
    // A route of the session answers this request (BRW-14): it goes to the mock scheme, never the network
    const mock = pageInstance && pageInstance.mocks.length > 0 && mockMayAnswer(details) ? browserMockFor(pageInstance.mocks, details.url) : undefined
    if (pageInstance && mock) {
      const id = String(++this.mockAnswerSeq)
      this.mockAnswers.set(id, {
        mock,
        url: details.url,
        method: details.method ?? 'GET',
        pageOrigin: originOf(pageInstance.currentUrl) !== 'null' ? originOf(pageInstance.currentUrl) : undefined,
        requestBody: this.pendingRequestDetails.get(details.id)?.requestBody,
      })
      if (this.mockAnswers.size > MOCK_ANSWERS_MAX) this.mockAnswers.delete(this.mockAnswers.keys().next().value as string)
      // The redirect ends this request; the answer's own request is the one listed
      this.mockRedirectedRequestIds.add(details.id)
      this.requestStartedAt.delete(details.id)
      this.pendingRequestDetails.delete(details.id)
      this.requestKeys.delete(details.id)
      callback({ redirectURL: mockAnswerUrl(id) })
      return
    }
    callback({})
  })

  // The headers each logged request went out with (BRW-14: network-request)
  ses.webRequest.onSendHeaders((details) => {
    if (!this.requestStartedAt.has(details.id)) return
    const pending = this.pendingRequestDetails.get(details.id) ?? {}
    pending.requestHeaders = { ...details.requestHeaders }
    this.pendingRequestDetails.set(details.id, pending)
  })

  ses.webRequest.onCompleted((details) => {
    const wcId = details.webContentsId
    if (typeof wcId !== 'number' || wcId <= 0) return
    this.requestKeys.delete(details.id)

    const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
    this.inFlightRequestsByWebContentsId.set(wcId, Math.max(0, current - 1))
    this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())

    const instance = this.findInstanceByPageWebContentsId(wcId)
    if (!instance || this.internalRequestIds.delete(details.id)) {
      this.pendingRequestDetails.delete(details.id)
      return
    }

    // A response the session's own mock gave is never the app's problem (BRW-14); it is listed
    // under the URL the page asked for
    const answerId = mockAnswerIdOf(details.url)
    const answer = answerId ? this.mockAnswers.get(answerId) : undefined
    if (answerId) this.mockAnswers.delete(answerId)
    const mocked = !!answer
    const method = answer?.method ?? details.method ?? 'GET'
    const url = answer?.url ?? details.url ?? ''
    if (answer?.requestBody !== undefined && !this.pendingRequestDetails.get(details.id)?.requestBody) {
      this.pendingRequestDetails.set(details.id, { ...this.pendingRequestDetails.get(details.id), requestBody: answer.requestBody })
    }
    const failed = requestDiagnostic({ method, url, statusCode: details.statusCode, statusLine: details.statusLine, resourceType: details.resourceType })
    if (failed) this.recordDiagnostic(instance, mocked ? { ...failed, answeredBy: 'mock' } : failed)

    this.pushNetworkLog(instance, details.id, {
      timestamp: Date.now(),
      method,
      url,
      status: details.statusCode ?? 0,
      resourceType: String(details.resourceType ?? 'unknown'),
      ok: (details.statusCode ?? 0) >= 200 && (details.statusCode ?? 0) < 400,
      ...(mocked ? { answeredBy: 'mock' as const } : {}),
    }, { responseHeaders: details.responseHeaders as Record<string, string[]> | undefined, statusLine: details.statusLine, ...(answer ? { mockBody: answer.mock.body } : {}) })
  })

  ses.webRequest.onErrorOccurred((details) => {
    const wcId = details.webContentsId
    if (typeof wcId !== 'number' || wcId <= 0) return
    const key = this.requestKeys.get(details.id)
    this.requestKeys.delete(details.id)

    const current = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
    this.inFlightRequestsByWebContentsId.set(wcId, Math.max(0, current - 1))
    this.lastNetworkActivityByWebContentsId.set(wcId, Date.now())

    const instance = this.findInstanceByPageWebContentsId(wcId)
    const refused = this.sitePolicyCancelledRequestIds.delete(details.id)
    // A request a route answers ends here (net::ERR_ABORTED by the redirect); its answer is listed
    const redirectedToMock = this.mockRedirectedRequestIds.delete(details.id)
    if (!instance || this.internalRequestIds.delete(details.id) || redirectedToMock) {
      this.pendingRequestDetails.delete(details.id)
      return
    }
    const answerId = mockAnswerIdOf(details.url)
    const answer = answerId ? this.mockAnswers.get(answerId) : undefined
    if (answerId) this.mockAnswers.delete(answerId)

    // A request that got no response; one the site rules refused is already listed as blocked
    // A request that failed because the session is offline is the session's own doing (BRW-14)
    const offline = instance.offline && /ERR_INTERNET_DISCONNECTED/.test(details.error ?? '')
    const method = answer?.method ?? details.method ?? 'GET'
    const url = answer?.url ?? details.url ?? ''
    const failed = refused ? null : requestDiagnostic({ method, url, error: details.error, resourceType: details.resourceType })
    const at = Date.now()
    const record = () => {
      if (failed) this.recordDiagnostic(instance, offline ? { ...failed, answeredBy: 'offline', at } : answer ? { ...failed, answeredBy: 'mock', at } : { ...failed, at })
      this.pushNetworkLog(instance, details.id, {
        timestamp: at,
        method,
        url,
        status: 0,
        resourceType: String(details.resourceType ?? 'unknown'),
        ok: false,
        ...(offline ? { answeredBy: 'offline' as const } : answer ? { answeredBy: 'mock' as const } : {}),
      }, { error: details.error })
    }
    if (key && !refused && !answer && !offline && isCacheOnlyLookup(details)) {
      holdCacheMiss(this, instance, key, details.id, record)
      return
    }
    record()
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

/** A request's upload data as text (BRW-14: network-request), cut at `NETWORK_BODY_MAX_CHARS`. */
export function uploadText(uploadData: Array<{ bytes?: Buffer; file?: string; blobUUID?: string }> | undefined): string | undefined {
  if (!uploadData || uploadData.length === 0) return undefined
  const parts: string[] = []
  for (const part of uploadData) {
    if (part.bytes) parts.push(part.bytes.toString('utf8'))
    else if (part.file) parts.push(`(file ${part.file})`)
    else if (part.blobUUID) parts.push('(blob)')
  }
  const text = parts.join('')
  return text.length > NETWORK_BODY_MAX_CHARS ? `${text.slice(0, NETWORK_BODY_MAX_CHARS)}… (cut at ${NETWORK_BODY_MAX_CHARS / 1024} KB)` : text
}
