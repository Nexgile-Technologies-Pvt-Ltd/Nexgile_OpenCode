/**
 * Windows computer use driver: Win32 calls (EnumWindows, SetForegroundWindow, SendInput)
 * from a small C# helper. PowerShell compiles it once into a DLL in the temp folder;
 * every action then loads the DLL and calls one method. No native Node module needed.
 * The helper's source must stay C# 5 (what Windows PowerShell 5.1's Add-Type compiles) and
 * compile without warnings (Add-Type treats them as errors).
 *
 * The helper's answer is passed back as base64 of its UTF-8 bytes: PowerShell writes its output
 * in the console code page, which garbles every character outside it (window titles in any
 * language). Text to type goes in on stdin, also as base64, so its length is not limited by the
 * command line (about 32,000 characters).
 *
 * Win32 works in physical pixels; the host converts to and from Electron's logical pixels.
 */

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ComputerUseMouseButton, ComputerUseScrollDirection, ComputerUseTypeResult, ComputerUseWindow } from '@nexgile/shared/computer-use/types'
import { WIN32_HELPER_SOURCE } from '@nexgile/shared/computer-use/win32-helper'
import { run, type ComputerUseDriver } from './driver'
import type { KeyCombo } from '@nexgile/shared/computer-use/keys'

const VK_MODIFIER: Record<string, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, meta: 0x5b }
const VK_NAMED: Record<string, number> = {
  Return: 0x0d, Tab: 0x09, Escape: 0x1b, BackSpace: 0x08, Delete: 0x2e, space: 0x20,
  Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28, Home: 0x24, End: 0x23, Page_Up: 0x21, Page_Down: 0x22, Insert: 0x2d,
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75, F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7a, F12: 0x7b,
}

/** Arguments of the helper's PressKey(modifiers, key) for a combination. */
export function winKeyArgs(combo: KeyCombo): { modifiers: string; key: string } {
  const modifiers = combo.modifiers.map(m => String(VK_MODIFIER[m])).join(',')
  const named = VK_NAMED[combo.key] ?? VK_MODIFIER[combo.key]
  return { modifiers, key: named !== undefined ? String(named) : `c:${combo.key}` }
}

/** PowerShell single-quoted string literal. */
function psString(text: string): string {
  return `'${text.replace(/'/g, "''")}'`
}

/** The helper's answer: base64 of UTF-8 (see the note at the top), or nothing for a void method. */
export function decodeHelperOutput(stdout: string): string {
  const base64 = stdout.trim()
  return base64 ? Buffer.from(base64, 'base64').toString('utf8') : ''
}

/** Typing runs at roughly 10 ms per character; leave room for long text instead of cutting it off. */
export function typeTimeoutMs(length: number): number {
  return 20_000 + length * 30
}

/** The helper's TypeText answer as the host's result. */
export function parseTypeResult(raw: string): ComputerUseTypeResult {
  const result = JSON.parse(raw) as { typed: number; total: number; stoppedBy?: string }
  if (result.stoppedBy === undefined) return { typed: result.typed }
  return { typed: result.typed, interruptedBy: result.stoppedBy || 'another window' }
}

/** Windows smaller than this are not app windows (helper and tracking windows); minimized ones are kept. */
function usableSize(window: ComputerUseWindow): boolean {
  return window.minimized === true || (window.bounds.width >= 20 && window.bounds.height >= 20)
}

export class Win32ComputerUseDriver implements ComputerUseDriver {
  private readonly dllPath = join(tmpdir(), `nexgile-computer-use-${createHash('sha1').update(WIN32_HELPER_SOURCE).digest('hex').slice(0, 12)}.dll`)
  private compiling: Promise<void> | null = null

