/** The box a message is written in: several lines, the usual keys of a shell, what was written before, and long pasted texts as one word. */
import type { Key } from './keys'
import { clean, signs, width } from './text'

/** A pasted text beyond this stands as `[Pasted text 1, 340 lines]` and goes out whole. */
export const PASTE_SHOWN_WHOLE = 2_000
const PASTE_LINES_SHOWN = 12
const WORD = /[\p{L}\p{N}_]/u

export interface EditorView {
  lines: string[]
  /** Where the cursor stands among them, in cells */
  row: number
  column: number
}

export class Editor {
  private parts: string[] = []
  private at = 0
  private readonly pastes = new Map<string, string>()
  private pasteCount = 0
  /** What Ctrl+U, Ctrl+K and Ctrl+W took away last (Ctrl+Y) */
  private taken = ''
  /** Where the person is in `history`; null: at what they write now */
  private inHistory: number | null = null
  private draft = ''

  constructor(private history: string[] = []) {}

  get text(): string {
    return this.parts.join('')
  }

  /** What goes out: long pasted texts in their place again. */
  get whole(): string {
    let text = this.text
    for (const [name, pasted] of this.pastes) text = text.split(name).join(pasted)
    return text
  }

  get isEmpty(): boolean {
    return this.parts.length === 0
  }

  get cursor(): number {
    return this.parts.slice(0, this.at).join('').length
  }

  set(text: string, cursor = text.length): void {
    this.parts = signs(text)
    this.at = signs(text.slice(0, cursor)).length
  }

  clear(): void {
    this.parts = []
    this.at = 0
    this.pastes.clear()
    this.inHistory = null
    this.draft = ''
  }

  remember(text: string): void {
    this.history = [...this.history.filter((one) => one !== text), text].slice(-500)
  }

  insert(text: string): void {
    // A letter and its accent can come as two: together with the sign before them they are one
    const last = this.parts[this.at - 1]
    const joined = signs((last ?? '') + text)
    this.parts.splice(last === undefined ? 0 : this.at - 1, last === undefined ? 0 : 1, ...joined)
    this.at += joined.length - (last === undefined ? 0 : 1)
  }

  paste(text: string): void {
    const cleaned = clean(text)
    if (cleaned.length <= PASTE_SHOWN_WHOLE && cleaned.split('\n').length <= PASTE_LINES_SHOWN) return this.insert(cleaned)
    this.pasteCount++
    const lines = cleaned.split('\n').length
    const name = `[Pasted text ${this.pasteCount}, ${lines === 1 ? `${cleaned.length.toLocaleString('en')} characters` : `${lines.toLocaleString('en')} lines`}]`
    this.pastes.set(name, cleaned)
    this.insert(name)
  }

  /** Handles a key of writing; false when it is none. */
  key(key: Key): boolean {
    const { name, text, ctrl, alt } = key
    if (name === 'paste') { this.paste(text); return true }
    // A terminal that does not mark a pasted text sends it like typed letters
    if (name === 'text' && !ctrl && !alt) { if (text.length > PASTE_SHOWN_WHOLE) this.paste(text); else this.insert(clean(text)); return true }
    if (name === 'newline') { this.insert('\n'); return true }
    if (name === 'backspace') { if (alt || ctrl) this.cut(this.wordLeft(), this.at); else this.remove(this.at - 1, this.at); return true }
    if (name === 'delete') { this.remove(this.at, this.at + 1); return true }
    if (name === 'left') { this.at = ctrl || alt ? this.wordLeft() : Math.max(0, this.at - 1); return true }
    if (name === 'right') { this.at = ctrl || alt ? this.wordRight() : Math.min(this.parts.length, this.at + 1); return true }
    if (name === 'home') { this.at = ctrl ? 0 : this.lineStart(); return true }
    if (name === 'end') { this.at = ctrl ? this.parts.length : this.lineEnd(); return true }
    if (name === 'up') return this.vertical(-1)
    if (name === 'down') return this.vertical(1)
    if (ctrl && name === 'text') {
      if (text === 'a') this.at = this.lineStart()
      else if (text === 'e') this.at = this.lineEnd()
      else if (text === 'b') this.at = Math.max(0, this.at - 1)
      else if (text === 'f') this.at = Math.min(this.parts.length, this.at + 1)
      else if (text === 'u') this.cut(this.lineStart(), this.at)
      else if (text === 'k') this.cut(this.at, this.lineEnd())
      else if (text === 'w') this.cut(this.wordLeft(true), this.at)
      else if (text === 'y') this.insert(this.taken)
      else if (text === 'h') this.remove(this.at - 1, this.at)
      else return false
      return true
    }
    if (alt && name === 'text') {
      if (text === 'b') this.at = this.wordLeft()
      else if (text === 'f') this.at = this.wordRight()
      else if (text === 'd') this.cut(this.at, this.wordRight())
      else return false
      return true
    }
    return false
  }

