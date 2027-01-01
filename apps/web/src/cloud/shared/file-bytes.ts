/** The files of a shared chat (SHW-4) for the page: they come as bytes, whatever they are, and only these kinds of pictures are ever drawn. */
const PICTURES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])
/** `btoa` takes a text, and a function takes only so many arguments. */
const PIECE = 32_768

export function dataUrlOf(bytes: Uint8Array, type: string): string {
  if (!PICTURES.has(type)) throw new Error(`No picture: ${type}`)
  let text = ''
  for (let at = 0; at < bytes.length; at += PIECE) text += String.fromCharCode(...bytes.subarray(at, at + PIECE))
  return `data:${type};base64,${btoa(text)}`
}
