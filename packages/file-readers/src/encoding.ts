/**
 * The bytes of a text file as text (DRD-10). Old systems export Windows-1252, UTF-16 and other encodings, and read as
 * UTF-8 each letter with an accent would be lost. In this order:
 *
 * 1. A byte order mark names the encoding (UTF-8, UTF-16).
 * 2. Bytes that are valid UTF-8 are UTF-8, also when the file was cut in the middle of a character.
 * 3. A web page's own `<meta charset>` counts, when the bytes hold under it.
 * 4. Otherwise chardet compares the bytes with what is frequent in each language. What this step chose is a guess, which
 *    the file says (`encoding_guessed`). chardet does not know the two encodings that Excel still writes beside Windows' own:
 *    that of an old Mac ("CSV (Macintosh)") and that of DOS ("CSV (MS-DOS)"). Read as another one they have capitals and signs
 *    in the middle of words (`Grš§e`), and that is how they are told.
 *
 * A file that is no text at all (a picture named `.txt`) is refused with an error.
 */
import { analyse } from 'chardet'

type Encoding = ConstructorParameters<typeof TextDecoder>[0]

export interface DecodedText {
  text: string
  /** The name of the encoding, when nothing but the bytes themselves told it. */
  guessed: string | null
}

/** What writing the text back into its file needs (DSI-6). */
export interface EncodedText extends DecodedText {
  /** The encoding it was read in, as `TextDecoder` takes it. */
  encoding: string
}

/** Bytes that chardet gets to see; it reads a longer file no better, only slower. */
const SAMPLE_BYTES = 262_144

const countOf = (text: string, is: (code: number) => boolean): number => {
  let count = 0
  for (let i = 0; i < text.length; i++) if (is(text.charCodeAt(i))) count += 1
  return count
}

/** `isCut`: the file goes on behind these bytes, so the last character need not be whole. */
const strictly = (bytes: Uint8Array, encoding: string, isCut = false): string | null => {
  try {
    return new TextDecoder(encoding as Encoding, { fatal: true }).decode(bytes, { stream: isCut })
  } catch {
    return null
  }
}

/** Valid UTF-8, or valid up to a last character that is not whole. A single last byte after plain Latin letters is a letter of an older encoding: `Café`. */
function utf8(bytes: Uint8Array): string | null {
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const text = decoder.decode(bytes, { stream: true })
    try {
      return text + decoder.decode()
    } catch {
      return bytes.at(-2)! >= 0x80 || /[^\x00-\x7f]/.test(text) ? `${text}\uFFFD` : null
    }
  } catch {
    return null
  }
}

/** UTF-8 with a few broken bytes, such as a log written by several programs: far more whole characters than broken ones. */
function mostlyUtf8(bytes: Uint8Array): string | null {
  const text = new TextDecoder().decode(bytes)
  const broken = countOf(text, (code) => code === 0xfffd)
  return countOf(text, (code) => code >= 0x80) > broken * 11 ? text : null
}

/** UTF-16 without a byte order mark: in text with any Latin letter, digit or line end, every second byte is often 0. */
function utf16(bytes: Uint8Array, isCut: boolean): EncodedText | null {
  const zeros = [0, 0]
  const sample = bytes.subarray(0, 65_536)
  sample.forEach((byte, i) => byte === 0 && zeros[i % 2]!++)
  const [high, low] = zeros as [number, number]
  if (high + low < 2 || Math.min(high, low) * 20 > Math.max(high, low)) return null
  const encoding = high > low ? 'utf-16be' : 'utf-16le'
  const text = strictly(bytes.subarray(0, bytes.length - (bytes.length % 2)), encoding, isCut)
  return text === null ? null : { text, guessed: encoding.toUpperCase(), encoding }
}

