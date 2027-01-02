/** Made-up saved emails for the converter's tests (DRD-11): `emlFile` writes one as mail programs do, `msgFile` as Outlook. */
import { crc32 } from 'node:zlib'
import { burn, type Entry } from '@kenjiuno/msgreader/lib/Burner.js'
import { packedRich, wrappedPage } from './rich-text.ts'

export interface MadeAttachment {
  name: string
  type?: string
  bytes: Uint8Array | string
  /** Stands in the text (a signature's logo) and is no attachment to a reader. */
  inline?: string
  /** `.msg` only: Outlook does not show it among the files, as it does with a picture of the text. */
  hidden?: boolean
  /** `.msg` only: before which sign of the text it stands. */
  place?: number
  /** `.msg` only: the attachment is a message itself. */
  message?: MadeMessage
  /** `.msg` only: it is an object of another program, with these streams, as a picture is that somebody has pasted into rich text. */
  object?: Record<string, Uint8Array>
}

export interface MadeMessage {
  subject?: string
  from?: [name: string, address: string]
  to?: Array<[name: string, address: string]>
  cc?: Array<[name: string, address: string]>
  /** The day and time in UTC, as `2026-03-05T09:30:00Z`. */
  date?: string
  text?: string
  html?: string
  /** `.msg` only: its text as Outlook itself keeps it (`packedRich`), which most files have in place of a page. */
  rich?: Uint8Array
  /** `.msg` only: somebody has changed the text, and not its rich form. */
  isRichOld?: boolean
  attachments?: MadeAttachment[]
  /** `.msg` only: what Outlook takes it for, where it is no ordinary email. */
  kind?: string
  /** `.msg` only: an invitation. */
  meeting?: { start: string; end?: string; where?: string }
}

const bytesOf = (value: Uint8Array | string): Uint8Array => (typeof value === 'string' ? new TextEncoder().encode(value) : value)
const base64 = (value: Uint8Array | string): string => Buffer.from(bytesOf(value)).toString('base64').replace(/(.{76})/g, '$1\r\n')
const encoded = (text: string): string => (/^[\x20-\x7e]*$/.test(text) ? text : `=?utf-8?B?${Buffer.from(text).toString('base64')}?=`)
const person = ([name, address]: [string, string]): string => (name ? `"${encoded(name)}" <${address}>` : address)

