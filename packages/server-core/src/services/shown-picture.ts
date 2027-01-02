/**
 * A picture as a model and a page can show it. Both take PNG, JPEG, GIF and WebP; people also have the logo as SVG, the scan of three pages as one TIFF file, a bitmap,
 * an icon and an AVIF from the web. Such a one was refused with the words of a library, or left out without a word (#2305).
 */
import { bitmapAsPng, iconAsPng } from '@nexgile/file-readers/bitmap'
import { imageInfo, type ImageInfo } from '@nexgile/file-readers/image-info'
import { createLogger } from '@nexgile/shared/utils'
import { decodeHeicToJpeg, isHeicBuffer } from './heic'

const log = createLogger('shown-picture')

/** So many pages of a scan become pictures; the file itself has the others. */
export const SHOWN_PAGES_MAX = 20
/** The longest side of a further page, as of each picture that a model is shown (`IMAGE_LIMITS.OPTIMAL_EDGE`). */
const PAGE_EDGE = 1568
/** A drawing of lines has no size of its own: one of 24 dots is an icon that nobody could recognise. */
const DRAWN_EDGE = 1024

export interface ShownPicture {
  /** The picture itself where it can be shown as it is, else one that is made of it. Of several pages the first. */
  bytes: Buffer
  mimeType: ImageInfo['contentType']
  /** The pages after the first */
  morePages: Buffer[]
}

/** What the bytes are, whatever the name says; null for none of the four kinds that can be shown. */
export const shownKindOf = (bytes: Uint8Array): ImageInfo['contentType'] | null => imageInfo(bytes)?.contentType ?? null

/** Null: nothing here can show it, or it is no picture. */
export async function pictureAsShown(given: Buffer): Promise<ShownPicture | null> {
  const made = (bytes: Uint8Array, morePages: Buffer[] = []): ShownPicture | null => {
    const mimeType = shownKindOf(bytes)
    return mimeType && { bytes: Buffer.from(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength), mimeType, morePages }
  }
  if (shownKindOf(given)) return made(given)
  try {
    if (isHeicBuffer(given)) return made(await decodeHeicToJpeg(given))
    const plain = bitmapAsPng(given) ?? iconAsPng(given)
    return plain ? made(plain) : await drawn(given, made)
  } catch (error) {
    log.info(`A picture could not be shown: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

async function drawn(given: Buffer, made: (first: Buffer, more: Buffer[]) => ShownPicture | null): Promise<ShownPicture | null> {
  const sharp = (await import('sharp')).default
  const { format, pages = 1 } = await sharp(given).metadata()
  const asPng = (page: number, edge?: number, isSmallerOnly = true): Promise<Buffer> => {
    const picture = sharp(given, { page }).autoOrient()
    return (edge ? picture.resize(edge, edge, { fit: 'inside', withoutEnlargement: isSmallerOnly }) : picture).toColourspace('srgb').png().toBuffer()
  }
  if (format === 'svg') return made(await asPng(0, DRAWN_EDGE, false), [])
  const more: Buffer[] = []
  // only a TIFF has pages; what others have several of are the pictures of a film
  if (format === 'tiff') for (let page = 1; page < Math.min(pages, SHOWN_PAGES_MAX); page++) more.push(await asPng(page, PAGE_EDGE))
  return made(await asPng(0), more)
}
