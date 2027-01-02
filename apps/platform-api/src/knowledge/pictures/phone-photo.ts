/**
 * The photo of an iPhone (HEIC) as a JPEG, which every browser and every model opens: upright, and with nothing of the file but its dots. Where a
 * person chooses a photo in the web app, their browser does this (`apps/web/src/host/files/photos.ts`); here it is done for the photos that come with an email.
 *
 * `jpegOfPhoto` runs in the converter's process only (`../ingest-worker.ts`): it opens bytes that anybody can have made up.
 */
import { isHeic } from '@nexgile/shared/utils/photo'

/** What the converter is asked for with such a photo, as its only page. */
export const PHOTO_TYPE = 'image/heic'
export const PHOTO_KEY = 'page-1'
/** The longer side: a photo of 12 million dots keeps all of them. */
const PHOTO_SIDE = 4096

/** By its name; what is in the file says it for sure. */
export const isPhotoName = (name: string): boolean => /\.hei[cf]$/i.test(name.trim())
export const isPhonePhoto = isHeic

/** `IMG_0001.jpg` for `IMG_0001.HEIC`. */
export const jpegName = (name: string): string => (/\.jpe?g$/i.test(name) ? name : `${name.trim().replace(/\.hei[cf]$/i, '')}.jpg`)

/** Throws for a photo that is damaged or has more than 80 million dots. */
export async function jpegOfPhoto(bytes: Uint8Array): Promise<Uint8Array> {
  const [{ showPicture }, { tidy }] = await Promise.all([import('@nexgile/text-recognition/show'), import('@nexgile/text-recognition/tidy')])
  const { bytes: jpeg } = await showPicture(bytes, 1, { mostSide: PHOTO_SIDE, as: 'jpeg' })
  // an email can bring many of them
  tidy()
  return jpeg
}
