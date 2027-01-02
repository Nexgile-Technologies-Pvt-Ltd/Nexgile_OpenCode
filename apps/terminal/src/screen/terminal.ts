/** The terminal itself: its size, its keys, the full screen that is given back as it was, and the few signs that draw a frame. */
import type { ReadStream, WriteStream } from 'node:tty'
import { KeyReader, type Key } from './keys'
import type { Style } from './colors'
import { forClipboard, harmless, signs, width, type Line } from './text'

const ESC = '\x1b['
/** Full screen, keys that can be told apart, pasted text marked as such; the mouse stays with the terminal, so that text can be marked. */
const ENTER = `${ESC}?1049h${ESC}?2004h${ESC}>5u${ESC}?1007h`
const LEAVE = `${ESC}<u${ESC}?2004l${ESC}0m${ESC}?7h${ESC}?25h${ESC}?1049l`
/** One frame at once, where a terminal knows how; others ignore it */
const FRAME = `${ESC}?2026h`
const FRAME_ENDS = `${ESC}?2026l`

/** Signs of several parts: joined people, colours of the skin, flags, keycaps, and those that only a mark makes an emoji */
const UNSURE = /[\u200d\ufe0f\u20e3\u{1f3fb}-\u{1f3ff}\u{1f1e6}-\u{1f1ff}]/u

export interface Frame {
  lines: Line[]
  /** Where the cursor is, or null to hide it */
  cursor: { row: number; column: number } | null
}

export interface Terminal {
  readonly columns: number
  readonly rows: number
  draw(frame: Frame): void
}

export type Paint = (text: string, style?: Style) => string

/** What turns one frame into the next: only lines that changed are written, and after a change of size all of them. */
export class Drawer {
  private shown: string[] = []
  private size = ''

  constructor(private readonly paint: Paint) {}

  next(frame: Frame, columns: number, rows: number): string {
    const lines = Array.from({ length: rows }, (_, i) => this.line(frame.lines[i] ?? []))
    const size = `${columns}x${rows}`
    const isAnew = size !== this.size
    let out = ''
    lines.forEach((line, i) => {
      // Cleared before it is written: what a terminal counts wider than we do never leaves a rest behind
      if (isAnew || line !== this.shown[i]) out += `${ESC}${i + 1};1H${ESC}2K${line}`
    })
    this.shown = lines
    this.size = size
    const { cursor } = frame
    // Without wrapping at the edge: a line that a terminal counts longer is cut, never on the next one
    return `${FRAME}${ESC}?25l${out ? `${ESC}?7l${out}${ESC}?7h` : ''}${cursor ? `${ESC}${cursor.row + 1};${cursor.column + 1}H${ESC}?25h` : ''}${FRAME_ENDS}`
  }

  /**
   * Terminals do not agree how wide an emoji of several parts is. After such a sign the cursor is put where it belongs, so that what
   * follows stands in its place in all of them.
   */
  private line(line: Line): string {
    let column = 1
    return line.map((piece) => {
      const { style } = piece
      const text = harmless(piece.text).replaceAll('\n', ' ')
      if (!UNSURE.test(text)) { column += width(text); return this.paint(text, style) }
      let out = ''
      let part = ''
      for (const sign of signs(text)) {
        part += sign
        column += width(sign)
        if (UNSURE.test(sign)) { out += `${this.paint(part, style)}${ESC}${column}G`; part = '' }
      }
      return out + (part ? this.paint(part, style) : '')
    }).join('')
  }

  /** Something else wrote on the screen, or the colours are others: the next frame is drawn whole. */
  forget(): void {
    this.size = ''
  }
}

export interface FullScreenOptions {
  input: ReadStream
  output: WriteStream
  paint: Paint
  onKey(key: Key): void
  onResize(): void
  /** The terminal is gone: its window was closed, or the line to it is cut. */
  onGone(): void
}

export class FullScreen implements Terminal {
  private readonly drawer: Drawer
  private readonly keys: KeyReader
  private isOpen = false

  constructor(private readonly options: FullScreenOptions) {
    this.drawer = new Drawer(options.paint)
    this.keys = new KeyReader(options.onKey)
  }

  get columns(): number { return this.options.output.columns || 80 }
  get rows(): number { return this.options.output.rows || 24 }

  open(): void {
    const { input, output } = this.options
    if (this.isOpen) return
    this.isOpen = true
    output.write(ENTER)
    input.setRawMode(true)
    input.on('data', this.onData)
    input.on('end', this.options.onGone)
    input.on('error', this.options.onGone)
    output.on('error', this.options.onGone)
    output.on('resize', this.options.onResize)
    input.resume()
  }

  /** The screen as it was before. Safe to call twice and from an exit handler. */
  close(): void {
    if (!this.isOpen) return
    this.isOpen = false
    const { input, output } = this.options
    input.off('data', this.onData)
    output.off('resize', this.options.onResize)
    this.keys.close()
    try {
      output.write(LEAVE)
      input.setRawMode(false)
    } catch { /* the terminal is gone */ }
    input.pause()
    this.drawer.forget()
  }

  private readonly onData = (data: Uint8Array): void => this.keys.feed(data)

  draw(frame: Frame): void {
    if (this.isOpen) this.options.output.write(this.drawer.next(frame, this.columns, this.rows))
  }

  /** The next frame is drawn whole. */
  redraw(): void {
    this.drawer.forget()
  }

  /** Asks the terminal for its ground colour; the answer comes as a key named `answer`. */
  askGround(): void {
    this.options.output.write('\x1b]11;?\x07')
  }

  ring(): void {
    this.options.output.write('\x07')
  }

  /** The words above the window. */
  title(text: string): void {
    this.options.output.write(`\x1b]0;${harmless(text).replaceAll('\n', ' ').slice(0, 120)}\x07`)
  }

  /** Into the clipboard of the computer that the person sits at, also over SSH, where the terminal allows it. */
  copy(text: string): void {
    this.options.output.write(`\x1b]52;c;${Buffer.from(forClipboard(text)).toString('base64')}\x07`)
  }
}
