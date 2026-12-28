/** The signs at the beginning of files that say what they are. The kinds that need a look at more than that are in `look.ts`. */
import { TYPES } from './types.ts'

const text = (sign: string) => [...sign].map((one) => one.charCodeAt(0))
interface Sign {
  type: string
  at?: number
  bytes: readonly number[]
}

const SIGNS: readonly Sign[] = [
  { type: 'image/png', bytes: [0x89, ...text('PNG\r\n'), 0x1a, 0x0a] },
  { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/gif', bytes: text('GIF87a') },
  { type: 'image/gif', bytes: text('GIF89a') },
  { type: 'image/tiff', bytes: [...text('II'), 0x2a, 0] },
  { type: 'image/tiff', bytes: [...text('MM'), 0, 0x2a] },
  { type: 'image/vnd.adobe.photoshop', bytes: text('8BPS') },
  { type: 'image/x-icon', bytes: [0, 0, 1, 0] },
  { type: 'image/jp2', bytes: [0, 0, 0, 0x0c, ...text('jP  ')] },
  { type: TYPES.rtf, bytes: text('{\\rtf') },
  { type: 'application/postscript', bytes: text('%!PS') },
  { type: 'application/x-7z-compressed', bytes: [...text('7z'), 0xbc, 0xaf, 0x27, 0x1c] },
  { type: 'application/vnd.rar', bytes: [...text('Rar!'), 0x1a, 0x07] },
  { type: 'application/gzip', bytes: [0x1f, 0x8b, 0x08] },
  { type: 'application/x-bzip2', bytes: text('BZh') },
  { type: 'application/x-xz', bytes: [0xfd, ...text('7zXZ'), 0] },
  { type: 'application/zstd', bytes: [0x28, 0xb5, 0x2f, 0xfd] },
  { type: 'application/x-tar', at: 257, bytes: text('ustar') },
  { type: 'application/vnd.sqlite3', bytes: [...text('SQLite format 3'), 0] },
  { type: 'audio/mpeg', bytes: text('ID3') },
  { type: 'audio/flac', bytes: text('fLaC') },
  { type: 'audio/ogg', bytes: text('OggS') },
  { type: 'video/webm', bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  { type: 'font/woff', bytes: text('wOFF') },
  { type: 'font/woff2', bytes: text('wOF2') },
  // programs: Windows, Linux, macOS (each way round, and several in one), Java, a shortcut of Windows, packages of Linux, and whatever a shell runs
  { type: TYPES.program, bytes: text('MZ') },
  { type: TYPES.program, bytes: [0x7f, ...text('ELF')] },
  { type: TYPES.program, bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { type: TYPES.program, bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { type: TYPES.program, bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { type: TYPES.program, bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { type: TYPES.program, bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { type: TYPES.program, bytes: [0x4c, 0, 0, 0, 0x01, 0x14, 0x02, 0] },
  { type: TYPES.program, bytes: text('!<arch>\n') },
  { type: TYPES.program, bytes: [0xed, 0xab, 0xee, 0xdb] },
  { type: TYPES.program, bytes: text('#!') },
]

/** Pictures and films that stand in boxes: the name of the first box says which. */
const BRANDS: Readonly<Record<string, string>> = {
  heic: 'image/heic', heix: 'image/heic', heim: 'image/heic', heis: 'image/heic', hevc: 'image/heic', hevx: 'image/heic', mif1: 'image/heic', msf1: 'image/heic', avif: 'image/avif', avis: 'image/avif', 'qt  ': 'video/quicktime', 'M4A ': 'audio/mp4', 'M4B ': 'audio/mp4',
}
const RIFF: Readonly<Record<string, string>> = { WEBP: 'image/webp', 'WAVE': 'audio/wav', 'AVI ': 'video/x-msvideo' }

export const lettersAt = (bytes: Uint8Array, at: number, count: number): string => String.fromCharCode(...bytes.subarray(at, at + count))

/** What the first bytes say, or null. */
export function signOf(head: Uint8Array): string | null {
  const found = SIGNS.find(({ at = 0, bytes }) => head.length >= at + bytes.length && bytes.every((one, index) => head[at + index] === one))
  if (found) return found.type
  if (lettersAt(head, 0, 4) === 'RIFF' && Object.hasOwn(RIFF, lettersAt(head, 8, 4))) return RIFF[lettersAt(head, 8, 4)]!
  if (lettersAt(head, 4, 4) === 'ftyp') return heifOrFilm(head)
  // two letters are no proof: the size of the picture stands behind them, and four empty bytes
  if (lettersAt(head, 0, 2) === 'BM' && head.length >= 26 && [6, 7, 8, 9].every((at) => head[at] === 0)) return 'image/bmp'
  // the sound of a film without a name in front: eleven bits, a layer, and a rate that exists
  if (head[0] === 0xff && head.length > 3 && (head[1]! & 0xe6) === 0xe2 && head[2]! >> 4 !== 15 && ((head[2]! >> 2) & 3) !== 3) return 'audio/mpeg'
  return null
}

/** A phone writes `mif1` in front and says further back what it is. */
function heifOrFilm(head: Uint8Array): string {
  const size = Math.min(new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0), head.length, 256)
  const names = [lettersAt(head, 8, 4), ...Array.from({ length: Math.max(0, Math.floor((size - 16) / 4)) }, (_, index) => lettersAt(head, 16 + index * 4, 4))]
  if (names.some((name) => name === 'avif' || name === 'avis')) return 'image/avif'
  return Object.hasOwn(BRANDS, names[0]!) ? BRANDS[names[0]!]! : names.some((name) => BRANDS[name] === 'image/heic') ? 'image/heic' : 'video/mp4'
}
