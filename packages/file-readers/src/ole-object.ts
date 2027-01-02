/**
 * What another program has left in an email that somebody wrote in rich text: a screenshot from the clipboard, a sheet of Excel, a file as a sign. Outlook keeps
 * it as an object of that program, with its bytes in streams, and a name that says only what kind it is.
 */
import { bitmapAsPng } from './bitmap.ts'
import { viewOf } from './bytes.ts'
import { imageInfo } from './image-info.ts'

export interface FileInObject {
  name: string
  contentType: string | null
  bytes: Uint8Array
  /** How large it is shown, in pixels. */
  shown: { width: number; height: number } | null
}

/** Files of old programs are such a container themselves. */
const WHOLE: Readonly<Record<string, string>> = { Workbook: 'xls', Book: 'xls', WordDocument: 'doc', 'PowerPoint Document': 'ppt' }
/** A hundredth of a millimetre, in pixels. */
const PIXELS = 96 / 2540

/** `given`: what Outlook calls it. `whole`: the container with its streams. */
export async function fileInObject(given: string, whole: Uint8Array): Promise<FileInObject> {
  const streams = await streamsOf(whole)
  const kind = Object.keys(WHOLE).find((name) => streams.has(name))
  if (kind) return { name: `${given}.${WHOLE[kind]}`, contentType: null, bytes: whole, shown: null }
  const packed = packageIn(streams.get('\u0001Ole10Native'))
  if (packed) return { name: packed.name || given, contentType: null, bytes: packed.bytes, shown: null }
  const office = streams.get('Package')
  if (office) return { name: `${given}.${officeKind(office)}`, contentType: null, bytes: office, shown: null }
  const contents = streams.get('CONTENTS')
  if (contents) {
    const picture = pictureIn(contents)
    const place = streams.get('\u0003MailStream')
    const [width, height] = place && place.length >= 12 ? [4, 8].map((at) => Math.round(viewOf(place).getInt32(at, true) * PIXELS)) as [number, number] : [0, 0]
    if (picture) return { name: `${given}.${picture.end}`, contentType: picture.type, bytes: picture.bytes, shown: width > 0 && height > 0 ? { width, height } : null }
  }
  return { name: given, contentType: null, bytes: whole, shown: null }
}

/** By their names; none where it is no container. */
async function streamsOf(whole: Uint8Array): Promise<ReadonlyMap<string, Uint8Array>> {
  // who opens an email of Outlook has loaded the package anyway
  const { Reader } = await import('@kenjiuno/msgreader/lib/Reader.js')
  try {
    const reader = new Reader(whole.slice().buffer)
    if (!reader.isMSGFile()) return new Map()
    reader.parse()
    return new Map(reader.rootFolder().fileNameSets().map(({ name, provider }) => [name, provider()]))
  } catch {
    return new Map()
  }
}

function pictureIn(bytes: Uint8Array): { end: string; type: string; bytes: Uint8Array } | null {
  const png = bitmapAsPng(bytes)
  if (png) return { end: 'png', type: 'image/png', bytes: png }
  const type = imageInfo(bytes)?.contentType
  if (type) return { end: type.replace('image/', '').replace('jpeg', 'jpg'), type, bytes }
  const isDrawing = bytes.length > 44 && viewOf(bytes).getUint32(0, true) === 1 && new TextDecoder('latin1').decode(bytes.subarray(40, 44)) === ' EMF'
  if (isDrawing) return { end: 'emf', type: 'image/x-emf', bytes }
  const isOlder = bytes.length > 18 && (viewOf(bytes).getUint32(0, true) === 0x9ac6cdd7 || viewOf(bytes).getUint32(0, true) === 0x00090001)
  return isOlder ? { end: 'wmf', type: 'image/x-wmf', bytes } : null
}

/** The names of its parts stand in every such file as they are. */
function officeKind(bytes: Uint8Array): string {
  const names = new TextDecoder('latin1').decode(bytes.length > 200_000 ? bytes.subarray(-100_000) : bytes)
  return names.includes('word/') ? 'docx' : names.includes('ppt/') ? 'pptx' : names.includes('xl/') ? 'xlsx' : 'zip'
}

/** A file that somebody has put into the text as a sign: its name, where it came from, and its bytes. Null: it is none, or damaged. */
function packageIn(stream: Uint8Array | undefined): { name: string; bytes: Uint8Array } | null {
  if (!stream || stream.length < 12 || viewOf(stream).getUint16(4, true) !== 2) return null
  const view = viewOf(stream)
  let at = 6
  const words = (): string => {
    const end = stream.indexOf(0, at)
    if (end < 0) return ''
    const said = new TextDecoder('windows-1252').decode(stream.subarray(at, end))
    at = end + 1
    return said
  }
  const label = words()
  const path = words()
  at += 4
  if (at + 4 > stream.length) return null
  at += 4 + view.getUint32(at, true)
  if (at + 4 > stream.length) return null
  const size = view.getUint32(at, true)
  const bytes = stream.subarray(at + 4, at + 4 + size)
  if (size === 0 || bytes.length < size) return null
  return { name: (label || path).split(/[\\/]/).at(-1)!.trim(), bytes }
}
