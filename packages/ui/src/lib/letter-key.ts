/**
 * The Latin letter of a key, for a shortcut, whatever else is pressed; null for any other key. On a keyboard of another script (Cyrillic, Greek, Hebrew, Arabic)
 * it is the letter's place that counts, for nobody can type a **j** there. On every keyboard with Latin letters their own counts, and not its place: Ctrl+Z
 * stays Ctrl+Z on a German one.
 */
export function latinOf({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>): string | null {
  if (/^[a-z]$/i.test(key)) return key.toLowerCase()
  // a sign or a digit typed there is that sign: only a letter of another script has the place of a Latin one
  return /^\p{L}$/u.test(key) ? (/^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? null) : null
}
