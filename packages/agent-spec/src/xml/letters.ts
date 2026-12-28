/** The letters of an XML file, by the mark at its beginning or by what its first line says. Null: it says nothing that fits. */
export function decodeXml(bytes: Uint8Array): string | null {
  const [one, two] = bytes
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 200))
  const said = one === 0xff && two === 0xfe ? 'utf-16le' : one === 0xfe && two === 0xff ? 'utf-16be' : (/^\s*<\?xml[^>]*?encoding\s*=\s*["']([\w.:-]+)["']/.exec(start.replace(/^\u00ef\u00bb\u00bf/, ''))?.[1] ?? 'utf-8')
  try {
    return new TextDecoder(said as "utf-8", { fatal: true }).decode(bytes)
  } catch {
    // letters that this name does not have, or a name that nobody knows
    return null
  }
}
