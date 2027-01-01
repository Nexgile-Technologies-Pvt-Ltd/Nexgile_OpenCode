/** A look into a file before anybody gets it: what it is by its content, whether it is the one that was sent, and what the program of the company for viruses says about it. */
import { createHash } from 'node:crypto'
import { kindOfFile, type Readable } from '@nexgile/agent-spec/file-kinds'
import { giveBack } from '../bytes/index.ts'
import type { FileFound } from '../store/index.ts'
import type { VirusScanner } from './viruses/index.ts'

export interface FileToLookAt {
  id: string
  name: string
  /** The digest that its sender named. Null: none. */
  said: string | null
  places: Readable
  /** Its bytes from the first to the last. It may be called twice. */
  bytes(): AsyncIterable<Uint8Array>
  /** Each piece was read for this look alone, so its memory is given back when it was looked at. */
  areCopies?: boolean
}

/** Throws `ScannerAway` when nobody knows whether there is a virus in it. */
export async function lookInto(file: FileToLookAt, scanner: VirusScanner | null, now: () => Date, signal?: AbortSignal): Promise<FileFound> {
  let digest: string | null = null
  async function* counted(): AsyncGenerator<Uint8Array> {
    const hash = createHash('sha256')
    for await (const piece of file.bytes()) {
      signal?.throwIfAborted()
      hash.update(piece)
      yield piece
    }
    digest = hash.digest('hex')
  }
  const finding = scanner ? await scanner.look({ name: file.id, size: file.places.size, bytes: counted() }, signal) : { kind: 'clean' as const }
  // without a program for viruses nobody has read it yet, and such a program may stop at the first virus
  if (digest === null) for await (const piece of counted()) if (file.areCopies) giveBack(piece)
  const { type, also, hasPassword } = await kindOfFile(file.places, file.name)
  const found = { digest: digest!, type, hasPassword, lookedBy: scanner?.name ?? null, at: now() }
  if (finding.kind === 'found') return { ...found, state: 'refused', why: 'virus', finding: finding.virus }
  if (finding.kind === 'refused') return { ...found, state: 'refused', why: 'not_taken', finding: finding.reason }
  if (file.said !== null && file.said !== digest) return { ...found, state: 'refused', why: 'changed', finding: null }
  if (also !== null) return { ...found, state: 'refused', why: 'two_kinds', finding: also }
  return { ...found, state: 'ready' }
}
