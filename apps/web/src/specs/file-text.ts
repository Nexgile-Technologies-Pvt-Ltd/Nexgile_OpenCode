/**
 * The text of a file that a person chose, read in the browser. `File.text()` takes every file for UTF-8 and puts a sign for each
 * letter with an accent that an old program wrote otherwise, without a word; here such a file is read as what it is.
 */
import { bytesOf } from '../host/files/file-gone'

/** Null for a file that is no text. Throws `FileGone`. What tells the encodings apart is loaded for the first file that needs it. */
export async function fileText(file: Blob, { isPage = false }: { isPage?: boolean } = {}): Promise<string | null> {
  const bytes = await bytesOf(file)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    const { decodeText } = await import('@nexgile/file-readers/encoding')
    try {
      text = decodeText(bytes, { isPage }).text
    } catch {
      return null
    }
    // it has bytes that are no letter in what it says or seems to be written in
    if (text.includes('\ufffd')) return null
    // the page says what it was written in, and from here on it is UTF-8
    if (isPage) text = text.replace(/(<meta\b[^>]*?\bcharset\s*=\s*["']?\s*)[\w:.-]+/i, '$1utf-8')
  }
  return text.includes('\u0000') ? null : text
}
