/** A text as a mainframe in Germany has it: in EBCDIC, code page IBM-273 (CIX-9). Written by hand, not from `charset.ts`. */

const BYTES = new Map<string, number>(Object.entries({
  '\n': 0x15, ' ': 0x40, '.': 0x4b, '(': 0x4d, '+': 0x4e, '*': 0x5c, ')': 0x5d, ';': 0x5e, '-': 0x60, '/': 0x61, ',': 0x6b, '>': 0x6e, ':': 0x7a, "'": 0x7d, '=': 0x7e,
  ä: 0xc0, ö: 0x6a, ü: 0xd0, ß: 0xa1, Ä: 0x4a, Ö: 0xe0, Ü: 0x5a,
}))
for (const [first, letters] of [[0x81, 'abcdefghi'], [0x91, 'jklmnopqr'], [0xa2, 'stuvwxyz'], [0xc1, 'ABCDEFGHI'], [0xd1, 'JKLMNOPQR'], [0xe2, 'STUVWXYZ'], [0xf0, '0123456789']] as const) {
  for (const [i, letter] of [...letters].entries()) BYTES.set(letter, first + i)
}

export function onMainframe(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => {
    const byte = BYTES.get(c)
    if (byte === undefined) throw new Error(`no byte for ${JSON.stringify(c)}`)
    return byte
  })
}
