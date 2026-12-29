/**
 * The file that a person chose went away before it was read: it was deleted, renamed or saved anew, or its disk was taken out. A browser
 * keeps only a handle to a chosen file, and each way of reading one fails with words of its own. To try again alone never helps; the
 * person has to choose the file again.
 */
export class FileGone extends Error {
  constructor(options?: ErrorOptions) {
    super('The file could not be read', options)
    this.name = 'FileGone'
  }
}

/** The bytes of a chosen file, or of a part of it, as it is now. */
export async function bytesOf(file: Pick<Blob, 'arrayBuffer'>): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await file.arrayBuffer())
  } catch (cause) {
    throw new FileGone({ cause })
  }
}
