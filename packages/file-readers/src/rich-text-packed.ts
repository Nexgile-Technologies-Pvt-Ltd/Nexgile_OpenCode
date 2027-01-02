/**
 * The rich text of an Outlook email as it lies in a `.msg` file or in `winmail.dat` (`PidTagRtfCompressed`): packed in a way of its own (MS-OXRTFCP), where a
 * word that came before is said by its place. Written here because a page in a browser opens emails too, and the library for it makes a list of numbers.
 */
import { plainSumOf } from './sum-of-32.ts'

/** What every rich text begins with, so that the first words of each one are short too. */
const BEFORE =
  '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx'
/** Places are counted in a ring of this size. */
const RING = 4096
const [PACKED, AS_IT_IS] = [0x75465a4c, 0x414c454d]
const HEAD = 16
/** One sign of the packed text brings so many of the text, at most: 17 for two. */
const MOST_TIMES = 9

export interface Unpacked {
  bytes: Uint8Array
  /** All of it is there, and nobody has changed it. */
  isWhole: boolean
}

/** Null: these bytes are no packed text. */
export function unpackRich(packed: Uint8Array): Unpacked | null {
  if (packed.length < HEAD) return null
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength)
  const [size, length, kind, sum] = [0, 4, 8, 12].map((at) => view.getUint32(at, true)) as [number, number, number, number]
  if (kind === AS_IT_IS) return { bytes: packed.subarray(HEAD, HEAD + length), isWhole: packed.length >= HEAD + length }
  if (kind !== PACKED) return null
  const end = Math.min(packed.length, size + 4)
  const begin = BEFORE.length
  const out = new Uint8Array(begin + Math.min(length, (end - HEAD) * MOST_TIMES) + 2 * MOST_TIMES)
  for (let i = 0; i < begin; i++) out[i] = BEFORE.charCodeAt(i)
  let [at, to] = [HEAD, begin]
  let isEnded = false
  while (at < end && !isEnded) {
    const how = packed[at++]!
    for (let bit = 0; bit < 8 && at < end && to < out.length; bit++) {
      if ((how & (1 << bit)) === 0) {
        out[to++] = packed[at++]!
        continue
      }
      if (at + 1 >= end) {
        at = end
        break
      }
      const said = (packed[at]! << 8) | packed[at + 1]!
      at += 2
      // how far back: a place that is the next one to be written says that the text ends
      const back = (to - (said >> 4)) & (RING - 1)
      if (back === 0) {
        isEnded = true
        break
      }
      for (let left = (said & 0xf) + 2; left > 0 && to < out.length; left--, to++) out[to] = back > to ? 0x20 : out[to - back]!
    }
    if (to >= out.length) break
  }
  return { bytes: out.subarray(begin, Math.min(to, begin + length)), isWhole: isEnded && to - begin >= length && plainSumOf(packed.subarray(HEAD, end)) === sum }
}