  /** Takes out `from` to `to`, counted in the signs before the cursor as `text` has them (a chosen file, a chosen command). */
  replace(from: number, to: number, by: string): void {
    const text = this.text
    this.set(text.slice(0, from) + by + text.slice(to), from + by.length)
  }

  private remove(from: number, to: number): void {
    if (from < 0 || from >= this.parts.length) return
    // A long pasted text goes away as the one word that it looks like
    const name = to === this.at && this.parts[from] === ']' ? [...this.pastes.keys()].find((one) => this.parts.slice(0, to).join('').endsWith(one)) : undefined
    const start = name ? to - signs(name).length : from
    this.parts.splice(start, to - start)
    this.at = start
  }

  private cut(from: number, to: number): void {
    if (to <= from) return
    this.taken = this.parts.slice(from, to).join('')
    this.parts.splice(from, to - from)
    this.at = from
  }

  private lineStart(): number {
    let i = this.at
    while (i > 0 && this.parts[i - 1] !== '\n') i--
    return i
  }

  private lineEnd(): number {
    let i = this.at
    while (i < this.parts.length && this.parts[i] !== '\n') i++
    return i
  }

  private wordLeft(byBlanks = false): number {
    const isWord = (sign: string) => (byBlanks ? !/\s/.test(sign) : WORD.test(sign))
    let i = this.at
    while (i > 0 && !isWord(this.parts[i - 1]!)) i--
    while (i > 0 && isWord(this.parts[i - 1]!)) i--
    return i
  }

  private wordRight(): number {
    let i = this.at
    while (i < this.parts.length && !WORD.test(this.parts[i]!)) i++
    while (i < this.parts.length && WORD.test(this.parts[i]!)) i++
    return i
  }

  /** One line up or down; from the first line on, to what was written before. */
  private vertical(by: -1 | 1): boolean {
    const start = this.lineStart()
    const column = this.at - start
    if (by === -1 && start > 0) {
      this.at = start - 1
      this.at = Math.min(this.lineStart() + column, this.lineEnd())
      return true
    }
    if (by === 1 && this.lineEnd() < this.parts.length) {
      this.at = this.lineEnd() + 1
      this.at = Math.min(this.at + column, this.lineEnd())
      return true
    }
    const count = this.history.length
    if (by === -1) {
      const next = (this.inHistory ?? count) - 1
      if (next < 0) return true
      if (this.inHistory === null) this.draft = this.text
      this.inHistory = next
      this.set(this.history[next]!)
      return true
    }
    if (this.inHistory === null) return true
    const next = this.inHistory + 1
    this.inHistory = next < count ? next : null
    this.set(next < count ? this.history[next]! : this.draft)
    return true
  }

  /** The text wrapped at `cells`, and where the cursor is. */
  view(cells: number): EditorView {
    const lines: string[] = ['']
    let used = 0
    let row = 0
    let column = 0
    this.parts.forEach((sign, i) => {
      const size = sign === '\n' ? 0 : width(sign)
      // A sign that no longer fits begins a line, and so does the cursor in front of it
      if (sign !== '\n' && used + size > cells) { lines.push(''); used = 0 }
      if (i === this.at) { row = lines.length - 1; column = used }
      if (sign === '\n') { lines.push(''); used = 0 } else { lines[lines.length - 1] += sign; used += size }
    })
    if (this.at === this.parts.length) {
      if (used >= cells) { lines.push(''); used = 0 }
      row = lines.length - 1
      column = used
    }
    return { lines, row, column }
  }
}
