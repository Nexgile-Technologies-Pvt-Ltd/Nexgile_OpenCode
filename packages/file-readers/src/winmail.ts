/**
 * `winmail.dat`: Outlook puts the files of an email, and sometimes its text, into this one file when it sends in its own format (MS-OXTNEF). Only Outlook
 * opens it: everybody else sees an email with one file of no use.
 */

import { inHex, viewOf } from './bytes.ts'
import { fileInObject } from './ole-object.ts'
import { OF_PICTURE } from './picture-names.ts'
import { isEmptyText, pageOfRich } from './rich-text-body.ts'
import type { PlacedFile } from './rich-text-words.ts'

export interface WinmailFile {
  name: string
  contentType: string | null
  bytes: Uint8Array
  /** The number by which its page names a picture (`Content-ID`). */
  id: string | null
  /** Outlook does not show it among the files. */
  isHidden: boolean
}
export interface Winmail {
  text: string | null
  html: string | null
  /** It has a text in Outlook's own format only, and that one is damaged. */
  isTextUnseen: boolean
  files: WinmailFile[]
}

const SIGNATURE = 0x223e9f78
/** Attributes: of the message, and of a file, each of which begins with `FILE_BEGINS`. */
const [PROPERTIES, CODE_PAGE, PLAIN_BODY] = [0x00069003, 0x00069007, 0x0002800c]
const [FILE_BEGINS, FILE_TITLE, FILE_DATA, FILE_PROPERTIES] = [0x00069002, 0x00018010, 0x0006800f, 0x00069005]
/** Properties by their number (MS-OXPROPS). */
const [BODY, BODY_RICH, BODY_HTML, DISPLAY_NAME, DATA, FILE_NAME, LONG_NAME, MIME, NUMBER, IS_HIDDEN] = [0x1000, 0x1009, 0x1013, 0x3001, 0x3701, 0x3704, 0x3707, 0x370e, 0x3712, 0x7ffe]
const [STRING, UNICODE, OBJECT, BINARY, MANY] = [0x1e, 0x1f, 0x0d, 0x102, 0x1000]
/** How many bytes a value of each type has. */
const SIZES: Readonly<Record<number, number>> = { 0x01: 0, 0x02: 2, 0x03: 4, 0x04: 4, 0x05: 8, 0x06: 8, 0x07: 8, 0x0a: 4, 0x0b: 2, 0x14: 8, 0x40: 8, 0x48: 16 }
/** Another message as a file: it is a `winmail.dat` of its own, behind these 16 bytes. */
const IS_MESSAGE = '0703020000000000c000000000000046'

/** An object of another program: a container, behind as many bytes. */
const IS_OBJECT = '0b00000000000000c000000000000046'

/** What the sender has on the computer, where nothing says it. */
const DEFAULT_PAGE = 1252

/** A file that stands nowhere in the text. */
const NOWHERE = 0xffffffff

interface HeldFile {
  title: string
  /** Before which sign of the text it stands. */
  place: number
  data: Uint8Array | null
  properties: Map<number, string | Uint8Array>
}

