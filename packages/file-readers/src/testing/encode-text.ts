/** Writes text in an old encoding: `TextEncoder` knows only UTF-8, so the bytes of each character are looked up with `TextDecoder`. */
type Encoding = ConstructorParameters<typeof TextDecoder>[0]

const tables = new Map<string, Map<string, number[]>>()

function tableOf(encoding: string): Map<string, number[]> {
  const known = tables.get(encoding)
  if (known) return known
  const table = new Map<string, number[]>()
  const add = (...bytes: number[]) => {
    try {
      const character = new TextDecoder(encoding as Encoding, { fatal: true }).decode(new Uint8Array(bytes))
      if ([...character].length === 1 && !table.has(character)) table.set(character, bytes)
    } catch {
      // not a character of this encoding
    }
  }
  for (let first = 0; first < 256; first++) add(first)
  if (!/^(windows|iso|koi|mac)/i.test(encoding)) for (let first = 0x81; first < 0xff; first++) for (let second = 0x40; second < 0xff; second++) add(first, second)
  tables.set(encoding, table)
  return table
}

export function encodeText(text: string, encoding: string): Uint8Array {
  const table = tableOf(encoding)
  return new Uint8Array(
    [...text].flatMap((character) => {
      const bytes = table.get(character)
      if (!bytes) throw new Error(`${encoding} has no ${character}`)
      return bytes
    }),
  )
}

/** DOS (code page 850), which no `TextDecoder` knows: the letters that Western texts use most. */
const DOS: Readonly<Record<string, number>> = { ä: 0x84, ö: 0x94, ü: 0x81, Ä: 0x8e, Ö: 0x99, Ü: 0x9a, ß: 0xe1, é: 0x82, è: 0x8a, à: 0x85, ç: 0x87, ñ: 0xa4 }
export const encodeDos = (text: string): Uint8Array =>
  new Uint8Array(
    [...text].map((character) => {
      const byte = character < '\u0080' ? character.charCodeAt(0) : DOS[character]
      if (byte === undefined) throw new Error(`no byte is given for ${character}`)
      return byte
    }),
  )

export function encodeUtf16(text: string, order: 'le' | 'be'): Uint8Array {
  const bytes = new Uint8Array(text.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), order === 'le')
  return bytes
}
