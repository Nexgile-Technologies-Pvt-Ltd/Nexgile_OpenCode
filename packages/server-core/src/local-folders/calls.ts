/**
 * What chats in the cloud did on this computer (CLI-7): the list that its person reads, and what keeps a call from being done twice. A write or a command is noted
 * before it begins. When the same number comes again it gets the same answer, also after the app was ended in between.
 *
 * One file of lines, which only its owner can read, for thirty days. What a file or the output of a command held is not in it.
 */
import { createHash } from 'node:crypto'
import { type FileHandle, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { type ComputerDo, ComputerNoSaid, ComputerSaid } from '@nexgile/platform-client/computer-line'
import type { FolderCall } from '@nexgile/shared/local-folders'
import type { BegunWrite } from './files'

const KEPT = 5_000
const KEPT_MS = 30 * 86_400_000

const Noted = z.object({
  id: z.string(), at: z.number(), kind: z.enum(['folders', 'list', 'read', 'search', 'write', 'run']), about: z.string(), chat: z.string(), workspace: z.string(), /** Which request it was */ of: z.string(),
  begun: z.object({ temp: z.string(), real: z.string(), said: ComputerSaid.refine((said) => said.did === 'write') }).optional(), said: ComputerSaid.optional(), no: ComputerNoSaid.optional(), isUnknown: z.boolean().optional(),
})
export type Noted = Omit<z.infer<typeof Noted>, 'begun'> & { begun?: BegunWrite }

export const requestOf = (what: ComputerDo): string => createHash('sha256').update(JSON.stringify(what)).digest('hex')
/** Only these change something, so only these must be on the disk before they begin. */
const changes = (kind: Noted['kind']) => kind === 'write' || kind === 'run'

export class CallList {
  private readonly calls = new Map<string, Noted>()
  private file: FileHandle | null = null
  /** A full disk took the first part of a line: the next one begins on a line of its own, else both could not be read. */
  private isTorn = false
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly path: string, private readonly now: () => number = Date.now) {}

  /** What was begun and has no end: of these it is not known, or was not done. */
  async load(): Promise<Noted[]> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    const text = await readFile(this.path, 'utf8').catch(() => '')
    for (const line of text.split('\n')) {
      const noted = parse(line)
      if (noted) {
        // the later line of a call is the newer one
        this.calls.delete(noted.id)
        this.calls.set(noted.id, noted)
      }
    }
    this.forget()
    const next = `${this.path}.new`
    await writeFile(next, [...this.calls.values()].map((one) => `${JSON.stringify(one)}\n`).join(''), { mode: 0o600 })
    await rename(next, this.path)
    this.file = await open(this.path, 'a', 0o600)
    return [...this.calls.values()].filter((one) => !one.said && !one.no && !one.isUnknown)
  }

  get(id: string): Noted | undefined {
    return this.calls.get(id)
  }

  /** Resolves when it is on the disk, for what changes something. */
  async note(call: Noted): Promise<void> {
    if (!this.calls.has(call.id)) this.forget(1)
    this.calls.set(call.id, call)
    // the output of a command stays in memory, for the same call once more
    const kept = call.said?.did === 'run' ? { ...call, said: { ...call.said, output: '' } } : call
    const { file } = this
    if (!file) return
    this.writing = this.writing.then(async () => {
      const line = `${this.isTorn ? '\n' : ''}${JSON.stringify(kept)}\n`
      this.isTorn = true
      await file.appendFile(line)
      this.isTorn = false
      if (changes(call.kind)) await file.datasync()
    })
    const mine = this.writing
    // a full disk: the next one tries again, and this one fails before anything was done
    this.writing = mine.catch(() => {})
    if (changes(call.kind)) await mine
  }

  private forget(more = 0): void {
    const before = this.now() - KEPT_MS
    for (const [id, one] of this.calls) if (one.at < before || this.calls.size + more > KEPT) this.calls.delete(id)
  }

  /** The newest first, for the person. */
  shown(most = 100): FolderCall[] {
    return [...this.calls.values()].slice(-most).reverse().map((one) => ({
      id: one.id, at: one.at, kind: one.kind, about: one.about, chat: one.chat, workspace: one.workspace,
      state: one.said ? 'done' : one.no ? 'no' : one.isUnknown ? 'unknown' : 'running',
      ...(one.no ? { why: one.no.why } : {}), ...(one.said?.did === 'run' ? { exitCode: one.said.exitCode } : {}),
    }))
  }

  async close(): Promise<void> {
    await this.writing
    await this.file?.close().catch(() => {})
    this.file = null
  }
}

function parse(line: string): Noted | null {
  if (!line) return null
  try {
    const read = Noted.safeParse(JSON.parse(line))
    return read.success ? (read.data as Noted) : null
  } catch {
    // the app was ended while it wrote this line
    return null
  }
}
