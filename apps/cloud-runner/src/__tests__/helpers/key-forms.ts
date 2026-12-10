/**
 * The forms a stored or remembered key could take, for tests that look for it in files, logs or a core dump
 * (WEB-06's key at rest, RUN-20's agent memory): as written, base64 (both alphabets, three alignments), hex, UTF-16LE.
 */
export function keyForms(key: string): Array<{ form: string; bytes: Buffer }> {
  const forms: Array<{ form: string; bytes: Buffer }> = [
    { form: 'as written', bytes: Buffer.from(key, 'utf8') },
    { form: 'hex', bytes: Buffer.from(Buffer.from(key, 'utf8').toString('hex')) },
    { form: 'UTF-16LE', bytes: Buffer.from(key, 'utf16le') },
  ]
  for (let shift = 0; shift < 3; shift++) {
    const shifted = Buffer.concat([Buffer.alloc(shift, 0x20), Buffer.from(key, 'utf8')])
    // The characters that depend only on the key's own bytes: drop the first group's leading ones and the tail
    const skip = shift === 0 ? 0 : 4
    for (const encoding of ['base64', 'base64url'] as const) {
      const text = shifted.toString(encoding).replace(/=+$/, '')
      const core = text.slice(skip, text.length - 4)
      forms.push({ form: `${encoding} (+${shift})`, bytes: Buffer.from(core) })
    }
  }
  return forms
}