/** The encodings a guess can end in, by chardet's names, with the name a person knows. */
const ENCODINGS: Readonly<Record<string, string>> = {
  'windows-1252': 'Windows-1252',
  'ISO-8859-1': 'Windows-1252',
  'windows-1250': 'Windows-1250',
  'ISO-8859-2': 'ISO-8859-2',
  'windows-1251': 'Windows-1251',
  'KOI8-R': 'KOI8-R',
  'windows-1253': 'Windows-1253',
  'ISO-8859-7': 'ISO-8859-7',
  'windows-1254': 'Windows-1254',
  'ISO-8859-9': 'Windows-1254',
  'windows-1255': 'Windows-1255',
  'ISO-8859-8': 'ISO-8859-8',
  'windows-1256': 'Windows-1256',
  'ISO-8859-6': 'ISO-8859-6',
  'windows-1257': 'Windows-1257',
  Shift_JIS: 'Shift_JIS',
  'EUC-JP': 'EUC-JP',
  'EUC-KR': 'EUC-KR',
  GB18030: 'GB18030',
  Big5: 'Big5',
}

/**
 * The encodings with two bytes a character, and the first bytes of the characters people use most. chardet is sure of
 * them only after about ten characters, which a short list of names does not have.
 */
const EAST_ASIAN: ReadonlyMap<string, (first: number) => boolean> = new Map([
  ['EUC-KR', (b: number) => b >= 0xb0 && b <= 0xc8],
  ['EUC-JP', (b: number) => (b >= 0xb0 && b <= 0xcf) || b === 0xa4 || b === 0xa5],
  ['Shift_JIS', (b: number) => b >= 0x82 && b <= 0x97],
  ['GB18030', (b: number) => b >= 0xb0 && b <= 0xd7],
  ['Big5', (b: number) => b >= 0xa4 && b <= 0xc6],
])

/** Whether the characters stand in words of their own. Western text read this way has them inside its words. */
function hasOwnWords(text: string, share: number): boolean {
  const words = text.match(/[^\x00-\x7f]+/g)?.length ?? 0
  const inside = text.match(/[A-Za-z][^\x00-\x7f]+|[^\x00-\x7f]+[A-Za-z]/g)?.length ?? 0
  return inside <= words * share
}

/** The encoding with two bytes a character of a file with a few of them, or null when that is not likely. */
function fewCharacters(bytes: Uint8Array): string | null {
  let best: { name: string; share: number } | null = null
  for (const [name, isCommon] of EAST_ASIAN) {
    const text = strictly(bytes, name)
    if (text === null || !hasOwnWords(text, 0)) continue
    let common = 0
    let all = 0
    let secondHigh = 0
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i]! < 0x80) continue
      all += 1
      if (isCommon(bytes[i]!)) common += 1
      i += 1
      if (bytes[i]! >= 0x80) secondHigh += 1
    }
    const share = common / all
    // `20 °C` alone would be a character in Korean and in Chinese
    if (all < 2 || secondHigh * 4 < all) continue
    if (share >= 0.8 && share > (best?.share ?? 0)) best = { name, share }
  }
  return best?.name ?? null
}

/**
 * chardet does not know Slovenian and Croatian, takes them for a Western language, and tells the two Central European
 * encodings apart only by the punctuation. Their letters do:
 * - `š` and `ž` of Windows-1250 are rare in the West, and `¹` and `¾`, which stand at their places in ISO-8859-2, begin
 *   no word there.
 * - `č` and `ć` read as Western are `è` and `æ`, which appear together only in French, beside `é` and `à`.
 * - `ą` of Windows-1250 is `š` in ISO-8859-2, a letter Polish does not have.
 */
function centralEuropean(bytes: Uint8Array, name: string, language: string | undefined): string {
  const count = new Array<number>(256).fill(0)
  let iso = 0
  let high = 0
  bytes.forEach((b, i) => {
    count[b]! += 1
    if (b < 0x80) return
    high += 1
    const next = (bytes[i + 1] ?? 0) | 0x20
    if ((b === 0xb9 || b === 0xbe) && next >= 0x61 && next <= 0x7a) iso += 1
  })
  const of = (...codes: number[]) => codes.reduce((sum, code) => sum + count[code]!, 0)
  if (name === 'Windows-1252' || name === 'Windows-1257') {
    if (of(0x8a, 0x8e, 0x9a, 0x9e) * 10 >= high) return 'Windows-1250'
    if (iso * 10 >= high) return 'ISO-8859-2'
  }
  if (name === 'Windows-1252' && of(0xc6, 0xe6) && of(0xc8, 0xe8) && !of(0xc0, 0xe0, 0xc9, 0xe9, 0xc5, 0xe5, 0xd8, 0xf8)) return 'Windows-1250'
  if (name === 'ISO-8859-2' && language === 'pl' && of(0xb9) && of(0xb3, 0xbf) && !of(0xb1, 0xbe)) return 'Windows-1250'
  return name
}

