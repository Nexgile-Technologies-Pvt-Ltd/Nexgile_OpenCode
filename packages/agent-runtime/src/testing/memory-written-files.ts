/** The files that steps and agents have written from data (FIL-4), in memory. They are made as in the program, only not in a process of their own. */
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import type { FileRow } from '../store/index.ts'
import { type FileToPrint, type FileToWrite, type FileWritten, makeFile, nameOfFile, type NotWritten, type WrittenBy, type WrittenFiles } from '../written-files/index.ts'

export class MemoryWrittenFiles implements WrittenFiles {
  /** All versions, the oldest first. */
  readonly all: Array<{ file: FileRow; bytes: Uint8Array }> = []

  async write(by: WrittenBy, { name: given, as, order, template }: FileToWrite, signal?: AbortSignal): Promise<(FileWritten & { bytes: Uint8Array }) | NotWritten> {
    signal?.throwIfAborted()
    const name = nameOfFile(given, as)
    if (name === null) return { kind: 'refused', code: 'file_not_written', message: 'The name of the file is empty.', again: false }
    const made = makeFile(order)
    if (!made.ok) return { kind: 'refused', code: 'file_not_written', message: made.message, again: false }
    const bytes = Uint8Array.from(Buffer.from(made.bytes, 'base64'))
    return { ...this.keep(by, { name, template, bytes, madeFrom: null }), bytes }
  }

  /** A text stands in for the PDF, because a test has to give the same on a machine without LibreOffice. */
  async print(by: WrittenBy, { file: { id, name, digest, template } }: FileToPrint, signal?: AbortSignal): Promise<FileWritten> {
    signal?.throwIfAborted()
    return this.keep(by, { name: nameOfFile(name.replace(/\.[a-z]+$/, ''), 'pdf')!, template, bytes: new TextEncoder().encode(`This stands in for a PDF of “${name}” (SHA-256 ${digest}).`), madeFrom: id })
  }

  private keep({ scope: { runId, caseId }, by, step, requestKey = step }: WrittenBy, { name, template, bytes, madeFrom }: { bytes: Uint8Array } & Pick<FileRow, 'name' | 'template' | 'madeFrom'>): FileWritten {
    const digest = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
    const last = this.all.findLast(({ file }) => file.caseId === caseId && file.name === name)?.file
    if (last?.digest === digest) return { kind: 'written', file: last, isNew: last.runId === runId && last.requestKey === requestKey }
    const version = (last?.version ?? 0) + 1
    const file: FileRow = {
      id: `file-${caseId}-${name}-${version}`, state: 'ready', name, type: mediaTypeOf(name), size: bytes.length, received: bytes.length, digest, hasPassword: false, told: madeFrom === null ? null : 'text', parts: [], dataKey: null, givenBy: by,
      why: null, finding: null, lookedBy: null, addedAt: new Date(0), until: null, runId, caseId, field: null, step, requestKey, newer: null, version, template, madeFrom, holds: null,
    }
    if (last) last.newer = file.id
    this.all.push({ file, bytes })
    return { kind: 'written', file, isNew: true }
  }
}
