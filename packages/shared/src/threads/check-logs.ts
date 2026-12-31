/**
 * PRQ-8: why a check failed, out of the log that a Git host keeps of a job. The same for every host: the cloud runner's clients
 * (`apps/cloud-runner/src/{gitlab,azure-devops,bitbucket}`) hand the bytes over as they come, and an agent gets the lines around
 * the failure, or the lines that it asks for by number.
 *
 * - **What is read**: UTF-8 or UTF-16, of any length and also without a line break; the whole log is never held in memory. Colours,
 *   the hosts' own marks (`section_start:`, `##[group]`), times at the beginning of a line and a progress bar's earlier states go.
 *   Lines keep the number that they have at the host.
 * - **What is chosen** (`LogReader`): the lines around each sign of a failure, a failed test before any other error, and always the
 *   end; at most `CHECK_LOG_MAX_CHARS`, with a line that says which numbers were left out.
 * - **What is hidden**: secrets by their form (`redactSecretsInText`), a private key with all its lines, and what `hide` knows besides.
 *   Each line is hidden whole before it is cut, so that no half of a key is left.
 *
 * Pure and browser-safe.
 */
import { redactSecretsInText } from '../utils/redaction.ts'

/** What an agent gets of one failed job at the most, with its failed tests. */
export const CHECK_LOG_MAX_CHARS = 12_000
/** Of a line without an end: its first and last characters are kept while it is read. */
const LINE_HEAD_CHARS = 4_000
const LINE_TAIL_CHARS = 2_000
/** Of one line in the answer. */
const LINE_SHOWN_CHARS = 500
const BEFORE = 6
const AFTER = 16
const END_LINES = 24
const END_CHARS = 2_400
/** Places with a sign of a failure that are kept while a log is read: the first ones and the last ones, of each weight. */
const PLACES_FIRST = 30
const PLACES_LAST = 15

// ─── A line as a person would see it ────────────────────────────────────────

/** Colours, moves of the cursor, titles and links of a terminal. */
const TERMINAL = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g
// eslint-disable-next-line no-control-regex -- signs that show nothing
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u2028\u2029\ufeff]/g
/** `2026-05-22T12:15:46.917001Z 00O ` (GitLab's runner), `2026-05-22T12:15:46.9170012Z ` (Azure Pipelines, GitHub Actions). */
const TIME = /^\ufeff?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z(?: \d\d[OE][+ ]?)? ?/
const HOST_MARK = /^##\[(group|endgroup|section|command|error|warning|debug)\]/
const HOST_WORDS: Readonly<Record<string, string>> = { error: 'ERROR: ', warning: 'warning: ', command: '$ ' }

/** One line of a log, without what only a terminal or the host reads. */
export function plainLogLine(raw: string): string {
  let line = raw.replace(/\r+$/, '')
  // what a terminal shows is what was written last
  const over = line.lastIndexOf('\r')
  if (over >= 0) line = line.slice(over + 1)
  line = line.replace(TERMINAL, '').replace(TIME, '').replace(UNSEEN, '').trimEnd()
  const mark = HOST_MARK.exec(line)?.[1]
  if (mark === 'debug' || mark === 'endgroup' || line.startsWith('##vso[') || /^section_(?:start|end):\d+:\S*$/.test(line)) return ''
  return mark ? `${HOST_WORDS[mark] ?? ''}${line.slice(mark.length + 4)}` : line
}

// ─── Signs of a failure ─────────────────────────────────────────────────────

