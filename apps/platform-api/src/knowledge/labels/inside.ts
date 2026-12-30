/**
 * The Microsoft sensitivity labels that a file carries inside (SRC-15). They go with the file wherever it is copied, so a
 * document that somebody uploads says it too.
 *
 * - **Word, Excel and PowerPoint** (a zip of parts): `docMetadata/LabelInfo.xml` (MS-OFFCRYPTO, "LabelInfo stream"), which has a
 *   label's id and not its name. A file without that part has the older form alone: the properties
 *   `MSIP_Label_<id>_Enabled`, `_Name`, `_SetDate` and others in `docProps/custom.xml`. Microsoft reads the older form only when
 *   the newer one is not there, and so do we; the name is taken from it in both cases.
 * - **A saved email**: the header `MSIP_Labels`, with the same names (`MSIP_Label_<id>_Enabled=true; …`).
 * - **PDF, and Office files of the older formats**: the same names stand among the file's properties. They are looked for as
 *   they stand in the bytes, which finds the label's id, and its name where that is plain text beside it.
 *
 * Of two labels (a file can have had one of another company) each counts. The bytes come from outside: at most `PART_MAX` of a
 * part is unpacked, and what cannot be read says nothing.
 */
import { wholeText } from '@nexgile/db'
import { isMessageType, isOldOfficeType } from '@nexgile/file-readers/file-types'
import { partText, readPart } from '@nexgile/file-readers/office-package'
import { attribute, children, parseXml } from '@nexgile/file-readers/xml'

export interface InsideLabel {
  /** Purview's id of the label: a GUID in small letters. */
  id: string
  name: string | null
}

const GUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const PART_MAX = 1024 * 1024
/** Of an email: its header. */
const HEADER_MAX = 256 * 1024
const LABELS_MAX = 10
const NAME_MAX = 200
const KEY = 'MSIP_Label_'

const cleanName = (name: string | null | undefined): string | null => {
  const text = (name ?? '').toWellFormed().replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  return text === '' ? null : wholeText(text.slice(0, NAME_MAX)).trim()
}

/** What the properties `MSIP_Label_<id>_<what>` say, by the label's id. */
type Properties = Map<string, { enabled: boolean | null; name: string | null }>

function addProperty(into: Properties, key: string, value: string): void {
  const [, id, what] = new RegExp(`^MSIP_Label_(${GUID})_([A-Za-z]+)$`, 'i').exec(key.trim()) ?? []
  if (!id) return
  const label = into.get(id.toLowerCase()) ?? { enabled: null, name: null }
  if (/^enabled$/i.test(what!)) label.enabled = /^(?:true|1|-1)$/i.test(value.trim())
  else if (/^name$/i.test(what!)) label.name = cleanName(value)
  into.set(id.toLowerCase(), label)
}

const enabledOf = (found: Properties): InsideLabel[] => [...found].filter(([, label]) => label.enabled !== false).map(([id, { name }]) => ({ id, name }))

function ofPackage(bytes: Uint8Array): InsideLabel[] {
  const part = (path: string) => {
    const unpacked = readPart(bytes, path, PART_MAX)
    return unpacked && partText({ [path]: unpacked }, path)
  }
  const properties: Properties = new Map()
  const custom = part('docProps/custom.xml')
  if (custom?.includes(KEY)) for (const p of children(parseXml(custom).documentElement)) addProperty(properties, attribute(p, 'name'), p.textContent ?? '')
  const info = part('docMetadata/LabelInfo.xml')
  if (info === null) return enabledOf(properties)
  const found: InsideLabel[] = []
  for (const label of children(parseXml(info).documentElement)) {
    const id = new RegExp(GUID, 'i').exec(attribute(label, 'id'))?.[0].toLowerCase()
    const isOn = !/^(?:0|false)$/i.test(attribute(label, 'enabled')) && !/^(?:1|true)$/i.test(attribute(label, 'removed'))
    if (id && isOn) found.push({ id, name: properties.get(id)?.name ?? null })
  }
  return found
}

function ofMessage(bytes: Uint8Array): InsideLabel[] {
  const head = new TextDecoder().decode(bytes.subarray(0, HEADER_MAX))
  const header = head.slice(0, /\r?\n\r?\n/.exec(head)?.index ?? head.length).replace(/\r?\n[ \t]+/g, ' ')
  const properties: Properties = new Map()
  for (const [, value] of header.matchAll(/^msip_labels:(.*)$/gim)) {
    for (const pair of value!.split(';')) {
      const at = pair.indexOf('=')
      // a long header is folded wherever there is room, also in the middle of a name
      if (at > 0) addProperty(properties, pair.slice(0, at).replace(/\s+/g, ''), pair.slice(at + 1))
    }
  }
  return enabledOf(properties)
}

/** The names as they stand in the bytes, one byte or two a character. */
function ofBytes(bytes: Uint8Array): InsideLabel[] {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const properties: Properties = new Map()
  for (const encoding of ['latin1', 'utf16le'] as const) {
    const [key, width] = [Buffer.from(KEY, encoding), encoding === 'latin1' ? 1 : 2]
    for (let at = buffer.indexOf(key), seen = 0; at !== -1 && seen < 200; at = buffer.indexOf(key, at + key.length), seen++) {
      const text = buffer.toString(encoding, at, at + 700 * width)
      const [whole, id, what] = new RegExp(`^MSIP_Label_(${GUID})(?:_([A-Za-z]+))?`, 'i').exec(text) ?? []
      if (!whole || !id) continue
      // `(value)` in a PDF's dictionary, `>value<` in its XML; anywhere else the value stands somewhere else
      const value = /^\s*\(([^()\\]{1,400})\)/.exec(text.slice(whole.length))?.[1] ?? /^>([^<&]{1,400})</.exec(text.slice(whole.length))?.[1]
      const plain = value !== undefined && /^[\x20-\x7e\xa0-\xff]+$/.test(value) ? value : undefined
      if (what && plain !== undefined) addProperty(properties, whole, plain)
      else if (!properties.has(id.toLowerCase())) properties.set(id.toLowerCase(), { enabled: null, name: null })
    }
  }
  return enabledOf(properties)
}

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b

export function labelsInside(bytes: Uint8Array, contentType: string): InsideLabel[] {
  try {
    const found = isZip(bytes) ? ofPackage(bytes) : contentType === 'message/rfc822' ? ofMessage(bytes) : contentType === 'application/pdf' || isOldOfficeType(contentType) || isMessageType(contentType) ? ofBytes(bytes) : []
    return found.slice(0, LABELS_MAX)
  } catch {
    return []
  }
}
