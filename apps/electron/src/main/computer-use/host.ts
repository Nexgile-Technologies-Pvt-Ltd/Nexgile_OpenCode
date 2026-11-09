/**
 * Computer use host for the desktop app: screen capture with Electron's desktopCapturer
 * and the user's idle time from powerMonitor; window listing and input through the
 * platform driver. Windows of Nexgile Code itself are never offered to the agent.
 */

import { desktopCapturer, powerMonitor, screen, type NativeImage } from 'electron'
import type {
  ComputerUseCapture,
  ComputerUseHost,
  ComputerUseMouseButton,
  ComputerUseRect,
  ComputerUseScrollDirection,
  ComputerUseWindow,
} from '@nexgile/shared/computer-use/types'
import { clipRect, type ComputerUseDriver } from './driver'
import { parseKeyCombo } from './keys'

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
}

export class ElectronComputerUseHost implements ComputerUseHost {
  private readonly driver: ComputerUseDriver
  private readonly space: CoordinateSpace
  private readonly ownPids: () => number[]
  /** When the agent last sent input: its own events must not count as the user being active. */
  private lastAgentInputAt = 0

  constructor(options: ElectronComputerUseHostOptions) {
    this.driver = options.driver
    this.space = (options.platform ?? process.platform) === 'win32' ? WIN32_SPACE : IDENTITY_SPACE
    this.ownPids = options.ownPids ?? (() => [process.pid])
  }

  unavailableReason(): Promise<string | null> {
    return this.driver.unavailableReason()
  }

  private toLogical(window: ComputerUseWindow): ComputerUseWindow {
    const own = this.ownPids().includes(window.pid ?? -1)
    return { ...window, bounds: this.space.rectToLogical(window.bounds), ...(own ? { own: true } : {}) }
  }

  async listWindows(): Promise<ComputerUseWindow[]> {
    const windows = await this.driver.listWindows()
    return windows.map(w => this.toLogical(w)).filter(w => !w.own)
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

  async captureScreen(): Promise<ComputerUseCapture> {
    const display = screen.getPrimaryDisplay()
    let image = await this.captureDisplayImage(display)
    if (!image) {
      const { nativeImage } = await import('electron')
      const fallback = await this.driver.captureScreenFallback?.()
      if (fallback) image = nativeImage.createFromBuffer(fallback)
    }
    if (!image || image.isEmpty()) {
      throw new Error('Could not capture the screen. On macOS, allow Nexgile Code under Privacy & Security > Screen Recording.')
    }
    // Screenshots are in logical pixels so coordinates in them map 1:1 to input coordinates.
    const size = image.getSize()
    if (size.width !== display.bounds.width || size.height !== display.bounds.height) {
      image = image.resize({ width: display.bounds.width, height: display.bounds.height })
    }
    const finalSize = image.getSize()
    return { png: image.toPNG(), width: finalSize.width, height: finalSize.height, bounds: { ...display.bounds } }
  }

  async captureWindow(window: ComputerUseWindow): Promise<ComputerUseCapture> {
    const { width, height } = window.bounds
    // A window source shows the window even when other windows cover it (needs a compositor / window manager).
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width, height },
      fetchWindowIcons: false,
    }).catch(() => [])
    const source = sources.find(s => s.id.startsWith(`window:${window.id}:`))
    if (source && !source.thumbnail.isEmpty()) {
      const image = source.thumbnail.resize({ width, height })
      return { png: image.toPNG(), width, height, bounds: { ...window.bounds } }
    }

    // Otherwise crop the screen to the window's bounds.
    const full = await this.captureScreen()
    const { nativeImage } = await import('electron')
    const image = nativeImage.createFromBuffer(full.png)
    const crop = clipRect(window.bounds, full.bounds)
    if (!crop) throw new Error(`The ${window.app} window is off screen. Move it onto the main display and try again.`)
    const cropped = image.crop({ x: crop.x - full.bounds.x, y: crop.y - full.bounds.y, width: crop.width, height: crop.height })
    return { png: cropped.toPNG(), width: crop.width, height: crop.height, bounds: crop }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------

  private async input<T>(fn: () => Promise<T>): Promise<T> {
    this.lastAgentInputAt = Date.now()
    try {
      return await fn()
    } finally {
      this.lastAgentInputAt = Date.now()
    }
  }

  async pointerPosition(): Promise<{ x: number; y: number }> {
    return this.space.pointToLogical(await this.driver.pointerPosition())
  }

  mouseMove(x: number, y: number): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.mouseMove(p.x, p.y))
  }

  click(x: number, y: number, options?: { button?: ComputerUseMouseButton; count?: number }): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.click(p.x, p.y, options?.button ?? 'left', Math.max(1, Math.min(3, options?.count ?? 1))))
  }

  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    const a = this.space.pointToDriver({ x: fromX, y: fromY })
    const b = this.space.pointToDriver({ x: toX, y: toY })
    return this.input(() => this.driver.drag(a.x, a.y, b.x, b.y))
  }

  scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    const p = this.space.pointToDriver({ x, y })
    return this.input(() => this.driver.scroll(p.x, p.y, direction, amount))
  }

  typeText(text: string): Promise<void> {
    return this.input(() => this.driver.typeText(text))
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
