/**
 * Screenshots of the cloud browser's pages, with the desktop's result shapes: the viewport (raw, or
 * agent mode with refs outlined), a region, and the whole page in parts (BRW-14).
 *
 * Headless Chromium always paints, so there is no hidden-window recovery: each picture is one CDP
 * `Page.captureScreenshot` of the page in CSS pixels (`scale: 'device'` keeps the device's pixels).
 * A screenshot is at most `SCREENSHOT_MAX` CSS pixels: the viewport is never wider (`window-resize`
 * keeps it within), and a full page past 4000 px is reported as not covered.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  FULL_PAGE_MAX_PARTS,
  FULL_PAGE_PART_MAX_SIDE,
  FULL_PAGE_PART_TIMEOUT_MS,
  screenshotFileName,
  screenshotTimedOutMessage,
  splitPageIntoParts,
  type ElementGeometry,
  type PageArea,
} from '@nexgile/server-core/browser'
import type {
  BrowserScreenshotOptions,
  BrowserScreenshotRegionTarget,
  BrowserScreenshotResult,
} from '@nexgile/server-core/handlers'
import { isMobileBrowserDevice } from '@nexgile/shared/protocol'
import type { HeadlessInstance, LivePage } from './instances'
import type { PageScripts } from './page-scripts'

/** The largest picture, in CSS pixels (RUN-06 limits). */
export const SCREENSHOT_MAX = { width: 1280, height: 4000 } as const

/** How long one capture may take before the screenshot says the page is not drawing. */
export const SCREENSHOT_CAPTURE_TIMEOUT_MS = 10_000

const MAX_ANNOTATED_REFS = 100

function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
      timer.unref?.()
    }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

interface Viewport { width: number; height: number; dpr: number; scrollX: number; scrollY: number }

/** One picture of `area` (CSS pixels of the viewport, or of the document with `document: true`). */
async function capture(live: LivePage, viewport: Viewport, area: PageArea, options: { format: 'png' | 'jpeg'; quality?: number; devicePixels?: boolean; document?: boolean }): Promise<Buffer> {
  const clip = {
    x: options.document ? area.x : viewport.scrollX + area.x,
    y: options.document ? area.y : viewport.scrollY + area.y,
    width: Math.max(1, Math.min(area.width, SCREENSHOT_MAX.width)),
    height: Math.max(1, Math.min(area.height, SCREENSHOT_MAX.height)),
    scale: options.devicePixels ? 1 : 1 / (viewport.dpr || 1),
  }
  return within(
    live.cdp.captureClip(clip, { format: options.format, quality: options.quality }),
    SCREENSHOT_CAPTURE_TIMEOUT_MS,
    screenshotTimedOutMessage(SCREENSHOT_CAPTURE_TIMEOUT_MS),
  )
}

function wholeViewport(viewport: Viewport): PageArea {
  return { x: 0, y: 0, width: Math.max(1, Math.floor(viewport.width)), height: Math.max(1, Math.floor(viewport.height)) }
}