  private ensureHelper(): Promise<void> {
    if (existsSync(this.dllPath)) return Promise.resolve()
    this.compiling ??= run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `$src = [Console]::In.ReadToEnd(); Add-Type -TypeDefinition $src -Language CSharp -OutputAssembly ${psString(this.dllPath)} -OutputType Library`,
    ], { timeoutMs: 60_000, input: WIN32_HELPER_SOURCE }).then(() => undefined).finally(() => { this.compiling = null })
    return this.compiling
  }

  private async call(expression: string, options: { timeoutMs?: number; input?: string } = {}): Promise<string> {
    await this.ensureHelper()
    const stdout = await run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      // Stop: an exception in the helper must fail the run (exit code 1), not be followed by an empty answer.
      `$ErrorActionPreference = 'Stop'; Add-Type -Path ${psString(this.dllPath)}; $r = ${expression}; `
        + 'if ($null -ne $r) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$r))) }',
    ], { timeoutMs: options.timeoutMs ?? 15_000, ...(options.input !== undefined ? { input: options.input } : {}) })
    return decodeHelperOutput(stdout)
  }

  async unavailableReason(_options?: { prompt?: boolean }): Promise<string | null> {
    try {
      await this.ensureHelper()
      return null
    } catch (error) {
      return `Computer use could not start its Windows helper: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  /** App windows: dialogs (with `ownerId`) and minimized windows included, pop-ups and the taskbar not. */
  async listWindows(): Promise<ComputerUseWindow[]> {
    const raw = await this.call('[NexgileComputerUse]::Windows($false)')
    return (JSON.parse(raw.trim() || '[]') as ComputerUseWindow[]).filter(usableSize)
  }

  /** EnumWindows walks top-level windows in Z order, top first; menus, pop-ups and the taskbar included. */
  async listStackedWindows(): Promise<{ windows: ComputerUseWindow[]; ordered: boolean }> {
    const raw = await this.call('[NexgileComputerUse]::Windows($true)')
    const windows = (JSON.parse(raw.trim() || '[]') as ComputerUseWindow[])
      .filter(w => (w.popup ? w.bounds.width > 0 && w.bounds.height > 0 : usableSize(w)))
    return { windows, ordered: true }
  }

  async activeWindow(): Promise<ComputerUseWindow | null> {
    const raw = (await this.call('[NexgileComputerUse]::ActiveWindow()')).trim()
    return raw && raw !== 'null' ? (JSON.parse(raw) as ComputerUseWindow) : null
  }

  async focusWindow(window: ComputerUseWindow): Promise<void> {
    await this.call(`[NexgileComputerUse]::Focus(${Number(window.id)})`)
    await new Promise(resolve => setTimeout(resolve, 100))
  }

  async pointerPosition(): Promise<{ x: number; y: number }> {
    return JSON.parse((await this.call('[NexgileComputerUse]::Pointer()')).trim()) as { x: number; y: number }
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Move(${x}, ${y})`)
  }

  async click(x: number, y: number, button: ComputerUseMouseButton, count: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Click(${x}, ${y}, '${button}', ${count})`)
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Drag(${fromX}, ${fromY}, ${toX}, ${toY})`)
  }

  async scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void> {
    await this.call(`[NexgileComputerUse]::Scroll(${x}, ${y}, '${direction}', ${amount})`)
  }

  /** With `windowId`, typing stops as soon as another window has the keyboard focus. */
  async typeText(text: string, options?: { windowId?: string }): Promise<ComputerUseTypeResult> {
    const windowId = options?.windowId && /^-?\d+$/.test(options.windowId) ? options.windowId : '0'
    const raw = await this.call(`[NexgileComputerUse]::TypeText([Console]::In.ReadToEnd(), ${windowId})`, {
      timeoutMs: typeTimeoutMs(text.length),
      input: Buffer.from(text, 'utf8').toString('base64'),
    })
    return parseTypeResult(raw)
  }

  async pressKey(combo: KeyCombo): Promise<void> {
    const { modifiers, key } = winKeyArgs(combo)
    await this.call(`[NexgileComputerUse]::PressKey(${psString(modifiers)}, ${psString(key)})`)
  }
}
