import type { Pointer } from 'bun:ffi'

/** A pointer of a program of the system: what macOS keeps in the pointer itself (a short text, a number) is above what a number holds. */
export type Address = Pointer | bigint

/** A screen with more pixels than points has a whole number of them for each, as a rule: the middle of them is taken together. */
export function smaller(from: Uint8Array, { across, down, row }: { across: number; down: number; row: number }, width: number, height: number): Buffer {
  const to = Buffer.allocUnsafeSlow(width * height * 4)
  if (across === width && down === height) {
    for (let y = 0; y < height; y++) to.set(from.subarray(y * row, y * row + width * 4), y * width * 4)
    return to
  }
  const isDouble = across === width * 2 && down === height * 2
  for (let y = 0, out = 0; y < height; y++) {
    const top = Math.min(down - 1, Math.floor((y * down) / height)) * row
    for (let x = 0; x < width; x++, out += 4) {
      const at = top + Math.min(across - 1, Math.floor((x * across) / width)) * 4
      for (let c = 0; c < 4; c++) to[out + c] = isDouble ? (from[at + c]! + from[at + 4 + c]! + from[at + row + c]! + from[at + row + 4 + c]! + 2) >> 2 : from[at + c]!
    }
  }
  return to
}
