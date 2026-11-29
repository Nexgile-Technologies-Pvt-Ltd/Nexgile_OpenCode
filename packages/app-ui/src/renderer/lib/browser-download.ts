/**
 * "Save as…" in a browser (WEB-02 step 5): the file is downloaded where the browser puts
 * downloads, under the name the app suggests. Used where a page has no save dialog: a creation's
 * "Open in browser" tab (`artifact-web.tsx`) and the web app's host (apps/web). The answer's
 * `filePath` is that name: a browser tells a page no path. WEB-09 and WEB-14 reuse it.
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
  const url = env.createObjectURL(new Blob([saveTextFileBytes(options) as BlobPart]))
  try {
    const link = env.document.createElement('a')
    link.href = url
    link.download = options.defaultFileName
    link.rel = 'noopener'
    env.document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    env.setTimeout(() => env.revokeObjectURL(url), DOWNLOAD_URL_KEPT_MS)
  }
  return { filePath: options.defaultFileName }
}
