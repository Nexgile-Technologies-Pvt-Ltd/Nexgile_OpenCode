/**
 * The screen of one session terminal, kept in the main process by a headless xterm.js terminal fed
 * the same PTY output as the visible view. It gives:
 * - a serialized copy of the screen and scrollback, replayed into a view that mounts after the
 *   shell started (switching sessions, reopening the panel, another window);
 * - the recent output as plain text for the `#terminal` prompt context, read from the emulated
 *   buffer, so redraws, progress bars, colors and Windows ConPTY cursor moves come out as the
 *   lines a person sees.
 */

import { Terminal, type ITerminalAddon } from '@xterm/headless'
import type { TerminalSize } from '@nexgile/shared/protocol'

/**
 * The part of @xterm/addon-serialize this file uses. Its own typings import @xterm/xterm's, which
 * pull the DOM library into every program that compiles this file, the cloud runner's too (RUN-07),
 * where DOM types clash with Bun's.
 */
interface SerializeAddonLike extends ITerminalAddon {
  serialize(): string
}
// A static require: the desktop's bundle still bundles the addon, Bun loads it as before
const { SerializeAddon } = require('@xterm/addon-serialize') as { SerializeAddon: new () => SerializeAddonLike }
// Required for the same reason. The view (TerminalPanel.tsx) uses the same table, so a line wraps at the same place in both
const { Unicode11Addon } = require('@xterm/addon-unicode11') as { Unicode11Addon: new () => ITerminalAddon }

/** Lines kept above the visible screen */
export const SCROLLBACK_LINES = 5000

/** Lines `#terminal` adds by default, and the most a caller may ask for */
export const DEFAULT_CONTEXT_LINES = 200
export const MAX_CONTEXT_LINES = 2000

/** Upper bound on the plain text `#terminal` adds (characters), whatever the line count */
export const MAX_CONTEXT_CHARS = 32 * 1024

export interface PlainTextTail {
  text: string
  lineCount: number
  /** Older lines were left out to stay within the limits */
  truncated: boolean
}

export class TerminalScreen {
  private readonly term: Terminal
  private readonly serializer = new SerializeAddon()
  /** Resolves once every write so far has been parsed */
  private parsed: Promise<void> = Promise.resolve()

  constructor(size: TerminalSize, scrollback = SCROLLBACK_LINES) {
    this.term = new Terminal({
      cols: clampSize(size.cols, 80),
      rows: clampSize(size.rows, 24),
      scrollback,
      allowProposedApi: true,
    })
    this.term.loadAddon(this.serializer)
    this.term.loadAddon(new Unicode11Addon())
    this.term.unicode.activeVersion = '11'
  }

  write(data: string): void {
    if (!data) return
    this.parsed = new Promise(resolve => this.term.write(data, resolve))
  }

  resize(size: TerminalSize): void {
    this.term.resize(clampSize(size.cols, this.term.cols), clampSize(size.rows, this.term.rows))
  }

  /** Screen and scrollback as escape sequences that rebuild them in another xterm.js view */
  async serialize(): Promise<string> {
    await this.parsed
    return this.serializer.serialize()
  }

  /** All lines as plain text: wrapped rows joined, trailing spaces and trailing blank lines removed */
  async lines(): Promise<string[]> {
    await this.parsed
    const buffer = this.term.buffer.active
    const lines: string[] = []
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i)
      if (!line) continue
      const text = line.translateToString(true)
      if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
      else lines.push(text)
    }
    const trimmed = lines.map(l => l.trimEnd())
    while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop()
    while (trimmed.length > 0 && trimmed[0] === '') trimmed.shift()
    return trimmed
  }

  /** The last `maxLines` lines (at most MAX_CONTEXT_CHARS characters) as plain text */
  async tail(maxLines = DEFAULT_CONTEXT_LINES): Promise<PlainTextTail> {
    return tailOf(await this.lines(), maxLines)
  }

  dispose(): void {
    this.term.dispose()
  }
}

export function tailOf(allLines: string[], maxLines = DEFAULT_CONTEXT_LINES): PlainTextTail {
  const limit = Math.max(1, Math.min(MAX_CONTEXT_LINES, Math.floor(Number.isFinite(maxLines) ? maxLines : DEFAULT_CONTEXT_LINES)))
  if (allLines.length === 0) return { text: '', lineCount: 0, truncated: false }
  let lines = allLines
  let truncated = false
  if (lines.length > limit) {
    lines = lines.slice(-limit)
    truncated = true
  }
  let text = lines.join('\n')
  if (text.length > MAX_CONTEXT_CHARS) {
    text = text.slice(-MAX_CONTEXT_CHARS)
    const firstBreak = text.indexOf('\n')
    if (firstBreak >= 0) text = text.slice(firstBreak + 1)
    truncated = true
  }
  return { text, lineCount: text ? text.split('\n').length : 0, truncated }
}

function clampSize(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(2, Math.min(1000, Math.floor(value)))
}
