/**
 * "Save as…" in a browser (WEB-02 step 5): the file is downloaded where the browser puts
 * downloads, under the name the app suggests. Used where a page has no save dialog: a creation's
 * "Open in browser" tab (`artifact-web.tsx`) and the web app's host (apps/web). The answer's
 * `filePath` is that name: a browser tells a page no path. WEB-09 (`downloadBytes`) and WEB-14 reuse it.
 */
import type { SaveTextFileOptions } from '../../shared/types'

/** The bytes of a "Save as" (`encoding: 'base64'` is a binary file's bytes, else UTF-8 text). */
export function saveTextFileBytes(options: Pick<SaveTextFileOptions, 'content' | 'encoding'>): Uint8Array {
  if (options.encoding === 'base64') return Uint8Array.from(atob(options.content), ch => ch.charCodeAt(0))
  return new TextEncoder().encode(options.content)
}

/** What a download needs from the page (a test passes its own). */
export interface DownloadEnvironment {
  document: Pick<Document, 'createElement' | 'body'>
  createObjectURL(blob: Blob): string
  revokeObjectURL(url: string): void
  setTimeout(callback: () => void, ms: number): unknown
}

function pageEnvironment(): DownloadEnvironment {
  return {
    document,
    createObjectURL: blob => URL.createObjectURL(blob),
    revokeObjectURL: url => URL.revokeObjectURL(url),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
  }
}

/** The address is let go of a minute after the click, once the browser has taken the bytes. */
export const DOWNLOAD_URL_KEPT_MS = 60_000

export function downloadTextFile(options: SaveTextFileOptions, env: DownloadEnvironment = pageEnvironment()): { filePath: string } {
  // No type, as before WEB-09: the browser names and saves it by the download name
  return downloadBytes(saveTextFileBytes(options), options.defaultFileName, '', env)
}

/**
 * Downloads bytes under a name (WEB-09: a runner file, a creation's export, a printed PDF). The
 * type defaults to `application/octet-stream`, so the browser saves the file and never opens it
 * in the app's origin. The bytes must all be here: a read that failed never reaches this, so no
 * partial file is saved.
 */
export function downloadBytes(bytes: Uint8Array, fileName: string, type = 'application/octet-stream', env: DownloadEnvironment = pageEnvironment()): { filePath: string } {
  const url = env.createObjectURL(new Blob([bytes as BlobPart], { type }))
  try {
    const link = env.document.createElement('a')
    link.href = url
    link.download = fileName
    link.rel = 'noopener'
    env.document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    env.setTimeout(() => env.revokeObjectURL(url), DOWNLOAD_URL_KEPT_MS)
  }
  return { filePath: fileName }
}
