/**
 * A WebM file of pictures that a browser encoded (CWK-5). Written here and not by the browser's own recorder, which leaves out how long the
 * film is and where its whole pictures are: without both, a player cannot jump. They stand first here, so a player that reads the film
 * over the network needs one more request for a jump, and no more.
 */

export interface EncodedPicture {
  /** When it is shown, in ms. */
  at: number
  /** A whole picture, not only what changed: a player can begin here. */
  whole: boolean
  data: Uint8Array
}

export interface WebmInput {
  width: number
  height: number
  codec: 'V_VP8' | 'V_VP9'
  /** In ms. */
  length: number
  /** In order; the first one is a whole one. */
  pictures: readonly EncodedPicture[]
}

type Bytes = Uint8Array
const text = new TextEncoder()

const joined = (parts: readonly Bytes[]): Bytes => {
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** A length as EBML writes it, in `width` bytes. */
function sizeOf(n: number, width = n < 0x7f ? 1 : n < 0x3fff ? 2 : n < 0x1fffff ? 3 : n < 0xfffffff ? 4 : 8): Bytes {
  const bytes = new Uint8Array(width)
  let rest = n
  for (let i = width - 1; i >= 0; i--) {
    bytes[i] = rest % 256
    rest = Math.floor(rest / 256)
  }
  bytes[0]! |= 1 << (8 - width)
  return bytes
}

const number = (n: number, width = 0): Bytes => {
  const bytes: number[] = []
  for (let rest = n; rest > 0 || bytes.length < Math.max(1, width); rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return Uint8Array.from(bytes)
}
const float = (n: number): Bytes => {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, n)
  return bytes
}
const id = (n: number): Bytes => number(n)
const element = (name: number, ...parts: Bytes[]): Bytes => {
  const inside = joined(parts)
  return joined([id(name), sizeOf(inside.length), inside])
}

/** Pictures from one whole one to before the next: a cluster. A block's time counts from its cluster in 16 bits, so a long one is split. */
function clustersOf(pictures: readonly EncodedPicture[]): EncodedPicture[][] {
  const clusters: EncodedPicture[][] = []
  for (const picture of pictures) {
    const now = clusters.at(-1)
    if (!now || picture.whole || picture.at - now[0]!.at > 30_000) clusters.push([picture])
    else now.push(picture)
  }
  return clusters
}

export function webm({ width, height, codec, length, pictures }: WebmInput): Bytes {
  const head = element(0x1a45dfa3,
    element(0x4286, number(1)), element(0x42f7, number(1)), element(0x42f2, number(4)), element(0x42f3, number(8)),
    element(0x4282, text.encode('webm')), element(0x4287, number(4)), element(0x4285, number(2)))
  const info = element(0x1549a966,
    element(0x2ad7b1, number(1_000_000)), element(0x4489, float(length)), element(0x4d80, text.encode('nexgile')), element(0x5741, text.encode('nexgile')))
  const tracks = element(0x1654ae6b, element(0xae,
    element(0xd7, number(1)), element(0x73c5, number(1)), element(0x83, number(1)), element(0x9c, number(0)), element(0x86, text.encode(codec)),
    element(0xe0, element(0xb0, number(width)), element(0xba, number(height)))))
  const clusters = clustersOf(pictures).map((of) => {
    const from = Math.round(of[0]!.at)
    const blocks = of.map(({ at, whole, data }) => {
      const after = Math.round(at) - from
      return joined([id(0xa3), sizeOf(data.length + 4), Uint8Array.from([0x81, (after >> 8) & 0xff, after & 0xff, whole ? 0x80 : 0]), data])
    })
    return { from, whole: of[0]!.whole, bytes: element(0x1f43b675, element(0xe7, number(from)), ...blocks) }
  })
  // each place is written in eight bytes, so that the list is as long before the places are known as after
  const cues = (places: readonly number[]) => element(0x1c53bb6b, ...clusters.flatMap(({ from, whole }, i) => (whole
    ? [element(0xbb, element(0xb3, number(from)), element(0xb7, element(0xf7, number(1)), element(0xf1, number(places[i] ?? 0, 8))))]
    : [])))
  let at = info.length + tracks.length + cues([]).length
  const places = clusters.map(({ bytes }) => {
    const place = at
    at += bytes.length
    return place
  })
  return joined([head, id(0x18538067), sizeOf(at, 8), info, tracks, cues(places), ...clusters.map(({ bytes }) => bytes)])
}
