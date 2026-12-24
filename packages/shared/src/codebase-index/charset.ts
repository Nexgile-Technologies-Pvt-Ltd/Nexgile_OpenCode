/**
 * The character set of a source file, and its text (CIX-9). Git does not say in which one a file is, so it is worked
 * out from the bytes, in this order:
 *
 * 1. a byte order mark (UTF-8, UTF-16);
 * 2. zero bytes: UTF-16 without a mark when they stand where Latin letters have them and the text makes sense, else no
 *    text;
 * 3. valid UTF-8, which nearly no text in another set is;
 * 4. the EBCDIC code page that the project named for the repository, when what it gives reads as text. Without a name
 *    nothing is read as EBCDIC: a file that looks like it is no text;
 * 5. a guess between what is left: UTF-8 with a few broken bytes, GB18030 (which has every character of GBK and GB2312),
 *    Shift JIS, and Windows-1252 (or ISO 8859-1, which differs from it in 32 characters that sources do not use).
 *
 * Nothing here is written back: files are only read.
 */

export const CHARSETS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-1', 'shift_jis', 'gb18030'] as const

/** The EBCDIC code pages for Latin scripts. From 1140 on, each is one of the others with the euro sign. */
export const CODE_PAGES = [
  'ibm037', 'ibm273', 'ibm277', 'ibm278', 'ibm280', 'ibm284', 'ibm285', 'ibm297', 'ibm500', 'ibm1047',
  'ibm1140', 'ibm1141', 'ibm1142', 'ibm1143', 'ibm1144', 'ibm1145', 'ibm1146', 'ibm1147', 'ibm1148',
] as const
export type CodePage = (typeof CODE_PAGES)[number]

export type Charset = (typeof CHARSETS)[number] | CodePage

export interface DecodedSource {
  text: string
  charset: Charset
}

export const isCodePage = (value: unknown): value is CodePage => (CODE_PAGES as readonly unknown[]).includes(value)

const LABELS: Record<(typeof CHARSETS)[number], string> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16',
  'utf-16be': 'UTF-16 (big-endian)',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO 8859-1',
  'shift_jis': 'Shift JIS',
  'gb18030': 'GB18030 (Chinese)',
}

/** The character set as people write it. */
export const charsetLabel = (charset: Charset): string => (isCodePage(charset) ? `EBCDIC (IBM-${charset.slice(3)})` : LABELS[charset])

// ── EBCDIC ──────────────────────────────────────────────────────────────────

/** IBM-037 from 0x40 on. */
const LATIN =
  ' \u00a0âäàáãåçñ¢.<(+|&éêëèíîïìß!$*);¬-/ÂÄÀÁÃÅÇÑ¦,%_>?øÉÊËÈÍÎÏÌ`:#@\'="' +
  'Øabcdefghi«»ðýþ±°jklmnopqrªºæ¸Æ¤µ~stuvwxyz¡¿ÐÝÞ®^£¥·©§¶¼½¾[]¯¨´×' +
  '{ABCDEFGHI\u00adôöòóõ}JKLMNOPQR¹ûüùúÿ\\÷STUVWXYZ²ÔÖÒÓÕ0123456789³ÛÜÙÚ\u009f'

/** What each page has otherwise than IBM-037: the byte in two hexadecimal digits, then the character. */
const OTHERWISE: Partial<Record<CodePage, string>> = {
  ibm273: '43{4aÄ4f!59~5aÜ5f^63[6aö7c§a1ßb0¢b5@ba¬bb|c0äcc¦d0üdc}e0Öec\\fc]',
  ibm277: '47}4a#4f!5a¤5bÅ5f^67$6aø70¦7bÆ7cØ80@9c{9e[9f]a1üb0¢ba¬bb|c0æd0ådc~',
  ibm278: '43{47}4a§4f!51`5a¤5bÅ5f^63#67$6aö71\\79é7bÄ7cÖ9f]a1üb0¢b5[ba¬bb|c0äcc¦d0ådc~e0Éec@',
  ibm280: '44{48\\4a°4f!51]54}58~5aé5f^6aò79ù7b£7c§90[a1ìb0¢b1#b5@ba¬bb|c0àcd¦d0èdd`e0ç',
  ibm284: '49¦4a[5a]69#6añ7bÑa1¨b0¢ba^bb!bd~',
  ibm285: '4a$5b£a1¯b0¢b1[ba^bc~',
  ibm297: '44@48\\4a°4f!51{54}5a§5f^6aù79µ7b£7cà90[a0`a1¨b0¢b1#b5]ba¬bb|bd~c0éd0èdd¦e0ç',
  ibm500: '4a[4f!5a]5f^b0¢ba¬bb|',
  ibm1047: '5f^ad[b0¬baÝbb¨bd]',
}

/** The pages with the euro sign in the place of the currency sign: the page they are otherwise. */
const WITH_EURO: Partial<Record<CodePage, CodePage>> = {
  ibm1140: 'ibm037', ibm1141: 'ibm273', ibm1142: 'ibm277', ibm1143: 'ibm278', ibm1144: 'ibm280', ibm1145: 'ibm284', ibm1146: 'ibm285',
  ibm1147: 'ibm297', ibm1148: 'ibm500',
}