/**
 * A capital with a mark after another letter or at the end of a word in small ones, a sign in the middle of a word, a letter of another
 * script in it, or an amount in `Û` (the euro of an old Mac): hardly a writing has that, a wrong encoding does.
 */
const MISREAD = /\p{Ll}[^\x00-\x7f\P{Lu}](?!\p{L})|\d[ \u00a0]?Û(?!\p{L})|\p{L}[^\x00-\x7f\P{Lu}]\p{Ll}|\p{L}[^\x00-\x7f\p{L}\p{M}\p{Pd}’‘ʼ·\u00a0\u00ad]\p{Ll}|\p{Script=Latin}(?!\p{Script=Latin})\p{L}|(?!\p{Script=Latin})\p{L}\p{Script=Latin}/u
/** `š` and `ź` without any other letter of Central Europe are the `ö` and `ü` of an old Mac: hardly a language writes both. */
const isMisread = (text: string): boolean => MISREAD.test(text) || (/š/i.test(text) && /ź/i.test(text) && !/[čćžěřłąęż]/i.test(text))
/** What a text in the languages of Western Europe has beside plain Latin letters. */
const WESTERN = /^[\x00-\x7f\u00a0-\u00ae\u00b0-\u00b7\u00b9-\u00ffŒœŸ–—‘’‚“”„†•…‹›€™]*$/
/** The letters with marks that such texts use most. */
const FREQUENT = /[äöüßéèàçáóñ]/g

/** Upper half of code page 850, which no TextDecoder knows. */
const DOS =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0'
export const inDos = (bytes: Uint8Array): string => new TextDecoder('windows-1252').decode(bytes.map((b) => (b < 0x80 ? b : 0x3f))).replace(/\?/g, (sign, at: number) => (bytes[at]! < 0x80 ? sign : DOS[bytes[at]! - 0x80]!))

/** The text as an old Mac or DOS wrote it, when the file as it was read has misread words and that one has none. */
function orOlder(file: Uint8Array, read: EncodedText, withDos: boolean): EncodedText {
  // one byte is one character, so the text has the same places
  const from = Math.max(0, file.findIndex((b) => b >= 0x80) - 100)
  if (!isMisread(read.text.slice(from, from + SAMPLE_BYTES))) return read
  const sample = file.subarray(from, from + SAMPLE_BYTES)
  const [best] = [
    { guessed: 'Macintosh', encoding: 'macintosh', textOf: (bytes: Uint8Array) => new TextDecoder('macintosh').decode(bytes) },
    ...(withDos ? [{ guessed: 'CP850', encoding: 'cp850', textOf: inDos }] : []),
  ]
    .flatMap((older) => {
      const text = older.textOf(sample)
      const letters = text.match(/[À-ÖØ-öø-ÿ]/g)?.length ?? 0
      return (letters > 0 || /[“”€]/.test(text)) && WESTERN.test(text) && !isMisread(text) ? [{ ...older, share: (text.match(FREQUENT)?.length ?? 0) / (letters || 1) }] : []
    })
    .sort((a, b) => b.share - a.share)
  return best ? { text: best.textOf(file), guessed: best.guessed, encoding: best.encoding } : read
}

function guess(file: Uint8Array, withDos: boolean, isCut: boolean): EncodedText {
  // of a long file the part from the first letter that is not plain Latin
  const first = file.length > SAMPLE_BYTES ? file.findIndex((b) => b >= 0x80) : 0
  const bytes = file.subarray(first, first + SAMPLE_BYTES)
  const names: string[] = []
  let few: string | null | undefined
  for (const match of analyse(bytes)) {
    const name = ENCODINGS[match.name]
    if (!name) continue
    if (!EAST_ASIAN.has(name)) names.push(centralEuropean(bytes, name, match.lang))
    else if (match.confidence > 10) names.push(name)
    else if (few === undefined && (few = fewCharacters(bytes))) names.unshift(few)
  }
  for (const name of names) {
    const text = strictly(file, name, isCut)
    if (text === null || (EAST_ASIAN.has(name) && !hasOwnWords(text.slice(0, SAMPLE_BYTES * 2), 0.5))) continue
    const read = { text, guessed: name, encoding: name }
    return EAST_ASIAN.has(name) ? read : orOlder(file, read, withDos)
  }
  return orOlder(file, { text: new TextDecoder('windows-1252').decode(file), guessed: 'Windows-1252', encoding: 'windows-1252' }, withDos)
}

