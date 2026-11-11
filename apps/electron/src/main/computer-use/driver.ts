/**
 * Platform input/window drivers for computer use. Screen capture is shared (Electron
 * desktopCapturer, see host.ts); listing windows and sending input differ per platform:
 * - Linux (X11): xdotool (XTest)
 * - macOS: CoreGraphics events through JavaScript for Automation (osascript)
 * - Windows: Win32 (SendInput, SetForegroundWindow) through a small compiled PowerShell helper
 */

import { execFile } from 'node:child_process'
import type { ComputerUseMouseButton, ComputerUseRect, ComputerUseScrollDirection, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import type { KeyCombo } from './keys'

export interface ComputerUseDriver {
  /**
   * Why computer use cannot work here (missing tool, OS permission), or null. `prompt: false`
   * only checks, without opening an OS permission prompt.
   */
  unavailableReason(options?: { prompt?: boolean }): Promise<string | null>
  /** All visible top-level windows, this app's own included (the host filters them). */
  listWindows(): Promise<ComputerUseWindow[]>
  /** The same windows front to back; `ordered: false` when the stacking order is unknown. */
  listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }>
  activeWindow(): Promise<ComputerUseWindow | null>
  focusWindow(window: ComputerUseWindow): Promise<void>
  pointerPosition(): Promise<{ x: number; y: number }>
  mouseMove(x: number, y: number): Promise<void>
  click(x: number, y: number, button: ComputerUseMouseButton, count: number): Promise<void>
  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void>
  scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void>
  typeText(text: string): Promise<void>
  pressKey(combo: KeyCombo): Promise<void>
  /** Optional fallback screen capture (PNG) when desktopCapturer returns nothing. */
  captureScreenFallback?(): Promise<Buffer | null>
}

/** Run a program and return stdout; rejects with stderr in the message. */
export function run(
  file: string,
  args: string[],
  options?: { timeoutMs?: number; input?: string; maxBuffer?: number; env?: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, {
      timeout: options?.timeoutMs ?? 10_000,
      maxBuffer: options?.maxBuffer ?? 16 * 1024 * 1024,
      windowsHide: true,
      ...(options?.env ? { env: options.env } : {}),
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || '').trim() || error.message
        reject(new Error(`${file} failed: ${detail}`))
        return
      }
      resolve(String(stdout))
    })
    if (options?.input !== undefined) {
      child.stdin?.end(options.input)
    }
  })
}

/** Run a program and return raw stdout bytes. */
export function runBuffer(file: string, args: string[], timeoutMs = 10_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer', windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${file} failed: ${String(stderr || '').trim() || error.message}`))
        return
      }
      resolve(stdout)
    })
  })
}

/** True when `program` can be started (found on PATH). */
export async function hasProgram(program: string, versionArgs: string[] = ['--version']): Promise<boolean> {
  try {
    await run(program, versionArgs, { timeoutMs: 5_000 })
    return true
  } catch (error) {
    // execFile reports ENOENT when the binary is missing; any other failure means it exists.
    return !/ENOENT/.test(error instanceof Error ? error.message : String(error))
  }
}

/** Intersection of two rectangles, or null. */
export function clipRect(a: ComputerUseRect, b: ComputerUseRect): ComputerUseRect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= x || bottom <= y) return null
  return { x, y, width: right - x, height: bottom - y }
}
