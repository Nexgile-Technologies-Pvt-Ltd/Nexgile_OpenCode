/**
 * The photo of a telephone is often larger than a place takes: 12 to 200 million dots, up to 40 MB. Instead of asking people to make it smaller, the
 * browser does, and it turns it upright on the way.
 */

/** The longer side of a picture that was made smaller: words on a whiteboard can still be read. */
const SIDES = [6000, 4500, 3500, 2500, 1600] as const

/** The size of a picture whose longer side is at most `side`. */
function fitted(width: number, height: number, side: number): { width: number; height: number } {
  const by = Math.min(1, side / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }
}

interface OpenedPicture {
  width: number
  height: number
  close(): void
}

/** What the browser does with a picture (tests pass their own). */
export interface PhotoTools {
  open(file: Blob): Promise<OpenedPicture>
  write(of: OpenedPicture, to: { width: number; height: number }, type: 'image/png' | 'image/jpeg'): Promise<Blob | null>
}

/** What a place takes. */
export interface PictureLimits {
  bytes: number
  /** Of the longer side. */
  side?: number
  pixels?: number
}

/** How a browser does it. It reads which way up a photo is by itself. */
export const inBrowser: PhotoTools = {
  open: (file) => createImageBitmap(file),
  async write(of, { width, height }, type) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pen = canvas.getContext('2d')
    if (!pen) return null
    if (type === 'image/jpeg') {
      pen.fillStyle = '#fff'
      pen.fillRect(0, 0, width, height)
    }
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(of as unknown as ImageBitmap, 0, 0, width, height)
    return new Promise((done) => canvas.toBlob(done, type, 0.9))
  },
}

/** The picture as large as the place takes it, step by step. Null: no step is small enough. */
export async function smallerPicture(file: Blob, limits: PictureLimits, { by = inBrowser, from = file.type }: { by?: PhotoTools; from?: string } = {}): Promise<Blob | null> {
  const picture = await by.open(file)
  try {
    const [long, short] = [Math.max(picture.width, picture.height), Math.min(picture.width, picture.height)]
    const most = Math.min(long, limits.side ?? Infinity, limits.pixels ? Math.floor(Math.sqrt((limits.pixels * long) / short)) : Infinity)
    for (const side of [most, ...SIDES.filter((one) => one < most)]) {
      // a drawing stays a drawing where that is small enough
      for (const type of from === 'image/png' ? (['image/png', 'image/jpeg'] as const) : (['image/jpeg'] as const)) {
        const blob = await by.write(picture, fitted(picture.width, picture.height, side), type)
        if (blob && blob.size > 0 && blob.size <= limits.bytes) return blob
      }
    }
    return null
  } finally {
    picture.close()
  }
}

/** Windows and Linux know no HEIC, and a browser there gives the photo of an iPhone no type: its name has to say it. */
export const typeOfPicked = ({ name, type }: Pick<File, 'name' | 'type'>): string => (type === '' && /\.(heic|heif|hif)$/i.test(name) ? 'image/heic' : type)

/** A photo that is larger than `most` as one that is small enough, by the same name; anything else, and what cannot be made smaller, as it is. */
export async function photoThatFits(file: File, most: number, limits: PictureLimits, by?: PhotoTools): Promise<File> {
  if (file.size <= most || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file
  const less = await smallerPicture(file, limits, by ? { by } : {}).catch(() => null)
  return less ? new File([less], `${file.name.replace(/\.[a-z0-9]{1,5}$/i, '')}${less.type === 'image/png' ? '.png' : '.jpg'}`, { type: less.type, lastModified: file.lastModified }) : file
}
