/**
 * What an agent writes down for itself about a chat (CTL-13): the Claude engine a file of lines, one for each of its sub-agents and the whole output of a long
 * command, Pi a file of lines. Most of it was looked at before the agent got it. What was not (a failed command, whose output the engine does not let anybody
 * change, what a hook added, a long output) is looked at when the agent rests, and what a rule holds back is taken out of the file.
 *
 * The next request to a model is made of these files, and it is looked at too (`gate.ts`): here nothing is decided anew, and nothing is asked.
 */
import { createHash } from 'node:crypto'
import { closeSync, fsyncSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { BodyText } from './body.ts'
import type { MessageBook } from './book.ts'

export interface AgentRecordsOptions {
  book: MessageBook
  /** The texts as a model may read them; null: nobody can say it now. */
  clean: (texts: readonly BodyText[], sessionId: string, signal: AbortSignal) => Promise<string[] | null>
  /** Whether an agent works for this chat now, so that it could write at any time. */
  isBusy: (sessionId: string) => boolean
  log: (fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
  /** After the end of a turn the engine writes its last lines. */
  restMs?: number
  againMs?: number
}

const REST_MS = 1_000
const AGAIN_MS = 60_000
const MOST_TRIES = 30
const MOST_BYTES = 64 * 1024 * 1024
/** Read up to here, and what stood before it: a file that was written anew is read from its beginning. */
interface Read {
  to: number
  end: string
}

export class AgentRecords {
  private readonly read = new Map<string, Read>()
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly stop = new AbortController()

  constructor(private readonly o: AgentRecordsOptions) {
    // the runner ended before it could look at them
    for (const chat of o.book.chatsWithPlaces()) this.rests(chat)
  }

  /** `place`: a file of lines (`x.jsonl`), to which the folder `x` beside it belongs, or a folder. */
  writesTo(sessionId: string, place: string): void {
    this.o.book.writesTo(sessionId, place)
  }

  /** The agent of this chat finished a turn. */
  rests(sessionId: string, tries = 0): void {
    if (this.stop.signal.aborted || this.o.book.placesOf(sessionId).length === 0) return
    clearTimeout(this.waiting.get(sessionId))
    const timer = setTimeout(() => {
      this.waiting.delete(sessionId)
      // the end of the turn that goes on now calls again
      if (this.o.isBusy(sessionId)) return
      void this.look(sessionId).then((isDone) => {
        if (isDone || this.stop.signal.aborted) return
        if (tries < MOST_TRIES) this.rests(sessionId, tries + 1)
        else this.o.log({ sessionId, result: 'record_not_looked_at' }, 'warn')
      })
    }, tries === 0 ? this.o.restMs ?? REST_MS : this.o.againMs ?? AGAIN_MS)
    timer.unref()
    this.waiting.set(sessionId, timer)
  }

  close(): void {
    this.stop.abort()
    for (const timer of this.waiting.values()) clearTimeout(timer)
    this.waiting.clear()
  }

  private async look(sessionId: string): Promise<boolean> {
    let isDone = true
    for (const place of this.o.book.placesOf(sessionId)) {
      let isAll = true
      for (const file of place.endsWith('.jsonl') ? [place, ...filesIn(place.replace(/\.jsonl$/, ''))] : filesIn(place)) {
        try {
          if (!(await this.lookAt(file, sessionId))) isAll = false
        } catch (error) {
          if (this.stop.signal.aborted) return false
          isAll = false
          this.o.log({ sessionId, result: 'record_not_written', reason: error instanceof Error ? ((error as { code?: string }).code ?? error.name) : 'unknown' }, 'warn')
        }
      }
      if (!isAll) isDone = false
      else if (!this.o.isBusy(sessionId)) this.o.book.cleaned(sessionId, place)
    }
    return isDone
  }

  /** False: it is tried again. */
  private async lookAt(file: string, sessionId: string): Promise<boolean> {
    const size = statSync(file, { throwIfNoEntry: false })?.size
    if (size === undefined) return true
    const before = this.read.get(file)
    const isLines = file.endsWith('.jsonl')
    const known = before && before.to <= size && endOf(file, before.to) === before.end ? before.to : 0
    if (known === size) return true
    // only lines are added to; the output of a command stands there at once
    const from = isLines ? known : 0
    if (size - from > MOST_BYTES) {
      this.o.log({ sessionId, result: 'record_too_large', bytes: size - from }, 'warn')
      return true
    }
    const text = readFileSync(file).subarray(from).toString('utf8')
    // a line that is still being written waits for its end
    const whole = isLines ? text.slice(0, text.lastIndexOf('\n') + 1) : text
    const made = isLines ? await this.lines(whole, sessionId) : await this.o.clean([{ text: whole, origin: 'result' }], sessionId, this.stop.signal).then((all) => all?.[0] ?? null)
    if (made === null) return false
    let to = from + Buffer.byteLength(whole)
    if (made !== whole) {
      // whatever was written meanwhile must not be lost
      if (statSync(file).size !== size || whole.length !== text.length) return false
      replaceEnd(file, from, made)
      to = from + Buffer.byteLength(made)
    }
    this.read.set(file, { to, end: endOf(file, to) })
    return true
  }

  private async lines(whole: string, sessionId: string): Promise<string | null> {
    const lines = whole.split('\n')
    const read = lines.map((line) => {
      try {
        return line === '' ? null : (JSON.parse(line) as unknown)
      } catch {
        return null
      }
    })
    const texts: BodyText[] = []
    for (const one of read) walk(one, { isWork: false, origin: 'other' }, (text, origin) => (texts.push({ text, origin }), text))
    if (texts.length === 0) return whole
    const clean = await this.o.clean(texts, sessionId, this.stop.signal)
    if (!clean) return null
    let at = 0
    return lines.map((line, i) => {
      const made = walk(read[i], { isWork: false, origin: 'other' }, (text) => clean[at++] ?? text)
      return made === read[i] ? line : JSON.stringify(made)
    }).join('\n')
  }
}

function filesIn(folder: string): string[] {
  try {
    return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).filter((name) => /\.(?:jsonl|txt|json|md)$/.test(name))
  } catch {
    return []
  }
}

/** Names what stands right before a place in a file. */
function endOf(file: string, to: number): string {
  const bytes = Buffer.alloc(Math.min(to, 512))
  const from = openSync(file, 'r')
  try {
    readSync(from, bytes, 0, bytes.length, to - bytes.length)
  } finally {
    closeSync(from)
  }
  return createHash('sha256').update(bytes).digest('base64url')
}

function replaceEnd(file: string, from: number, text: string): void {
  const next = `${file}.${process.pid}.tmp`
  const to = openSync(next, 'w', statSync(file).mode & 0o777)
  try {
    writeSync(to, readFileSync(file).subarray(0, from))
    writeSync(to, text)
    fsyncSync(to)
  } catch (error) {
    closeSync(to)
    rmSync(next, { force: true })
    throw error
  }
  closeSync(to)
  renameSync(next, file)
}

/** Fields of a line that the engine reads itself, and no words of the work. */
const OF_THE_ENGINE = /^(?:type|subtype|role|model|modelId|provider|api|name|names|version|timestamp|cwd|gitBranch|slug|signature|thinking|thinkingSignature|textSignature|encrypted_content|data|tail|base|betas|tools|status|stop_reason|stopReason|usage|cost|diagnostics|systemPrompt)$|(?:^id|_id|Id|Uuid|uuid|UUID|[dD]igests?|[hH]ash|Ref|Source|Mode)$/
/** What a tool was given and what it answered: every word of it belongs to the work, whatever its field is called. */
const OF_THE_WORK = new Set(['input', 'arguments', 'args', 'toolUseResult', 'details'])
interface Place {
  isWork: boolean
  origin: BodyText['origin']
}
function walk(value: unknown, place: Place, each: (text: string, origin: BodyText['origin']) => string): unknown {
  if (typeof value === 'string') return /[\p{L}\p{N}]/u.test(value) ? each(value, place.origin) : value
  if (Array.isArray(value)) {
    const made = value.map((item) => walk(item, place, each))
    return made.some((item, i) => item !== value[i]) ? made : value
  }
  if (value === null || typeof value !== 'object') return value
  const fields = value as Record<string, unknown>
  // a thought that is signed stays as it is; what the engine tells a model at the start (Pi writes it down with every tool) it compares with today's and sends it
  // again when a letter is another one, and the request with it is looked at
  if (!place.isWork && (/thinking/.test(String(fields.type)) || fields.role === 'system')) return value
  const isResult = place.origin === 'result' || fields.type === 'tool_result' || fields.role === 'toolResult'
  let next: Record<string, unknown> | null = null
  for (const [key, item] of Object.entries(fields)) {
    if (place.isWork ? key === 'data' && (typeof fields.mimeType === 'string' || typeof fields.media_type === 'string') : OF_THE_ENGINE.test(key)) continue
    const made = walk(item, { isWork: place.isWork || OF_THE_WORK.has(key), origin: isResult || key === 'toolUseResult' ? 'result' : 'other' }, each)
    if (made !== item) (next ??= { ...fields })[key] = made
  }
  return next ?? value
}
