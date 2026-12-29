/**
 * Whether a file that was chosen does not open. Every browser draws these four kinds of picture, so one that it cannot draw is damaged, or is
 * another kind of file under this name. A document of Word, Excel, PowerPoint or OpenDocument is a zip file, which ends with the list of its
 * parts: one without that end came only in part (QAL-1). Any other file, and a browser that cannot say, is not judged.
 */
const DRAWN: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const ZIPPED = /\.(docx|xlsx|pptx|odt|ods|odp)$/i
const ZIP_START = [0x50, 0x4b, 0x03, 0x04]
const ZIP_END = [0x50, 0x4b, 0x05, 0x06]
/** The end of a zip file: 22 bytes, and a comment of 65,535 at most. */
const ZIP_END_MAX = 22 + 65_535

export async function doesNotOpen(file: File, draw: ((file: File) => Promise<{ close(): void }>) | undefined = globalThis.createImageBitmap): Promise<boolean> {
  if (ZIPPED.test(file.name)) return isCutShort(file)
  if (!DRAWN.has(file.type) || !draw) return false
  try {
    ;(await draw(file)).close()
    return false
  } catch (error) {
    // "The source image could not be decoded"; too little memory for a large picture is another error
    return error instanceof DOMException && (error.name === 'InvalidStateError' || error.name === 'EncodingError')
  }
}

/** A file that does not begin like a zip file is not judged: a locked one of Office does not, and the server reads some others under such a name. */
async function isCutShort(file: File): Promise<boolean> {
  try {
    const start = new Uint8Array(await file.slice(0, ZIP_START.length).arrayBuffer())
    if (!ZIP_START.every((byte, i) => start[i] === byte)) return false
    const end = new Uint8Array(await file.slice(Math.max(0, file.size - ZIP_END_MAX)).arrayBuffer())
    for (let at = end.length - ZIP_END.length; at >= 0; at--) if (ZIP_END.every((byte, i) => end[at + i] === byte)) return false
    return true
  } catch {
    // deleted or changed on the disk since it was chosen: the upload says so
    return false
  }
}
