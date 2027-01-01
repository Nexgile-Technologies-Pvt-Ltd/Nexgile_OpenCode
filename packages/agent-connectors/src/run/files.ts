/** The bytes of a file as a system wants them: whole, or in parts of one size. */
import { BadInput } from '../calls/fill.ts'
import type { AppFile, FileThere } from './index.ts'

const MB = 1024 * 1024
/** As much as one file of a case can have. Many areas take less, and the connection tells them so. */
export const MOST_OF_A_FILE = 100 * MB
/** "has 120 MB, and a case takes at most 100 MB": before anybody asks for its bytes. */
export function fits(size: number | null | undefined, what = 'The file', then = ''): void {
  if ((size ?? 0) > MOST_OF_A_FILE) throw new BadInput(`${what} has ${Math.ceil(size! / MB)} MB, and a case takes at most ${MOST_OF_A_FILE / MB} MB.${then}`)
}
export const sizeOf = ({ bytes, size = bytes.length }: Pick<FileThere, 'bytes' | 'size'>): number => size

/** The file itself, for `bytes` of a request: it is read while it leaves. `most`: what this system takes. */
export function goingOut<F extends Pick<AppFile, 'name' | 'size'>>(file: F, most: number): F {
  if (file.size > most) throw new BadInput(`"${file.name}" has ${inMegabytes(file.size)}, and more than ${inMegabytes(most)} cannot go there.`)
  return file
}

/** All of it at once, for whoever has to look into it or to write it otherwise. `most`: what this system takes. */
export async function wholeOf(file: Pick<AppFile, 'name' | 'size' | 'read'>, most: number): Promise<Uint8Array> {
  goingOut(file, most)
  const all = new Uint8Array(file.size)
  let at = 0
  for await (const part of file.read()) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** One part after the other, each of `size` bytes, and the last one with what is left. A file without anything in it has one empty part. */
export async function* inParts(file: Pick<AppFile, 'size' | 'read'>, size: number): AsyncGenerator<{ from: number; data: Uint8Array }> {
  let part = new Uint8Array(Math.min(size, file.size))
  let filled = 0
  let from = 0
  for await (const bytes of file.read()) {
    for (let at = 0; at < bytes.length; ) {
      const took = Math.min(part.length - filled, bytes.length - at)
      part.set(bytes.subarray(at, at + took), filled)
      filled += took
      at += took
      if (filled < part.length) continue
      yield { from, data: part }
      from += filled
      filled = 0
      part = new Uint8Array(Math.min(size, file.size - from))
      if (part.length === 0) return
    }
  }
  if (from === 0 && filled === 0) yield { from, data: part }
}

/** A number of bytes that base64 writes without a rest, and few enough for one call. */
const AT_ONCE = 3 * 8_192
/** For a system that takes a file as a text within JSON. */
export function base64Of(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let at = 0; at < bytes.length; at += AT_ONCE) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + AT_ONCE))))
  return parts.join('')
}

/** Four signs are three bytes, so a part ends where a byte does. */
const SIGNS_AT_ONCE = 4 * 8_192
/** And back. What is no base64 is a `TypeError`, as every answer that is not what a system promises. */
export function bytesOfBase64(text: string): Uint8Array {
  const signs = text.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(signs) || signs.length % 4 !== 0) throw new TypeError('no base64')
  const all = new Uint8Array(Math.floor((signs.replace(/(?<!=)=+$/, '').length * 3) / 4))
  for (let at = 0; at < signs.length; at += SIGNS_AT_ONCE) {
    const part = atob(signs.slice(at, at + SIGNS_AT_ONCE))
    for (let index = 0; index < part.length; index++) all[(at / 4) * 3 + index] = part.charCodeAt(index)
  }
  return all
}

const inMegabytes = (bytes: number): string => `${Math.ceil(bytes / 100_000) / 10} MB`
