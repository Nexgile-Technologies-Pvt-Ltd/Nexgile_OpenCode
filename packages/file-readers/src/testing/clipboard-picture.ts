/** What Windows holds after somebody has pressed Print Screen: Outlook puts it into an email as an object of another program. */

/** A picture of Windows, two colours one above the other, without the head of a file. */
export function bitmap(width: number, height: number, bits: 24 | 32 | 8 | 1 = 24): Uint8Array {
  const line = ((width * bits + 31) >> 5) * 4
  const colours = bits === 8 ? 256 : bits === 1 ? 2 : 0
  const out = Buffer.alloc(40 + colours * 4 + line * height)
  ;[40, width, height].forEach((value, at) => out.writeInt32LE(value, at * 4))
  out.writeUInt16LE(1, 12)
  out.writeUInt16LE(bits, 14)
  for (let at = 0; at < colours; at++) out.set([at, 0, bits === 1 ? at * 255 : at], 40 + at * 4)
  // the lowest lines come first
  out.fill(7, 40 + colours * 4)
  out.fill(255, 40 + colours * 4, 40 + colours * 4 + line * (height >> 1))
  return new Uint8Array(out)
}
/** As the clipboard says how large it is shown, in hundredths of a millimetre. */
export function shownAs(width: number, height: number): Uint8Array {
  const out = Buffer.alloc(12)
  out.writeInt32LE(1, 0)
  out.writeInt32LE(Math.round((width * 2540) / 96), 4)
  out.writeInt32LE(Math.round((height * 2540) / 96), 8)
  return new Uint8Array(out)
}
