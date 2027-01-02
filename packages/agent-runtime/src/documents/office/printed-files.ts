/**
 * Files of Word and PowerPoint as somebody looks at them (FIL-4): as the PDF that LibreOffice prints of them. It is made when the first person looks, and
 * stays for a while in the memory of this program and nowhere else: whoever may not open the file has no other way to it.
 */
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import type { Clock } from '../../contracts/index.ts'
import type { PrintedType } from './order.ts'
import type { Printed, Printer } from './printer.ts'

/** A letter as a PDF takes 50 kB, and one with photos some megabytes. */
const MOST_BYTES = 64 * 1024 * 1024
/** A file that brings LibreOffice down is not tried again with each look at it. */
const FAILED_MS = 600_000
const MOST_FAILED = 500

type Printable = { type: string; name: string }
type Failed = Extract<Printed, { ok: false }>
export type PrintedForLook = Printed | { ok: false; why: 'lost' }

export interface PrintedFilesOptions {
  printer: Printer
  /** Whether there is a service for it. Without one, this machine is asked. */
  hasOffice: boolean
  clock: Pick<Clock, 'now'>
  mostBytes?: number
  /** For a test: whether this machine has LibreOffice. */
  isHere?: () => boolean
}

interface AtWork {
  work: Promise<PrintedForLook>
  stop: AbortController
  /** So many people wait for it. Nobody is left: it ends. */
  waiting: number
}

export class PrintedFiles {
  /** The one that somebody has looked at last is the last one here. */
  private readonly kept = new Map<string, Uint8Array>()
  private readonly failed = new Map<string, { answer: Failed; until: number }>()
  private readonly atWork = new Map<string, AtWork>()
  private bytes = 0
  private here: boolean | null = null

  constructor(private readonly options: PrintedFilesOptions) {}

  /** What the file is printed as. Null: nobody prints it here. A workbook is a table for whoever looks at it, and not its pages. */
  typeOf({ type, name }: Printable): PrintedType | null {
    const plain = plainType(type)
    const known = plain === TYPES.unknown ? mediaTypeOf(name) : plain
    if (known !== TYPES.docx && known !== TYPES.pptx) return null
    const { hasOffice, isHere = () => Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) !== null } = this.options
    this.here ??= hasOffice || isHere()
    return this.here ? known : null
  }

  /**
   * `key`: the file, whose bytes never change. `load`: its bytes, or null when they are lost. Several who look at the same time wait for one PDF. Throws
   * `NotNow` while the service is away, and rejects when the signal ends the waiting.
   */
  async of(key: string, type: PrintedType, load: () => Promise<Uint8Array | null>, signal?: AbortSignal): Promise<PrintedForLook> {
    signal?.throwIfAborted()
    const known = this.kept.get(key)
    if (known) {
      this.kept.delete(key)
      this.kept.set(key, known)
      return { ok: true, pdf: known }
    }
    const failed = this.failed.get(key)
    if (failed && failed.until > this.options.clock.now().getTime()) return failed.answer
    let job = this.atWork.get(key)
    if (!job) this.atWork.set(key, (job = this.begin(key, type, load)))
    job.waiting += 1
    try {
      return await (signal ? Promise.race([job.work, ended(signal)]) : job.work)
    } finally {
      job.waiting -= 1
      if (job.waiting === 0) {
        job.stop.abort()
        if (this.atWork.get(key) === job) this.atWork.delete(key)
      }
    }
  }

  private begin(key: string, type: PrintedType, load: () => Promise<Uint8Array | null>): AtWork {
    const stop = new AbortController()
    const print = async (): Promise<PrintedForLook> => {
      const bytes = await load()
      if (bytes === null) return { ok: false, why: 'lost' }
      const printed = await this.options.printer.print(type, bytes, stop.signal)
      if (printed.ok) this.keep(key, printed.pdf)
      else this.remember(key, printed)
      return printed
    }
    const work = print()
    // when all have left, nobody hears of its end
    work.catch(() => {})
    return { work, stop, waiting: 0 }
  }

  private keep(key: string, pdf: Uint8Array): void {
    const { mostBytes = MOST_BYTES } = this.options
    if (pdf.length > mostBytes) return
    this.kept.set(key, pdf)
    this.bytes += pdf.length
    for (const [oldest, { length }] of this.kept) {
      if (this.bytes <= mostBytes) return
      this.kept.delete(oldest)
      this.bytes -= length
    }
  }

  private remember(key: string, answer: Failed): void {
    if (this.failed.size >= MOST_FAILED) this.failed.delete(this.failed.keys().next().value!)
    this.failed.set(key, { answer, until: this.options.clock.now().getTime() + FAILED_MS })
  }
}

/** Never answers, and rejects when the signal ends. */
const ended = (signal: AbortSignal): Promise<never> => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
