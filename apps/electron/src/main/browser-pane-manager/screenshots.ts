/**
 * Screenshots, including capture of hidden windows and paint readiness.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { BrowserWindow, screen } from 'electron'
import { BROWSER_DEVICE_INFO, isMobileBrowserDevice } from '@nexgile/shared/protocol'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { mainLog } from '../logger'
import { stepArtifactDir } from './steps'
import type { ElementGeometry } from '../browser-cdp'
import {
  SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS,
  SCREENSHOT_RETRY_DELAY_MS,
  SCREENSHOT_FRAME_TIMEOUT_MS,
  SCREENSHOT_RESCUE_FRAME_TIMEOUT_MS,
  STALE_FRAME_WARNING,
  SCREENSHOT_NETWORK_IDLE_TIMEOUT_MS,
  SCREENSHOT_NETWORK_IDLE_MS,
} from './constants'
import type {
  BrowserInstance,
  BrowserScreenshotOptions,
  BrowserScreenshotRegionTarget,
  BrowserScreenshotResult,
} from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function suspendOverlayForCapture(this: BrowserPaneManager, instance: BrowserInstance): boolean {
  const shouldSuspend = !!instance.agentControl?.active
    && instance.nativeOverlayReady

  if (!shouldSuspend) return false

  instance.nativeOverlayView.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  return true
}

export async function screenshot(this: BrowserPaneManager, id: string, options?: BrowserScreenshotOptions): Promise<BrowserScreenshotResult> {
  const instance = this.requireAliveInstance(id)
  if (options?.fullPage) return fullPageScreenshot.call(this, instance, options)

  // Hide native agent overlay so it doesn't appear in captures
  const suspendedOverlay = this.suspendOverlayForCapture(instance)

  try {
    // When annotating, force agent mode and gather refs from accessibility tree
    const annotate = !!options?.annotate
    const mode = (annotate || options?.mode === 'agent') ? 'agent' : 'raw'

    if (mode === 'raw') {
      const viewport = await instance.cdp.getViewportMetrics()
      const captured = await this.capturePageWithRecovery(instance, {
        mode,
        errorPrefix: 'screenshot',
        dpr: viewport.dpr,
        format: options?.format,
        jpegQuality: options?.jpegQuality,
        ...(options?.scale === 'device' ? { keepDevicePixels: true } : {}),
      })

      // Warnings (a stale frame, a reveal) always reach the agent, metadata or not.
      return {
        imageBuffer: captured.imageBuffer,
        imageFormat: captured.imageFormat,
        metadata: options?.includeMetadata || captured.warnings.length > 0
          ? {
            mode: 'raw',
            warnings: captured.warnings.length > 0 ? captured.warnings : undefined,
          }
          : undefined,
      }
    }

    const warnings: string[] = []
    const geometries: ElementGeometry[] = []

    const MAX_ANNOTATED_REFS = 100
    let refs = options?.refs ?? []

    if (annotate) {
      try {
        const snapshot = await instance.cdp.getAccessibilitySnapshot()
        refs = snapshot.nodes.map((node) => node.ref)
      } catch (error) {
        warnings.push(`Accessibility snapshot for annotation failed: ${error instanceof Error ? error.message : String(error)}`)
        refs = []
      }
    }

    const settled = await Promise.allSettled(
      refs.map((ref) => instance.cdp.getElementGeometry(ref)),
    )

    for (let i = 0; i < settled.length; i++) {
      const result = settled[i]!
      if (result.status === 'fulfilled') {
        geometries.push(result.value)
      } else if (!annotate) {
        const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
        warnings.push(`Could not resolve ref ${refs[i]}: ${reason}`)
      }
    }

    if (annotate) {
      // The snapshot lists the whole page in document order; label what the image shows.
      const viewport = await instance.cdp.getViewportMetrics()
      const onScreen = geometries.filter(({ box }) => box.width > 0 && box.height > 0
        && box.x < viewport.width && box.y < viewport.height && box.x + box.width > 0 && box.y + box.height > 0)
      if (onScreen.length > MAX_ANNOTATED_REFS) {
        warnings.push(`Annotation capped at ${MAX_ANNOTATED_REFS} of ${onScreen.length} on-screen elements`)
      }
      geometries.splice(0, geometries.length, ...onScreen.slice(0, MAX_ANNOTATED_REFS))
    }

    if (options?.includeLastAction && instance.lastAction?.geometry) {
      geometries.push(instance.lastAction.geometry)
    }

    const metadataText = instance.lastAction
      ? `${instance.lastAction.tool} • ${instance.lastAction.status} • ${new Date(instance.lastAction.timestamp).toISOString()}`
      : `browser_screenshot • ${new Date().toISOString()}`

    let annotationPartial = false

    try {
      if (geometries.length > 0 || options?.includeMetadata) {
        await instance.cdp.renderTemporaryOverlay({
          geometries,
          includeMetadata: !!options?.includeMetadata,
          metadataText,
          includeClickPoints: true,
        })
      }
    } catch (error) {
      annotationPartial = true
      warnings.push(`Annotation overlay failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    try {
      const viewport = await instance.cdp.getViewportMetrics()
      const captured = await this.capturePageWithRecovery(instance, {
        mode,
        errorPrefix: 'screenshot',
        dpr: viewport.dpr,
        format: options?.format,
        jpegQuality: options?.jpegQuality,
      })

      if (captured.warnings.length > 0) {
        warnings.push(...captured.warnings)
      }

      return {
        imageBuffer: captured.imageBuffer,
        imageFormat: captured.imageFormat,
        metadata: {
          mode: 'agent',
          viewport,
          targets: geometries.map((g) => ({
            ref: g.ref,
            role: g.role,
            name: g.name,
            box: g.box,
            clickPoint: g.clickPoint,
          })),
          action: instance.lastAction
            ? {
              tool: instance.lastAction.tool,
              ref: instance.lastAction.ref,
              status: instance.lastAction.status,
              timestamp: instance.lastAction.timestamp,
            }
            : undefined,
          annotationPartial,
          warnings: warnings.length > 0 ? warnings : undefined,
        },
      }
    } finally {
      try {
        await instance.cdp.clearTemporaryOverlay()
      } catch {
        // ignore cleanup errors
      }
    }
  } finally {
    this.restoreOverlayAfterCapture(instance, suspendedOverlay)
  }
}

export async function screenshotRegion(this: BrowserPaneManager, id: string, target: BrowserScreenshotRegionTarget): Promise<BrowserScreenshotResult> {
  const instance = this.instances.get(id)
  if (!instance) throw new Error(`Browser instance not found: ${id}`)

  const hasCoords = [target.x, target.y, target.width, target.height].every((v) => typeof v === 'number')
  const hasRef = typeof target.ref === 'string' && target.ref.length > 0
  const hasSelector = typeof target.selector === 'string' && target.selector.length > 0

  const modeCount = [hasCoords, hasRef, hasSelector].filter(Boolean).length
  if (modeCount === 0) {
    throw new Error('Region screenshot requires either coordinates, ref, or selector')
  }
  if (modeCount > 1) {
    throw new Error('Region screenshot target is ambiguous. Provide only one of coordinates, ref, or selector')
  }

  const suspendedOverlay = this.suspendOverlayForCapture(instance)

  try {
    let box: { x: number; y: number; width: number; height: number }

    if (hasRef) {
      const geometry = await instance.cdp.getElementGeometry(String(target.ref))
      box = { ...geometry.box }
    } else if (hasSelector) {
      const geometry = await instance.cdp.getElementGeometryBySelector(String(target.selector))
      box = { ...geometry.box }
    } else {
      box = {
        x: Number(target.x),
        y: Number(target.y),
        width: Number(target.width),
        height: Number(target.height),
      }
    }

    const padding = Math.max(0, Number(target.padding ?? 0))
    box = {
      x: box.x - padding,
      y: box.y - padding,
      width: box.width + padding * 2,
      height: box.height + padding * 2,
    }

    const viewport = await instance.cdp.getViewportMetrics()

    const clippedX = Math.max(0, Math.floor(box.x))
    const clippedY = Math.max(0, Math.floor(box.y))
    const maxWidth = Math.max(0, Math.floor(viewport.width - clippedX))
    const maxHeight = Math.max(0, Math.floor(viewport.height - clippedY))
    const clippedWidth = Math.min(Math.max(1, Math.floor(box.width)), maxWidth)
    const clippedHeight = Math.min(Math.max(1, Math.floor(box.height)), maxHeight)

    if (maxWidth <= 0 || maxHeight <= 0 || clippedWidth <= 0 || clippedHeight <= 0) {
      throw new Error('Resolved screenshot region is outside the current viewport')
    }

    const captured = await this.capturePageWithRecovery(instance, {
      mode: 'region',
      errorPrefix: 'region screenshot',
      rect: {
        x: clippedX,
        y: clippedY,
        width: clippedWidth,
        height: clippedHeight,
      },
      dpr: viewport.dpr,
      format: target.format,
      jpegQuality: target.jpegQuality,
    })

    return {
      imageBuffer: captured.imageBuffer,
      imageFormat: captured.imageFormat,
      metadata: {
        mode: 'raw',
        viewport,
        region: {
          x: clippedX,
          y: clippedY,
          width: clippedWidth,
          height: clippedHeight,
        },
        targetMode: hasRef ? 'ref' : hasSelector ? 'selector' : 'coords',
        warnings: captured.warnings.length > 0 ? captured.warnings : undefined,
      },
    }
  } finally {
    this.restoreOverlayAfterCapture(instance, suspendedOverlay)
  }
}

export async function capturePageWithRecovery(
  this: BrowserPaneManager,
  instance: BrowserInstance,
  options: {
    mode: 'raw' | 'agent' | 'region'
    errorPrefix: 'screenshot' | 'region screenshot'
    rect?: { x: number; y: number; width: number; height: number }
    dpr?: number
    format?: 'png' | 'jpeg'
    jpegQuality?: number
    keepDevicePixels?: boolean
  },
): Promise<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; warnings: string[] }> {
  // A hidden page stops painting. Captured while its surface lingers, it gave its last frame,
  // which agents took for the current page (found 2026-10-11); later the surface is gone and
  // capturePage fails. Unthrottled it keeps painting while it can; hidden captures are used only
  // once it has painted, otherwise the window is shown invisibly for the capture.
  const unthrottledForCapture = !instance.rendersWhileHidden
  if (unthrottledForCapture) this.setRendersWhileHidden(instance, true)
  try {
    return await this.capturePageWhenPainted(instance, options)
  } finally {
    if (unthrottledForCapture && !instance.agentControl?.active) this.setRendersWhileHidden(instance, false)
  }
}

export async function capturePageWhenPainted(
  this: BrowserPaneManager,
  instance: BrowserInstance,
  options: {
    mode: 'raw' | 'agent' | 'region'
    errorPrefix: 'screenshot' | 'region screenshot'
    rect?: { x: number; y: number; width: number; height: number }
    dpr?: number
    format?: 'png' | 'jpeg'
    jpegQuality?: number
    keepDevicePixels?: boolean
  },
): Promise<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; warnings: string[] }> {
  let rescueUsed = false
  let sawDisplaySurfaceUnavailable = false
  const warnings: string[] = []
  const imageOpts = { dpr: options.dpr, format: options.format, jpegQuality: options.jpegQuality, keepDevicePixels: options.keepDevicePixels }

  const painting = await this.pageIsPainting(instance, SCREENSHOT_FRAME_TIMEOUT_MS)
  if (!painting) {
    mainLog.warn(`[browser-pane] ${options.errorPrefix} page not painting instance=${instance.id} visible=${instance.isVisible} url=${instance.currentUrl}`)
  }

  for (let attempt = 1; painting && attempt <= SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS; attempt += 1) {
    let result: { buffer: Buffer; format: 'png' | 'jpeg' } | null = null
    try {
      result = await this.capturePageImage(instance, {
        rect: options.rect,
        useHiddenCaptureOptions: true,
        ...imageOpts,
      })
    } catch (error) {
      if (this.isDisplaySurfaceUnavailableError(error)) {
        sawDisplaySurfaceUnavailable = true
        mainLog.warn(
          `[browser-pane] ${options.errorPrefix} display surface unavailable instance=${instance.id} mode=${options.mode} attempt=${attempt}/${SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS} visible=${instance.isVisible} url=${instance.currentUrl}`,
        )
      } else {
        throw error
      }
    }

    if (result) {
      if (attempt > 1) {
        warnings.push(`Capture recovered after ${attempt} hidden attempt${attempt === 1 ? '' : 's'}.`)
      }
      return { imageBuffer: result.buffer, imageFormat: result.format, warnings }
    }

    mainLog.warn(
      `[browser-pane] ${options.errorPrefix} empty capture attempt instance=${instance.id} mode=${options.mode} attempt=${attempt}/${SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS} visible=${instance.isVisible} isLoading=${instance.isLoading} url=${instance.currentUrl}`,
    )

    if (attempt < SCREENSHOT_HIDDEN_CAPTURE_ATTEMPTS) {
      await this.waitForScreenshotReadiness(instance.id)
    }
  }

  const window = instance.window
  const wasVisible = instance.isVisible

  if (!window.isDestroyed()) {
    let undoReveal: (() => void) | null = null
    try {
      if (!wasVisible) {
        if (window.isMinimized()) {
          window.restore()
        }
        // A hidden page has no surface to copy, so it must be on screen for a moment.
        undoReveal = this.revealInvisiblyForCapture(window)
        instance.isVisible = true
        this.emitStateChange(instance)
        rescueUsed = true
        await this.waitForScreenshotReadiness(instance.id)
      }
      // Covered by other windows the page may still not paint: say so rather than pass an old frame off as current.
      const paintedForRescue = await this.pageIsPainting(instance, SCREENSHOT_RESCUE_FRAME_TIMEOUT_MS)

      let rescueResult: { buffer: Buffer; format: 'png' | 'jpeg' } | null = null
      try {
        rescueResult = await this.capturePageImage(instance, {
          rect: options.rect,
          useHiddenCaptureOptions: false,
          ...imageOpts,
        })
      } catch (error) {
        if (this.isDisplaySurfaceUnavailableError(error)) {
          sawDisplaySurfaceUnavailable = true
          mainLog.warn(
            `[browser-pane] ${options.errorPrefix} display surface unavailable during rescue instance=${instance.id} mode=${options.mode} visible=${instance.isVisible} url=${instance.currentUrl}`,
          )
        } else {
          throw error
        }
      }

      if (rescueResult) {
        if (rescueUsed) {
          warnings.push('The hidden window was shown invisibly for a moment to render this capture.')
        }
        if (!paintedForRescue) warnings.push(STALE_FRAME_WARNING)
        return { imageBuffer: rescueResult.buffer, imageFormat: rescueResult.format, warnings }
      }
    } finally {
      if (!wasVisible && !window.isDestroyed()) {
        if (undoReveal) undoReveal()
        else window.hide()
        instance.isVisible = false
        this.emitStateChange(instance)
      }
    }
  }

  mainLog.warn(
    `[browser-pane] ${options.errorPrefix} capture failed after recovery instance=${instance.id} mode=${options.mode} visible=${instance.isVisible} isLoading=${instance.isLoading} url=${instance.currentUrl} rescueUsed=${rescueUsed}`,
  )

  if (sawDisplaySurfaceUnavailable) {
    throw new Error(
      `Failed to capture ${options.errorPrefix}: current display surface is unavailable. `
      + `Try focusing the browser window first ("focus ${instance.id}" or "open --foreground") and retry.`
    )
  }

  throw new Error(`Failed to capture ${options.errorPrefix}: empty image buffer`)
}

/**
 * Show a hidden window for a capture without the user seeing it, click-through either way.
 * macOS and Windows: transparent and floating above other apps' windows (a plain showInactive
 * left it behind the frontmost app, and covered windows are not painted). Linux has no window
 * opacity, so the window is parked beyond every display instead (no taskbar entry); Wayland
 * ignores positions, so there it still shows briefly. Returns the undo, which hides it again.
 */
