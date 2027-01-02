/// <reference path="./heic-decode.d.ts" />
/**
 * HEIC, as phones take photos. Nothing in Bun opens it on Linux, so libheif does (LGPL: it stays a package of its own that a person can replace, and is
 * never put into another file). It also turns the photo the way in which it was taken.
 */
import type { Dots, Grey } from './picture.ts'
import { smallerDots } from './smaller.ts'

const BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'])
export const isHeic = (file: Uint8Array): boolean => file.length > 12 && String.fromCharCode(...file.subarray(4, 8)) === 'ftyp' && BRANDS.has(String.fromCharCode(...file.subarray(8, 12)))

/** So much smaller is a photo of this size wanted: 1 as it is, 0.5 half as wide and half as high. */
export type Scale = (width: number, height: number) => number

export async function greyOfHeic(file: Uint8Array, mostDots: number, scale: Scale): Promise<Grey> {
  const { data, width, height } = await photoOfHeic(file, mostDots, scale)
  const grey = new Uint8Array(width * height)
  for (let i = 0, at = 0; i < grey.length; i++, at += 4) grey[i] = (data[at]! * 77 + data[at + 1]! * 151 + data[at + 2]! * 28) >> 8
  return { data: grey, width, height }
}

/** The first one of the file, in its colours. */
export async function photoOfHeic(file: Uint8Array, mostDots: number, scale: Scale): Promise<Dots> {
  // 2 MB, and only for these photos
  const { default: decode } = await import('heic-decode')
  const photos = await decode.all({ buffer: file })
  try {
    const [photo] = photos
    if (!photo || photo.width * photo.height > mostDots) throw new Error('the picture is too large')
    const by = Math.min(1, scale(photo.width, photo.height))
    return smallerDots({ ...(await photo.decode()), channels: 4 }, Math.max(1, Math.round(photo.width * by)), Math.max(1, Math.round(photo.height * by)))
  } finally {
    photos.dispose()
    forget()
  }
}

/**
 * libheif keeps all memory that it ever took: 300 MB after a photo of 48 million dots, in a process that may have a gigabyte and has yet to read the words.
 * So it is loaded for one photo and forgotten after it. Loading it again takes 30 ms.
 */
function forget(): void {
  for (const path of Object.keys(require.cache)) if (/[\\/](?:heic-decode|libheif-js)[\\/]/.test(path)) delete require.cache[path]
}
