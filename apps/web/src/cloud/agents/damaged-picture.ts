/**
 * Whether a picture that was chosen does not open. Every browser draws these four kinds, so one that it cannot draw is damaged, or is
 * another kind of file under this name. Any other file, and a browser that cannot say, is not judged.
 */
const DRAWN: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export async function doesNotOpen(file: File, draw: ((file: File) => Promise<{ close(): void }>) | undefined = globalThis.createImageBitmap): Promise<boolean> {
  if (!DRAWN.has(file.type) || !draw) return false
  try {
    ;(await draw(file)).close()
    return false
  } catch (error) {
    // "The source image could not be decoded"; too little memory for a large picture is another error
    return error instanceof DOMException && (error.name === 'InvalidStateError' || error.name === 'EncodingError')
  }
}