/** Null: these bytes are no such file, or a damaged one. `textIn`: a text in a code page of Windows. */
export async function openWinmail(bytes: Uint8Array, textIn: (bytes: Uint8Array, page: number) => string): Promise<Winmail | null> {
  const view = viewOf(bytes)
  if (bytes.length < 6 || view.getUint32(0, true) !== SIGNATURE) return null
  const out: Winmail = { text: null, html: null, isTextUnseen: false, files: [] }
  let page = DEFAULT_PAGE
  const plain = (from: Uint8Array): string => withoutEnd(textIn(from, page))
  const files: HeldFile[] = []
  let rich: Uint8Array | null = null
  try {
    for (let at = 6; at + 9 <= bytes.length; ) {
      const id = view.getUint32(at + 1, true)
      const size = view.getUint32(at + 5, true)
      const value = bytes.subarray(at + 9, at + 9 + size)
      const file = files.at(-1)
      if (value.length < size) throw new RangeError('cut off')
      if (id === CODE_PAGE && size >= 4) page = view.getUint32(at + 9, true)
      else if (id === PLAIN_BODY) out.text = plain(value)
      else if (id === PROPERTIES) {
        const properties = propertiesIn(value, plain)
        const [text, html, packed] = [BODY, BODY_HTML, BODY_RICH].map((name) => properties.get(name))
        if (typeof text === 'string') out.text = text
        if (html !== undefined) out.html = typeof html === 'string' ? html : textIn(html, page)
        if (packed instanceof Uint8Array) rich = packed
      } else if (id === FILE_BEGINS) files.push({ title: '', place: size >= 6 ? view.getUint32(at + 11, true) : NOWHERE, data: null, properties: new Map() })
      else if (id === FILE_TITLE && file) file.title = plain(value)
      else if (id === FILE_DATA && file) file.data = value
      else if (id === FILE_PROPERTIES && file) file.properties = propertiesIn(value, plain)
      at += 9 + size + 2
    }
  } catch {
    // what came before the damage is there
    if (files.length === 0 && out.text === null && out.html === null && rich === null) return null
  }
  const text = (value: string | Uint8Array | undefined): string => (typeof value === 'string' ? value : '')
  const placed: Array<PlacedFile & { place: number }> = []
  for (const { title, place, data, properties } of files) {
    const own = properties.get(DATA)
    if (own instanceof Uint8Array && inHex(own.subarray(0, 16)) === IS_OBJECT) {
      const { shown, ...object } = await fileInObject(title || text(properties.get(DISPLAY_NAME)) || 'Object', own.slice(16))
      const id = `object-${out.files.length}`
      const isShown = object.contentType?.startsWith('image/') === true
      out.files.push({ ...object, id: isShown ? id : null, isHidden: false })
      if (place !== NOWHERE) placed.push({ name: object.name, ...(isShown ? { address: `cid:${id}`, shown } : {}), place })
      continue
    }
    const isMessage = own instanceof Uint8Array && inHex(own.subarray(0, 16)) === IS_MESSAGE
    const said = text(properties.get(LONG_NAME)) || text(properties.get(FILE_NAME)) || title || text(properties.get(DISPLAY_NAME))
    const name = isMessage && !/\.msg$/i.test(said) ? `${said || 'Message'}.msg` : said
    // nothing here reads a message in this form, so it has a name and no bytes
    const seen = { id: text(properties.get(NUMBER)) || null, isHidden: properties.has(IS_HIDDEN) }
    if (isMessage) out.files.push({ ...seen, name, contentType: null, bytes: new Uint8Array() })
    else out.files.push({ ...seen, name, contentType: text(properties.get(MIME)) || null, bytes: (data ?? (own instanceof Uint8Array ? own : new Uint8Array())).slice() })
    if (place !== NOWHERE) placed.push({ name, isPicture: !isMessage && OF_PICTURE.test(name), place })
  }
  if (rich && out.html === null) {
    out.html = pageOfRich({ packed: rich, text: out.text, files: placed.sort((a, b) => a.place - b.place) })
    out.isTextUnseen = out.html === null && isEmptyText(out.text)
  }
  return out
}

const withoutEnd = (text: string): string => text.replace(/\0[\s\S]*$/, '')

/** Those with words or bytes, and `IS_HIDDEN` where it is said. The others are passed over. */
function propertiesIn(bytes: Uint8Array, plain: (bytes: Uint8Array) => string): Map<number, string | Uint8Array> {
  const view = viewOf(bytes)
  const found = new Map<number, string | Uint8Array>()
  let at = 4
  const number = (): number => {
    at += 4
    return view.getUint32(at - 4, true)
  }
  const take = (size: number): Uint8Array => {
    const value = bytes.subarray(at, at + size)
    if (value.length < size) throw new RangeError('cut off')
    // to the next of every four bytes
    at += (size + 3) & ~3
    return value
  }
  for (let left = view.getUint32(0, true); left > 0 && at + 4 <= bytes.length; left--) {
    const [type, id] = [view.getUint16(at, true), view.getUint16(at + 2, true)]
    at += 4
    if (id >= 0x8000) {
      // a name of its own: who has given it, and a number or words
      at += 16
      if (number() === 0) at += 4
      else take(number())
    }
    const isMany = (type & MANY) !== 0
    const one = type & ~MANY
    if (one === STRING || one === UNICODE || one === BINARY || one === OBJECT) {
      for (let values = number(); values > 0; values--) {
        const value = take(number())
        if (!found.has(id)) found.set(id, one === UNICODE ? withoutEnd(new TextDecoder('utf-16le').decode(value)) : one === STRING ? plain(value) : value)
      }
      continue
    }
    const size = SIZES[one]
    if (size === undefined) throw new RangeError('no type')
    for (let values = isMany ? number() : 1; values > 0; values--) {
      const value = take(size)
      if (id === IS_HIDDEN && value[0] === 1) found.set(id, value)
    }
  }
  return found
}