/** Mainframe files that kept their fixed records have no line ends: one line of a program or a job is one record. */
const RECORD_LENGTH = 80

const pageTables = new Map<CodePage, string[]>()

function tableOf(page: CodePage): string[] {
  let table = pageTables.get(page)
  if (table) return table
  // Below 0x40 only the ends of lines and pages and the tabulator mean something in a source
  table = Array.from({ length: 256 }, (_, byte) => (byte < 0x40 ? '\ufffd' : LATIN[byte - 0x40]!))
  for (const [byte, char] of [[0x05, '\t'], [0x0b, '\v'], [0x0c, '\f'], [0x0d, '\r'], [0x15, '\n'], [0x25, '\n']] as const) table[byte] = char
  table[0xff] = '\ufffd'
  const plain = WITH_EURO[page]
  const other = OTHERWISE[plain ?? page] ?? ''
  for (let i = 0; i < other.length; i += 3) table[Number.parseInt(other.slice(i, i + 2), 16)] = other[i + 2]!
  if (plain) table[table.indexOf('¤')] = '€'
  pageTables.set(page, table)
  return table
}

/** The text of an EBCDIC file; null when so many bytes mean nothing in a source that it is something else. */
function decodeEbcdic(bytes: Uint8Array, page: CodePage): string | null {
  const table = tableOf(page)
  const pieces: string[] = []
  let unknown = 0
  let ends = 0
  for (let from = 0; from < bytes.length; from += 32_768) {
    let piece = ''
    for (let i = from, to = Math.min(from + 32_768, bytes.length); i < to; i++) {
      const char = table[bytes[i]!]!
      if (char === '\ufffd') unknown++
      else if (char === '\n') ends++
      piece += char
    }
    pieces.push(piece)
  }
  if (unknown > bytes.length * MAX_CONTROL_SHARE) return null
  const text = pieces.join('')
  if (ends > 0 || text.length <= RECORD_LENGTH || text.length % RECORD_LENGTH !== 0) return text
  return Array.from({ length: text.length / RECORD_LENGTH }, (_, i) => text.slice(i * RECORD_LENGTH, (i + 1) * RECORD_LENGTH).trimEnd()).join('\n')
}

/**
 * Whether the bytes are EBCDIC text by what a text has most: its space is 0x40, and its letters and digits are above 0x80.
 * The letters are counted among the other characters only: a line of COBOL is filled up with spaces to 80 characters.
 */
function looksLikeEbcdic(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, SAMPLE_BYTES)
  let spaces = 0
  let asciiSpaces = 0
  let high = 0
  for (let i = 0; i < n; i++) {
    const byte = bytes[i]!
    if (byte === 0x40) spaces++
    else if (byte === 0x20) asciiSpaces++
    else if (byte > 0x80) high++
  }
  return spaces > n * 0.03 && asciiSpaces < spaces / 10 && high > (n - spaces) * 0.4
}

// ── the others ──────────────────────────────────────────────────────────────

const SAMPLE_BYTES = 8_192
/** More control characters than this and it is no text. */
const MAX_CONTROL_SHARE = 0.02
/** Of the pairs of a UTF-16 text in a Latin script nearly each has a zero byte; a comment in another script has none. */
const MIN_ZERO_SHARE = 0.1

/** Decodes strictly; null when the bytes are not in the character set. */
function strictly(label: 'utf-8' | 'utf-16le' | 'utf-16be' | 'shift_jis' | 'gb18030', bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Whether a decoded text has at most a few control characters in its beginning. */
function readsAsText(text: string): boolean {
  const n = Math.min(text.length, SAMPLE_BYTES)
  let control = 0
  for (let i = 0; i < n; i++) {
    const code = text.charCodeAt(i)
    if ((code < 32 && !(code >= 9 && code <= 13) && code !== 26 && code !== 27) || code === 0xfffe || code === 0xffff) control++
  }
  return control <= n * MAX_CONTROL_SHARE
}

const evenPart = (bytes: Uint8Array): Uint8Array => (bytes.length % 2 === 0 ? bytes : bytes.subarray(0, bytes.length - 1))

/** The text of a file with zero bytes in its beginning, when it is UTF-16 without a mark. */
function decodeUtf16(bytes: Uint8Array): DecodedSource | null {
  if (bytes.length % 2 === 1) return null
  const n = Math.min(bytes.length, SAMPLE_BYTES) & ~1
  const zeros = [0, 0]
  for (let i = 0; i < n; i++) if (bytes[i] === 0) zeros[i & 1]!++
  const [first, second] = zeros as [number, number]
  // The high byte of a Latin letter is zero. Of other scripts a low byte can be, as in `一`
  const least = (n / 2) * MIN_ZERO_SHARE
  const charset = second >= least && first * 4 <= second ? 'utf-16le' : first >= least && second * 4 <= first ? 'utf-16be' : null
  const text = charset ? strictly(charset, bytes) : null
  // a table of small numbers looks the same, but has no lines
  return charset && text !== null && readsAsText(text) && (text.length < 1_000 || /[\r\n]/.test(text)) ? { text, charset } : null
}

/** Whether a text that is not valid UTF-8 is UTF-8 all the same, with a few bytes broken by an editor or a cut. */
function isBrokenUtf8(bytes: Uint8Array): boolean {
  let whole = 0
  let broken = 0
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!
    if (byte < 0x80) continue
    const more = byte >= 0xc2 && byte < 0xe0 ? 1 : byte >= 0xe0 && byte < 0xf0 ? 2 : byte >= 0xf0 && byte < 0xf5 ? 3 : 0
    let has = 0
    while (has < more && (bytes[i + has + 1]! & 0xc0) === 0x80) has++
    if (more > 0 && has === more) whole++
    else broken++
    i += has
  }
  return whole > broken * 2
}

