/**
 * Screenshots, including capture of hidden windows and paint readiness.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { BrowserWindow, screen } from 'electron'
import { BROWSER_DEVICE_INFO, isMobileBrowserDevice } from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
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
  },
): Promise<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; warnings: string[] }> {
  let rescueUsed = false
  let sawDisplaySurfaceUnavailable = false
  const warnings: string[] = []
  const imageOpts = { dpr: options.dpr, format: options.format, jpegQuality: options.jpegQuality }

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
  let image = viewRect
    ? await instance.pageView.webContents.capturePage(viewRect, captureOpts)
    : await instance.pageView.webContents.capturePage(undefined, captureOpts)

  if (image.isEmpty()) {
    return null
  }

  // Downscale from device pixels to CSS pixels so screenshot coordinates
  // match click-at viewport coordinates (uses Skia Lanczos via 'best')
  const dpr = options.dpr ?? 1
  if (device) {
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