export async function screenshot(instance: HeadlessInstance, live: LivePage, scripts: PageScripts, options: BrowserScreenshotOptions = {}): Promise<BrowserScreenshotResult> {
  if (options.fullPage) return fullPageScreenshot(instance, live, scripts, options)
  const format = options.format ?? 'png'
  const annotate = !!options.annotate
  const mode = annotate || options.mode === 'agent' ? 'agent' : 'raw'
  const viewport = await live.cdp.getViewportMetrics()

  if (mode === 'raw') {
    const imageBuffer = await capture(live, viewport, wholeViewport(viewport), { format, quality: options.jpegQuality, devicePixels: options.scale === 'device' })
    return { imageBuffer, imageFormat: format, metadata: options.includeMetadata ? { mode: 'raw' } : undefined }
  }

  const warnings: string[] = []
  const geometries: ElementGeometry[] = []
  let refs = options.refs ?? []
  if (annotate) {
    try {
      refs = (await live.cdp.getAccessibilitySnapshot()).nodes.map(node => node.ref)
    } catch (error) {
      warnings.push(`Accessibility snapshot for annotation failed: ${error instanceof Error ? error.message : String(error)}`)
      refs = []
    }
  }
  const settled = await Promise.allSettled(refs.map(ref => live.cdp.getElementGeometry(ref)))
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') geometries.push(result.value)
    else if (!annotate) warnings.push(`Could not resolve ref ${refs[i]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
  })
  if (annotate) {
    // The snapshot lists the whole page in document order; label what the image shows
    const onScreen = geometries.filter(({ box }) => box.width > 0 && box.height > 0
      && box.x < viewport.width && box.y < viewport.height && box.x + box.width > 0 && box.y + box.height > 0)
    if (onScreen.length > MAX_ANNOTATED_REFS) warnings.push(`Annotation capped at ${MAX_ANNOTATED_REFS} of ${onScreen.length} on-screen elements`)
    geometries.splice(0, geometries.length, ...onScreen.slice(0, MAX_ANNOTATED_REFS))
  }
  if (options.includeLastAction && instance.lastAction?.geometry) geometries.push(instance.lastAction.geometry as ElementGeometry)

  const metadataText = instance.lastAction
    ? `${instance.lastAction.tool} • ${instance.lastAction.status} • ${new Date(instance.lastAction.timestamp).toISOString()}`
    : `browser_screenshot • ${new Date().toISOString()}`
  let annotationPartial = false
  try {
    if (geometries.length > 0 || options.includeMetadata) {
      await live.cdp.renderTemporaryOverlay({ geometries, includeMetadata: !!options.includeMetadata, metadataText, includeClickPoints: true })
    }
  } catch (error) {
    annotationPartial = true
    warnings.push(`Annotation overlay failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    const imageBuffer = await capture(live, viewport, wholeViewport(viewport), { format, quality: options.jpegQuality })
    return {
      imageBuffer,
      imageFormat: format,
      metadata: {
        mode: 'agent',
        viewport,
        targets: geometries.map(g => ({ ref: g.ref, role: g.role, name: g.name, box: g.box, clickPoint: g.clickPoint })),
        action: instance.lastAction
          ? { tool: instance.lastAction.tool, ref: instance.lastAction.ref, status: instance.lastAction.status, timestamp: instance.lastAction.timestamp }
          : undefined,
        annotationPartial,
        warnings: warnings.length > 0 ? warnings : undefined,
      },
    }
  } finally {
    await live.cdp.clearTemporaryOverlay().catch(() => {})
  }
}

export async function screenshotRegion(live: LivePage, target: BrowserScreenshotRegionTarget): Promise<BrowserScreenshotResult> {
  const hasCoords = [target.x, target.y, target.width, target.height].every(v => typeof v === 'number')
  const hasRef = typeof target.ref === 'string' && target.ref.length > 0
  const hasSelector = typeof target.selector === 'string' && target.selector.length > 0
  const modeCount = [hasCoords, hasRef, hasSelector].filter(Boolean).length
  if (modeCount === 0) throw new Error('Region screenshot requires either coordinates, ref, or selector')
  if (modeCount > 1) throw new Error('Region screenshot target is ambiguous. Provide only one of coordinates, ref, or selector')

  let box: PageArea
  if (hasRef) box = { ...(await live.cdp.getElementGeometry(String(target.ref))).box }
  else if (hasSelector) box = { ...(await live.cdp.getElementGeometryBySelector(String(target.selector))).box }
  else box = { x: Number(target.x), y: Number(target.y), width: Number(target.width), height: Number(target.height) }

  const padding = Math.max(0, Number(target.padding ?? 0))
  box = { x: box.x - padding, y: box.y - padding, width: box.width + padding * 2, height: box.height + padding * 2 }
  const viewport = await live.cdp.getViewportMetrics()
  const x = Math.max(0, Math.floor(box.x))
  const y = Math.max(0, Math.floor(box.y))
  const maxWidth = Math.max(0, Math.floor(viewport.width - x))
  const maxHeight = Math.max(0, Math.floor(viewport.height - y))
  const width = Math.min(Math.max(1, Math.floor(box.width)), maxWidth)
  const height = Math.min(Math.max(1, Math.floor(box.height)), maxHeight)
  if (maxWidth <= 0 || maxHeight <= 0 || width <= 0 || height <= 0) throw new Error('Resolved screenshot region is outside the current viewport')

  const format = target.format ?? 'png'
  const imageBuffer = await capture(live, viewport, { x, y, width, height }, { format, quality: target.jpegQuality })
  return {
    imageBuffer,
    imageFormat: format,
    metadata: { mode: 'raw', viewport, region: { x, y, width, height }, targetMode: hasRef ? 'ref' : hasSelector ? 'selector' : 'coords' },
  }
}

/**
 * `screenshot --full` (BRW-14): the whole page in parts of at most 2000 px a side, each at full size,
 * covering at most `SCREENSHOT_MAX`. A phone or tablet is scrolled and taken a screen at a time, so it
 * keeps its mobile layout (a capture past the screen would make it a desktop for that picture).
 */
