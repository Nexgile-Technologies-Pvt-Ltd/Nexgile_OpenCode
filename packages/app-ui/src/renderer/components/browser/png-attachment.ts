import type { FileAttachment } from '../../../shared/types'

/** A PNG for the chat composer, with the thumbnail the composer shows. */
export async function pngAttachment(name: string, base64: string): Promise<FileAttachment> {
  let thumbnailBase64: string | undefined
  try {
    thumbnailBase64 = (await window.electronAPI.generateThumbnail(base64, 'image/png')) ?? undefined
  } catch {
    // Optional, as for a pasted picture
  }
  return { type: 'image', path: name, name, mimeType: 'image/png', base64, size: Math.floor(base64.length * 3 / 4), thumbnailBase64 }
}
