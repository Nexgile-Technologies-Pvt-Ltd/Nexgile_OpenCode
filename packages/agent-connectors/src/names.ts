/**
 * A package names a field with letters, digits and "_". Some systems let a company call its fields as it likes, "Contract level", or give them a
 * number. So each has a name for packages here, which is always the same one, and stays as it is wherever it can.
 */
const FITS = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const MOST = 64

export function fieldNameOf(raw: string | number | null | undefined): string {
  // a field without a name is none that anybody can write
  if (raw === undefined || raw === null) return ''
  const text = String(raw)
  if (FITS.test(text)) return text
  // letters with a mark lose it: "Größe" and "Groesse" stay two names all the same, because of the number behind
  const bare = text.normalize('NFKD').replaceAll(/\p{M}/gu, '').trim()
  const name = bare.replaceAll(/[^A-Za-z0-9_]+/g, '_')
  const whole = /^[A-Za-z_]/.test(name) ? name : `field_${name}`
  const isPlain = /^[A-Za-z0-9_ ]+$/.test(text) && whole.length <= MOST
  return isPlain ? whole : `${whole.slice(0, MOST - 7).replace(/_+$/, '')}_${numberOf(text)}`
}

/** Six signs from the whole name, so that two names that look the same without their other signs stay two. */
function numberOf(text: string): string {
  let hash = 2_166_136_261
  for (const sign of text) hash = Math.imul(hash ^ sign.codePointAt(0)!, 16_777_619)
  return (hash >>> 0).toString(36).padStart(7, '0').slice(-6)
}
