/** The keys of a terminal, out of the bytes that it sends. Over a slow line one key can come in pieces and ten keys in one piece. */
import { StringDecoder } from 'node:string_decoder'

export type KeyName =
  | 'text' | 'paste' | 'enter' | 'newline' | 'escape' | 'tab' | 'backtab' | 'backspace' | 'delete' | 'up' | 'down' | 'left' | 'right'
  | 'home' | 'end' | 'pageup' | 'pagedown' | 'wheelup' | 'wheeldown' | 'answer'

export interface Key {
  name: KeyName
  /** What was typed or pasted; for `answer`: what the terminal said about itself */
  text: string
  ctrl?: true
  alt?: true
  shift?: true
}

const LETTERS: Record<string, KeyName> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'backtab' }
const NUMBERS: Record<string, KeyName> = { 1: 'home', 2: 'delete', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end' }
const CODES: Record<number, KeyName> = { 9: 'tab', 10: 'newline', 13: 'enter', 27: 'escape', 127: 'backspace', 8: 'backspace', 57414: 'enter' }

const PASTE_BEGINS = '\x1b[200~'
const PASTE_ENDS = '\x1b[201~'
/** An Escape alone is known only when nothing follows it. A terminal sends its sequences in one go; a slow line may cut them. */
export const ESCAPE_WAITS_MS = 40

function withModifiers(name: KeyName, text: string, modifier: number): Key {
  const bits = Math.max(0, modifier - 1)
  return { name, text, ...(bits & 1 ? { shift: true as const } : {}), ...(bits & 2 ? { alt: true as const } : {}), ...(bits & 4 ? { ctrl: true as const } : {}) }
}

/** A key that the terminal names by its sign (`CSI 99;5u`). With Ctrl the sign of a Latin keyboard counts, which comes with it. */
function byCode(code: number, base: number | undefined, modifier: number): Key {
  const isCtrl = ((modifier - 1) & 4) !== 0
  const known = CODES[code]
  if (known === 'enter' && modifier > 1) return withModifiers('newline', '\n', 1)
  if (known === 'tab' && ((modifier - 1) & 1)) return { name: 'backtab', text: '' }
  if (known) return withModifiers(known, '', modifier)
  const sign = String.fromCodePoint(isCtrl && base ? base : code)
  return withModifiers('text', isCtrl ? sign.toLowerCase() : sign, modifier)
}

export class KeyReader {
  private readonly decoder = new StringDecoder('utf8')
  private rest = ''
  private paste: string | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly onKey: (key: Key) => void) {}

  feed(data: Uint8Array | string): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.rest += typeof data === 'string' ? data : this.decoder.write(Buffer.from(data))
    this.read(false)
    if (this.rest) this.timer = setTimeout(() => { this.timer = null; this.read(true) }, ESCAPE_WAITS_MS)
  }

  /** Everything that is complete; with `isOver`, also what will never be. */
  private read(isOver: boolean): void {
    const keys: Key[] = []
    while (this.rest) {
      if (this.paste !== null) {
        const end = this.rest.indexOf(PASTE_ENDS)
        if (end < 0) {
          // The end itself may be cut: its beginning stays
          const keep = isOver ? 0 : partOf(this.rest, PASTE_ENDS)
          this.paste += this.rest.slice(0, this.rest.length - keep)
          this.rest = this.rest.slice(this.rest.length - keep)
          break
        }
        keys.push({ name: 'paste', text: (this.paste + this.rest.slice(0, end)).replace(/\r\n?/g, '\n') })
        this.paste = null
        this.rest = this.rest.slice(end + PASTE_ENDS.length)
        continue
      }
      const used = this.one(keys, isOver)
      if (used === 0) break
      this.rest = this.rest.slice(used)
    }
    for (const key of asWheel(keys)) this.onKey(key)
  }

  /** Reads one key from the beginning of `rest`; 0 when it is not complete yet. */
  private one(keys: Key[], isOver: boolean): number {
    const { rest } = this
    const first = rest[0]!
    if (first !== '\x1b') {
      const end = rest.search(/[\x00-\x1f\x7f\x1b]/)  
      if (end !== 0) {
        const text = end < 0 ? rest : rest.slice(0, end)
        keys.push({ name: 'text', text })
        return text.length
      }
      const code = first.charCodeAt(0)
      if (code === 13) keys.push({ name: 'enter', text: '' })
      else if (code === 10) keys.push({ name: 'newline', text: '\n' })
      else if (code === 9) keys.push({ name: 'tab', text: '' })
      else if (code === 127 || code === 8) keys.push({ name: 'backspace', text: '' })
      else if (code === 0) keys.push({ name: 'text', text: ' ', ctrl: true })
      else keys.push({ name: 'text', text: String.fromCharCode(code < 27 ? code + 96 : code + 64).toLowerCase(), ctrl: true })
      return 1
    }
    if (rest.length === 1) {
      if (!isOver) return 0
      keys.push({ name: 'escape', text: '' })
      return 1
    }
    if (rest.startsWith(PASTE_BEGINS)) {
      this.paste = ''
      return PASTE_BEGINS.length
    }
    // What the terminal answers: `ESC ] 11 ; rgb:… BEL`
    if (rest[1] === ']') {
      const end = /\x07|\x1b\\/.exec(rest)  
      if (!end) return isOver ? rest.length : 0
      keys.push({ name: 'answer', text: rest.slice(2, end.index) })
      return end.index + end[0].length
    }
    if (rest[1] === 'O') {
      if (rest.length < 3) return isOver ? this.alt(keys, 'O', 2) : 0
      const name = LETTERS[rest[2]!] ?? (rest[2] === 'M' ? 'enter' : null)
      if (name) keys.push({ name, text: '' })
      return 3
    }
    if (rest[1] === '[') {
      const sequence = /^\x1b\[([\x30-\x3f]*)[\x20-\x2f]*([\x40-\x7e])/.exec(rest)  
      if (!sequence) return isOver ? rest.length : 0
      const key = bySequence(sequence[1]!, sequence[2]!)
      if (key) keys.push(key)
      return sequence[0].length
    }
    if (rest[1] === '\x1b') {
      keys.push({ name: 'escape', text: '' })
      return 1
    }
    if (rest[1] === '\r' || rest[1] === '\n') {
      keys.push({ name: 'newline', text: '\n' })
      return 2
    }
    if (rest[1] === '\x7f') {
      keys.push({ name: 'backspace', text: '', alt: true })
      return 2
    }
    const sign = Array.from(rest.slice(1, 3))[0]!
    return this.alt(keys, sign, 1 + sign.length)
  }

  private alt(keys: Key[], sign: string, used: number): number {
    if (sign >= ' ') keys.push({ name: 'text', text: sign, alt: true })
    return used
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}

function bySequence(values: string, end: string): Key | null {
  const [first = '', second = ''] = values.split(';')
  const modifier = Number(second.split(':')[0]) || 1
  // A key that was let go, where a terminal says that too
  if (second.split(':')[1] === '3') return null
  if (end === 'u') {
    const [code, , base] = first.split(':').map(Number)
    return code ? byCode(code, base || undefined, modifier) : null
  }
  if (end === '~') {
    if (first === '27') return byCode(Number(values.split(';')[2]), undefined, modifier)
    const name = NUMBERS[first]
    return name && first !== '2' ? withModifiers(name, '', modifier) : null
  }
  const name = LETTERS[end]
  return name ? withModifiers(name, '', modifier) : null
}

/** How much of the end of `text` could be the beginning of `whole`. */
function partOf(text: string, whole: string): number {
  for (let size = Math.min(text.length, whole.length - 1); size > 0; size--) if (whole.startsWith(text.slice(-size))) return size
  return 0
}

/**
 * On a full screen most terminals send the wheel as arrow keys, some at once. No finger presses an arrow three times in one moment, so such
 * a row is the wheel. That leaves the mouse to the terminal: text can be marked and copied as everywhere else.
 */
function asWheel(keys: Key[]): Key[] {
  const isArrow = (key: Key) => (key.name === 'up' || key.name === 'down') && !key.ctrl && !key.alt && !key.shift
  if (keys.length < 3 || !keys.every((key) => isArrow(key) && key.name === keys[0]!.name)) return keys
  return keys.map((key) => ({ name: key.name === 'up' ? 'wheelup' : 'wheeldown', text: '' }))
}
