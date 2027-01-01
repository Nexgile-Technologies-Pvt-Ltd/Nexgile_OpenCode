/**
 * A zip file read and written part by part (DSI-6.2): an Excel workbook of 25 MB holds a sheet of several hundred
 * megabytes, which must never be in memory as a whole. The parts are listed from the file's own directory.
 */
import { Inflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { type FileBytes, viewOf } from './bytes.ts'

interface Entry {
  method: number
  /** Where its own line begins, behind which its bytes stand. */
  local: number
  size: number
}

/** Bytes given to the inflater at a time; its output comes in pieces of a few times that size. */
const STEP = 64 * 1024
/** Characters read between two collections of garbage: a sheet of 140 MB leaves a multiple of itself behind otherwise. */
const COLLECT_EVERY = 24_000_000

export class ZipParts {
  private readonly entries = new Map<string, Entry>()
  private sinceCollected = 0

  constructor(private readonly bytes: FileBytes) {
    // the end record is the last 22 bytes and a comment of at most 65,535
    const behind = bytes.subarray(Math.max(0, bytes.length - 65_557), bytes.length)
    const ending = viewOf(behind)
    let at = behind.length - 22
    while (at >= 0 && ending.getUint32(at, true) !== 0x06054b50) at--
    if (at < 0) throw new TypeError('not a zip file')
    const count = ending.getUint16(at + 10, true)
    const first = ending.getUint32(at + 16, true)
    const directory = bytes.subarray(first, Math.max(first, bytes.length - behind.length + at))
    const view = viewOf(directory)
    let entry = 0
    for (let i = 0; i < count; i++) {
      if (entry + 46 > directory.length || view.getUint32(entry, true) !== 0x02014b50) throw new TypeError('not a zip file')
      const flags = view.getUint16(entry + 8, true)
      const method = view.getUint16(entry + 10, true)
      const size = view.getUint32(entry + 20, true)
      const nameLength = view.getUint16(entry + 28, true)
      const local = view.getUint32(entry + 42, true)
      const name = new TextDecoder().decode(directory.subarray(entry + 46, entry + 46 + nameLength))
      // encrypted, larger than 4 GB, or packed in a way Office does not use
      if (flags & 1 || size === 0xffffffff || (method !== 0 && method !== 8) || local + 30 > bytes.length) throw new TypeError('not a readable zip file')
      if (!name.endsWith('/')) this.entries.set(name, { method, local, size })
      entry += 46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true)
    }
  }

  get names(): string[] {
    return [...this.entries.keys()]
  }

  has(name: string): boolean {
    return this.entries.has(name)
  }

  /** Calls `on` with the part's bytes, piece by piece. */
  each(name: string, on: (piece: Uint8Array) => void): void {
    const e = this.entries.get(name)
    if (!e) throw new TypeError('no such part')
    const head = viewOf(this.bytes.subarray(e.local, e.local + 30))
    const start = e.local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    const end = Math.min(start + e.size, this.bytes.length)
    if (e.method === 0) {
      for (let at = start; at < end; at += STEP) on(this.bytes.subarray(at, Math.min(at + STEP, end)))
      return
    }
    const inflate = new Inflate((piece) => {
      if (piece.byteLength > 0) on(piece)
    })
    for (let at = start; at < end || at === start; at += STEP) inflate.push(this.bytes.subarray(at, Math.min(at + STEP, end)), at + STEP >= end)
  }

  /** Calls `on` with the part's text (UTF-8), piece by piece. */
  eachText(name: string, on: (piece: string) => void): void {
    const decoder = new TextDecoder('utf-8')
    this.each(name, (piece) => {
      this.sinceCollected += piece.byteLength
      if (this.sinceCollected > COLLECT_EVERY) {
        this.sinceCollected = 0
        Bun.gc(true)
      }
      on(decoder.decode(piece, { stream: true }))
    })
    const rest = decoder.decode()
    if (rest) on(rest)
  }

  read(name: string): Uint8Array {
    const pieces: Uint8Array[] = []
    let size = 0
    this.each(name, (piece) => {
      // the inflater reuses nothing, but a stored part's pieces are views of the file
      pieces.push(piece)
      size += piece.byteLength
    })
    const out = new Uint8Array(size)
    let at = 0
    for (const p of pieces) {
      out.set(p, at)
      at += p.byteLength
    }
    return out
  }

  text(name: string): string {
    return new TextDecoder('utf-8').decode(this.read(name))
  }
}

/** A zip file written part by part. */
export class ZipWriter {
  private readonly out: Uint8Array[] = []
  private readonly zip = new Zip((err, piece) => {
    if (err) throw err
    this.out.push(piece)
  })

  /** Adds a part; `write` gives its bytes in pieces. A packed part (a picture) is stored as it is. */
  add(name: string, write: (push: (piece: Uint8Array) => void) => void, opts: { packed?: boolean } = {}): void {
    const part = opts.packed ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 3 })
    this.zip.add(part)
    write((piece) => part.push(piece, false))
    part.push(new Uint8Array(0), true)
  }

  addText(name: string, write: (push: (text: string) => void) => void): void {
    const encoder = new TextEncoder()
    this.add(name, (push) => {
      let waiting = ''
      write((text) => {
        waiting += text
        if (waiting.length < STEP) return
        push(encoder.encode(waiting))
        waiting = ''
      })
      if (waiting) push(encoder.encode(waiting))
    })
  }

  end(): Uint8Array {
    this.zip.end()
    const out = new Uint8Array(this.out.reduce((n, p) => n + p.byteLength, 0))
    let at = 0
    for (const p of this.out) {
      out.set(p, at)
      at += p.byteLength
    }
    return out
  }
}
