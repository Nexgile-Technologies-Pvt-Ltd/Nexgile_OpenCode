/**
 * DPH-8: a picture as the agent can look at it. A photo of a whiteboard is often larger than a model is shown: it is made smaller in the
 * browser before it is attached, so that nobody has to do that by hand. One that is small enough goes as it is.
 */
import { isKnowledgeImageType, type KnowledgeContentType } from '@nexgile/platform-client'

/** What a model is shown at most (`SPECS_MCP_LIMITS`, which a test compares). */
export const SHOWN_MAX_BYTES = 3_750_000
export const SHOWN_MAX_PIXELS = 8000
/** The longer side of a picture that was made smaller: words on a whiteboard can still be read. */
const SIDES = [3500, 2500, 1600] as const

/** The size of a picture whose longer side is at most `side`. */
export function fitted(width: number, height: number, side: number): { width: number; height: number } {
  const by = Math.min(1, side / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }
}

export interface Shrinker {
  size(file: Blob): Promise<{ width: number; height: number; close(): void }>
  write(of: Awaited<ReturnType<Shrinker['size']>>, to: { width: number; height: number }, type: 'image/png' | 'image/jpeg'): Promise<Blob | null>
}

const inBrowser: Shrinker = {
  // a photo that a phone took on its side stands up again: the browser reads its turn
  size: (file) => createImageBitmap(file),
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
    pen.drawImage(of as unknown as ImageBitmap, 0, 0, width, height)
    return new Promise((done) => canvas.toBlob(done, type, 0.9))
  },
}

/** The file, or a smaller one of the same name; the file itself when it is no picture, small enough or cannot be drawn here. */
export async function shrunkPicture(file: File, type: KnowledgeContentType | null, by: Shrinker = inBrowser): Promise<File> {
  if (type === null || !isKnowledgeImageType(type)) return file
  let picture: Awaited<ReturnType<Shrinker['size']>> | null = null
  try {
    picture = await by.size(file)
    const { width, height } = picture
    if (file.size <= SHOWN_MAX_BYTES && Math.max(width, height) <= SHOWN_MAX_PIXELS) return file
    for (const side of SIDES) {
      for (const to of type === 'image/png' ? (['image/png', 'image/jpeg'] as const) : (['image/jpeg'] as const)) {
        const made = await by.write(picture, fitted(width, height, side), to)
        if (made && made.size <= SHOWN_MAX_BYTES) return new File([made], `${file.name.replace(/\.[a-z0-9]{1,5}$/i, '')}${to === 'image/png' ? '.png' : '.jpg'}`, { type: to })
      }
    }
    return file
  } catch {
    return file
  } finally {
    picture?.close()
  }
}
