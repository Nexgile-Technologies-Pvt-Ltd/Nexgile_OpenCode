/** Opens, turns, cleans and shrinks a photo in the browser (`photos.ts` says why, and loads this with the first picture). */
import { imageInfo } from '@nexgile/file-readers/image-info'
import { isHeic, withoutPlace } from '@nexgile/shared/utils/photo'
import { inBrowser, smallerPicture, type PhotoTools } from '@nexgile/ui/smaller-photo'
import { bytesOf } from './file-gone'
import type { PhotoReply, PhotoRequest } from './photo-worker'
import { becomesJpeg, PhotoUnreadable, type PhotoLimits } from './photos'
import type { UploadFile } from './signed-request'

const ENDINGS: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp' }
const withEnding = (name: string, type: string): string => `${name.trim().replace(/\.[a-z0-9]{1,5}$/i, '') || 'photo'}.${ENDINGS[type] ?? 'jpg'}`

/** Safari opens the photo of an iPhone itself. */
const iphoneTools: PhotoTools = { ...inBrowser, open: (file) => createImageBitmap(file).catch(() => openedByLibheif(file)) }

/** What opens the photo did not come over the network. Nothing is wrong with the photo, and a second try helps. */
class ProgramMissing extends Error {
  constructor() {
    super('The program that opens the photo did not load')
    this.name = 'ProgramMissing'
  }
}

/** One worker for each photo: it takes up to 400 MB for a moment, which the browser gets back with its end. */
let before: Promise<unknown> = Promise.resolve()
function openedByLibheif(file: Blob): Promise<ImageBitmap> {
  const opened = before.then(async () => {
    const { default: libheif } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs?url')
    return new Promise<ImageBitmap>((resolve, reject) => {
      const worker = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module', name: 'photo' })
      const end = (then: () => void) => {
        worker.terminate()
        then()
      }
      worker.onmessage = ({ data }: MessageEvent<PhotoReply>) => end(() => ('picture' in data ? resolve(data.picture) : reject(data.failed === 'photo' ? new PhotoUnreadable() : new ProgramMissing())))
      worker.onerror = () => end(() => reject(new ProgramMissing()))
      worker.postMessage({ file, libheif: new URL(libheif, location.href).href } satisfies PhotoRequest)
    })
  })
  before = opened.catch(() => {})
  return opened
}

/** Whether a picture moves. It is not made smaller, because one still picture would be left of it. */
function moves(bytes: Uint8Array, type: string): boolean {
  const has = (word: string, until: number) => {
    const head = bytes.subarray(0, until)
    for (let at = head.indexOf(word.charCodeAt(0)); at !== -1; at = head.indexOf(word.charCodeAt(0), at + 1)) if ([...word].every((letter, i) => head[at + i] === letter.charCodeAt(0))) return true
    return false
  }
  return type === 'image/gif' || (type === 'image/webp' && has('ANIM', 4096)) || (type === 'image/png' && has('acTL', 4096))
}

/** The file as it goes out; `said` is its type by what the browser or its name says. */
export async function madeReady(file: UploadFile, said: string, limits: PhotoLimits, by?: PhotoTools): Promise<UploadFile> {
  const bytes = await bytesOf(file.slice())
  const lastModified = file instanceof File ? file.lastModified : Date.now()
  const info = imageInfo(bytes)
  // an iPhone's photo that was sent by mail is often called .jpg, and a JPEG is called .heic by whoever renamed it: the bytes decide
  if (isHeic(bytes) || (!info && becomesJpeg(said))) {
    const jpeg = await smallerPicture(file.slice(), limits, { by: by ?? iphoneTools, from: 'image/jpeg' }).catch((error: unknown) => {
      if (error instanceof ProgramMissing) throw error
      return null
    })
    if (!jpeg) throw new PhotoUnreadable()
    return new File([jpeg], withEnding(file.name, jpeg.type), { type: jpeg.type, lastModified })
  }
  if (!info) return file
  const plain = withoutPlace(bytes)
  const [width, height] = [info.width ?? 0, info.height ?? 0]
  const isFitting = plain.length <= limits.bytes && Math.max(width, height) <= (limits.side ?? Infinity) && width * height <= (limits.pixels ?? Infinity)
  const less = isFitting || (moves(bytes, info.contentType) && !limits.isStill) ? null : await smallerPicture(new Blob([plain], { type: info.contentType }), limits, by ? { by } : {}).catch(() => null)
  if (less) return new File([less], withEnding(file.name, less.type), { type: less.type, lastModified })
  if (plain === bytes && !becomesJpeg(said)) return file
  return new File([plain], becomesJpeg(said) ? withEnding(file.name, info.contentType) : file.name, { type: info.contentType, lastModified })
}
