/** The files that steps and agents have written from data (FIL-4), and the pictures that were made for agents (FIL-6), in memory. They are made as in the program, only not in a process of their own. */
import { type AiMark, MARKED_KINDS } from '@nexgile/agent-spec/ai-mark'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { idFrom } from '../calculations/ids.ts'
import type { FileRow } from '../store/index.ts'
import { ENDINGS } from '../pictures/mark.ts'
import { MADE_UP_PICTURE, type FileToPrint, type FileToWrite, type FileWritten, makeFile, nameOfFile, nameOfPicture, type NotWritten, type PicturesKept, type PicturesToKeep, type WrittenBy, type WrittenFiles } from '../written-files/index.ts'

export class MemoryWrittenFiles implements WrittenFiles {
  /** All versions, the oldest first. */
  readonly all: Array<{ file: FileRow; bytes: Uint8Array }> = []

  async write(by: WrittenBy, { name: given, as, order: told, template, words }: FileToWrite, signal?: AbortSignal): Promise<(FileWritten & { bytes: Uint8Array }) | NotWritten> {
    signal?.throwIfAborted()
    const name = nameOfFile(given, as)
    if (name === null) return { kind: 'refused', code: 'file_not_written', message: 'The name of the file is empty.', again: false }
    const aiMark = words !== undefined && MARKED_KINDS.has(as) ? { share: words, file: idFrom('file', [by.scope.caseId, name]) } : null
    const order = { ...told, ...(aiMark && { mark: aiMark }) }
    const first = makeFile(order)
    // whatever the case has as a picture, a grey field stands for it
    const made = !first.ok && first.needs ? makeFile({ ...order, pictures: Object.fromEntries(first.needs.map((id) => [id, MADE_UP_PICTURE])) }) : first
    if (!made.ok) return { kind: 'refused', code: 'file_not_written', message: made.message, again: false, ...(made.draft && { unfit: { file: `file-${by.scope.caseId}-${name}-unfit`, name, misfits: made.draft.misfits.length } }) }
    const bytes = Uint8Array.from(Buffer.from(made.bytes, 'base64'))
    return { ...this.keep(by, { name, template, bytes, madeFrom: null, aiMark }), bytes }
  }

  /** A text stands in for the PDF, because a test has to give the same on a machine without LibreOffice. */
  async print(by: WrittenBy, { file: { id, name, digest, template } }: FileToPrint, signal?: AbortSignal): Promise<FileWritten> {
    signal?.throwIfAborted()
    return this.keep(by, { name: nameOfFile(name.replace(/\.[a-z]+$/, ''), 'pdf')!, template, bytes: new TextEncoder().encode(`This stands in for a PDF of “${name}” (SHA-256 ${digest}).`), madeFrom: id })
  }

  async keepPictures(by: WrittenBy, { name: given, pictures, by: { connection, model } }: PicturesToKeep, signal?: AbortSignal): Promise<PicturesKept> {
    signal?.throwIfAborted()
    return {
      kind: 'kept',
      files: pictures.map(({ bytes, type, width, height }, index) =>
        this.keep(by, { name: nameOfPicture(given, ENDINGS[type], pictures.length > 1 ? index + 1 : null)!, template: null, bytes, madeFrom: null, drawn: { connection, model, width, height } })),
    }
  }

  async picturesOf({ scope: { runId }, step, requestKey = step }: WrittenBy): Promise<FileWritten[]> {
    return this.all.filter(({ file }) => file.drawn !== null && file.runId === runId && file.step === step && file.requestKey === requestKey).map(({ file }) => ({ kind: 'written', file, isNew: true }))
  }

  private keep({ scope: { runId, caseId }, by, step, requestKey = step }: WrittenBy, { name, template, bytes, madeFrom, drawn = null, aiMark = null }: { bytes: Uint8Array; drawn?: FileRow['drawn']; aiMark?: AiMark | null } & Pick<FileRow, 'name' | 'template' | 'madeFrom'>): FileWritten {
    const digest = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
    const last = this.all.findLast(({ file }) => file.caseId === caseId && file.name === name)?.file
    if (last?.digest === digest) return { kind: 'written', file: last, isNew: last.runId === runId && last.requestKey === requestKey }
    const version = (last?.version ?? 0) + 1
    const file: FileRow = {
      id: `file-${caseId}-${name}-${version}`, state: 'ready', name, type: mediaTypeOf(name), size: bytes.length, received: bytes.length, digest, hasPassword: false, told: madeFrom === null ? null : 'text', stated: null, parts: [], dataKey: null, givenBy: by,
      why: null, finding: null, lookedBy: null, addedAt: new Date(0), until: null, runId, caseId, field: null, reading: null, step, requestKey, newer: null, version, unlocked: null, template, madeFrom, holds: null, drawn, opened: null, aiMark, link: null,
    }
    if (last) last.newer = file.id
    this.all.push({ file, bytes })
    return { kind: 'written', file, isNew: true }
  }
}
