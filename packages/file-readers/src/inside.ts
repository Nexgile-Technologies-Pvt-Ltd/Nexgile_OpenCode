/**
 * The files inside of a file from outside (FIL-3): in a zip archive, and attached to a saved email or to a PDF. Each has its way, such as
 * `claim.zip/photos/1.jpg`, and a place by which it is opened again. An archive in an archive is opened, and a third one in it refuses all.
 * What is attached to an email or a PDF stands for itself: an archive that nobody may open does not hide what the email says.
 */
import { ARCHIVE_LIMITS, type ArchiveFile, type ArchiveRefusal, ArchiveRefused, filesOfArchive, unpacked } from './archive.ts'
import { type FileBytes, wholeOf } from './bytes.ts'
import { isMessageType, type MessageContentType } from './file-types.ts'
import { attachedFiles, type AttachmentRules } from './message-parts.ts'
import { mayHoldFiles } from './pdf-signs.ts'

export const ZIP = 'application/zip'
const PDF = 'application/pdf'
export type ContainerType = typeof ZIP | typeof PDF | MessageContentType
/** Files can be in it. Most PDFs have none. */
export const isContainer = (type: string): type is ContainerType => type === ZIP || type === PDF || isMessageType(type)

/**
 * - `password`: it is locked with one
 * - `damaged`: what comes out is not what the list of the archive says
 * - `other_way`: packed in a way that nothing here unpacks, or it is only a pointer to a file
 * - `too_large`: alone it is larger than one file may be
 * - `too_deep`: attached to an email that is attached to an email, and so on
 * - `archive_…`: an archive that is attached to the email or the PDF, and that is refused as a whole
 */
export type WhyNotOpened = 'password' | 'damaged' | 'other_way' | 'too_large' | 'too_deep' | ArchiveRefusal

export interface FileInside {
  /** Its way, with `/` between the folders and behind an archive or an email in which it lies. */
  name: string
  /** For `open`: its number in each archive or email on the way to it. */
  at: number[]
  /** What it is, as `kindOf` says. */
  type: string
  size: number
  /** Null: it can be opened. */
  why: WhyNotOpened | null
}

/** An email can hold an email, which holds an email: so many steps are gone. */
const MOST_STEPS = 6

export interface Container {
  files: ReadonlyArray<{ name: string; size: number; why: 'password' | 'other_way' | 'too_large' | null }>
  bytesOf(index: number): Uint8Array
  /** Gives back what it holds. */
  close?(): void
}

/** Throws `ArchiveRefused` when all files in the PDF have more than `left` bytes. */
export type OpenPdf = (bytes: FileBytes, left: number) => Promise<Container>

const EMPTY: Container = { files: [], bytesOf: () => { throw new TypeError('no file lies in this one') } }

export class Inside {
  /** Those on the way to the file that was opened last. */
  private readonly opened = new Map<string, Container>()
  private left: number = ARCHIVE_LIMITS.allBytes
  private count = 0
  private lookAt: ((file: FileInside, bytes: Uint8Array) => Promise<void>) | undefined

  /**
   * `kindOf`: what a file is by its bytes, and by its name where they do not say it. `openPdf` (`insidePdf` of `pdf-attached.ts`): without it, a PDF is a
   * file like any other. It is not imported here, since a page in a browser opens archives with this file too. `rules`: as in `AttachmentRules`.
   */
  constructor(
    private readonly bytes: FileBytes, private readonly type: ContainerType, private readonly kindOf: (bytes: Uint8Array, name: string) => Promise<string>, private readonly openPdf?: OpenPdf,
    private readonly rules: Pick<AttachmentRules, 'picturesShown'> = {},
  ) {}

  /** All of them, in the order of their archive. Throws `ArchiveRefused` when nothing of it may be read, and another error when it is damaged. `look`: gets each one that can be opened. */
  async list(look?: (file: FileInside, bytes: Uint8Array) => Promise<void>): Promise<FileInside[]> {
    const files: FileInside[] = []
    this.lookAt = look
    this.left = this.bytes.length + ARCHIVE_LIMITS.allBytes
    this.count = 0
    const container = await this.container(this.bytes, this.type)
    try {
      await this.walk(container, '', [], this.type === ZIP ? 1 : 0, files)
    } finally {
      container.close?.()
    }
    return files
  }

