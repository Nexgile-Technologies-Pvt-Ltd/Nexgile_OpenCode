/**
 * A file card (`FileGalleryCard`) fed from the disk, as `LiveArtifactGalleryCard` feeds an artifact
 * card: an image gets a small preview made for the card (`readFilePreviewDataUrl`, PNG or JPEG),
 * else, for a format that cannot be resized here (WebP, GIF, SVG) and is small, the file itself; a
 * text file its first characters. A preview that cannot be read leaves the extension. Previews are
 * kept per path and change, so the Files row reading again does not read the files again.
 */

import * as React from 'react'
import {
  FileGalleryCard,
  fileExtensionLabel,
  filePreviewKind,
  IMAGE_FULL_READ_MAX_BYTES,
  TEXT_PREVIEW_CHARS,
} from '@nexgile/ui/artifacts'

/** The longest side of an image's preview: twice the card's width on a high-density screen. */
const IMAGE_PREVIEW_SIZE = 256
const CACHE_MAX = 120
const previews = new Map<string, Promise<string | undefined>>()

function remember(key: string, load: () => Promise<string | undefined>): Promise<string | undefined> {
  const known = previews.get(key)
  if (known) return known
  if (previews.size >= CACHE_MAX) previews.delete(previews.keys().next().value!)
  const promise = load().catch(() => undefined)
  previews.set(key, promise)
  return promise
}

async function imagePreview(path: string, sizeBytes: number | undefined): Promise<string | undefined> {
  try {
    return await window.electronAPI.readFilePreviewDataUrl(path, IMAGE_PREVIEW_SIZE)
  } catch {
    // Not decodable for a resize here: the browser draws the file itself, when it is small
    if (sizeBytes !== undefined && sizeBytes > IMAGE_FULL_READ_MAX_BYTES) return undefined
    return window.electronAPI.readFileDataUrl(path)
  }
}

async function textPreview(path: string): Promise<string | undefined> {
  const content = await window.electronAPI.readFile(path)
  return typeof content === 'string' ? content.slice(0, TEXT_PREVIEW_CHARS) : undefined
}

export function LiveFileGalleryCard({ path, name, sizeBytes, changedAt, when, title, label, onOpen, className }: {
  path: string
  name: string
  sizeBytes?: number
  /** When the file last changed: a newer copy reads its preview again. */
  changedAt?: number
  when: string
  title?: string
  label?: string
  onOpen?: () => void
  className?: string
}) {
  const kind = filePreviewKind(name, sizeBytes)
  const [loaded, setLoaded] = React.useState<{ key: string; value: string | undefined } | null>(null)
  const key = `${kind}\u0000${path}\u0000${changedAt ?? ''}`

  React.useEffect(() => {
    if (kind === 'other') return
    let stale = false
    remember(key, () => (kind === 'image' ? imagePreview(path, sizeBytes) : textPreview(path)))
      .then(value => { if (!stale) setLoaded({ key, value }) })
    return () => { stale = true }
  }, [key, kind, path, sizeBytes])

  const value = loaded?.key === key ? loaded.value : undefined
  const preview = kind === 'image'
    ? { kind: 'image' as const, src: value }
    : kind === 'text'
      ? { kind: 'text' as const, text: value }
      : { kind: 'other' as const }

  return (
    <FileGalleryCard
      name={name}
      preview={preview}
      extension={fileExtensionLabel(name)}
      when={when}
      title={title}
      label={label}
      onOpen={onOpen}
      className={className}
    />
  )
}
