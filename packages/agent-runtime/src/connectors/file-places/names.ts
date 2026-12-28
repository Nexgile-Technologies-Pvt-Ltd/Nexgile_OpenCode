/** What a file or a folder can be called over there (docs/agents/file-places.md#names). */

/** What a system does not take in a name. */
export interface NameRules {
  /** Each of these signs becomes "_". */
  signs: RegExp
  /** What a name cannot end with, such as a point. */
  end?: RegExp
  /** Whether a name is one that the system keeps for itself, such as "CON". */
  isTaken(name: string): boolean
  /** The most characters, or bytes. */
  most: number
  length(name: string): number
}

/** Without these, a name is one part of a path, and nobody reads another name than there is. */
const NEVER = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff/\\]/gu

/** "Contract.pdf" is "Contract" and ".pdf". A name that only begins with a dot has no ending. */
export function partsOfName(name: string): [stem: string, ending: string] {
  const at = name.lastIndexOf('.')
  return at <= 0 || name.length - at > 20 ? [name, ''] : [name.slice(0, at), name.slice(at)]
}

/** The name as the system takes it. A name of which nothing is left is "file". */
export function nameThere(name: string, rules: NameRules): string {
  const clean = name.normalize('NFC').replace(NEVER, '_').replace(rules.signs, '_').trim().replace(rules.end ?? /(?!)/, '')
  // "." and ".." mean a folder
  const [stem, ending] = partsOfName(/^\.*$/.test(clean) ? 'file' : clean)
  const own = rules.isTaken(`${stem}${ending}`) ? `_${stem}` : stem
  return shortened(own, ending, rules)
}

/** "Contract (2).pdf" for the number 2. */
export function numbered(name: string, number: number, rules: NameRules): string {
  const [stem, ending] = partsOfName(name)
  return shortened(stem, ` (${number})${ending}`, rules)
}

function shortened(stem: string, end: string, { most, length }: NameRules): string {
  let kept = stem
  // a letter of two units stays whole
  while (kept !== '' && length(`${kept}${end}`) > most) kept = [...kept].slice(0, -1).join('')
  return `${kept}${end}`
}

/** Whether a file has this name, where "*" stands for any signs. Small and capital letters are the same. */
export function isCalled(name: string, pattern: string): boolean {
  const own = name.normalize('NFC').toLowerCase()
  const parts = pattern.normalize('NFC').toLowerCase().split('*')
  if (parts.length === 1) return own === parts[0]
  const [first, last] = [parts[0]!, parts.at(-1)!]
  if (!own.startsWith(first) || !own.endsWith(last) || own.length < first.length + last.length) return false
  // each part behind the one before it, as near as possible: this needs no way back, however many "*" there are
  let at = first.length
  const end = own.length - last.length
  for (const part of parts.slice(1, -1)) {
    const found = own.indexOf(part, at)
    if (found < 0 || found + part.length > end) return false
    at = found + part.length
  }
  return true
}
