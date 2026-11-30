/**
 * The small picture of a file (WEB-09): on the desktop the app's `thumbnail://` protocol, as before;
 * where the host has no local folders (the web app) a PNG the runner draws at the size asked
 * (`readFilePreviewDataUrl`, made by its image processor), fetched once and kept for the page's
 * life per path, size and change time (`file:stat`'s `mtimeMs`), at most `MAX_THUMBNAILS` of them.
 * A picture the runner cannot draw (a missing file, no image processor, a folder) gives `null`, so
 * the caller keeps its icon, as on a failed load today. A web page never asks for `thumbnail://`.
 *
 * The runner's answer is used only when it is a base64 image data URL, and it is only ever drawn in
 * an `<img>`, so an SVG the agent wrote (rasterised by the runner) runs no script.
 */
import { useEffect, useState } from 'react'
import type { FileStat } from '@nexgile/shared/protocol'
import { peekAppHost } from '@/host'

/** How many pictures one page keeps; the least recently used one goes first. */
export const MAX_THUMBNAILS = 500

/** The desktop's address for a file's thumbnail. */
export function thumbnailProtocolUrl(path: string): string {
  return `thumbnail://thumb/${encodeURIComponent(path)}`
}

/** What the cache asks the host: the file's change time, then its picture. */
export interface ThumbnailReader {
  statFile(path: string): Promise<FileStat>
  readFilePreviewDataUrl(path: string, maxSize?: number): Promise<string>
}

export interface ThumbnailCache {
  /** The file's picture as a data URL, or `null` when the runner cannot draw it. */
  load(path: string, sizePx: number): Promise<string | null>
  /** How many pictures (or reads in flight) are kept. */
  readonly size: number
  clear(): void
}

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]*$/

export function createThumbnailCache(reader: () => ThumbnailReader, max = MAX_THUMBNAILS): ThumbnailCache {
  // Key → the picture (a promise, so two rows asking at once make one read). Map order is use order.
  const entries = new Map<string, Promise<string | null>>()
  // path and size → the key last used for them, so a changed file's old picture is dropped at once
  const latest = new Map<string, string>()

  const forget = (key: string) => {
    entries.delete(key)
    for (const [slot, value] of latest) if (value === key) latest.delete(slot)
  }

  return {
    async load(path, sizePx) {
      const api = reader()
      // A runner without `file:stat` (older) or a path it refuses: no change time, so the picture
      // is kept until the page reloads; the read below says whether there is one.
      const stat = await api.statFile(path).catch(() => null)
      if (stat && stat.kind !== 'file') return null
      const slot = `${sizePx}\u0000${path}`
      const key = `${slot}\u0000${stat?.mtimeMs ?? 'unknown'}`
      const previous = latest.get(slot)
      if (previous && previous !== key) entries.delete(previous)
      latest.set(slot, key)

      const cached = entries.get(key)
      if (cached) {
        entries.delete(key)
        entries.set(key, cached)
        return cached
      }
      const pending = api.readFilePreviewDataUrl(path, sizePx).then(
        url => (typeof url === 'string' && IMAGE_DATA_URL.test(url) ? url : null),
        () => null,
      )
      entries.set(key, pending)
      while (entries.size > max) forget(entries.keys().next().value as string)
      const url = await pending
      // A failure is not kept: the next row that shows the file asks again
      if (url === null && entries.get(key) === pending) forget(key)
      return url
    },
    get size() {
      return entries.size
    },
    clear() {
      entries.clear()
      latest.clear()
    },
  }
}

/**
 * Whether thumbnails come from the runner (a host without local folders, the web app). False before
 * a host is installed, as on the desktop; the host never changes once installed.
 */
export function thumbnailsFromRunner(): boolean {
  return peekAppHost()?.capabilities.localFolders === false
}

/** The page's pictures, read through the installed host's API. */
export const fileThumbnails = createThumbnailCache(() => window.electronAPI)

/**
 * A file's thumbnail address for an `<img>`: `thumbnail://` on the desktop, at once; on the web the
 * runner's picture once it arrives, `null` until then and when there is none. `null` for no path.
 */
export function useFileThumbnail(path: string | null | undefined, sizePx: number): string | null {
  const localFolders = !thumbnailsFromRunner()
  const [loaded, setLoaded] = useState<{ path: string; sizePx: number; url: string | null } | null>(null)

  useEffect(() => {
    if (localFolders || !path) return
    let cancelled = false
    void fileThumbnails.load(path, sizePx).then(url => {
      if (!cancelled) setLoaded({ path, sizePx, url })
    })
    return () => { cancelled = true }
  }, [localFolders, path, sizePx])

  if (!path) return null
  if (localFolders) return thumbnailProtocolUrl(path)
  return loaded && loaded.path === path && loaded.sizePx === sizePx ? loaded.url : null
}
