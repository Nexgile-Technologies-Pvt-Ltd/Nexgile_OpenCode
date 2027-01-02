/** Opens a photo of an iPhone (HEIC) where the browser cannot, with libheif, which stays a file of its own (`photos.ts`). It also turns it upright. */
/// <reference lib="webworker" />

export interface PhotoRequest {
  file: Blob
  /** The address of libheif. */
  libheif: string
}
/** `program`: libheif did not load. */
export type PhotoReply = { picture: ImageBitmap } | { failed: 'photo' | 'program' }

interface HeifImage {
  get_width(): number
  get_height(): number
  display(into: { data: Uint8ClampedArray; width: number; height: number }, done: (shown: { data: Uint8ClampedArray<ArrayBuffer> } | null) => void): void
}
interface Libheif {
  ready?: Promise<unknown>
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] }
}

/** More dots than any telephone has. */
const MOST_PIXELS = 100_000_000

/** What a photo of an iPhone calls its colours, as its profile writes it (UTF-16). */
const WIDE_COLOURS = [...'Display P3'].flatMap((letter) => [0, letter.charCodeAt(0)])
function hasWideColours(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 64 * 1024)
  for (let at = head.indexOf(0); at !== -1; at = head.indexOf(0, at + 1)) if (WIDE_COLOURS.every((one, i) => head[at + i] === one)) return true
  return false
}

async function started(libheif: string): Promise<Libheif> {
  const { default: start } = (await import(/* @vite-ignore */ libheif)) as { default: () => Libheif }
  const program = start()
  await program.ready
  return program
}

async function opened(program: Libheif, file: Blob): Promise<ImageBitmap> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const [photo] = new program.HeifDecoder().decode(bytes)
  const [width, height] = [photo?.get_width() ?? 0, photo?.get_height() ?? 0]
  if (!photo || width === 0 || height === 0 || width * height > MOST_PIXELS) throw new Error('no photo that can be opened')
  const shown = await new Promise<{ data: Uint8ClampedArray<ArrayBuffer> } | null>((done) => photo.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, done))
  if (!shown) throw new Error('the photo is damaged')
  return createImageBitmap(new ImageData(shown.data, width, height, { colorSpace: hasWideColours(bytes) ? 'display-p3' : 'srgb' }))
}

self.onmessage = ({ data }: MessageEvent<PhotoRequest>) => {
  started(data.libheif).then(
    (program) =>
      opened(program, data.file).then(
        (picture) => self.postMessage({ picture } satisfies PhotoReply, { transfer: [picture] }),
        () => self.postMessage({ failed: 'photo' } satisfies PhotoReply),
      ),
    () => self.postMessage({ failed: 'program' } satisfies PhotoReply),
  )
}