export function revealInvisiblyForCapture(this: BrowserPaneManager, window: BrowserWindow): () => void {
  window.setIgnoreMouseEvents(true)
  if (process.platform === 'linux') {
    const bounds = window.getBounds()
    const beyondDisplays = Math.max(...screen.getAllDisplays().map(({ bounds: display }) => display.x + display.width)) + 100
    window.setSkipTaskbar(true)
    window.setPosition(beyondDisplays, bounds.y)
    window.showInactive()
    return () => {
      window.hide()
      window.setBounds(bounds)
      window.setSkipTaskbar(false)
      window.setIgnoreMouseEvents(false)
    }
  }
  const opacity = window.getOpacity()
  window.setOpacity(0)
  window.setAlwaysOnTop(true, 'floating')
  window.showInactive()
  return () => {
    window.hide()
    window.setAlwaysOnTop(false)
    window.setIgnoreMouseEvents(false)
    window.setOpacity(opacity)
  }
}

/**
 * Whether the page renders frames right now: two animation frames within the timeout. A page
 * that isn't painting would be captured from its last composited frame.
 */
export async function pageIsPainting(this: BrowserPaneManager, instance: BrowserInstance, timeoutMs: number): Promise<boolean> {
  const webContents = instance.pageView.webContents
  if (webContents.isDestroyed()) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const painted = await Promise.race([
      webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) }),
    ])
    return painted === true
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function capturePageImage(
  this: BrowserPaneManager,
  instance: BrowserInstance,
  options: {
    rect?: { x: number; y: number; width: number; height: number }
    useHiddenCaptureOptions: boolean
    dpr?: number
    format?: 'png' | 'jpeg'
    jpegQuality?: number
    /** `screenshot --scale device` (BRW-14): keep the device's pixels, not CSS pixels */
    keepDevicePixels?: boolean
  },
): Promise<{ buffer: Buffer; format: 'png' | 'jpeg' } | null> {
  const captureOpts = options.useHiddenCaptureOptions
    ? { stayHidden: true, stayAwake: true }
    : undefined

  // A phone or tablet (BRW-10): the panel draws its screen `deviceScale` times its CSS size, so the
  // picture is taken there and brought to CSS pixels, as on a desktop
  const device = isMobileBrowserDevice(instance.device) ? BROWSER_DEVICE_INFO[instance.device].viewport! : null
  const scale = device ? instance.deviceScale : 1
  const viewRect = options.rect && device
    ? { x: Math.floor(options.rect.x * scale), y: Math.floor(options.rect.y * scale), width: Math.max(1, Math.round(options.rect.width * scale)), height: Math.max(1, Math.round(options.rect.height * scale)) }
    : options.rect
  // A page that stops drawing never answers the capture: say so instead of waiting for minutes
  const capture = viewRect
    ? instance.pageView.webContents.capturePage(viewRect, captureOpts)
    : instance.pageView.webContents.capturePage(undefined, captureOpts)
  let image = await captureWithin(capture, this.screenshotCaptureTimeoutMs)

  if (image.isEmpty()) {
    return null
  }

  // Downscale from device pixels to CSS pixels so screenshot coordinates
  // match click-at viewport coordinates (uses Skia Lanczos via 'best')
  const dpr = options.dpr ?? 1
  if (options.keepDevicePixels) {
    // as captured: device pixels
  } else if (device) {
    const target = options.rect ?? device
    const size = image.getSize()
    if (size.width !== target.width || size.height !== target.height) {
      image = image.resize({ width: target.width, height: target.height, quality: 'best' })
    }
  } else if (dpr > 1) {
    const size = image.getSize()
    image = image.resize({
      width: Math.round(size.width / dpr),
      height: Math.round(size.height / dpr),
      quality: 'best',
    })
  }

  const fmt = options.format ?? 'png'
  const encoded = fmt === 'jpeg'
    ? image.toJPEG(options.jpegQuality ?? 80)
    : image.toPNG()

  if (!encoded || encoded.length === 0) {
    return null
  }

  return { buffer: encoded, format: fmt }
}

