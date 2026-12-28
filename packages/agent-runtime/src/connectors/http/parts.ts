/**
 * An answer that brings files with it: MTOM and SOAP with attachments send several parts, and one of them is the message.
 * (https://www.w3.org/TR/soap12-mtom/, RFC 2387)
 */
export interface RootPart {
  bytes: Uint8Array
  /** Its own content type, with the character set. */
  type: string | null
  /** How many parts stand beside it. */
  others: number
}

const valueOf = (type: string, name: string): string | undefined => {
  const [, quoted, plain] = new RegExp(String.raw`;\s*${name}\s*=\s*(?:"([^"]*)"|([^\s;"]+))`, 'i').exec(type) ?? []
  return quoted ?? plain
}

export function rootPartOf(bytes: Uint8Array, type: string | null): RootPart {
  const boundary = type !== null && /^\s*multipart\//i.test(type) ? valueOf(type, 'boundary') : undefined
  if (type === null || boundary === undefined) return { bytes, type, others: 0 }
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const line = Buffer.from(`--${boundary}`, 'latin1')
  const places: number[] = []
  // a boundary stands at the begin of a line
  for (let at = all.indexOf(line); at >= 0; at = all.indexOf(line, at + line.length)) if (at === 0 || all[at - 1] === 0x0a) places.push(at)
  const parts = places.slice(0, -1).flatMap((place, index) => {
    const begin = all.indexOf('\n', place) + 1
    const end = places[index + 1]!
    const empty = [all.indexOf('\r\n\r\n', begin), all.indexOf('\n\n', begin)].filter((at) => at >= 0 && at < end)
    if (begin === 0 || empty.length === 0) return []
    const head = Math.min(...empty)
    const heads = new Map(all.toString('latin1', begin, head).replaceAll(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).map((one) => [one.slice(0, one.indexOf(':')).trim().toLowerCase(), one.slice(one.indexOf(':') + 1).trim()] as const))
    const from = head + (all[head] === 0x0d ? 4 : 2)
    const to = end - (all[end - 2] === 0x0d ? 2 : 1)
    return [{ heads, bytes: all.subarray(from, Math.max(from, to)) }]
  })
  const start = valueOf(type, 'start')
  const root = parts.find(({ heads }) => start !== undefined && heads.get('content-id') === start) ?? parts[0]
  // what is no such message is told as what it is by whoever reads it
  if (!root) return { bytes, type: null, others: 0 }
  return { bytes: root.bytes, type: root.heads.get('content-type') ?? null, others: parts.length - 1 }
}
