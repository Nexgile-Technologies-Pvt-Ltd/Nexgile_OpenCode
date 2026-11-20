/**
 * Offscreen poster capture shared by page thumbnails and artifact thumbnails (ART-28, #261), run
 * one at a time through `ThumbnailQueue` (thumbnail-queue.ts).
 *
 * - `captureHtmlToJpeg`: loads a document in a hidden sandboxed window at the 16:10 poster size,
 *   optionally in the dark colour scheme (`prefers-color-scheme: dark` emulated), and returns the
 *   resized JPEG, or null when the frame stayed empty. With `offline` (artifact posters) it runs on
 *   a session of its own that cancels every request but the document itself: an artifact loads
 *   nothing from the network (ART-20 found a poster fetching a page's remote picture).
 *
 * Electron main only.
 */

import { guardHiddenWindow, HIDDEN_PAGE_WEB_PREFERENCES, withNoDialogs } from './hidden-window-guards'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  THUMB_JPEG_QUALITY,
  THUMB_LOGICAL_HEIGHT,
  THUMB_LOGICAL_WIDTH,
  THUMB_OUTPUT_HEIGHT,
  THUMB_OUTPUT_WIDTH,
} from './page-thumbnail-host'

export { ThumbnailQueue } from './thumbnail-queue'

/** How long to let a document load, paint and run its scripts before capturing. */
export const RENDER_SETTLE_MS = 550
/** Capture retries when the first frame comes back empty (hidden-window paint race). */
const CAPTURE_RETRIES = 3
const CAPTURE_RETRY_DELAY_MS = 250
/** Hard ceiling on one capture so a hung page can't wedge the queue. */
export const CAPTURE_TIMEOUT_MS = 15_000
/** Documents above this go through a temporary file: a data URL that long may not load. */
const DATA_URL_MAX = 1_500_000

const OFFLINE_PARTITION = 'nexgile-thumbnail-offline'
/** The temporary document files the offline session lets load (long documents only). */
const offlineFiles = new Set<string>()
let offlinePrepared = false

/** The session artifact posters draw on: data:, blob: and about: addresses, and their own temporary file, nothing else. */
function offlineSession(): Electron.Session {
  const sealed = session.fromPartition(OFFLINE_PARTITION, { cache: false })
  if (!offlinePrepared) {
    sealed.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url
      const allowed = url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:') || offlineFiles.has(url)
      callback({ cancel: !allowed })
    })
    sealed.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    sealed.setPermissionCheckHandler(() => false)
    offlinePrepared = true
  }
  return sealed
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  // Keep the losing branch handled: on timeout the caller's finally destroys the window while
  // loadURL is still pending, and that later rejection (ERR_ABORTED) must not go unhandled.
  promise.catch(() => {})
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`capture timed out after ${ms}ms`)), ms))])
}

/** A DevTools command that gives up after `ms` instead of waiting on a renderer that never answers. */
async function devtools(win: BrowserWindow, method: string, params: object, sessionId?: string, ms = 3_000): Promise<void> {
  await Promise.race([
    win.webContents.debugger.sendCommand(method, params, sessionId),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${method} did not answer`)), ms)),
  ])
}

/**
 * The dark scheme for the loaded document and every frame in it, switched in place as the artifact
 * view does (artifact-frame-theme.ts): a sandboxed page frame runs out of process, so the top
 * document's emulation never reaches it, and each child frame is followed with `Target.setAutoAttach`
 * and emulated in its own session. Done after the load: an emulation set before it is lost when the
 * navigation moves the page to another renderer.
 */
async function emulateDark(win: BrowserWindow): Promise<void> {
  const media = { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }
  const contents = win.webContents
  contents.debugger.attach('1.3')
  contents.debugger.on('message', (_event, method, params: { sessionId?: string; targetInfo?: { type?: string } }) => {
    if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'iframe' && params.sessionId) {
      void devtools(win, 'Emulation.setEmulatedMedia', media, params.sessionId).catch(() => {})
    }
  })
  await devtools(win, 'Emulation.setEmulatedMedia', media)
  await devtools(win, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
}

async function renderAndCapture(win: BrowserWindow, html: string, options: CaptureOptions): Promise<Buffer | null> {
  let file: string | undefined
  try {
    if (html.length > DATA_URL_MAX) {
      file = join(tmpdir(), `nexgile-thumbnail-${randomUUID()}.html`)
      writeFileSync(file, html, 'utf8')
      if (options.offline) offlineFiles.add(pathToFileURL(file).href)
      await win.loadFile(file)
    } else {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    }
    if (options.dark) {
      try {
        await emulateDark(win)
      } catch {
        // Without emulation the page draws its light scheme; the document's own scheme still applies
      }
    }
    // did-finish-load covers the document; give frames, scripts and fonts time to settle
    await delay(options.settleMs ?? RENDER_SETTLE_MS)
    for (let attempt = 0; attempt < CAPTURE_RETRIES; attempt++) {
      if (win.isDestroyed()) return null
      const image = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
      if (!image.isEmpty()) {
        const jpeg = image.resize({ width: THUMB_OUTPUT_WIDTH, height: THUMB_OUTPUT_HEIGHT, quality: 'best' }).toJPEG(THUMB_JPEG_QUALITY)
        if (jpeg && jpeg.length > 0) return jpeg
      }
      await delay(CAPTURE_RETRY_DELAY_MS)
    }
    return null
  } finally {
    if (file) {
      offlineFiles.delete(pathToFileURL(file).href)
      rmSync(file, { force: true })
    }
  }
}

export interface CaptureOptions {
  dark?: boolean
  settleMs?: number
  /** Nothing loads from the network or the disk: artifact posters. */
  offline?: boolean
}

/** Renders `html` offscreen and returns the poster JPEG, or null when nothing was painted. */
export async function captureHtmlToJpeg(html: string, options: CaptureOptions = {}): Promise<Buffer | null> {
  const win = new BrowserWindow({
    show: false,
    width: THUMB_LOGICAL_WIDTH,
    height: THUMB_LOGICAL_HEIGHT,
    useContentSize: true,
    webPreferences: {
      ...(options.offline ? { session: offlineSession() } : {}),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Keep the render deterministic regardless of the user's display.
      zoomFactor: 1,
      ...HIDDEN_PAGE_WEB_PREFERENCES,
    },
  })
  guardHiddenWindow(win)
  try {
    return await withTimeout(renderAndCapture(win, withNoDialogs(html), options), CAPTURE_TIMEOUT_MS)
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