async function fullPageScreenshot(instance: HeadlessInstance, live: LivePage, scripts: PageScripts, options: BrowserScreenshotOptions): Promise<BrowserScreenshotResult> {
  const format = options.format ?? 'png'
  const quality = options.jpegQuality ?? 80
  const warnings: string[] = []
  const viewport = await live.cdp.getViewportMetrics()
  const size = await live.cdp.getPageContentSize()
  const onDevice = isMobileBrowserDevice(instance.device)
  const devicePixels = options.scale === 'device'
  const ratio = devicePixels ? viewport.dpr || 1 : 1
  const maxSide = Math.max(1, Math.floor(FULL_PAGE_PART_MAX_SIDE / ratio))
  const covered = { width: Math.min(size.width, SCREENSHOT_MAX.width), height: Math.min(size.height, SCREENSHOT_MAX.height) }

  let parts: NonNullable<BrowserScreenshotResult['parts']> = []
  let totalParts: number
  if (!onDevice) {
    const all = splitPageIntoParts(size.width, size.height, maxSide)
    totalParts = all.length
    for (const area of splitPageIntoParts(covered.width, covered.height, maxSide).slice(0, FULL_PAGE_MAX_PARTS)) {
      const imageBuffer = await within(
        capture(live, viewport, area, { format, quality, devicePixels, document: true }),
        FULL_PAGE_PART_TIMEOUT_MS,
        'The capture of the page past its viewport timed out',
      )
      parts.push({ imageBuffer, imageFormat: format, area })
    }
  } else {
    totalParts = Math.max(1, Math.ceil(size.height / Math.max(1, viewport.height)))
    try {
      for (let y = 0; y < covered.height && parts.length < FULL_PAGE_MAX_PARTS; y += viewport.height) {
        const scrolled = Number(await scripts.evaluate(`new Promise(resolve => { window.scrollTo(${viewport.scrollX}, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.scrollY || 0))) })`).catch(() => y))
        const top = Number.isFinite(scrolled) ? Math.round(scrolled) : y
        const at = { ...viewport, scrollY: top }
        const imageBuffer = await capture(live, at, wholeViewport(viewport), { format, quality, devicePixels })
        parts.push({ imageBuffer, imageFormat: format, area: { x: 0, y: top, width: viewport.width, height: Math.min(viewport.height, size.height - top) } })
        if (top + viewport.height >= size.height) break
      }
    } finally {
      await scripts.evaluate(`window.scrollTo(${viewport.scrollX}, ${viewport.scrollY}); true`).catch(() => undefined)
    }
    warnings.push(`Taken one screen at a time, scrolled, so the page stays a ${instance.device} (its touch and mobile layout).`)
  }
  if (size.width > covered.width || size.height > covered.height) {
    warnings.push(`The page is ${size.width}x${size.height} px; a cloud screenshot covers at most ${SCREENSHOT_MAX.width}x${SCREENSHOT_MAX.height} px, so the rest is not in it. Scroll and take another to see more.`)
  }
  const first = parts[0]
  if (!first) throw new Error('The full-page screenshot took no picture. Wait for the page to load (browser_tool wait network-idle), then try again.')
  const after = await live.cdp.getPageContentSize().catch(() => size)
  if (after.width !== size.width || after.height !== size.height) {
    warnings.push(`The page changed size while it was taken (${size.width}x${size.height} px, then ${after.width}x${after.height} px): what loaded as it was taken may be missing.`)
  }
  parts = parts.slice(0, FULL_PAGE_MAX_PARTS)
  return {
    imageBuffer: first.imageBuffer,
    imageFormat: first.imageFormat,
    parts,
    pageSize: size,
    totalParts,
    metadata: warnings.length > 0 ? { mode: 'raw', warnings } : undefined,
  }
}

/** `screenshot --name` (BRW-14): kept as `<time>-<name>.<ext>` (parts as `-part<N>`) with the browser's step files. */
export function saveNamedScreenshot(dir: string, name: string, result: BrowserScreenshotResult): string[] {
  mkdirSync(dir, { recursive: true })
  const stem = `${new Date().toISOString().replace(/[:.]/g, '-')}-${screenshotFileName(name)}`
  const ext = (format: 'png' | 'jpeg') => (format === 'jpeg' ? 'jpg' : 'png')
  const images = result.parts && result.parts.length > 1
    ? result.parts.map((part, index) => ({ buffer: part.imageBuffer, file: `${stem}-part${index + 1}.${ext(part.imageFormat)}` }))
    : [{ buffer: result.imageBuffer, file: `${stem}.${ext(result.imageFormat)}` }]
  return images.map(({ buffer, file }) => {
    const path = join(dir, file)
    writeFileSync(path, buffer)
    return path
  })
}
