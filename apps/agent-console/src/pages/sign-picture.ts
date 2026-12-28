/** Makes the picture of a company small enough for a setting: it stands beside a name, no larger than a finger. The browser draws it anew, so nothing else of the file goes along. */

/** What the Runtime takes, as text (`apps/agent-runtime/src/work-look.ts`). */
const MOST_CHARACTERS = 40_000
/** The largest is sharp on every screen at 32 pixels. */
const SIDES = [128, 96, 64] as const
const KINDS = [['image/png', undefined], ['image/webp', 0.85]] as const
/** What somebody chooses by mistake, such as a photo of a whole wall in its first quality, would only make the page stand still. */
const MOST_BYTES = 20 * 1024 * 1024

/** `data:image/png;base64,…`. Null: this browser sees no picture in it. */
export async function signOf(file: Blob): Promise<string | null> {
  if (file.size === 0 || file.size > MOST_BYTES) return null
  const picture = new Image()
  picture.src = await addressOf(file)
  try {
    await picture.decode()
  } catch {
    return null
  }
  // a drawing (SVG) may have no size of its own
  const [width, height] = [picture.naturalWidth || SIDES[0], picture.naturalHeight || SIDES[0]]
  for (const side of SIDES) {
    // a drawing gets larger too, and a photo that is small already stays as it is
    const part = file.type === 'image/svg+xml' ? side / Math.max(width, height) : Math.min(1, side / Math.max(width, height))
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * part)), height: Math.max(1, Math.round(height * part)) })
    canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height)
    for (const [kind, quality] of KINDS) {
      const text = canvas.toDataURL(kind, quality)
      if (text.length <= MOST_CHARACTERS) return text
    }
  }
  return null
}

const addressOf = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('The file cannot be read'))
    reader.readAsDataURL(file)
  })
