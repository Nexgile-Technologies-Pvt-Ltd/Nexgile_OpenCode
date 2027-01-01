/** Letters of 5 by 7 dots for the picture of the made-up phone: each row of a letter is five bits. */
const ROWS: Record<string, string> = {
  A: '0e1111111f1111', B: '1e11111e11111e', C: '0e11101010110e', D: '1e11111111111e', E: '1f10101e10101f', F: '1f10101e101010', G: '0e11101711110f', H: '1111111f111111', I: '0e04040404040e', J: '0702020202120c',
  K: '11121418141211', L: '1010101010101f', M: '111b1515111111', N: '11111915131111', O: '0e11111111110e', P: '1e11111e101010', Q: '0e11111115120d', R: '1e11111e141211', S: '0f10100e01011e', T: '1f040404040404',
  U: '1111111111110e', V: '11111111110a04', W: '11111115151b11', X: '11110a040a1111', Y: '11110a04040404', Z: '1f01020408101f',
  a: '00000e010f110f', b: '10101619111 11e', c: '00000e1010110e', d: '01010d1311110f', e: '00000e111f100e', f: '0609081c080808', g: '000f11110f010e', h: '10101619111111', i: '04000c0404040e', j: '0200060202120c',
  k: '10101214181412', l: '0c04040404040e', m: '00001a15151111', n: '00001619111111', o: '00000e1111110e', p: '00001e111e1010', q: '00000d130f0101', r: '00001619101010', s: '00000e100e011e', t: '08081c0808 0906',
  u: '0000111111130d', v: '00001111110a04', w: '0000111115150a', x: '0000110a040a11', y: '000011110f010e', z: '00001f0204081f',
  0: '0e11131519110e', 1: '040c040404040e', 2: '0e11010204081f', 3: '1f02040201110e', 4: '02060a121f0202', 5: '1f101e0101110e', 6: '0608101e11110e', 7: '1f010204080808', 8: '0e11110e11110e', 9: '0e11110f01020c',
  '.': '0000000000 0c0c', ',': '0000000 00c0408', ':': '000c0c000c0c00', '-': '0000001f000000', '?': '0e110102040004', '!': '04040404000004', '@': '0e11010d15150e', '’': '0c0408 00000000', "'": '04040800000000', '…': '00000000000015',
}

const glyphs = new Map(Object.entries(ROWS).map(([letter, rows]) => {
  const hex = rows.replaceAll(' ', '')
  return [letter, Array.from({ length: 7 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16))]
}))
/** A letter that is not there shows as a box: a test sees that it was typed. */
const BOX = [0x1f, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1f]

export const LETTER = { across: 6, down: 9 } as const

export function drawText(text: string, dot: (x: number, y: number) => void, scale: number): void {
  let at = 0
  for (const letter of text) {
    const rows = letter === ' ' ? null : glyphs.get(letter) ?? glyphs.get(letter.normalize('NFD')[0]!) ?? BOX
    rows?.forEach((bits, y) => {
      for (let x = 0; x < 5; x++) if (bits & (0x10 >> x)) for (let i = 0; i < scale * scale; i++) dot(at + x * scale + (i % scale), y * scale + Math.floor(i / scale))
    })
    at += LETTER.across * scale
  }
}
