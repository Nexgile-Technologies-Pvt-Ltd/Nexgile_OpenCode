/**
 * A picture as a model can look at it. A photo from a telephone has 3 to 15 MB and up to 50 million pixels, which is more than a model takes, and it lies on
 * its side: the telephone notes by how much to turn it, and a model is not told (the makers pass on nothing that stands beside the dots). So it is
 * turned and made smaller here, for each answer. Nothing is kept, and the person's file stays as it is.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { KNOWLEDGE_IMAGE_MAX_BYTES } from '@nexgile/platform-client/schemas/specs-knowledge'
import { imageInfo, type ImageInfo } from '@nexgile/file-readers/image-info'
import { turnOf } from '@nexgile/shared/utils/photo'
import { conversionPlaces } from '../ingest.ts'

/** The largest file that is opened for it: what a project takes as a picture. */
export const PICTURE_FILE_BYTES = KNOWLEDGE_IMAGE_MAX_BYTES
/** A larger one is not opened: as dots a PNG of this size takes 400 MB for a moment. */
const MOST_PIXELS = 100_000_000
/** The longer side of a picture that had to be changed. No maker of a model shows it more than 2,576 pixels; what is left after that is for larger type only. */
const SIDES = [2576, 1800, 1200] as const
/** A large picture takes its place alone, a usual one beside another. */
const PLACES = conversionPlaces(() => 2)
const LARGE_PIXELS = 25_000_000

const fits = ({ byteLength }: Uint8Array, { width, height }: ImageInfo): boolean =>
  byteLength <= SPECS_MCP_LIMITS.imageModelBytes && Math.max(width ?? 0, height ?? 0) <= SPECS_MCP_LIMITS.imageModelPixels

/** The picture itself when it is upright and small enough, or one that is; null for one that is too large even for that, or that cannot be opened. */
export async function pictureForModel(bytes: Uint8Array, info: ImageInfo): Promise<{ bytes: Uint8Array; info: ImageInfo; isChanged: boolean } | null> {
  if (fits(bytes, info) && turnOf(bytes) === 1) return { bytes, info, isChanged: false }
  const pixels = (info.width ?? 0) * (info.height ?? 0)
  if (pixels > MOST_PIXELS || bytes.byteLength > PICTURE_FILE_BYTES) return null
  const release = await PLACES.take({ large: pixels > LARGE_PIXELS })
  try {
    for (const side of SIDES) {
      // a drawing or a screen keeps its sharp lines where it can; a photo never fits as a PNG
      for (const as of info.contentType === 'image/jpeg' ? (['jpeg'] as const) : (['png', 'jpeg'] as const)) {
        const picture = new Bun.Image(bytes, { maxPixels: MOST_PIXELS }).resize(side, side, { fit: 'inside', withoutEnlargement: true })
        const made = await (as === 'png' ? picture.png() : picture.jpeg({ quality: 88 })).bytes()
        const now = imageInfo(made)
        if (now && fits(made, now)) return { bytes: made, info: now, isChanged: true }
      }
    }
    return null
  } catch {
    // its first bytes say what it is, and the rest is damaged: what fits is shown as it is, as it always was
    return fits(bytes, info) ? { bytes, info, isChanged: false } : null
  } finally {
    release()
  }
}
