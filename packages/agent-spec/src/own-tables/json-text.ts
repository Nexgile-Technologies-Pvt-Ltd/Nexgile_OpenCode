/**
 * Reads a text of JSON piece by piece (KNW-6). What `JSON.parse` leaves out is what a table needs: the digits of a number as they stand there, the line on which an
 * object begins, and the place at which a text stops being JSON. Nothing is kept here: whoever listens keeps what they need.
 */

/** Deeper than this nobody means a table, and a program that calls itself so often ends without a word. */
export const DEEPEST = 60

export type JsonFault =
  /** Something else had to stand there. */
  | { code: 'broken_json'; line: number; column: number }
  | { code: 'too_deep'; line: number; most: number }

export class NoJson extends Error {
  readonly fault: JsonFault
  constructor(fault: JsonFault) {
    super(fault.code)
    this.fault = fault
  }
}

/** A value that holds no others. A number is the text that stands in the file. */
export type JsonScalar = { is: 'text'; text: string } | { is: 'number'; digits: string } | { is: 'flag'; value: boolean } | { is: 'nothing' }

const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
const NOTHING: JsonScalar = { is: 'nothing' }
const [YES, NO]: [JsonScalar, JsonScalar] = [{ is: 'flag', value: true }, { is: 'flag', value: false }]
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const CONTROL = /[\u0000-\u001f]/

export class JsonText {
  at = 0
  private lines = 1
  /** Where this line ends, and where the next sign is that is written in another way. Each is looked for once, because in a file with one line it is far away. */
  private lineEnd: number
  private slashAt = -1

  readonly text: string
  constructor(text: string) {
    this.text = text
    if (text.startsWith('\uFEFF')) this.at = 1
    this.lineEnd = this.find('\n', 0)
  }

  private find(sign: string, from: number): number {
    const found = this.text.indexOf(sign, from)
    return found < 0 ? this.text.length : found
  }
  private slashFrom(at: number): number {
    if (this.slashAt < at) this.slashAt = this.find('\\', at)
    return this.slashAt
  }

  /** The line of the place where the reading is. */
  get line(): number {
    for (; this.lineEnd < this.at; this.lineEnd = this.find('\n', this.lineEnd + 1)) this.lines++
    return this.lines
  }

  broken(at = this.at): never {
    this.at = at
    const { line } = this
    throw new NoJson({ code: 'broken_json', line, column: at - this.text.lastIndexOf('\n', at - 1) })
  }

  /** The sign that comes next, behind the spaces. Empty: nothing does. */
  next(): string {
    for (; ; this.at++) {
      const sign = this.text.charCodeAt(this.at)
      if (sign !== 32 && sign !== 10 && sign !== 13 && sign !== 9) return this.text[this.at] ?? ''
    }
  }

  private take(sign: string): void {
    if (this.next() !== sign) this.broken()
    this.at++
  }

  /** The fields of an object. `onField` stands before the value of each and has to read it. */
  object(onField: (name: string) => void): void {
    this.take('{')
    if (this.next() === '}') return void this.at++
    for (;;) {
      if (this.next() !== '"') this.broken()
      const name = this.string()
      this.take(':')
      onField(name)
      const sign = this.next()
      if (sign !== ',' && sign !== '}') this.broken()
      this.at++
      if (sign === '}') return
    }
  }

  /** The items of a list. `onItem` stands before each and has to read it. */
  list(onItem: () => void): void {
    this.take('[')
    if (this.next() === ']') return void this.at++
    for (;;) {
      onItem()
      const sign = this.next()
      if (sign !== ',' && sign !== ']') this.broken()
      this.at++
      if (sign === ']') return
    }
  }

  scalar(): JsonScalar {
    const sign = this.next()
    if (sign === '"') return { is: 'text', text: this.string() }
    if (sign === '-' || (sign >= '0' && sign <= '9')) {
      NUMBER.lastIndex = this.at
      const [digits] = NUMBER.exec(this.text) ?? this.broken()
      this.at += digits.length
      // `01` and `1.` are no numbers of JSON
      if (/[\w.+-]/.test(this.text[this.at] ?? '')) this.broken()
      return { is: 'number', digits }
    }
    for (const [word, value] of [['null', NOTHING], ['true', YES], ['false', NO]] as const) {
      if (!this.text.startsWith(word, this.at)) continue
      this.at += word.length
      return value
    }
    return this.broken()
  }

  string(): string {
    const from = this.at + 1
    let end = this.text.indexOf('"', from)
    // most texts hold no sign that is written in another way
    if (end < 0) return this.broken(this.at)
    if (this.slashFrom(from) > end) {
      const plain = this.text.slice(from, end)
      const odd = CONTROL.exec(plain)
      if (odd) this.broken(from + odd.index)
      this.at = end + 1
      return plain
    }
    let made = ''
    let at = from
    for (;;) {
      end = this.text.indexOf('"', at)
      if (end < 0) return this.broken(from - 1)
      const slash = this.slashFrom(at)
      const until = Math.min(slash, end)
      const plain = this.text.slice(at, until)
      const odd = CONTROL.exec(plain)
      if (odd) this.broken(at + odd.index)
      made += plain
      if (until === end) {
        this.at = end + 1
        return made
      }
      const sign = this.text[slash + 1] ?? ''
      if (sign === 'u') {
        const code = this.text.slice(slash + 2, slash + 6)
        if (!/^[0-9a-fA-F]{4}$/.test(code)) this.broken(slash)
        made += String.fromCharCode(Number.parseInt(code, 16))
        at = slash + 6
      } else {
        if (!Object.hasOwn(ESCAPES, sign)) this.broken(slash)
        made += ESCAPES[sign]!
        at = slash + 2
      }
    }
  }
}
