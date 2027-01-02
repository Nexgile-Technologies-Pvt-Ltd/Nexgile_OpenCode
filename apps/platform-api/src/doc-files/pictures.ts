/**
 * Pictures for a file (SGN-3), from the bytes of a document's attachments. Word and PDF take PNG and JPEG everywhere;
 * WebP and GIF become PNG (a GIF's first frame, as printed). A photo that says it lies on its side is turned, because not
 * every reader does it. A very large one is made smaller: 2,000 pixels are more than a page prints.
 */
import { imageInfo } from '@nexgile/file-readers/image-info'
import { turnOf } from '@nexgile/shared/utils/photo'

export interface Picture {
  bytes: Uint8Array
  extension: 'png' | 'jpeg'
  /** Its size in the file, in pixels at 96 to the inch. */
  width: number
  height: number
}

export const PICTURE_LIMITS = {
  /** A picture that unpacks to more is left out. */
  pixels: 50_000_000,
  /** The longest side after making it smaller. */
  side: 2000,
} as const

/** The picture as a file takes it, or null when its bytes are no picture that can be read. */
export async function pictureOf(bytes: Uint8Array): Promise<Picture | null> {
  const info = imageInfo(bytes)
  if (!info) return null
  try {
    const { width, height } = await new Bun.Image(bytes, { maxPixels: PICTURE_LIMITS.pixels }).metadata()
    const small = Math.max(width, height) <= PICTURE_LIMITS.side
    const isJpeg = info.contentType === 'image/jpeg'
    if (small && (info.contentType === 'image/png' || (isJpeg && turnOf(bytes) === 1))) {
      // a file that ends too early still says its size: a PDF with it would not be made at all
      await new Bun.Image(bytes, { maxPixels: PICTURE_LIMITS.pixels }).resize(8, 8, { fit: 'inside' }).png().bytes()
      return { bytes, extension: isJpeg ? 'jpeg' : 'png', width, height }
    }
    const image = new Bun.Image(bytes, { maxPixels: PICTURE_LIMITS.pixels })
    if (!small) image.resize(PICTURE_LIMITS.side, PICTURE_LIMITS.side, { fit: 'inside', withoutEnlargement: true })
    const out = await (isJpeg ? image.jpeg({ quality: 88 }) : image.png()).bytes()
    const size = await new Bun.Image(out).metadata()
    // it is as large on the page as the original would be, which the page then limits
    const scale = Math.max(width, height) / Math.max(size.width, size.height)
    return { bytes: out, extension: isJpeg ? 'jpeg' : 'png', width: Math.round(size.width * scale), height: Math.round(size.height * scale) }
  } catch {
    return null
  }
}
