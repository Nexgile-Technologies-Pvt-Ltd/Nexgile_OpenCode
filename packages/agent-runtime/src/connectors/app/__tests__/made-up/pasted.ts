/** Pictures that people paste into mails, for the made-up mailboxes: the first bytes of a PNG, which say how large it is. */
export function pngOf(width: number, height: number, length = 64): string {
  const bytes = Buffer.alloc(length)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes.toString('base64')
}
/** One in the text: its page names it by `cid`. */
export const pasted = (cid: string, name = 'image.png', base64 = pngOf(600, 400)) => ({ name, cid, base64, type: 'image/png' })
/** A list of what came, and behind each whether its bytes came too. */
export const cameOf = (all: ReadonlyArray<{ name: string; file?: string }>): string[] => all.map(({ name, file }) => (file === undefined ? `${name}, only named` : name))
