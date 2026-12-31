/**
 * Computer use host for the desktop app: screen capture with Electron's desktopCapturer
 * and the user's idle time from powerMonitor; window listing and input through the
 * platform driver. Windows of Nexgile Code itself are never offered to the agent.
 */

import { desktopCapturer, nativeImage, powerMonitor, screen, type NativeImage } from 'electron'
import type {
  ComputerUseCapture,
  ComputerUseCaptureOptions,
  ComputerUseHost,
  ComputerUseMouseButton,
  ComputerUseRect,
  ComputerUseScrollDirection,
  ComputerUseStack,
  ComputerUseTypeResult,
  ComputerUseWindow,
} from '@nexgile/shared/computer-use/types'
import { maskWindowsInBitmap } from '@nexgile/shared/computer-use/screen-geometry'
import { clipRect, type ComputerUseDriver } from './driver'
import { parseKeyCombo } from '@nexgile/shared/computer-use/keys'
import { ComputerUseCursorOverlay } from './cursor-overlay'

function normalizedApp(name: string): string {
  return name.trim().replace(/\.(app|exe)$/i, '').replace(/[\s_-]+/g, ' ').toLowerCase()
}

/** Converts between the driver's coordinates and Electron's logical pixels (Windows uses physical pixels). */
interface CoordinateSpace {
  rectToLogical(rect: ComputerUseRect): ComputerUseRect
  pointToDriver(point: { x: number; y: number }): { x: number; y: number }
  pointToLogical(point: { x: number; y: number }): { x: number; y: number }
}

const IDENTITY_SPACE: CoordinateSpace = {
  rectToLogical: rect => rect,
  pointToDriver: point => point,
  pointToLogical: point => point,
}

const WIN32_SPACE: CoordinateSpace = {
  rectToLogical: rect => screen.screenToDipRect(null, rect),
  pointToDriver: point => screen.dipToScreenPoint(point),
  pointToLogical: point => screen.screenToDipPoint(point),
}

export interface ElectronComputerUseHostOptions {
  driver: ComputerUseDriver
  /** Process ids whose windows belong to Nexgile Code (default: this process). */
  ownPids?: () => number[]
  platform?: NodeJS.Platform
  /** Runs before every screen capture (closes this app's own notifications, which the OS draws). */
  beforeCapture?: () => Promise<void>
}

export class ElectronComputerUseHost implements ComputerUseHost {
  private readonly driver: ComputerUseDriver
  private readonly space: CoordinateSpace
  private readonly ownPids: () => number[]
  private readonly beforeCapture?: () => Promise<void>
  /** When the agent last sent input: its own events must not count as the user being active. */
  private lastAgentInputAt = 0
  private readonly cursor = new ComputerUseCursorOverlay()

  constructor(options: ElectronComputerUseHostOptions) {
    this.driver = options.driver
    this.space = (options.platform ?? process.platform) === 'win32' ? WIN32_SPACE : IDENTITY_SPACE
    this.ownPids = options.ownPids ?? (() => [process.pid])
    this.beforeCapture = options.beforeCapture
  }

  unavailableReason(options?: { prompt?: boolean }): Promise<string | null> {
    return this.driver.unavailableReason(options)
  }

  private toLogical(window: ComputerUseWindow): ComputerUseWindow {
    const own = this.ownPids().includes(window.pid ?? -1)
    return {
      ...window,
      bounds: this.space.rectToLogical(window.bounds),
      ...(window.frame ? { frame: this.space.rectToLogical(window.frame) } : {}),
      ...(own ? { own: true } : {}),
    }
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    const windows = await this.driver.listWindows()
    return windows.map(w => this.toLogical(w)).filter(w => !w.own)
  }

  /** Front to back; minimized windows are left out (they cover nothing and have no real bounds). */
  async stackedWindows(): Promise<ComputerUseStack> {
    this.cursor.hide()
    const { windows, ordered } = await this.driver.listStackedWindows()
    return { windows: windows.filter(w => !w.minimized).map(w => this.toLogical(w)), ordered }
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const window = await this.driver.activeWindow()
    return window ? this.toLogical(window) : null
  }

  async focusWindow(windowId: string): Promise<void> {
    const windows = await this.driver.listWindows()
    const target = windows.find(w => w.id === windowId)
    if (!target) throw new Error(`Window ${windowId} is no longer open.`)
    this.lastAgentInputAt = Date.now()
    await this.driver.focusWindow(target)
  }

