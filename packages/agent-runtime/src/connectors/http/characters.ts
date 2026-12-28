/**
 * The text of an answer that is no JSON. Old systems often say another character set than the one they write, and a "ü" that is read wrong is
 * another name. So the bytes decide where they can: what is UTF-8 throughout is no other set by chance. (docs/agents/xml.md)
 */
import { CallFailure } from '../failure.ts'

/** Which set the bytes themselves show: by the mark in front, or by the zeros of a set with two bytes for each sign. */
function shapeOf(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' | null {
  const [a, b, c] = bytes
  if (a === 0xef && b === 0xbb && c === 0xbf) return 'utf-8'
  if (a === 0xff && b === 0xfe) return 'utf-16le'
  if (a === 0xfe && b === 0xff) return 'utf-16be'
  if (a !== undefined && b !== undefined && (a === 0) !== (b === 0)) return a === 0 ? 'utf-16be' : 'utf-16le'
  return null
}

const XML_HEAD = /^\s*<\?xml\s[^>]*?\sencoding\s*=\s*["']([A-Za-z][\w.:-]{0,39})["']/

/** The names as this program knows them: "latin1" is "windows-1252". Undefined: a set that nobody here can read. */
function known(name: string): string | undefined {
  try {
    return new TextDecoder(name as 'utf-8').encoding
  } catch {
    return undefined
  }
}

const isWide = (name: string): boolean => name.startsWith('utf-16')
/** One byte for each sign. Any bytes at all can be read in them, so that they can be read proves nothing. */
const isNarrow = (name: string): boolean => /^(?:windows-|iso-8859-|koi8-|macintosh|x-mac-|ibm)/.test(name)

export interface Characters {
  text: string
  notes: string[]
}

export interface CharacterOptions {
  /** The set that the head of the answer names. */
  said: string | undefined
  system: string
  /** The bytes end somewhere in the middle, maybe within a sign. */
  isPart?: boolean
}

export function charactersIn(bytes: Uint8Array, { said, system, isPart = false }: CharacterOptions): Characters {
  const decode = (name: string, fatal: boolean): string | null => {
    try {
      return new TextDecoder(name as 'utf-8', { fatal }).decode(bytes, { stream: isPart })
    } catch {
      return null
    }
  }
  const inside = XML_HEAD.exec(new TextDecoder('latin1' as 'utf-8').decode(bytes.subarray(0, 400)).replaceAll('\0', '').replace(/^(?:\u00ef\u00bb\u00bf|\u00ff\u00fe|\u00fe\u00ff)/, ''))?.[1]
  const all = [said, inside].filter((name) => name !== undefined)
  const names = [...new Set(all.map(known).filter((name) => name !== undefined))]
  if (all.length > 0 && names.length === 0) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} is written with signs that are not known here.`)

  const read = (name: string, text: string): Characters => {
    const isAsSaid = names.includes(name) || (isWide(name) && names.some(isWide))
    if (names.length === 0) return { text, notes: name === 'utf-8' || isWide(name) ? [] : [`${sentence(system)} does not say in which character set it writes, and it is not UTF-8. The answer was read as "${name}".`] }
    if (isAsSaid && names.length === 1) return { text, notes: [] }
    const others = names.filter((one) => one !== name).map((one) => `"${one}"`)
    return { text, notes: [`${sentence(system)} says that it writes in the character set ${others.join(' or ')}, and it writes in "${name}". The answer was read as what it is.`] }
  }

  const shape = shapeOf(bytes)
  if (shape !== null) return read(shape, decode(shape, false)!)
  // its signs say more than the bytes: a short text in them can look like UTF-8
  for (const name of names) if (!isNarrow(name) && !isWide(name) && name !== 'utf-8' && names.length === 1) {
    const text = decode(name, true)
    if (text !== null) return read(name, text)
  }
  const plain = decode('utf-8', true)
  if (plain !== null) return isAscii(bytes) ? { text: plain, notes: [] } : read('utf-8', plain)
  for (const name of [...names.filter((name) => !isWide(name) && name !== 'utf-8'), 'windows-1252']) {
    const text = decode(name, true)
    if (text !== null) return read(name, text)
  }
  return read('windows-1252', decode('windows-1252', false)!)
}

function isAscii(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte > 0x7f) return false
  return true
}

const sentence = (system: string): string => system.charAt(0).toUpperCase() + system.slice(1)