export async function waitForScreenshotReadiness(this: BrowserPaneManager, instanceId: string): Promise<void> {
  try {
    await this.waitFor(instanceId, {
      kind: 'network-idle',
      timeoutMs: SCREENSHOT_NETWORK_IDLE_TIMEOUT_MS,
      idleMs: SCREENSHOT_NETWORK_IDLE_MS,
    })
  } catch {
    // network-idle can fail on continuously active pages; still proceed after bounded delay
  }

  await this.sleep(SCREENSHOT_RETRY_DELAY_MS)
}

/** The longest side of one part of a full-page screenshot: any provider takes it, at full size (BRW-14). */
export const FULL_PAGE_PART_MAX_SIDE = 2000
/** At most this many parts; the rest of a very long page is reported as not covered. */
export const FULL_PAGE_MAX_PARTS = 8
/** Time for one part: Chrome's capture past the viewport can hang on a page that stopped painting. */
export const FULL_PAGE_PART_TIMEOUT_MS = 15_000

type PageArea = { x: number; y: number; width: number; height: number }

/** `width` x `height` cut into a grid of parts of at most `maxSide` a side, row by row. */
export function splitPageIntoParts(width: number, height: number, maxSide: number): PageArea[] {
  const columns = Math.max(1, Math.ceil(width / maxSide))
  const rows = Math.max(1, Math.ceil(height / maxSide))
  const partWidth = Math.ceil(width / columns)
  const partHeight = Math.ceil(height / rows)
  const parts: PageArea[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = column * partWidth
      const y = row * partHeight
      parts.push({ x, y, width: Math.min(partWidth, width - x), height: Math.min(partHeight, height - y) })
    }
  }
  return parts
}

