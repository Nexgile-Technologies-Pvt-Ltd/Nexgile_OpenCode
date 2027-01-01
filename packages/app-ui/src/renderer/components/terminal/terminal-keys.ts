/**
 * The keys a terminal handles before xterm sends them to the shell (TerminalPanel): the terminal toggle (Ctrl+`)
 * stays with the app, and copy and paste on Windows and Linux. Ctrl+C stays SIGINT unless text is selected; Ctrl+Shift+C
 * copies; Ctrl+Shift+V (and Ctrl+V on Windows) pastes. On a Mac, Cmd+C and Cmd+V are the browser's own copy and paste
 * events, which xterm reads without asking for the clipboard.
 *
 * The clipboard is read (`readClipboard`, `navigator.clipboard.readText()` in the panel) only from that paste key
 * while the terminal has the keyboard (WEB-08), never on its own. A refused read (the browser's clipboard permission)
 * is told (`onPasteDenied`), and nothing is pasted. A terminal the person may not type in (a workspace viewer) pastes
 * nothing and reads nothing.
 */
import { latinOf } from '@nexgile/ui/letter-key'


/** The parts of a key event this reads. */
export interface TerminalKeyEvent {
  type: string
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  preventDefault(): void
}

export interface TerminalKeyOptions {
  isMac: boolean
  isWindows: boolean
  /** Whether the person may type into this terminal (false for a workspace viewer). */
  mayType(): boolean
  hasSelection(): boolean
  selection(): string
  clearSelection(): void
  writeClipboard(text: string): Promise<void>
  readClipboard(): Promise<string>
  paste(text: string): void
  onPasteDenied(): void
}

/** xterm's custom key handler: false keeps the key from the shell. */
export function createTerminalKeyHandler(options: TerminalKeyOptions): (event: TerminalKeyEvent) => boolean {
  return (event) => {
    if (event.type !== 'keydown') return true
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'Backquote') return false
    if (options.isMac) return true
    const key = latinOf(event)
    if (event.ctrlKey && event.shiftKey && key === 'c') {
      const selection = options.selection()
      if (selection) void options.writeClipboard(selection).catch(() => {})
      return false
    }
    if (event.ctrlKey && !event.shiftKey && key === 'c' && options.hasSelection()) {
      void options.writeClipboard(options.selection()).catch(() => {})
      options.clearSelection()
      return false
    }
    if (event.ctrlKey && (event.shiftKey || options.isWindows) && key === 'v') {
      event.preventDefault()
      if (!options.mayType()) return false
      void options.readClipboard().then(
        (text) => { if (text) options.paste(text) },
        () => options.onPasteDenied(),
      )
      return false
    }
    return true
  }
}