  // ---------------------------------------------------------------------------
  // Capture
  // ---------------------------------------------------------------------------

  private async captureDisplayImage(display: Electron.Display): Promise<NativeImage | null> {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: display.size.width, height: display.size.height },
      fetchWindowIcons: false,
    })
    const source = sources.find(s => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined)
    if (!source || source.thumbnail.isEmpty()) return null
    return source.thumbnail
  }

  async screenBounds(): Promise<ComputerUseRect> {
    return { ...screen.getPrimaryDisplay().bounds }
  }

  async displayBounds(): Promise<ComputerUseRect[]> {
    return screen.getAllDisplays().map(display => ({ ...display.bounds }))
  }

  /** The primary display at its logical size (1 image pixel per logical pixel). */
  private async captureLogicalScreen(): Promise<{ image: NativeImage; bounds: ComputerUseRect }> {
    this.cursor.hide()
    await this.beforeCapture?.().catch(() => {})
    const display = screen.getPrimaryDisplay()
    let image = await this.captureDisplayImage(display)
    if (!image) {
      const fallback = await this.driver.captureScreenFallback?.()
      if (fallback) image = nativeImage.createFromBuffer(fallback)
    }
    if (!image || image.isEmpty()) {
      throw new Error('Could not capture the screen. On macOS, allow Nexgile Code under Privacy & Security > Screen Recording.')
    }
    const size = image.getSize()
    if (size.width !== display.bounds.width || size.height !== display.bounds.height) {
      image = image.resize({ width: display.bounds.width, height: display.bounds.height })
    }
    return { image, bounds: { ...display.bounds } }
  }

  /** Raw 32-bit pixels of `image`; throws rather than send a screenshot that could not be masked. */
  private static bitmapOf(image: NativeImage): { bitmap: Buffer; width: number; height: number } {
    const { width, height } = image.getSize()
    const bitmap = image.toBitmap()
    if (bitmap.length !== width * height * 4) {
      throw new Error('Could not prepare the screenshot (unexpected pixel format), so it was not sent.')
    }
    return { bitmap, width, height }
  }

  /** Black out the windows `hide` picks (see maskWindowsInBitmap). */
  private static mask(
    image: NativeImage,
    bounds: ComputerUseRect,
    stack: ComputerUseStack,
    hide: (window: ComputerUseWindow) => boolean,
  ): { image: NativeImage; hidden: ComputerUseWindow[] } {
    const { bitmap, width, height } = ElectronComputerUseHost.bitmapOf(image)
    const hidden = maskWindowsInBitmap(bitmap, width, height, bounds, stack, hide)
    if (hidden.length === 0) return { image, hidden }
    return { image: nativeImage.createFromBitmap(bitmap, { width, height }), hidden }
  }

  private static resize(image: NativeImage, size: { width: number; height: number } | undefined): NativeImage {
    if (!size) return image
    const current = image.getSize()
    if (current.width === size.width && current.height === size.height) return image
    return image.resize({ width: size.width, height: size.height, quality: 'best' })
  }

  async captureScreen(options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture> {
    const { image: raw, bounds } = await this.captureLogicalScreen()
    let image = raw
    let hidden: ComputerUseWindow[] = []
    if (options?.hide) {
      const masked = ElectronComputerUseHost.mask(raw, bounds, await this.stackedWindows(), options.hide)
      image = masked.image
      hidden = masked.hidden
    }
    image = ElectronComputerUseHost.resize(image, options?.size)
    const finalSize = image.getSize()
    return { png: image.toPNG(), width: finalSize.width, height: finalSize.height, bounds, hidden }
  }

  async captureWindow(window: ComputerUseWindow, options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture> {
    this.cursor.hide()
    const { width, height } = window.bounds
    // A window source shows the window's own pixels even when other windows cover it (needs a compositor).
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width, height },
      fetchWindowIcons: false,
    }).catch(() => [])
    const source = sources.find(s => s.id.startsWith(`window:${window.id}:`))
    if (source && !source.thumbnail.isEmpty()) {
      const image = ElectronComputerUseHost.resize(source.thumbnail, options?.size ?? { width, height })
      const size = image.getSize()
      return { png: image.toPNG(), width: size.width, height: size.height, bounds: { ...window.bounds }, hidden: [] }
    }

    // Otherwise cut the window out of the screen. Whatever covers it is blacked out when the stacking
    // order is known (other apps' windows); without it, at least the windows `hide` picks are.
    const { image: screenImage, bounds: screenBounds } = await this.captureLogicalScreen()
    const visible = clipRect(window.bounds, screenBounds)
    if (!visible) throw new Error(`The ${window.app} window is off screen. Move it onto the main display and try again.`)
    const stack = await this.stackedWindows()
    const hide = options?.hide
    const target = normalizedApp(window.app)
    const { image: masked, hidden } = ElectronComputerUseHost.mask(screenImage, screenBounds, stack, (w) => {
      if (w.id === window.id) return false
      if (hide?.(w)) return true
      return stack.ordered && normalizedApp(w.app) !== target
    })
    let image = masked.crop({ x: visible.x - screenBounds.x, y: visible.y - screenBounds.y, width: visible.width, height: visible.height })
    if (visible.width !== width || visible.height !== height) {
      // Part of the window is off screen: pad with black so the image always covers the whole window.
      const part = ElectronComputerUseHost.bitmapOf(image)
      const full = Buffer.alloc(width * height * 4)
      for (let i = 3; i < full.length; i += 4) full[i] = 255
      const offsetX = visible.x - window.bounds.x
      const offsetY = visible.y - window.bounds.y
      for (let row = 0; row < part.height; row++) {
        const from = row * part.width * 4
        part.bitmap.copy(full, ((offsetY + row) * width + offsetX) * 4, from, from + part.width * 4)
      }
      image = nativeImage.createFromBitmap(full, { width, height })
    }
    image = ElectronComputerUseHost.resize(image, options?.size)
    const size = image.getSize()
    return {
      png: image.toPNG(),
      width: size.width,
      height: size.height,
      bounds: { ...window.bounds },
      hidden: hide ? hidden.filter(w => hide(w)) : [],
    }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------

  private async input<T>(fn: () => Promise<T>, pointer?: { x: number; y: number; follow?: boolean }): Promise<T> {
    if (pointer) await this.cursor.show(pointer.x, pointer.y, pointer.follow).catch(() => this.cursor.hide())
    this.lastAgentInputAt = Date.now()
    try {
      const result = await fn()
      if (pointer) {
        const position = pointer.follow ? screen.getCursorScreenPoint() : pointer
        await this.cursor.show(position.x, position.y).catch(() => this.cursor.hide())
      }
      return result
    } catch (error) {
      this.cursor.hide()
      throw error
    } finally {
      this.lastAgentInputAt = Date.now()
    }
  }

  /** Whole logical pixels (a scaled display gives fractions, e.g. 819.2 at 125%). */
  async pointerPosition(): Promise<{ x: number; y: number }> {
    const point = this.space.pointToLogical(await this.driver.pointerPosition())
    return { x: Math.round(point.x), y: Math.round(point.y) }
  }

  mouseMove(x: number, y: number, options?: { indicate?: boolean }): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.mouseMove(p.x, p.y), options?.indicate === false ? undefined : { x, y })
  }

  click(x: number, y: number, options?: { button?: ComputerUseMouseButton; count?: number }): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.click(p.x, p.y, options?.button ?? 'left', Math.max(1, Math.min(3, options?.count ?? 1))), { x, y })
  }

  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    const a = this.space.pointToDriver({ x: fromX, y: fromY })
    const b = this.space.pointToDriver({ x: toX, y: toY })
    return this.input(() => this.driver.drag(a.x, a.y, b.x, b.y), { x: fromX, y: fromY, follow: true })
  }

  scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.scroll(p.x, p.y, direction, amount), { x, y })
  }

  typeText(text: string, options?: { windowId?: string }): Promise<ComputerUseTypeResult | void> {
    return this.input(() => this.driver.typeText(text, options))
  }

  pressKey(combo: string): Promise<void> {
    const parsed = parseKeyCombo(combo)
    return this.input(() => this.driver.pressKey(parsed))
  }

  userIdleSeconds(): number {
    const systemIdle = powerMonitor.getSystemIdleTime()
    // The OS counts the agent's own synthetic input as activity. If nothing happened since
    // the agent's last input, the user has been idle all along.
    const sinceAgentInput = (Date.now() - this.lastAgentInputAt) / 1000
    if (this.lastAgentInputAt > 0 && systemIdle + 1 >= sinceAgentInput) return Number.MAX_SAFE_INTEGER
    return systemIdle
  }
}