/** The encoding a web page names in its first bytes, which are read as Latin letters for that. */
function declaredEncoding(bytes: Uint8Array): string | null {
  const start = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4_096)).replace(/<!--[\s\S]*?-->/g, '')
  const label = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w:.-]+)/i.exec(start)?.[1] ?? /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([\w:.-]+)/i.exec(start)?.[1]
  try {
    return label ? new TextDecoder(label as Encoding).encoding : null
  } catch {
    return null
  }
}

/** Whether many characters are control characters, which text has none of but tabs, line ends and a few separators. */
const isBinary = (text: string): boolean => countOf(text, (code) => code < 0x09 || code === 0x0b || (code > 0x0d && code < 0x1b) || code === 0x7f) > Math.max(3, text.length / 50)

function decoded(bytes: Uint8Array, isPage: boolean, withDos: boolean, isCut = false): EncodedText {
  const mark = [
    { encoding: 'utf-8', bytes: [0xef, 0xbb, 0xbf] },
    { encoding: 'utf-16le', bytes: [0xff, 0xfe] },
    { encoding: 'utf-16be', bytes: [0xfe, 0xff] },
  ].find((m) => m.bytes.every((b, i) => bytes[i] === b))
  if (mark) return { text: new TextDecoder(mark.encoding as Encoding).decode(bytes), guessed: null, encoding: mark.encoding }

  const declared = isPage ? declaredEncoding(bytes) : null
  const inJis = declared === 'iso-2022-jp' ? strictly(bytes, declared, isCut) : null
  if (inJis !== null) return { text: inJis, guessed: null, encoding: declared! }
  const text = utf8(bytes)
  const wide = text === null || text.includes('\0') ? utf16(bytes, isCut) : null
  if (wide) return wide
  if (text !== null) return { text, guessed: null, encoding: 'utf-8' }
  const page = declared && declared !== 'utf-8' ? strictly(bytes, declared, isCut) : null
  if (page !== null) return { text: page, guessed: null, encoding: declared! }
  const almost = mostlyUtf8(bytes)
  return almost === null ? guess(bytes, withDos, isCut) : { text: almost, guessed: 'UTF-8', encoding: 'utf-8' }
}

/** The file's text with its encoding, its line ends as they are. `isPage`: a web page, which may name its encoding. */
export function decodeEncoded(bytes: Uint8Array, { isPage = false }: { isPage?: boolean } = {}): EncodedText {
  return inText(decoded(bytes, isPage, false))
}

function inText(read: EncodedText): EncodedText {
  if (isBinary(read.text)) throw new Error('the file is not text')
  return read
}

/** How a file is written of which this is a part (`text-pieces.ts`). `isPage`: it is the beginning of a web page. */
export const sampleEncoding = (part: Uint8Array, isPage: boolean): EncodedText => inText(decoded(part, isPage, true, true))

/** Old Macs end a line with a carriage return alone. A file that went twice through a program that writes the ends of Windows has `\r\r\n`: still one end. */
export const withLineFeeds = (text: string): string => (text.includes('\n') ? (text.includes('\r\r\n') ? text.replace(/\r+\n/g, '\r\n') : text) : text.replaceAll('\r', '\n'))

/** The file's text. `isPage`: a web page, which may name its encoding. */
export function decodeText(bytes: Uint8Array, { isPage = false }: { isPage?: boolean } = {}): DecodedText {
  // no program here could write a DOS text back, but it can be read
  const { text, guessed } = inText(decoded(bytes, isPage, true))
  return { text: withLineFeeds(text), guessed }
}