  /** `at`: from the list. Nothing: the file itself. */
  async open(at: readonly number[]): Promise<{ bytes: Uint8Array; type: string }> {
    let [bytes, type]: [FileBytes, string] = [this.bytes, this.type]
    for (const [step, index] of at.entries()) {
      const key = at.slice(0, step).join('.')
      let container = this.opened.get(key)
      if (!container) {
        if (!isContainer(type)) throw new TypeError('no file lies in this one')
        for (const [other, done] of this.opened) {
          if (key.startsWith(other)) continue
          this.opened.delete(other)
          done.close?.()
        }
        this.opened.set(key, (container = await this.container(bytes, type)))
      }
      const own = container.bytesOf(index)
      bytes = own
      type = await this.kindOf(own, container.files[index]!.name)
    }
    return { bytes: wholeOf(bytes), type }
  }

  private async container(bytes: FileBytes, type: ContainerType, left?: number): Promise<Container> {
    if (type === ZIP) {
      const files: ArchiveFile[] = filesOfArchive(bytes, left)
      return { files, bytesOf: (index) => unpacked(bytes, files[index]!) }
    }
    if (type === PDF) return this.openPdf && mayHoldFiles(bytes) ? this.openPdf(bytes, left ?? ARCHIVE_LIMITS.allBytes) : EMPTY
    const files = await attachedFiles(bytes, type, { ...this.rules, typeOf: () => 'file', max: Infinity })
    return { files: files.map(({ name, bytes: { byteLength: size } }) => ({ name, size, why: null })), bytesOf: (index) => files[index]!.bytes }
  }

  private async walk(container: Container, way: string, at: readonly number[], archives: number, into: FileInside[]): Promise<void> {
    this.count += container.files.length
    if (this.count > ARCHIVE_LIMITS.lines) throw new ArchiveRefused('archive_size')
    for (const [index, { name: own, size, why }] of container.files.entries()) {
      const file: FileInside = { name: `${way}${own}`, at: [...at, index], type: '', size, why: why ?? (size > ARCHIVE_LIMITS.fileBytes ? 'too_large' : at.length >= MOST_STEPS ? 'too_deep' : null) }
      if (file.why !== null) into.push(file)
      else if (archives === 0) await this.lookAttached(container, file, into)
      else await this.look(container, file, archives, into)
    }
  }

  private async look(container: Container, file: FileInside, archives: number, into: FileInside[]): Promise<void> {
    let bytes: Uint8Array
    try {
      bytes = container.bytesOf(file.at.at(-1)!)
    } catch {
      into.push({ ...file, why: 'damaged' })
      return
    }
    const type = await this.kindOf(bytes, file.name)
    const isArchive = type === ZIP
    if (isArchive && archives >= ARCHIVE_LIMITS.depth) throw new ArchiveRefused('archive_depth')
    // an archive says nothing by itself, and an email or a PDF does
    if (!isArchive) {
      const found = { ...file, type }
      await this.lookAt?.(found, bytes)
      into.push(found)
    }
    if (!isContainer(type)) return
    let inner: Container
    try {
      inner = await this.container(bytes, type, this.left)
    } catch (error) {
      if (error instanceof ArchiveRefused) throw error
      // who reads the email or the PDF finds the same
      if (isArchive) into.push({ ...file, type, why: 'damaged' })
      return
    }
    // what an email holds is no larger than the email
    if (!isMessageType(type)) this.left -= inner.files.reduce((sum, { size }) => sum + size, 0)
    try {
      await this.walk(inner, `${file.name}/`, file.at, archives + (isArchive ? 1 : 0), into)
    } finally {
      inner.close?.()
    }
  }

  /** What has been unpacked counts for the others all the same. */
  private async lookAttached(container: Container, file: FileInside, into: FileInside[]): Promise<void> {
    const found: FileInside[] = []
    try {
      await this.look(container, file, 0, found)
      into.push(...found)
    } catch (error) {
      if (!(error instanceof ArchiveRefused)) throw error
      into.push({ ...file, why: error.code })
    }
  }
}
