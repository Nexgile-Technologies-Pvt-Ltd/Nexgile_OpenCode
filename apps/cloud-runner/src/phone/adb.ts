/**
 * The Android Debug Bridge, as its server speaks it (https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/dev/services.md):
 * commands on the phone with their output and their end, and programs whose output goes on. The server runs beside the emulator, in the sandbox of the phone.
 */
import type { Duplex } from 'node:stream'

export const ADB_PORT = 5037
const USUAL_LIMIT_MS = 30_000
/** Of one answer: a tree of a full screen has some hundred kilobytes. */
const ANSWER_BYTES = 32 << 20

/** The kinds of piece in the output of `shell,v2`. */
const PIECE = { out: 1, error: 2, end: 3 } as const
const PIECE_HEAD = 5

export interface ShellAnswer {
  out: string
  error: string
  code: number
}

export class AdbError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AdbError'
  }
}

/** One word for the phone's shell, whatever is in it. */
export const quoted = (word: string): string => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

export class Adb {
  /** `patience`: every limit is so many times longer, for a phone without the help of the processor. */
  constructor(private readonly open: () => Promise<Duplex>, readonly serial: string, private readonly patience = 1) {}

  /** A connection on which the server has said yes to `services`, one after the other, and what it sent after that. */
  private async ask(services: readonly string[], limitMs: number): Promise<{ socket: Duplex; read: Reader }> {
    const socket = await this.open()
    const read = new Reader(socket, limitMs * this.patience)
    try {
      for (const service of services) {
        const bytes = Buffer.from(service, 'utf8')
        socket.write(Buffer.concat([Buffer.from(bytes.length.toString(16).padStart(4, '0')), bytes]))
        const status = (await read.exactly(4)).toString('latin1')
        if (status === 'OKAY') continue
        const why = status === 'FAIL' ? (await read.exactly(Number.parseInt((await read.exactly(4)).toString('latin1'), 16) || 0)).toString('utf8') : `it answered "${status}"`
        throw new AdbError(why)
      }
      return { socket, read }
    } catch (error) {
      socket.destroy()
      throw error
    }
  }

  private get transport(): string {
    return `host:transport:${this.serial}`
  }

  /** What the server itself says to a question. */
  private async server(question: string, limitMs: number): Promise<string> {
    const { socket, read } = await this.ask([question], limitMs)
    try {
      const length = Number.parseInt((await read.exactly(4)).toString('latin1'), 16)
      return (await read.exactly(length)).toString('utf8')
    } finally {
      socket.destroy()
    }
  }

  /** `device` once commands can run on it; `offline` and more while it starts; null: the server knows no such phone. */
  async state(limitMs = 2_000): Promise<string | null> {
    return (await this.server('host:devices', limitMs)).split('\n').map(line => line.split('\t')).find(([serial]) => serial === this.serial)?.[1] ?? null
  }

  /** The ports that tests forward now, of all phones. */
  forwards(limitMs = 2_000): Promise<string> {
    return this.server('host:list-forward', limitMs)
  }

  /** A command line on the phone. It rejects when it does not end in time; a command that ends with an error does not. */
  async shell(command: string, { limitMs = USUAL_LIMIT_MS }: { limitMs?: number } = {}): Promise<ShellAnswer> {
    const { socket, read } = await this.ask([this.transport, `shell,v2,raw:${command}`], limitMs)
    const out: Buffer[] = []
    const error: Buffer[] = []
    try {
      for (let bytes = 0; ;) {
        const head = await read.exactly(PIECE_HEAD)
        const length = head.readUInt32LE(1)
        bytes += length
        if (bytes > ANSWER_BYTES) throw new AdbError('The answer of the phone is too long.')
        const piece = await read.exactly(length)
        if (head[0] === PIECE.out) out.push(piece)
        else if (head[0] === PIECE.error) error.push(piece)
        else if (head[0] === PIECE.end) return { out: Buffer.concat(out).toString('utf8'), error: Buffer.concat(error).toString('utf8'), code: piece[0] ?? 0 }
      }
    } finally {
      socket.destroy()
    }
  }

  /** As `shell`, for one that has to go well: its output, or an error with what it said. */
  async run(command: string, options?: { limitMs?: number }): Promise<string> {
    const { out, error, code } = await this.shell(command, options)
    if (code !== 0) throw new AdbError((error.trim() || out.trim() || `The phone ended this with ${code}.`).slice(0, 2_000))
    return out
  }

  /** Gives a program on the phone `input` and answers what it said. */
  async feed(command: string, input: AsyncIterable<Uint8Array>, limitMs: number): Promise<string> {
    const { socket, read } = await this.ask([this.transport, `exec:${command}`], limitMs)
    try {
      for await (const chunk of input) {
        if (socket.destroyed) break
        if (!socket.write(chunk)) await new Promise<void>((resolve) => {
          const go = () => { socket.off('drain', go).off('close', go); resolve() }
          socket.on('drain', go).on('close', go)
        })
      }
      return (await read.rest()).toString('utf8')
    } finally {
      socket.destroy()
    }
  }

  /** A program that goes on, line by line, until `stop`. */
  async follow(command: string, onLine: (line: string) => void, onEnd: () => void): Promise<{ stop: () => void }> {
    const { socket, read } = await this.ask([this.transport, `exec:${command}`], USUAL_LIMIT_MS)
    let isStopped = false
    let half = ''
    const decoder = new TextDecoder()
    read.follow((chunk) => {
      const lines = (half + decoder.decode(chunk, { stream: true })).split('\n')
      half = lines.pop()!.slice(-ANSWER_BYTES)
      if (!isStopped) for (const line of lines) onLine(line)
    }, () => { if (!isStopped) onEnd() })
    return {
      stop: () => {
        isStopped = true
        socket.destroy()
      },
    }
  }
}

/** Reads exactly as much as is asked for, each time within the limit. */
class Reader {
  private parts: Buffer[] = []
  private have = 0
  private isOver = false
  private wake: (() => void) | null = null
  private onChunk: ((chunk: Buffer) => void) | null = null
  private onOver: (() => void) | null = null

  constructor(socket: Duplex, private readonly limitMs: number) {
    socket.on('data', (chunk: Buffer) => {
      if (this.onChunk) this.onChunk(chunk)
      else {
        this.parts.push(chunk)
        this.have += chunk.length
        this.wake?.()
      }
    })
    const over = () => {
      this.isOver = true
      this.wake?.()
      this.onOver?.()
      this.onOver = null
    }
    socket.on('end', over).on('close', over).on('error', over)
  }

  private async until(isEnough: () => boolean): Promise<void> {
    const end = Date.now() + this.limitMs
    while (!isEnough()) {
      const left = end - Date.now()
      if (left <= 0) throw new AdbError('The phone did not answer in time.')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left)
        this.wake = () => { clearTimeout(timer); resolve() }
      })
      this.wake = null
    }
  }

  async exactly(length: number): Promise<Buffer> {
    await this.until(() => this.have >= length || this.isOver)
    if (this.have < length) throw new AdbError('The phone went away.')
    const all = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts)
    this.parts = all.length > length ? [all.subarray(length)] : []
    this.have -= length
    return all.subarray(0, length)
  }

  async rest(): Promise<Buffer> {
    await this.until(() => this.isOver)
    return this.exactly(this.have)
  }

  follow(onChunk: (chunk: Buffer) => void, onOver: () => void): void {
    this.onChunk = onChunk
    this.onOver = onOver
    for (const part of this.parts.splice(0)) onChunk(part)
    if (this.isOver) onOver()
  }
}