export function emlFile({ subject, from, to = [], cc = [], date, text, html, attachments = [] }: MadeMessage): Uint8Array {
  // a message inside a message has its own
  const part = `part-${crc32(`${subject}\n${text}`).toString(36)}`
  const lines = [
    ...(from ? [`From: ${person(from)}`] : []),
    ...(to.length > 0 ? [`To: ${to.map(person).join(',\r\n ')}`] : []),
    ...(cc.length > 0 ? [`Cc: ${cc.map(person).join(', ')}`] : []),
    ...(subject === undefined ? [] : [`Subject: ${encoded(subject)}`]),
    ...(date ? [`Date: ${new Date(date).toUTCString().replace('GMT', '+0000')}`] : []),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${part}"`,
    '',
    `--${part}`,
    `Content-Type: multipart/alternative; boundary="${part}-text"`,
    '',
    ...[['plain', text] as const, ['html', html] as const].flatMap(([kind, body]) => (body === undefined ? [] : [`--${part}-text`, `Content-Type: text/${kind}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', base64(body)])),
    `--${part}-text--`,
    ...attachments.flatMap((a) => [
      `--${part}`,
      `Content-Type: ${a.type ?? 'application/octet-stream'}; name="${encoded(a.name)}"`,
      ...(a.type === 'message/rfc822' ? [] : ['Content-Transfer-Encoding: base64']),
      ...(a.inline ? [`Content-ID: <${a.inline}>`, 'Content-Disposition: inline'] : [`Content-Disposition: attachment; filename="${encoded(a.name)}"`]),
      '',
      a.type === 'message/rfc822' ? new TextDecoder().decode(bytesOf(a.bytes)) : base64(a.bytes),
    ]),
    `--${part}--`,
    '',
  ]
  return new TextEncoder().encode(lines.join('\r\n'))
}

// ── .msg (MS-OXMSG): each property is a stream named by its tag, fixed ones stand in one stream of 16 bytes each ──────

const UNICODE = 0x001f
const BINARY = 0x0102
const LONG = 0x0003
const TIME = 0x0040
const BOOLEAN = 0x000b
/** Types of an entry (the Burner's `TypeEnum`, whose module gives only its types). */
const DIRECTORY = 1
const DOCUMENT = 2
const ROOT = 5

const tagOf = (id: number, type: number) => `__substg1.0_${(((id << 16) | type) >>> 0).toString(16).toUpperCase().padStart(8, '0')}`

interface Folder {
  name: string
  streams: Array<[name: string, bytes: Uint8Array]>
  folders: Folder[]
}

/** The streams of a storage: `texts` and `blobs` by their property's number, `fixed` in the property stream after a head of `head` zeros. */
function storage(name: string, head: number, texts: Record<number, string | undefined>, fixed: Array<[id: number, type: number, value: bigint]>, blobs: Record<number, Uint8Array> = {}): Folder {
  const streams: Folder['streams'] = []
  const properties = new DataView(new ArrayBuffer(head + fixed.length * 16))
  fixed.forEach(([id, type, value], i) => {
    properties.setUint32(head + i * 16, ((id << 16) | type) >>> 0, true)
    properties.setUint32(head + i * 16 + 4, 6, true)
    properties.setBigUint64(head + i * 16 + 8, value, true)
  })
  for (const [id, text] of Object.entries(texts)) if (text !== undefined) streams.push([tagOf(Number(id), UNICODE), new Uint8Array(Buffer.from(text, 'utf16le'))])
  for (const [id, blob] of Object.entries(blobs)) streams.push([tagOf(Number(id), BINARY), blob])
  streams.push(['__properties_version1.0', new Uint8Array(properties.buffer)])
  return { name, streams, folders: [] }
}

/** Properties of a meeting have no number of their own: a list in the file says which ones are meant (MS-OXMSG 2.2.3), in this order. */
const [START, END, PLACE] = [0x8000, 0x8001, 0x8002]
const MEETING_PROPERTIES = [0x820d, 0x820e, 0x8208]
const OF_MEETINGS = '0220060000000000c000000000000046'
/** The first set of names that the file itself brings. */
const FIRST_SET = 3

const windowsTime = (date: string) => (BigInt(Date.parse(date)) + 11_644_473_600_000n) * 10_000n

function messageStorage(name: string, message: MadeMessage, head: number): Folder {
  const { subject, from, to = [], cc = [], date, text, html, rich, isRichOld, attachments = [], kind = 'IPM.Note', meeting } = message
  const out = storage(
    name,
    head,
    { 0x001a: kind, 0x0037: subject, 0x0c1a: from?.[0], 0x0c1f: from?.[1], 0x5d01: from?.[1], 0x1000: text, [PLACE]: meeting?.where },
    [
      ...[[0x0039, date] as const, [START, meeting?.start] as const, [END, meeting?.end] as const].flatMap(([id, at]) => (at ? [[id, TIME, windowsTime(at)] as [number, number, bigint]] : [])),
      [0x3fde, LONG, 65001n],
      ...(rich === undefined ? [] : [[0x0e1f, BOOLEAN, isRichOld ? 0n : 1n] as [number, number, bigint]]),
    ],
    Object.fromEntries([...(html === undefined ? [] : [[0x1013, new TextEncoder().encode(html)] as const]), ...(rich === undefined ? [] : [[0x1009, rich] as const])]),
  )
  const recipients = [...to.map((r) => [r, 1n] as const), ...cc.map((r) => [r, 2n] as const)]
  recipients.forEach(([[shown, address], kind], i) => out.folders.push(storage(`__recip_version1.0_#${i.toString(16).toUpperCase().padStart(8, '0')}`, 8, { 0x3001: shown, 0x3003: address, 0x39fe: address }, [[0x0c15, LONG, kind]])))
  attachments.forEach((a, i) => {
    const folder = `__attach_version1.0_#${i.toString(16).toUpperCase().padStart(8, '0')}`
    const texts = { 0x3001: a.name, 0x3704: a.name, 0x3707: a.message ? undefined : a.name, 0x370e: a.type, 0x3712: a.inline }
    const attached = storage(folder, 8, texts, [[0x3705, LONG, a.message ? 5n : a.object ? 6n : 1n], [0x370b, LONG, BigInt(a.place ?? 0xffffffff)], ...(a.hidden ? [[0x7ffe, BOOLEAN, 1n] as [number, number, bigint]] : [])], a.message || a.object ? {} : { 0x3701: bytesOf(a.bytes) })
    if (a.message) attached.folders.push(messageStorage('__substg1.0_3701000D', a.message, 24))
    if (a.object) attached.folders.push({ name: '__substg1.0_3701000D', streams: Object.entries(a.object), folders: [] })
    out.folders.push(attached)
  })
  return out
}

export function msgFile(message: MadeMessage): Uint8Array {
  const entries: Entry[] = []
  const add = (folder: Folder, type: number): number => {
    const at = entries.push({ name: folder.name, type, length: 0, children: [] }) - 1
    const children = [
      ...folder.streams.map(([name, bytes]) => entries.push({ name, type: DOCUMENT, length: bytes.length, binaryProvider: () => bytes }) - 1),
      ...folder.folders.map((f) => add(f, DIRECTORY)),
    ]
    entries[at]!.children = children
    return at
  }
  const root = messageStorage('Root Entry', message, 32)
  const list = new DataView(new ArrayBuffer(MEETING_PROPERTIES.length * 8))
  MEETING_PROPERTIES.forEach((name, index) => {
    list.setUint32(index * 8, name, true)
    list.setUint16(index * 8 + 4, FIRST_SET << 1, true)
    list.setUint16(index * 8 + 6, index, true)
  })
  const names = [new Uint8Array(Buffer.from(OF_MEETINGS, 'hex')), new Uint8Array(list.buffer), new Uint8Array()]
  root.folders.push({ name: '__nameid_version1.0', streams: names.map((bytes, index) => [tagOf(2 + index, BINARY), bytes]), folders: [] })
  add(root, ROOT)
  return new Uint8Array(burn(entries))
}

/** As Outlook itself saves one: the page lies only in the rich text that Outlook has made of it. */
export const savedByOutlook = ({ html, ...message }: MadeMessage): Uint8Array => msgFile({ ...message, ...(html === undefined ? {} : { rich: packedRich(wrappedPage(html)) }) })