/** A line that only says that something before it failed. */
const ONLY_THAT = /^ERROR: Job failed|\bexit(?:ed)?(?: with)?(?: (?:exit )?(?:code|status))?:? '?[1-9]\d*'?\.?$|\bexited with (?:exit )?(?:code|status)|Process completed with|\bnpm (?:ERR!|error) (?:code|errno|syscall|Lifecycle|Exit status|A complete log|path|command|workspace|signal|This is|Failed at|location|in workspace)|^npm (?:ERR!|error)\s*$|^make(?:\[\d+\])?: \*\*\*|^\[ERROR\]\s*(?:$|->|For more|To see|Re-run|After correcting|\[Help)|^BUILD FAIL|^\s*(?:FAILURE: Build failed|FAIL|FAILED|Error)$|^ELIFECYCLE|^\s*ELIFECYCLE/i
/** A line that says that nothing failed, although a word in it sounds like it. */
const NOTHING = /^\s*(?:✓|✔|√|ok\b|PASS(?:ED)?\b|---\s*PASS)|\b(?:PASSED|SUCCESS)\s*(?:\[\s*\d+%\])?\s*$|\bPASSED\b.*\[\s*\d+%\]|\.\.\. ok$|^(?:Downloading|Downloaded|Collecting|Installing|Fetching|Get:\d)/
const NO_NUMBER = /\b(?:0|no) (?:errors?|failures?|failed|failing|problems?|warnings?)\b|\b(?:errors?|failures?|failed)["']?\s*[:=]\s*0\b/gi

/** A test, a check or a compiler says what is wrong. */
const FAILED_CHECK = [
  /^\s*(?:--- FAIL|FAIL(?:ED)?\b|✗|✕|✖|×|❌|●|not ok\b|\d+\) )(?=.*\S\s*\S)/,
  /^E {2,}\S/,
  /\b(?:FAILED|FAILURE!)(?:\s|$|:|\])/,
  /\bpanicked at\b|^panic:|^thread '.*' panicked/,
  /\berror (?:TS|CS|MSB|NU|NETSDK|LNK|C|AD|BC|FS)\d+\b/i,
  /\berror\[[A-Z]+\d+\]/,
  /^\[ERROR\]\s+\S/,
  /^\S+?[:(]\d+(?:[:,]\d+)?\)?:?\s+(?:fatal )?error\b/i,
  /^\s*\d+:\d+\s+error\b/,
  /^ERROR: (?!Job failed)/,
  /^\s*Failed \S+.*\[\d+(?:\.\d+)? m?s\]/,
  /\bAssertion(?:Error|Failed\w*)\b/,
  /^\s*(?:Error Message|Failure message):/i,
]
/** Something went wrong; it may be what a test wanted to see. */
const ERROR_WORDS = [
  /\b[\w.]*(?:Error|Exception|Failure)\b\s*(?:[:([]|$)/,
  /\b(?:error|fatal(?: error)?|FATAL)\b\s*:/i,
  /^\s*Traceback \(most recent call last\)/,
  /\b(?:command not found|No such file or directory|No space left on device|Permission denied|OOMKilled|out of memory|Segmentation fault|core dumped|undefined reference|manifest unknown|Connection refused|Could not resolve|unauthorized|access denied|not recognized as)\b/i,
  /\b(?:timed out|timeout exceeded|execution took longer|deadline exceeded)\b/i,
  /^\s*Killed\s*$/,
  /\bcannot find (?:module|package|symbol|type)\b/i,
  /\b[1-9]\d* (?:failed|failing|failures?|errors?)\b/,
]

/** How much a line says about a failure: 3 for a failed check, 2 for an error, 1 when it only says that something failed, else 0. */
export function failureWeight(line: string): 0 | 1 | 2 | 3 {
  if (line.length < 4 || NOTHING.test(line)) return 0
  if (ONLY_THAT.test(line)) return 1
  const said = line.length > LINE_SHOWN_CHARS ? line.slice(0, LINE_SHOWN_CHARS) : line
  const counted = said.replace(NO_NUMBER, '')
  if (FAILED_CHECK.some((form) => form.test(counted))) return 3
  return ERROR_WORDS.some((form) => form.test(counted)) ? 2 : 0
}

// ─── Bytes to lines ─────────────────────────────────────────────────────────

/** The encoding by the mark at the beginning, or by the empty half of each sign that UTF-16 has for Latin letters. */
function encodingOf(first: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' {
  if (first[0] === 0xff && first[1] === 0xfe) return 'utf-16le'
  if (first[0] === 0xfe && first[1] === 0xff) return 'utf-16be'
  const sample = first.subarray(0, 512)
  const pairs = Math.floor(sample.length / 2)
  if (pairs < 2) return 'utf-8'
  let [even, odd] = [0, 0]
  for (let i = 0; i < pairs * 2; i++) if (sample[i] === 0) i % 2 === 0 ? even++ : odd++
  return odd > pairs / 2 ? 'utf-16le' : even > pairs / 2 ? 'utf-16be' : 'utf-8'
}

/** Splits what comes in into lines; of a line without an end the beginning and the end are kept. */
class Lines {
  private decoder: TextDecoder | null = null
  private begin = new Uint8Array(0)
  private open = ''
  private left = 0

  constructor(private readonly online: (raw: string) => void) {}

  write(chunk: Uint8Array): void {
    if (this.decoder) return this.take(this.decoder.decode(chunk, { stream: true }))
    const begin = new Uint8Array(this.begin.length + chunk.length)
    begin.set(this.begin)
    begin.set(chunk, this.begin.length)
    this.begin = begin
    if (begin.length >= 512) this.start()
  }

  end(): void {
    if (!this.decoder) this.start()
    this.take(this.decoder!.decode())
    if (this.open !== '') this.line()
  }

  private start(): void {
    this.decoder = new TextDecoder(encodingOf(this.begin))
    this.take(this.decoder.decode(this.begin, { stream: true }))
    this.begin = new Uint8Array(0)
  }

  private take(text: string): void {
    let from = 0
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', from)) {
      this.open += text.slice(from, at)
      this.line()
      from = at + 1
    }
    this.open += from === 0 ? text : text.slice(from)
    if (this.open.length <= (LINE_HEAD_CHARS + LINE_TAIL_CHARS) * 2) return
    // a progress bar writes over itself: only its last state counts
    const over = this.open.lastIndexOf('\r', this.open.length - 2)
    if (over >= 0) [this.open, this.left] = [this.open.slice(over + 1), 0]
    if (this.open.length <= (LINE_HEAD_CHARS + LINE_TAIL_CHARS) * 2) return
    this.left += this.open.length - LINE_HEAD_CHARS - LINE_TAIL_CHARS
    this.open = this.open.slice(0, LINE_HEAD_CHARS) + this.open.slice(-LINE_TAIL_CHARS)
  }

  private line(): void {
    const { open, left } = this
    ;[this.open, this.left] = ['', 0]
    this.online(left > 0 ? `${open.slice(0, LINE_HEAD_CHARS)} … ${left} characters … ${open.slice(LINE_HEAD_CHARS)}` : open)
  }
}

// ─── The part that is shown ─────────────────────────────────────────────────

export interface LogPart {
  text: string
  /** Of the whole log; of the lines that were read when `isWhole` is false. */
  lines: number
  isWhole: boolean
  /** Whether a line in it says that something failed. */
  hasSign: boolean
}

export interface LogReaderOptions {
  max?: number
  /** Only these lines, counted from 1, instead of those around the failure. */
  from?: number
  to?: number
  /** Hides what only the caller knows to be secret. */
  hide?: (text: string) => string
}

interface Place {
  from: number
  to: number
  weight: 2 | 3
}

const KEY_BEGINS = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/
const KEY_ENDS = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/
const KEY_MAX_LINES = 400

const lastOf = (text: string, max: number): string => text.slice(-max).replace(/^[\uDC00-\uDFFF]/, '')
const firstOf = (text: string, max: number): string => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

export class LogReader {
  private readonly lines = new Lines((raw) => this.add(raw))
  private readonly max: number
  private count = 0
  /** Lines that are kept, by their number. */
  private readonly kept = new Map<number, string>()
  /** The places whose lines may still come, and those of the end. */
  private readonly recent: number[] = []
  private readonly first: Record<2 | 3, Place[]> = { 2: [], 3: [] }
  private readonly last: Record<2 | 3, Place[]> = { 2: [], 3: [] }
  private now: Place | null = null
  private hasSign = false
  private inKey = 0

  constructor(private readonly o: LogReaderOptions = {}) {
    this.max = o.max ?? CHECK_LOG_MAX_CHARS
  }

  /** Whether the rest of the log adds nothing: the lines that were asked for are there. */
  get isEnough(): boolean {
    return this.o.to !== undefined && this.count >= this.o.to
  }

  write(chunk: Uint8Array): void {
    if (!this.isEnough) this.lines.write(chunk)
  }

  private add(raw: string): void {
    const n = ++this.count
    const line = this.withoutKey(plainLogLine(raw))
    if (this.o.from !== undefined) {
      if (n >= this.o.from && n <= (this.o.to ?? Number.POSITIVE_INFINITY)) this.kept.set(n, line)
      // more than can be shown is not kept
      if (this.kept.size > this.max) this.kept.delete(n)
      return
    }
    this.kept.set(n, line)
    this.recent.push(n)
    const weight = failureWeight(line)
    if (weight > 0) this.hasSign = true
    if (weight > 1) this.sign(n, weight as 2 | 3)
    else if (this.now && n > this.now.to) this.close()
    if (this.recent.length > Math.max(END_LINES * 3, BEFORE + 1)) this.forget(this.recent.shift()!)
  }

  private sign(n: number, weight: 2 | 3): void {
    if (this.now && n - BEFORE <= this.now.to + 1 && n - this.now.from < 60) {
      this.now.to = n + AFTER
      this.now.weight = Math.max(this.now.weight, weight) as 2 | 3
      return
    }
    this.close()
    this.now = { from: Math.max(1, n - BEFORE), to: n + AFTER, weight }
  }

  private close(): void {
    const place = this.now
    this.now = null
    if (!place) return
    const [first, last] = [this.first[place.weight], this.last[place.weight]]
    if (first.length < PLACES_FIRST) return void first.push(place)
    last.push(place)
    if (last.length > PLACES_LAST) {
      const gone = last.shift()!
      for (let n = gone.from; n <= gone.to; n++) if (!this.recent.includes(n)) this.forget(n)
    }
  }

  /** A line that no place needs is let go. */
  private forget(n: number): void {
    if (this.now && n >= this.now.from && n <= this.now.to) return
    for (const list of [this.first[3], this.first[2], this.last[3], this.last[2]]) if (list.some((p) => n >= p.from && n <= p.to)) return
    this.kept.delete(n)
  }

  private withoutKey(line: string): string {
    if (this.inKey > 0) {
      this.inKey = KEY_ENDS.test(line) ? 0 : this.inKey - 1
      return ''
    }
    const begins = KEY_BEGINS.exec(line)
    if (!begins) return line
    if (!KEY_ENDS.test(line)) this.inKey = KEY_MAX_LINES
    return `${line.slice(0, begins.index)}[REDACTED]`
  }

  private hidden(text: string): string {
    const hidden = redactSecretsInText(text)
    return this.o.hide?.(hidden) ?? hidden
  }

  private shown(n: number): string {
    const line = this.hidden(this.kept.get(n) ?? '')
    if (line.length <= LINE_SHOWN_CHARS) return line
    const half = Math.floor(LINE_SHOWN_CHARS / 2)
    return `${firstOf(line, half)} … ${line.length - 2 * half} characters … ${lastOf(line, half)}`
  }

  end(): LogPart {
    if (!this.isEnough) this.lines.end()
    this.close()
    const isWhole = !this.isEnough || this.o.to === undefined
    const chosen = this.o.from === undefined ? this.aroundTheFailure() : [...this.kept.keys()]
    return { text: this.written(chosen, isWhole), lines: this.count, isWhole, hasSign: this.hasSign }
  }

  /** The end first, then failed checks, then other errors, as long as there is room. */
  private aroundTheFailure(): number[] {
    const chosen = new Set<number>()
    let room = this.max - 200
    const take = (numbers: readonly number[], atMost = room): void => {
      let used = 0
      for (const n of numbers) {
        if (chosen.has(n) || !this.kept.has(n)) continue
        const size = this.shown(n).length + 1
        if (used + size > Math.min(atMost, room)) break
        chosen.add(n)
        used += size
      }
      room -= used
    }
    const end: number[] = []
    for (let n = this.count; n > 0 && end.length < END_LINES && this.count - n < END_LINES * 3; n--) if (this.kept.get(n)) end.push(n)
    take(end, END_CHARS)
    const places = ([3, 2] as const).flatMap((weight) => {
      const [first, last] = [this.first[weight], this.last[weight]]
      // the last places right after the first two: a summary at the end names what counts
      return [...first.slice(0, 2), ...[...last].reverse().slice(0, 2), ...first.slice(2), ...[...last].reverse().slice(2)]
    })
    for (const place of places) {
      if (room < 200) break
      take(Array.from({ length: place.to - place.from + 1 }, (_, i) => place.from + i))
      room -= 40
    }
    return [...chosen]
  }

  private written(chosen: readonly number[], isWhole: boolean): string {
    const numbers = [...chosen].sort((a, b) => a - b).filter((n) => this.kept.get(n))
    const out: string[] = []
    let [used, before] = [0, 0]
    for (const n of numbers) {
      const isNext = [...Array(Math.min(3, n - before)).keys()].some((i) => before === n - 1 - i) && this.onlyEmpty(before + 1, n - 1)
      const line = `${isNext && out.length > 0 ? '' : `[line ${n}]\n`}${this.shown(n)}`
      if (used + line.length + 1 > this.max - 80) {
        out.push(`[cut here: ask for the lines from ${n} on]`)
        break
      }
      out.push(line)
      used += line.length + 1
      before = n
    }
    if (out.length === 0) return ''
    // a secret of several lines is only seen in the whole
    return firstOf(this.hidden(`${out.join('\n')}\n[${isWhole ? `the log has ${this.count} lines` : `the log goes on after line ${this.count}`}]`), this.max)
  }

  private onlyEmpty(from: number, to: number): boolean {
    for (let n = from; n <= to; n++) if (this.kept.get(n) !== '') return false
    return true
  }
}

/** The part of a log that is at hand as a whole. */
export function partOfLog(log: string | Uint8Array, o: LogReaderOptions = {}): LogPart {
  const reader = new LogReader(o)
  reader.write(typeof log === 'string' ? new TextEncoder().encode(log) : log)
  return reader.end()
}