/** What a screenshot says when Electron's capture never came back. */
export function screenshotTimedOutMessage(ms: number): string {
  const seconds = Math.round(ms / 100) / 10
  return `The screenshot timed out after ${seconds} s: the page is not drawing new frames, so there is no picture of it. Reload the page and try again.`
}

/** Electron's capture, or the screenshot's own error once `ms` passed without it. */
function captureWithin<T>(capture: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    capture,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(screenshotTimedOutMessage(ms))), ms)
      timer.unref?.()
    }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms) }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

/**
 * `screenshot --full` (BRW-14): the whole scrollable page, as the reference takes it. A page over
 * 2000 px a side comes back in parts, in order, each at full size (one image that long is refused
 * by providers or shrunk past reading). A desktop page is taken with Chrome's capture past the
 * viewport. A phone or tablet stays one (its touch and mobile layout): Chrome's capture past the
 * screen would make it a desktop for that picture, so its page is scrolled and taken one screen at
 * a time, as is a desktop page whose capture past the viewport fails or hangs.
 */
async function fullPageScreenshot(this: BrowserPaneManager, instance: BrowserInstance, options: BrowserScreenshotOptions): Promise<BrowserScreenshotResult> {
  const format = options.format ?? 'png'
  const quality = options.jpegQuality ?? 80
  const suspendedOverlay = this.suspendOverlayForCapture(instance)
  const unthrottled = !instance.rendersWhileHidden
  if (unthrottled) this.setRendersWhileHidden(instance, true)
  const warnings: string[] = []
  try {
    const viewport = await instance.cdp.getViewportMetrics()
    const size = await instance.cdp.getPageContentSize()
    const onDevice = isMobileBrowserDevice(instance.device)
    const ratio = options.scale === 'device' ? (onDevice ? instance.deviceScale : viewport.dpr) || 1 : 1
    const maxSide = Math.max(1, Math.floor(FULL_PAGE_PART_MAX_SIDE / ratio))

    let parts: NonNullable<BrowserScreenshotResult['parts']> | undefined
    let totalParts = 0
    if (!onDevice) {
      const areas = splitPageIntoParts(size.width, size.height, maxSide)
      totalParts = areas.length
      try {
        parts = []
        for (const area of areas.slice(0, FULL_PAGE_MAX_PARTS)) {
          const imageBuffer = await withTimeout(
            instance.cdp.captureClip({ ...area, scale: ratio / (viewport.dpr || 1) }, { format, quality }),
            FULL_PAGE_PART_TIMEOUT_MS,
            'The capture of the page past its viewport',
          )
          parts.push({ imageBuffer, imageFormat: format, area })
        }
      } catch (error) {
        mainLog.warn(`[browser-pane] full-page capture past the viewport failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}; taking it one screen at a time`)
        parts = undefined
      }
    }

    if (!parts) {
      // One screen at a time: scroll, wait for the page to paint, take the viewport
      const screens: PageArea[] = []
      for (let y = 0; y < size.height && screens.length < FULL_PAGE_MAX_PARTS; y += viewport.height) {
        screens.push({ x: 0, y, width: viewport.width, height: Math.min(viewport.height, size.height - y) })
      }
      totalParts = Math.max(1, Math.ceil(size.height / Math.max(1, viewport.height)))
      parts = []
      try {
        for (const screenArea of screens) {
          const scrolled = await instance.pageView.webContents.executeJavaScript(
            `new Promise(resolve => { window.scrollTo(${viewport.scrollX}, ${screenArea.y}); requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.scrollY || 0))) })`,
            true,
          ).catch(() => screenArea.y) as number
          const captured = await this.capturePageWhenPainted(instance, {
            mode: 'raw',
            errorPrefix: 'screenshot',
            dpr: viewport.dpr,
            format,
            jpegQuality: quality,
            ...(options.scale === 'device' ? { keepDevicePixels: true } : {}),
          })
          warnings.push(...captured.warnings)
          // The last screen of a page stops at its end: say which part of the page it shows
          const top = Number.isFinite(scrolled) ? Math.round(scrolled) : screenArea.y
          parts.push({ imageBuffer: captured.imageBuffer, imageFormat: captured.imageFormat, area: { x: 0, y: top, width: viewport.width, height: Math.min(viewport.height, size.height - top) } })
          if (top + viewport.height >= size.height) break
        }
      } finally {
        await instance.pageView.webContents.executeJavaScript(`window.scrollTo(${viewport.scrollX}, ${viewport.scrollY}); true`, true).catch(() => undefined)
      }
      if (onDevice) warnings.push(`Taken one screen at a time, scrolled, so the page stays a ${instance.device} (its touch and mobile layout).`)
    }

    const first = parts[0]
    if (!first) throw new Error('The full-page screenshot took no picture. Wait for the page to load (browser_tool wait network-idle), then try again.')
    const after = await instance.cdp.getPageContentSize().catch(() => size)
    if (after.width !== size.width || after.height !== size.height) {
      warnings.push(`The page changed size while it was taken (${size.width}x${size.height} px, then ${after.width}x${after.height} px): what loaded as it was taken may be missing.`)
    }
    return {
      imageBuffer: first.imageBuffer,
      imageFormat: first.imageFormat,
      parts,
      pageSize: size,
      totalParts,
      metadata: warnings.length > 0 ? { mode: 'raw', warnings } : undefined,
    }
  } finally {
    if (unthrottled && !instance.agentControl?.active) this.setRendersWhileHidden(instance, false)
    this.restoreOverlayAfterCapture(instance, suspendedOverlay)
  }
}

