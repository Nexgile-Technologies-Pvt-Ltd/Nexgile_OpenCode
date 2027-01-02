/** A picture that somebody chooses, as an email can hold it: a PNG, a JPEG or a GIF, not wider than it is shown on a sharp screen, and small enough. */
import { startOf } from '@nexgile/agent-spec/cut'
import { bytesOfBase64, type DesignPicture, MAIL_DESIGN_LIMITS, pictureTypeOf } from '@nexgile/agent-spec/mail-designs'
import { turnOf } from '@nexgile/shared/utils/photo'
import { photoEndings, photoToSend } from '../../host/files/photos'

/** What a browser can draw, and so be turned into one that mail programs show. */
export const CHOSEN_TYPES = `image/png,image/jpeg,image/gif,image/webp,image/svg+xml${photoEndings()}`
/** Larger files are no logo, and a browser would need a long time to draw them. */
const MOST_BYTES = 10_000_000
const LOGO_WIDTH = 160
const WIDTH = 600

export type NoPicture = 'too_large' | 'no_picture' | 'no_room'

const base64Of = (bytes: Uint8Array): string => {
  let text = ''
  for (let at = 0; at < bytes.length; at += 8_192) text += String.fromCharCode(...bytes.subarray(at, at + 8_192))
  return btoa(text)
}

async function drawn(file: Blob): Promise<HTMLImageElement | null> {
  const address = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = address
    await image.decode()
    // a drawing without a size of its own is as wide as it is shown
    return image
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(address)
  }
}

function smaller(image: HTMLImageElement, width: number, type: 'image/png' | 'image/jpeg'): string {
  const canvas = document.createElement('canvas')
  const [from, to] = [image.naturalWidth || width, image.naturalHeight || width]
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round((width * to) / from))
  const at = canvas.getContext('2d')!
  if (type === 'image/jpeg') {
    // a JPEG has no see-through places, and they would get black
    at.fillStyle = '#ffffff'
    at.fillRect(0, 0, canvas.width, canvas.height)
  }
  at.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(type, 0.85).split(',')[1] ?? ''
}

/** `room`: the bytes that are left for it. */
export async function pictureOf(chosen: File, { alt, isLogo, room }: { alt: string; isLogo: boolean; room: number }): Promise<DesignPicture | NoPicture> {
  // the photo of a telephone: small enough, and without the place where it was taken
  const file = await photoToSend(chosen, { bytes: MOST_BYTES }).catch(() => null)
  if (file === null) return 'no_picture'
  if (file.size > MOST_BYTES) return 'too_large'
  const image = await drawn(file.type === '' && /\.svg$/i.test(file.name) ? new Blob([file], { type: 'image/svg+xml' }) : file)
  if (image === null) return 'no_picture'
  const shown = Math.max(16, Math.min(isLogo ? LOGO_WIDTH : WIDTH, Math.round(image.naturalWidth || (isLogo ? LOGO_WIDTH : WIDTH))))
  const words = { alt: startOf(alt.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(), MAIL_DESIGN_LIMITS.header), width: shown }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const data = base64Of(bytes)
  const type = pictureTypeOf(data)
  // some mail programs show a photo as the camera lay, whatever it says about which way is up
  if (type !== null && turnOf(bytes) === 1 && bytesOfBase64(data) <= room) return { type, data, ...words }
  // twice as wide as it is shown is sharp on every screen. What is still too large gets smaller step by step
  for (const part of [2, 1.5, 1]) {
    const width = Math.min(shown * part, image.naturalWidth || shown * part)
    for (const kind of ['image/png', 'image/jpeg'] as const) {
      const made = smaller(image, width, kind)
      if (pictureTypeOf(made) === kind && bytesOfBase64(made) <= room) return { type: kind, data: made, ...words }
    }
  }
  return 'no_room'
}

/** "Büro in Köln.png" is `buro-in-koln-png`: small letters without their marks, digits, and one line between them. */
export const plainName = (text: string, most: number): string => text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, most).replace(/-+$/, '')

/** The name by which an own HTML shows it: "Map of the store.png" is `map-of-the-store`. */
export function nameOfPicture(file: string, taken: readonly string[]): string {
  const base = plainName(file.replace(/\.[^.]*$/, ''), 30) || 'picture'
  let name = base
  for (let more = 2; name === 'logo' || taken.includes(name); more++) name = `${base}-${more}`
  return name
}
export const addressOfPicture = ({ type, data }: Pick<DesignPicture, 'type' | 'data'>): string => `data:${type};base64,${data}`
