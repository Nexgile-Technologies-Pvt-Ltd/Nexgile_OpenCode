/** Makes the values of a comparison short enough to send: a new file can have 1 MB, and the sentence about it needs its few main fields. */
import type { Json } from '../schema/values.ts'
import { changedWords, type TextPiece } from './words.ts'

/** `gap`: words that are the same on both sides and were left out. */
export interface ShownPiece {
  kind: TextPiece['kind'] | 'gap'
  text: string
}

const sizeOf = (value: Json): number => JSON.stringify(value).length

/** The value with at most about `room` characters. The small fields of an object stay, and the long ones go. */
export function shorten(value: Json, room: number): { value: Json; cut: boolean } {
  if (sizeOf(value) <= room) return { value, cut: false }
  if (typeof value === 'string') return { value: cutText(value, room), cut: true }
  if (Array.isArray(value)) {
    const items: Json[] = []
    let left = room
    for (const item of value) {
      const size = sizeOf(item)
      if (size > left) break
      items.push(item)
      left -= size
    }
    return { value: items, cut: true }
  }
  const fields = Object.entries(value as { [key: string]: Json })
  const kept = new Map<string, Json>()
  let left = room
  for (const [name, field] of [...fields].sort(([, a], [, b]) => sizeOf(a) - sizeOf(b))) {
    const size = sizeOf(field) + name.length
    if (size > left) break
    kept.set(name, field)
    left -= size
  }
  return { value: Object.fromEntries(fields.flatMap(([name]) => (kept.has(name) ? [[name, kept.get(name)!]] : []))), cut: true }
}

/** The first characters. A character of two halves stays whole. */
export function cutText(text: string, length: number): string {
  if (text.length <= length) return text
  const end = /[\uD800-\uDBFF]/.test(text[length - 1]!) ? length - 1 : length
  return text.slice(0, end)
}
const lastOf = (text: string, length: number): string => {
  const start = text.length - length
  return text.slice(/[\uDC00-\uDFFF]/.test(text[start]!) ? start + 1 : start)
}

/** Characters around a change that stay, so that a person sees the sentence in which it is. */
const AROUND = 80

/** The words of two long texts that are different, with a little of the text around them. */
export function wordsBetween(before: string, after: string, room: number): { words: ShownPiece[]; cut: boolean } {
  const pieces = changedWords(before, after)
  const words: ShownPiece[] = []
  let left = room
  for (const [index, piece] of pieces.entries()) {
    if (left <= 0) return { words: [...words, { kind: 'gap', text: '' }], cut: true }
    if (piece.kind === 'same') {
      const [first, last] = [index === 0, index === pieces.length - 1]
      if (piece.text.length > (first || last ? AROUND : 2 * AROUND) + 20) {
        if (!first) words.push({ kind: 'same', text: cutText(piece.text, AROUND) })
        words.push({ kind: 'gap', text: '' })
        if (!last) words.push({ kind: 'same', text: lastOf(piece.text, AROUND) })
        left -= AROUND
        continue
      }
    }
    const text = cutText(piece.text, left)
    words.push({ kind: piece.kind, text })
    left -= text.length
    if (text.length < piece.text.length) return { words: [...words, { kind: 'gap', text: '' }], cut: true }
  }
  return { words, cut: false }
}