/** A name a screenshot file can carry: letters, digits, `.`, `_` and `-`, at most 60. */
export function screenshotFileName(name: string): string {
  return name.trim().replace(/\.(png|jpe?g)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'screenshot'
}

/**
 * `screenshot --name <name>` (BRW-14): the picture kept as `<time>-<name>.<ext>` (a full page's parts
 * as `-part<N>`) with the browser's step files, in the app's folder, never the project. Its step opens
 * the first one. Returns the files.
 */
export function saveNamedScreenshot(instance: BrowserInstance, name: string, result: BrowserScreenshotResult): string[] {
  const dir = stepArtifactDir(instance, 'screenshot')
  mkdirSync(dir, { recursive: true })
  const stem = `${new Date().toISOString().replace(/[:.]/g, '-')}-${screenshotFileName(name)}`
  const ext = (format: 'png' | 'jpeg') => (format === 'jpeg' ? 'jpg' : 'png')
  const images = result.parts && result.parts.length > 1
    ? result.parts.map((part, index) => ({ buffer: part.imageBuffer, file: `${stem}-part${index + 1}.${ext(part.imageFormat)}` }))
    : [{ buffer: result.imageBuffer, file: `${stem}.${ext(result.imageFormat)}` }]
  const paths = images.map(({ buffer, file }) => {
    const path = join(dir, file)
    writeFileSync(path, buffer)
    return path
  })
  instance.lastScreenshot = null
  instance.pendingStepArtifact = { kind: 'screenshot', path: paths[0]! }
  return paths
}
