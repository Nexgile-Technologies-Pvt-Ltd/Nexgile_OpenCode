/** A TIFF file of so many pages, each of 8 times 8 dots in grey: no library here writes one. */
export function fax(pages: number): Buffer {
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])
  const parts = [head]
  let at = 8
  for (let page = 0; page < pages; page++) {
    const entries: [number, number, number][] = [[256, 3, 8], [257, 3, 8], [258, 3, 8], [259, 3, 1], [262, 3, 1], [273, 4, 0], [277, 3, 1], [278, 3, 8], [279, 4, 64]]
    const size = 2 + entries.length * 12 + 4
    const part = Buffer.alloc(size + 64, 40 + page * 60)
    part.writeUInt16LE(entries.length, 0)
    entries.forEach(([tag, type, value], i) => {
      part.writeUInt16LE(tag, 2 + i * 12)
      part.writeUInt16LE(type, 4 + i * 12)
      part.writeUInt32LE(1, 6 + i * 12)
      part.writeUInt32LE(tag === 273 ? at + size : value, 10 + i * 12)
    })
    part.writeUInt32LE(page + 1 < pages ? at + part.length : 0, size - 4)
    parts.push(part)
    at += part.length
  }
  return Buffer.concat(parts)
}
