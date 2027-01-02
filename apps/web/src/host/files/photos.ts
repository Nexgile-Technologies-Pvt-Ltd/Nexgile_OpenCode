/**
 * A photo as it can be sent. Telephones save large files (3 to 15 MB, up to 50 million dots), iPhones in a format that few browsers and no model
 * open, and each photo says where it was taken, to within a few metres. So whatever takes pictures asks `photoToSend` for the file that goes out:
 *
 * - The place, the owner, the number of the camera and the short film behind a photo never leave the person's computer. The picture itself stays byte
 *   for byte, and so do which way up it is and when it was taken (`withoutPlace`).
 * - HEIC (iPhones) and AVIF become a JPEG. Safari opens HEIC itself. Everywhere else libheif does, in a worker. It is loaded for such a photo only,
 *   and it stays a file of its own that is never put into ours (docs/legal/third-party-terms.md).
 * - One that is larger than the place takes is made smaller, so that nobody has to do that by hand.
 *
 * What is no picture, and a picture with nothing to change, goes as it is.
 */
import type { PhotoTools, PictureLimits } from '@nexgile/ui/smaller-photo'
import type { UploadFile } from './signed-request'

export interface PhotoLimits extends PictureLimits {
  /** One still picture of a moving one is enough: it is only looked at. */
  isStill?: boolean
}

/** The photo is in a format of telephones, and it cannot be opened: it is damaged, or the browser lets no program open it. */
export class PhotoUnreadable extends Error {
  constructor() {
    super('The photo could not be opened')
    this.name = 'PhotoUnreadable'
  }
}

/** A larger file is not opened: no telephone saves one, and it would fill the memory of the page. */
const OPENED_MAX_BYTES = 80 * 1024 * 1024

const PICTURES: Readonly<Record<string, string>> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heic', hif: 'image/heic', avif: 'image/avif' }
/** Names that systems give to the same types. */
const SAME: Readonly<Record<string, string>> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-png': 'image/png', 'image/heif': 'image/heic', 'image/heic-sequence': 'image/heic', 'image/heif-sequence': 'image/heic' }

/** The type of a picture by what the browser says of it or, when it says nothing, by its name. Windows knows no HEIC. Null: it is none of these. */
export function pictureType({ name, type }: { name: string; type?: string }): string | null {
  const declared = (type ?? '').split(';')[0]!.trim().toLowerCase()
  const said = SAME[declared] ?? declared
  if (Object.values(PICTURES).includes(said)) return said
  if (said !== '' && said !== 'application/octet-stream') return null
  const ending = /\.([a-z0-9]{2,4})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(PICTURES, ending) ? PICTURES[ending]! : null
}

export const becomesJpeg = (type: string | null): boolean => type === 'image/heic' || type === 'image/avif'

/** The name and the type with which a picked file is going to be sent, before anything of it is read. */
export function sentAs(file: { name: string; type?: string }): { name: string; type: string } {
  return becomesJpeg(pictureType(file)) ? { name: `${file.name.trim().replace(/\.[a-z0-9]{1,5}$/i, '') || 'photo'}.jpg`, type: 'image/jpeg' } : { name: file.name, type: file.type ?? '' }
}

/** Whether a file of this size is worth looking at although the place takes less: a photo is made smaller first. */
export const canBecomeSmaller = (file: { name: string; type?: string; size: number }): boolean => pictureType(file) !== null && file.size <= OPENED_MAX_BYTES

/**
 * The endings of photos for the `accept` of a file picker. Not in Safari: it opens such photos for us as JPEG, and where a page says that it takes HEIC
 * it turns JPEG files into HEIC (https://developer.apple.com/forums/thread/743049).
 */
export function photoEndings(isSafari = /^Apple/.test((globalThis.navigator as Navigator | undefined)?.vendor ?? '')): string {
  return isSafari ? '' : ',.heic,.heif,.avif'
}

/** The same file answers the same bytes, so that a second try sends what the first one began. */
const READY = new WeakMap<object, Map<number, Promise<UploadFile>>>()

/**
 * The file to send in place of this one. It is the file itself when it is no picture, or when there is nothing to change. One that cannot be made small
 * enough comes back as it is, and the place says that it is too large. What opens pictures is loaded with the first one.
 */
export function photoToSend<F extends UploadFile>(file: F, limits: PhotoLimits, by?: PhotoTools): Promise<F | File> {
  const type = pictureType(file)
  if (type === null || file.size === 0 || file.size > OPENED_MAX_BYTES) return Promise.resolve(file)
  const known = READY.get(file) ?? new Map<number, Promise<UploadFile>>()
  READY.set(file, known)
  const ready = known.get(limits.bytes) ?? import('./photo-maker').then(({ madeReady }) => madeReady(file, type, limits, by))
  known.set(limits.bytes, ready)
  // a second try looks again: the file may be there again, or the network over which the program is loaded
  ready.catch(() => known.delete(limits.bytes))
  return ready as Promise<F | File>
}
