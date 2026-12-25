/** Finds two kinds that have a shape. The server of Studio gives a finder with twenty. */
import type { PersonalHit } from '../../index.ts'

export function find(text: string): PersonalHit[] {
  const hits: PersonalHit[] = []
  for (const [kind, pattern] of [['email', /[\w.+-]{1,64}@[\w-]{1,60}(?:\.[\w-]{1,60}){1,5}/g], ['iban', /\bDE\d{2}(?: ?\d{4}){4} ?\d{2}\b/g]] as const) for (const match of text.matchAll(pattern)) hits.push({ kind, start: match.index, end: match.index + match[0].length })
  return hits
}