/**
 * Whether bytes that are valid GB18030 are Chinese. A text is mostly the 3,755 characters that people use most, whose two bytes
 * are both high (0xB0 to 0xD7, then from 0xA1). Western text has one high byte between low ones, Cyrillic text the
 * letters after them. Korean text has its syllables at the first half of those characters alone, and Japanese text in
 * EUC-JP its kana before them. Half-width kana in Shift JIS can be the same bytes: they have a voiced mark or a long vowel in
 * nearly every word, `ﾞ`, `ﾟ` or `ｰ`.
 */
function isChinese(bytes: Uint8Array): boolean {
  let common = 0
  let commonLater = 0
  let other = 0
  let marks = 0
  let highest = 0
  for (let i = 0; i < bytes.length; i++) {
    const first = bytes[i]!
    if (first < 0x80) continue
    const second = bytes[++i] ?? 0
    highest = Math.max(highest, first, second)
    for (const byte of [first, second]) if (byte === 0xb0 || byte === 0xde || byte === 0xdf) marks++
    // four bytes: a rare character
    if (second < 0x40) i += 2
    if (second >= 0xa1 && first >= 0xb0 && first <= 0xd7) {
      common++
      if (first > 0xc8) commonLater++
    } else if (second < 0xa1 || first < 0xa1 || first > 0xa3) other++ // the others are signs, such as `，` and `。`
  }
  return common >= 2 && common >= other * 3 && (common < 24 || commonLater > 0) && !(highest <= 0xdf && marks * 5 >= common)
}

/** Whether what decodes as Shift JIS is Japanese: a text in it has kana, and Windows-1252 has other signs at their bytes. */
function isJapanese(text: string): boolean {
  let kana = 0
  let half = 0
  let other = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) continue
    if (code >= 0x3041 && code <= 0x30fe) kana++
    else if (code >= 0xff61 && code <= 0xff9f) half++
    else other++
  }
  // `ÄÖÜ` is three half-width kana too: those count alone only when there are many
  return kana > 0 ? kana * 20 >= other + half : half >= 8 && half > other
}

/** Bytes that are a control character in ISO 8859-1 and nothing in Windows-1252. */
const ONLY_ISO: ReadonlySet<number> = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d])

/**
 * The text of a file and the character set it is in; null when it is no text. `codePage` is the one that the project
 * named for the repository's mainframe files.
 */
export function decodeSource(bytes: Uint8Array, codePage?: CodePage | null): DecodedSource | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder().decode(bytes), charset: 'utf-8' }
  const marked = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null
  if (marked) {
    const text = new TextDecoder(marked).decode(evenPart(bytes))
    return readsAsText(text) ? { text, charset: marked } : null
  }
  if (bytes.subarray(0, SAMPLE_BYTES).includes(0)) return decodeUtf16(bytes)
  const text = strictly('utf-8', bytes)
  if (text !== null) return { text, charset: 'utf-8' }
  if (codePage) {
    const page = decodeEbcdic(bytes, codePage)
    if (page !== null) return { text: page, charset: codePage }
  }
  // A Japanese text with full-width spaces (0x81 0x40) has EBCDIC's space in every line; its lines end as in ASCII
  const japanese = () => {
    const read = strictly('shift_jis', bytes)
    return read !== null && isJapanese(read) ? ({ text: read, charset: 'shift_jis' } as const) : null
  }
  if (looksLikeEbcdic(bytes)) return bytes.includes(0x0a) ? japanese() : null
  if (isBrokenUtf8(bytes)) return { text: new TextDecoder().decode(bytes), charset: 'utf-8' }
  const chinese = isChinese(bytes) ? strictly('gb18030', bytes) : null
  if (chinese !== null) return { text: chinese, charset: 'gb18030' }
  const inShiftJis = japanese()
  if (inShiftJis) return inShiftJis
  const latin = new TextDecoder('windows-1252').decode(bytes)
  if (!readsAsText(latin) && latin.length >= 32) return null
  return { text: latin, charset: bytes.some(byte => ONLY_ISO.has(byte)) ? 'iso-8859-1' : 'windows-1252' }
}
